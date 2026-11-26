import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { syncQueuedPlannedTasks } from '@/lib/zoho/planned-task-sync';
import { formatUserName } from '@/lib/zoho/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const revalidate = 0;

/**
 * Helper to verify that current requester is an active Admin
 */
async function verifyAdminAuth() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return { authorized: false, error: 'Unauthorized', status: 401 };
  }

  const { data: profile } = await supabaseAdmin
    .from('user_profiles')
    .select('role')
    .eq('user_id', user.id)
    .single();

  const role = (profile?.role || '').toLowerCase();
  if (role !== 'admin' && !role.includes('admin')) {
    return { authorized: false, error: 'Forbidden: Admin access required', status: 403 };
  }

  return { authorized: true, user };
}

/**
 * GET /api/admin/zoho/sync-tasks
 * Returns the count of queued tasks currently awaiting parent task creation in Zoho Projects.
 * Optionally returns full task list when ?includeTasks=true.
 */
export async function GET(req?: any) {
  try {
    const auth = await verifyAdminAuth();
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const url = req?.url ? new URL(req.url) : null;
    const dateParam = url?.searchParams.get('date');
    const includeTasks = url?.searchParams.get('includeTasks') === 'true';

    // Target date defaults strictly to today in IST (Asia/Kolkata)
    const todayIST = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    const selectColumns = 'id, user_id, project_name, task_name, task_description, planned_hours, planned_minutes, task_date, zoho_status, zoho_task_id, zoho_link, created_time';

    let tasksQuery: any = supabaseAdmin
      .from('zoho_tasks')
      .select(selectColumns);

    // Filter strategy:
    // - Specific date requested (e.g. ?date=2026-11-26): filter strictly by that date
    // - 'all': return all dates without date filter
    // - Default / 'queue': show today's date and upcoming dates (task_date >= todayIST)
    //   This ensures today's tasks and tomorrow's planned tasks are visible in the queue,
    //   while past dates (< todayIST) are excluded/purged.
    if (dateParam && dateParam !== 'all' && dateParam !== 'queue') {
      tasksQuery = tasksQuery.eq('task_date', dateParam);
    } else if (dateParam === 'all') {
      // Return across all dates without date filter
    } else {
      tasksQuery = tasksQuery.gte('task_date', todayIST);
    }

    if (typeof tasksQuery.order === 'function') {
      tasksQuery = tasksQuery.order('task_date', { ascending: true });
    }
    if (typeof tasksQuery.order === 'function') {
      tasksQuery = tasksQuery.order('created_time', { ascending: true });
    }
    if (typeof tasksQuery.limit === 'function') {
      tasksQuery = tasksQuery.limit(200);
    }

    const { data: rawTasks } = await tasksQuery;

    // Fetch user profiles & mappings & auth users to enrich tasks with developer names and emails
    const userIds = Array.from(new Set((rawTasks || []).map((t: any) => t.user_id).filter(Boolean))) as string[];
    
    const [profilesRes, mappingsRes] = await Promise.all([
      userIds.length > 0
        ? supabaseAdmin.from('user_profiles').select('user_id, name, email').in('user_id', userIds)
        : Promise.resolve({ data: [] }),
      userIds.length > 0
        ? supabaseAdmin.from('zoho_user_mappings').select('user_id, zoho_user_email, first_name').in('user_id', userIds)
        : Promise.resolve({ data: [] }),
    ]);

    const profiles = Array.isArray((profilesRes as any)?.data)
      ? (profilesRes as any).data
      : (profilesRes as any)?.data
      ? [(profilesRes as any).data]
      : [];
    const mappings = Array.isArray((mappingsRes as any)?.data)
      ? (mappingsRes as any).data
      : (mappingsRes as any)?.data
      ? [(mappingsRes as any).data]
      : [];

    // Fallback: auth.admin.listUsers() if any user remains unresolved
    let authUsers: any[] = [];
    try {
      const { data: authData } = await supabaseAdmin.auth.admin.listUsers();
      if (authData?.users) {
        authUsers = authData.users;
      }
    } catch {
      // Ignore auth admin error
    }

    const userInfoMap = new Map<string, { name: string; email: string }>();

    for (const uid of userIds) {
      const prof = profiles.find((p: any) => p.user_id === uid);
      const map = mappings.find((m: any) => m.user_id === uid);
      const authUser = authUsers.find((u: any) => u.id === uid);

      const email = prof?.email || map?.zoho_user_email || authUser?.email || '';
      const rawName = prof?.name || map?.first_name || (authUser?.user_metadata?.full_name as string) || (authUser?.user_metadata?.name as string) || '';
      const resolvedName = formatUserName(email, rawName) || rawName || 'Developer';

      userInfoMap.set(uid, {
        name: resolvedName,
        email: email || '',
      });
    }

    const tasks = (rawTasks || []).map((t: any) => {
      // A task is strictly synced if and only if it has a real permanent Zoho ID (not starting with temp_)
      const isRealSynced = Boolean(t.zoho_task_id && !String(t.zoho_task_id).startsWith('temp_'));
      const uInfo = userInfoMap.get(t.user_id);
      const email = String(uInfo?.email || t.user_email || '');
      const fallbackName = email ? formatUserName(email) : 'Developer';

      let queueReason: string | undefined = undefined;
      if (!isRealSynced) {
        if (t.zoho_project_id === 'ckp_main' || !t.zoho_project_id || !/^\d+$/.test(String(t.zoho_project_id))) {
          queueReason = `Project "${t.project_name}" does not have an active weekly sprint parent task (W{Week}) in Zoho Projects.`;
        } else if (t.task_date > todayIST) {
          queueReason = `Scheduled for upcoming date (${t.task_date}) — waiting for daily morning cron at 08:45 AM IST or manual admin sync.`;
        } else {
          queueReason = `Awaiting parent task synchronization in Zoho Projects for "${t.project_name}". Create weekly parent task in Zoho and click Sync.`;
        }
      }

      return {
        ...t,
        planned_minutes: t.planned_minutes || (t.planned_hours ? Math.round(Number(t.planned_hours) * 60) : 0),
        sync_status: isRealSynced ? 'synced' : 'queued',
        queue_reason: queueReason,
        user_name: uInfo?.name || fallbackName,
        user_email: email,
      };
    });

    const finalQueuedCount = tasks.filter((t: any) => t.sync_status === 'queued').length;

    const responseHeaders = {
      'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    };

    if (!includeTasks) {
      return NextResponse.json({ queuedCount: finalQueuedCount }, { headers: responseHeaders });
    }

    return NextResponse.json({
      queuedCount: finalQueuedCount,
      tasks,
    }, { headers: responseHeaders });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/**
 * POST /api/admin/zoho/sync-tasks
 * Manually executes planned task synchronization for queued tasks.
 * When the PM creates the week parent task in Zoho Projects, clicking this triggers
 * synchronization to Zoho under the parent task and dispatches the admin digest email.
 */
export async function POST(req: Request) {
  try {
    const auth = await verifyAdminAuth();
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const todayIST = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    const targetDates: string[] = [];
    let scaffoldOnly = false;
    let projectIds: string[] | undefined = undefined;
    try {
      const body = await req.json();
      if (Array.isArray(body?.targetDates) && body.targetDates.length > 0) {
        targetDates.push(...body.targetDates.filter((d: any) => typeof d === 'string' && d.trim()));
      } else if (body?.targetDate || body?.taskDate) {
        targetDates.push(body.targetDate || body.taskDate);
      }
      if (body?.scaffoldOnly) {
        scaffoldOnly = Boolean(body.scaffoldOnly);
      }
      if (Array.isArray(body?.projectIds)) {
        projectIds = body.projectIds;
      }
    } catch {
      // No JSON body provided
    }

    if (targetDates.length === 0) {
      // Default strictly to today in IST so future scheduled tasks are not prematurely synced
      targetDates.push(todayIST);
    }

    let totalSynced = 0;
    let totalSkipped = 0;
    let totalFailed = 0;
    let totalQueuedCount = 0;
    let totalScaffolded = 0;
    let adminEmailSent = false;

    for (const d of targetDates) {
      const syncResult = await syncQueuedPlannedTasks(d, { scaffoldOnly, projectIds });
      totalSynced += syncResult.syncedCount || 0;
      totalSkipped += syncResult.skippedCount || 0;
      totalFailed += syncResult.failedCount || 0;
      totalQueuedCount += syncResult.totalQueued || 0;
      totalScaffolded += syncResult.scaffoldedProjectsCount || 0;
      if (syncResult.adminEmailSent) {
        adminEmailSent = true;
      }
    }

    let message = 'No queued tasks found for synchronization.';
    if (totalSynced > 0) {
      message = `Successfully synchronized ${totalSynced} queued task(s) to Zoho Projects under the active week parent task.`;
    } else if (totalScaffolded > 0) {
      message = `Verified and scaffolded sprint hierarchy (Placeholder & User subtasks) for ${totalScaffolded} project(s) in Zoho Projects.`;
    } else if (totalSkipped > 0) {
      message = `Parent task not found in Zoho Projects for this week. ${totalSkipped} task(s) kept safely queued in CKP without fallback.`;
    }

    return NextResponse.json({
      success: true,
      syncedCount: totalSynced,
      skippedCount: totalSkipped,
      failedCount: totalFailed,
      totalQueued: totalQueuedCount,
      scaffoldedProjectsCount: totalScaffolded,
      adminEmailSent,
      message,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[admin/zoho/sync-tasks/POST] Error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

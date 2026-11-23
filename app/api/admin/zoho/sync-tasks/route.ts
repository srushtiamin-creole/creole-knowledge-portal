import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { syncQueuedPlannedTasks } from '@/lib/zoho/planned-task-sync';
import { formatUserName } from '@/lib/zoho/service';

export const runtime = 'nodejs';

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
export async function GET(req?: Request) {
  try {
    const auth = await verifyAdminAuth();
    if (!auth.authorized) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const url = req?.url ? new URL(req.url) : null;
    const dateParam = url?.searchParams.get('date');
    const includeTasks = url?.searchParams.get('includeTasks') === 'true';

    let finalQueuedCount = 0;
    let countQuery = supabaseAdmin
      .from('zoho_tasks')
      .select('id', { count: 'exact', head: true })
      .eq('sync_status', 'queued');

    if (dateParam) {
      countQuery = countQuery.eq('task_date', dateParam);
    }

    const { count, error } = await countQuery;
    const hasSyncStatusColumn = !error;

    if (!hasSyncStatusColumn) {
      // Fallback check if sync_status is not yet populated
      let fallbackQuery = supabaseAdmin
        .from('zoho_tasks')
        .select('id, zoho_task_id, task_date')
        .eq('zoho_status', 'Planned');

      if (dateParam) {
        fallbackQuery = fallbackQuery.eq('task_date', dateParam);
      }

      const { data: fallbackTasks } = await fallbackQuery;

      finalQueuedCount = (fallbackTasks || []).filter(
        (t: any) => !t.zoho_task_id || String(t.zoho_task_id).startsWith('temp_')
      ).length;
    } else {
      finalQueuedCount = count || 0;
    }

    if (!includeTasks) {
      return NextResponse.json({ queuedCount: finalQueuedCount });
    }

    // Fetch tasks for admin inspection
    // Calculate start of current week (Monday) so all tasks for current sprint week are included
    const now = new Date();
    const day = now.getDay();
    const diffToMonday = (day === 0 ? -6 : 1) - day;
    const monday = new Date(now);
    monday.setDate(now.getDate() + diffToMonday);
    const weekStartStr = monday.toISOString().split('T')[0];

    const selectColumns = hasSyncStatusColumn
      ? 'id, user_id, project_name, task_name, task_description, planned_hours, task_date, sync_status, zoho_status, zoho_task_id, zoho_link, created_time'
      : 'id, user_id, project_name, task_name, task_description, planned_hours, task_date, zoho_status, zoho_task_id, zoho_link, created_time';

    let query = supabaseAdmin
      .from('zoho_tasks')
      .select(selectColumns)
      .order('task_date', { ascending: false })
      .order('created_time', { ascending: false });

    if (dateParam) {
      query = query.eq('task_date', dateParam);
    } else {
      query = hasSyncStatusColumn
        ? query.or(`task_date.gte.${weekStartStr},sync_status.eq.queued,zoho_status.eq.Planned`)
        : query.or(`task_date.gte.${weekStartStr},zoho_status.eq.Planned`);
    }

    const { data: rawTasks } = await query.limit(100);

    // Fetch user profiles & mappings & auth users to enrich tasks with developer names and emails
    const userIds = Array.from(new Set((rawTasks || []).map((t: any) => t.user_id).filter(Boolean)));
    
    const [profilesRes, mappingsRes] = await Promise.all([
      userIds.length > 0
        ? supabaseAdmin.from('user_profiles').select('user_id, name, email').in('user_id', userIds)
        : Promise.resolve({ data: [] }),
      userIds.length > 0
        ? supabaseAdmin.from('zoho_user_mappings').select('user_id, zoho_user_email, first_name').in('user_id', userIds)
        : Promise.resolve({ data: [] }),
    ]);

    const profiles = (profilesRes as any)?.data || [];
    const mappings = (mappingsRes as any)?.data || [];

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
      const isSynced = t.sync_status === 'synced' || (t.zoho_task_id && !String(t.zoho_task_id).startsWith('temp_'));
      const uInfo = userInfoMap.get(t.user_id);
      const email = String(uInfo?.email || t.user_email || '');
      const fallbackName = email ? formatUserName(email) : 'Developer';
      return {
        ...t,
        sync_status: t.sync_status || (isSynced ? 'synced' : 'queued'),
        user_name: uInfo?.name || fallbackName,
        user_email: email,
      };
    });

    return NextResponse.json({
      queuedCount: finalQueuedCount,
      tasks,
    });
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

    let targetDate = new Date().toISOString().split('T')[0];
    let scaffoldOnly = false;
    let projectIds: string[] | undefined = undefined;
    try {
      const body = await req.json();
      if (body?.taskDate) {
        targetDate = body.taskDate;
      }
      if (body?.scaffoldOnly) {
        scaffoldOnly = Boolean(body.scaffoldOnly);
      }
      if (Array.isArray(body?.projectIds)) {
        projectIds = body.projectIds;
      }
    } catch {
      // No JSON body provided, fallback to today's date
    }

    const syncResult = await syncQueuedPlannedTasks(targetDate, { scaffoldOnly, projectIds });

    let message = 'No queued tasks found for synchronization.';
    if (syncResult.syncedCount > 0) {
      message = `Successfully synchronized ${syncResult.syncedCount} queued task(s) to Zoho Projects under the active week parent task.`;
    } else if (syncResult.scaffoldedProjectsCount && syncResult.scaffoldedProjectsCount > 0) {
      message = `Verified and scaffolded sprint hierarchy (Placeholder & User subtasks) for ${syncResult.scaffoldedProjectsCount} project(s) in Zoho Projects.`;
    } else if (syncResult.skippedCount > 0) {
      message = `Parent task not found in Zoho Projects for this week. ${syncResult.skippedCount} task(s) kept safely queued in CKP without fallback.`;
    }

    return NextResponse.json({
      success: true,
      syncedCount: syncResult.syncedCount,
      skippedCount: syncResult.skippedCount,
      failedCount: syncResult.failedCount,
      totalQueued: syncResult.totalQueued,
      scaffoldedProjectsCount: syncResult.scaffoldedProjectsCount || 0,
      adminEmailSent: syncResult.adminEmailSent,
      message,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[admin/zoho/sync-tasks/POST] Error:', message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

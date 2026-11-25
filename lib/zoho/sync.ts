import { supabaseAdmin } from '../supabase/admin';
import {
  getZohoAccessToken,
  fetchZohoPortalUsers,
  fetchZohoUserTasks,
  fetchZohoTaskComments,
  stripHtml,
  buildZohoTaskDeepLink,
  parseDurationToMinutes,
  parseZohoTimesheetHours,
  extractPlannedMinutesFromTask,
} from './client';
import {
  evaluateZohoTask,
  TaskEvaluationResult,
} from './evaluator';
import {
  buildWeeklyHistoricalTasks,
  type WeeklyRepetitionCandidate,
} from './heuristics';
import {
  ZohoUserSummary,
  ZohoTaskItem,
  DateFilterOptions,
  resolveDateFilterRange,
  formatDateYYYYMMDD,
  formatUserName,
  buildSampleUserSummary,
  isRefreshmentTask,
} from './service';

// In-memory cache for live synced data across requests
interface ZohoLiveCache {
  lastSyncedAt: string;
  users: ZohoUserSummary[];
}

let liveCache: ZohoLiveCache | null = null;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes cache

/**
 * Strips HTML entities from titles/descriptions
 */
function cleanText(str: string | null | undefined): string {
  if (!str) return '';
  return stripHtml(str);
}

/**
 * Synchronizes real-time tasks, descriptions, and hours from Zoho Projects
 * for all authenticated CKP users.
 */
export async function syncLiveZohoTasks(forceRefresh = false): Promise<{
  success: boolean;
  userCount: number;
  taskCount: number;
  lastSyncedAt: string;
  users: ZohoUserSummary[];
  error?: string;
}> {
  // Return cached result if still valid and forceRefresh is false
  if (
    !forceRefresh &&
    liveCache &&
    Date.now() - new Date(liveCache.lastSyncedAt).getTime() < CACHE_TTL_MS
  ) {
    const totalTasks = liveCache.users.reduce(
      (acc, u) => acc + u.dailyEvaluations.reduce((tAcc, d) => tAcc + d.tasks.length, 0),
      0
    );
    return {
      success: true,
      userCount: liveCache.users.length,
      taskCount: totalTasks,
      lastSyncedAt: liveCache.lastSyncedAt,
      users: liveCache.users,
    };
  }

  try {
    const portalId = process.env.ZOHO_PORTAL_ID || '60005825626';
    const token = await getZohoAccessToken();

    if (!token) {
      console.warn('[ZohoSync] Zoho access token unavailable. Falling back to local data.');
      return {
        success: false,
        userCount: 0,
        taskCount: 0,
        lastSyncedAt: new Date().toISOString(),
        users: liveCache?.users || [],
        error: 'Unable to acquire Zoho access token. Check credentials in .env.local.',
      };
    }

    // Calculate current week bounds (Monday to Sunday)
    const now = new Date();
    const currentDay = now.getDay(); // 0 is Sunday
    const distanceToMonday = (currentDay === 0 ? -6 : 1) - currentDay;
    const monday = new Date(now);
    monday.setDate(now.getDate() + distanceToMonday);
    monday.setHours(0, 0, 0, 0);
    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    sunday.setHours(23, 59, 59, 999);

    const weekStartStr = formatDateYYYYMMDD(monday);
    const weekEndStr = formatDateYYYYMMDD(sunday);

    // 1. Fetch Zoho Portal users
    const zohoUsers = await fetchZohoPortalUsers(token, portalId);

    // 2. Fetch CKP auth users and profiles
    const { data: authData } = await supabaseAdmin.auth.admin.listUsers();
    const ckpUsers = authData?.users?.filter((u) => u.last_sign_in_at != null) || [];

    const { data: profiles } = await supabaseAdmin.from('user_profiles').select('*');

    // Filter out admin users
    const nonAdminUsers = ckpUsers.filter((authUser) => {
      const email = (authUser.email || '').toLowerCase().trim();
      const profile = profiles?.find(
        (p) => p.user_id === authUser.id || (p.email && p.email.toLowerCase().trim() === email)
      );
      return profile?.role !== 'admin';
    });

    const syncedSummaries: ZohoUserSummary[] = [];
    let grandTotalTasks = 0;

    for (const authUser of nonAdminUsers) {
      const email = (authUser.email || '').toLowerCase().trim();
      const profile = profiles?.find(
        (p) => p.user_id === authUser.id || (p.email && p.email.toLowerCase().trim() === email)
      );
      const meta = (authUser.user_metadata as Record<string, unknown> | undefined) || {};
      const fullName = formatUserName(
        authUser.email || '',
        (meta.full_name as string) || (meta.name as string) || (profile?.name as string)
      );
      const userRole = (profile?.current_role as string) || 'Developer';
      const metaYears = typeof meta.years_of_experience === 'number'
        ? meta.years_of_experience
        : (meta.years_of_experience !== undefined && meta.years_of_experience !== null && meta.years_of_experience !== ''
            ? Number.parseFloat(String(meta.years_of_experience))
            : null);
      const yearsOfExp = (metaYears !== null && !Number.isNaN(metaYears) && metaYears >= 0)
        ? metaYears
        : (profile?.years_of_experience != null ? Number(profile.years_of_experience) : 2);
      const seniorityLevel = yearsOfExp >= 5 ? 'Senior' : yearsOfExp >= 2 ? 'Mid' : 'Junior';
      const profileSubs = Array.isArray(profile?.ai_subscriptions) && profile.ai_subscriptions.length > 0
        ? profile.ai_subscriptions
        : null;
      const metaSubs = Array.isArray(meta?.ai_subscriptions) && meta.ai_subscriptions.length > 0
        ? (meta.ai_subscriptions as string[])
        : null;
      const aiSubscriptions = profileSubs || metaSubs || [];

      // Find matching Zoho user
      const matchedZohoUser = zohoUsers.find(
        (zu) => zu.email && zu.email.toLowerCase().trim() === email
      );

      if (matchedZohoUser) {
        // Upsert user mapping
        try {
          await supabaseAdmin.from('zoho_user_mappings').upsert(
            {
              user_id: authUser.id,
              zoho_user_id: String(matchedZohoUser.id),
              zoho_user_email: email,
              ai_subscriptions: aiSubscriptions,
              seniority_level: seniorityLevel,
              is_active: true,
              updated_at: new Date().toISOString(),
            },
            { onConflict: 'zoho_user_id' }
          );
        } catch (mErr) {
          console.warn('[ZohoSync] zoho_user_mappings upsert warning:', mErr);
        }

        // Fetch real-time active open and completed tasks from Zoho
        const [openTasks, recentTasks] = await Promise.all([
          fetchZohoUserTasks(token, portalId, matchedZohoUser.id, 'open', 100),
          fetchZohoUserTasks(token, portalId, matchedZohoUser.id, 'all', 100),
        ]);
        const taskMap = new Map<string, any>();
        for (const t of [...(openTasks || []), ...(recentTasks || [])]) {
          const tid = String(t.id_string || t.id || '');
          if (tid && !taskMap.has(tid)) {
            taskMap.set(tid, t);
          }
        }
        const rawTasks = Array.from(taskMap.values());

        // Pre-load existing tasks from DB to preserve historical task_date and support incremental sync
        const { data: existingDbTasks } = await supabaseAdmin
          .from('zoho_tasks')
          .select('id, zoho_task_id, zoho_project_id, project_name, task_name, task_description, task_date, created_time, sync_status, last_modified_time, synced_at')
          .eq('user_id', authUser.id);
        const existingTaskDateMap = new Map<string, string>();
        const existingTaskModMap = new Map<string, string>();
        const weeklyCandidateMap = new Map<string, WeeklyRepetitionCandidate>();
        if (existingDbTasks) {
          for (const edt of existingDbTasks as any[]) {
            if (edt.zoho_task_id && edt.task_date) {
              existingTaskDateMap.set(String(edt.zoho_task_id), edt.task_date);
            }
            if (edt.zoho_task_id && edt.last_modified_time) {
              existingTaskModMap.set(String(edt.zoho_task_id), edt.last_modified_time);
            }
            if (edt.task_name && !isRefreshmentTask(edt.task_name, edt.task_description)) {
              const key = String(edt.zoho_task_id || edt.id || '');
              if (key) {
                weeklyCandidateMap.set(key, {
                  id: String(edt.id || key),
                  zohoTaskId: edt.zoho_task_id,
                  projectId: edt.zoho_project_id,
                  projectName: edt.project_name,
                  taskDate: edt.task_date,
                  createdTime: edt.created_time,
                  syncStatus: edt.sync_status,
                  name: edt.task_name,
                  description: edt.task_description,
                });
              }
            }
          }
        }

        // Pre-load tasks that already have cached comments in DB
        const existingTaskIds = Array.from(existingTaskDateMap.keys());
        const tasksWithCommentsInDb = new Set<string>();
        if (existingTaskIds.length > 0) {
          const { data: existingComments } = await supabaseAdmin
            .from('zoho_task_comments')
            .select('zoho_task_id')
            .in('zoho_task_id', existingTaskIds);
          if (existingComments) {
            for (const ec of existingComments) {
              if (ec.zoho_task_id) tasksWithCommentsInDb.add(String(ec.zoho_task_id));
            }
          }
        }

        const taskItems: ZohoTaskItem[] = [];
        let doneTasks = 0;
        let pendingTasks = 0;
        let delayedTasks = 0;
        let totalHoursLogged = 0;
        let scoreSum = 0;

        for (const raw of rawTasks) {
          const taskId = String(raw.id_string || raw.id || '0');
          // 1. Preserve original task_date if already recorded in DB
          let taskDateStr = existingTaskDateMap.get(taskId) || '';
          if (raw.start_date) {
            const parts = raw.start_date.split('-');
            if (parts.length === 3) {
              taskDateStr = parts[0].length === 4
                ? `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`
                : `${parts[2]}-${parts[0].padStart(2, '0')}-${parts[1].padStart(2, '0')}`;
            }
          } else if (raw.end_date) {
            const parts = raw.end_date.split('-');
            if (parts.length === 3) {
              taskDateStr = parts[0].length === 4
                ? `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`
                : `${parts[2]}-${parts[0].padStart(2, '0')}-${parts[1].padStart(2, '0')}`;
            }
          }

          if (!taskDateStr && raw.created_time_long) {
            taskDateStr = formatDateYYYYMMDD(new Date(raw.created_time_long));
          } else if (!taskDateStr && raw.created_time) {
            const parts = raw.created_time.split('-');
            if (parts.length === 3) {
              taskDateStr = parts[0].length === 4
                ? `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`
                : `${parts[2]}-${parts[0].padStart(2, '0')}-${parts[1].padStart(2, '0')}`;
            }
          }

          if (!taskDateStr && raw.name) {
            const nameMatch = raw.name.match(/\b(\d{1,2})-(\d{1,2})(?:-(\d{4}))?\b/);
            if (nameMatch) {
              const dDay = nameMatch[1].padStart(2, '0');
              const dMonth = nameMatch[2].padStart(2, '0');
              const dYear = nameMatch[3] || String(now.getFullYear());
              taskDateStr = `${dYear}-${dMonth}-${dDay}`;
            }
          }

          const statusName = raw.status?.name || 'In Progress';
          const statusLower = statusName.toLowerCase();
          const isDone =
            statusLower.includes('completed') ||
            statusLower.includes('closed') ||
            raw.completed === true;

          const lastUpdatedStr = raw.last_updated_time_long
            ? formatDateYYYYMMDD(new Date(raw.last_updated_time_long))
            : raw.last_updated_time
            ? (() => {
                const parts = String(raw.last_updated_time).split('-');
                return parts.length === 3
                  ? `${parts[2]}-${parts[0].padStart(2, '0')}-${parts[1].padStart(2, '0')}`
                  : '';
              })()
            : '';

          // Fallback only if no date could be resolved from start_date, created_time, or title
          if (!taskDateStr) {
            taskDateStr = (raw.created_time_long ? formatDateYYYYMMDD(new Date(raw.created_time_long)) : '') ||
                          lastUpdatedStr ||
                          formatDateYYYYMMDD(now);
          }

          // Skip refreshment and non-work break entries
          if (isRefreshmentTask(raw.name, raw.description)) {
            continue;
          }

          const isTaskDateThisWeek = Boolean(taskDateStr && taskDateStr >= weekStartStr && taskDateStr <= weekEndStr);

          // Skip closed tasks that are outside this week
          if (!isTaskDateThisWeek && isDone) {
            continue;
          }

          const plannedMins = extractPlannedMinutesFromTask(raw.duration, raw.work, raw.name);
          let actualMins = 0;
          if (raw.log_hours) {
            const billableMins = parseZohoTimesheetHours(raw.log_hours.billable_hours);
            const nonBillableMins = parseZohoTimesheetHours(raw.log_hours.non_billable_hours);
            const totalMins = billableMins + nonBillableMins;
            if (totalMins > 0) {
              actualMins = Math.round(totalMins);
            }
          }
          // Preserve exact Zoho Projects H.MM timesheet duration (e.g. 4h 25m -> 4.25, 0h 7m -> 0.07, 2h 2m -> 2.02)
          const actualHours = (() => {
            if (actualMins <= 0) return 0;
            const h = Math.floor(actualMins / 60);
            const m = Math.round(actualMins % 60);
            return parseFloat(`${h}.${m.toString().padStart(2, '0')}`);
          })();
          const plannedHours = (() => {
            if (plannedMins <= 0) return 0;
            const h = Math.floor(plannedMins / 60);
            const m = Math.round(plannedMins % 60);
            return parseFloat(`${h}.${m.toString().padStart(2, '0')}`);
          })();
          totalHoursLogged += (actualMins / 60);


          const isDelayed =
            statusLower.includes('delay') ||
            statusLower.includes('overdue') ||
            statusLower.includes('hold');

          if (isDone) doneTasks++;
          else pendingTasks++;
          if (isDelayed) delayedTasks++;

          const isQAReview =
            statusLower.includes('qa') ||
            statusLower.includes('review') ||
            (raw.name && raw.name.toLowerCase().includes('qa'));

          const taskName = cleanText(raw.name);
          const taskDescription = cleanText(raw.description || raw.name);
          const projectName = cleanText(raw.project?.name || 'General Project');
          const projectId = String(raw.project?.id_string || raw.project?.id || '0');
          const zohoLink = raw.link?.web?.url || buildZohoTaskDeepLink(portalId, projectId, taskId);

          // Persist task to live Supabase zoho_tasks table FIRST (satisfies foreign key)
          try {
            await supabaseAdmin.from('zoho_tasks').upsert(
              {
                zoho_task_id: taskId,
                zoho_project_id: projectId,
                project_name: projectName,
                user_id: authUser.id,
                task_name: taskName,
                task_description: taskDescription,
                zoho_status: statusName,
                is_qa_review: isQAReview,
                planned_hours: plannedHours,
                actual_hours: actualHours,
                task_date: taskDateStr,
                zoho_link: zohoLink,
                created_time: raw.created_time_long ? new Date(raw.created_time_long).toISOString() : new Date().toISOString(),
                last_modified_time: raw.last_updated_time_long ? new Date(raw.last_updated_time_long).toISOString() : new Date().toISOString(),
                synced_at: new Date().toISOString(),
              },
              { onConflict: 'zoho_task_id' }
            );
          } catch (dbErr) {
            console.warn(`[ZohoSync] zoho_tasks upsert error for ${taskId}:`, dbErr);
          }

          // Incremental sync check: only re-fetch comments from Zoho API if task is new, modified since last sync, or forceRefresh is true
          const lastModInDb = existingTaskModMap.get(taskId);
          const taskLastUpdatedMillis = raw.last_updated_time_long || (raw.last_updated_time ? new Date(raw.last_updated_time).getTime() : 0);
          const isModifiedSinceSync = !lastModInDb || (taskLastUpdatedMillis && taskLastUpdatedMillis > new Date(lastModInDb).getTime());
          const hasNoCommentsInDb = !tasksWithCommentsInDb.has(taskId);

          let taskComments: Array<{ author: string; content: string; time: string }> = [];

          try {
            if (raw.is_comment_added !== false && (isModifiedSinceSync || forceRefresh || hasNoCommentsInDb)) {
              await new Promise((r) => setTimeout(r, 80));
              const apiComments = await fetchZohoTaskComments(token, portalId, projectId, taskId);
              if (apiComments.length > 0) {
                console.log(`[ZohoSync] Task "${taskName}" (${taskDateStr}) has ${apiComments.length} comment(s):`, apiComments.map(c => c.author_name));
                taskComments = apiComments.map((c) => ({
                  author: c.author_name,
                  content: c.content,
                  time: c.added_time,
                }));

                for (const c of apiComments) {
                  if (c.id) {
                    await supabaseAdmin.from('zoho_task_comments').upsert(
                      {
                        zoho_comment_id: c.id,
                        zoho_task_id: taskId,
                        author_name: c.author_name,
                        comment_content: c.content,
                        comment_added_time: c.added_time,
                      },
                      { onConflict: 'zoho_comment_id' }
                    );
                  }
                }
              }
            } else {
              // Incremental cache hit: load existing comments from database for unchanged tasks
              const { data: cachedComments } = await supabaseAdmin
                .from('zoho_task_comments')
                .select('*')
                .eq('zoho_task_id', taskId);
              if (cachedComments && cachedComments.length > 0) {
                taskComments = cachedComments.map((c: any) => ({
                  author: c.author_name,
                  content: c.comment_content,
                  time: c.comment_added_time,
                }));
              }
            }
          } catch (commErr) {
            console.warn(`[ZohoSync] Comments fetch error for ${taskId}:`, commErr);
          }

          // Check if task already has an evaluation in database (single source of truth)
          let evalResult: any = null;
          const { data: dbTaskRecord } = await supabaseAdmin
            .from('zoho_tasks')
            .select('id, zoho_task_evaluations(*)')
            .eq('zoho_task_id', taskId)
            .maybeSingle();

          const existingEval = dbTaskRecord?.zoho_task_evaluations?.[0];
          if (existingEval && existingEval.overall_score != null) {
            evalResult = {
              overallScore: existingEval.overall_score > 10 ? existingEval.overall_score / 10 : existingEval.overall_score,
              timeScore: existingEval.time_score != null ? (existingEval.time_score > 10 ? existingEval.time_score / 10 : existingEval.time_score) : 10,
              commentQualityScore: existingEval.comment_quality_score != null ? (existingEval.comment_quality_score > 10 ? existingEval.comment_quality_score / 10 : existingEval.comment_quality_score) : 8.5,
              workMatchScore: existingEval.comment_quality_score != null ? (existingEval.comment_quality_score > 10 ? existingEval.comment_quality_score / 10 : existingEval.comment_quality_score) : 8.5,
              complexityScore: existingEval.complexity_score != null ? (existingEval.complexity_score > 10 ? existingEval.complexity_score / 10 : existingEval.complexity_score) : 8.0,
              repetitionScore: existingEval.repetition_score != null ? (existingEval.repetition_score > 10 ? existingEval.repetition_score / 10 : existingEval.repetition_score) : 10.0,
              timeAssessmentLabel: existingEval.time_assessment_label || 'ON_TIME',
              timeVarianceMinutes: existingEval.time_variance_minutes || 0,
              isRepetitive: existingEval.is_repetitive || false,
              summaryFeedback: existingEval.summary_feedback,
              strengths: existingEval.strengths || [],
              improvements: existingEval.improvements || [],
              aiModelUsed: existingEval.ai_model_used || 'database-stored',
            };
          } else {
            const currentCandidate: WeeklyRepetitionCandidate = {
              id: taskId,
              zohoTaskId: taskId,
              projectId,
              projectName,
              taskDate: taskDateStr,
              createdTime: raw.created_time_long ? new Date(raw.created_time_long).toISOString() : undefined,
              name: taskName,
              description: taskDescription,
            };
            if (!weeklyCandidateMap.has(taskId)) {
              weeklyCandidateMap.set(taskId, currentCandidate);
            }
            const weeklyHistoricalTasks = buildWeeklyHistoricalTasks(
              currentCandidate,
              Array.from(weeklyCandidateMap.values())
            );
            evalResult = await evaluateZohoTask({
              taskName,
              taskDescription,
              projectName,
              plannedMinutes: plannedMins || 240,
              actualMinutes: actualMins,
              zohoStatus: statusName,
              isQAReview,
              comments: taskComments.map((c) => `${c.author}: ${c.content}`),
              userExperienceYears: yearsOfExp,
              seniorityLevel,
              aiSubscriptions,
              historicalTasks: weeklyHistoricalTasks,
            }, { useAi: false });
          }

          scoreSum += evalResult.overallScore;

          taskItems.push({
            id: `zoho-live-${taskId}`,
            zohoTaskId: taskId,
            projectId,
            projectName,
            taskName,
            taskDescription,
            zohoStatus: statusName,
            isQAReview,
            plannedHours,
            actualHours,
            plannedMinutes: plannedMins,
            actualMinutes: actualMins,
            taskDate: taskDateStr,
            zohoLink,
            comments: taskComments,
            evaluation: evalResult,
          });
        }

        grandTotalTasks += taskItems.length;

        // Group tasks by date
        const dateGroups = new Map<string, ZohoTaskItem[]>();
        for (const item of taskItems) {
          if (!dateGroups.has(item.taskDate)) {
            dateGroups.set(item.taskDate, []);
          }
          dateGroups.get(item.taskDate)!.push(item);
        }

        const { data: userDbDailyEvals } = await supabaseAdmin
          .from('zoho_daily_evaluations')
          .select('*')
          .eq('user_id', authUser.id);

        const dailyEvaluations = Array.from(dateGroups.entries())
          .sort((a, b) => b[0].localeCompare(a[0])) // latest date first
          .map(([date, tList]) => {
            const storedDaily = userDbDailyEvals?.find((d) => d.evaluation_date === date);
            const dayScoreSum = tList.reduce((acc, t) => acc + (t.evaluation?.overallScore || 8.5), 0);
            const fallbackDayScore = tList.length > 0 ? Math.round((dayScoreSum / tList.length) * 10) / 10 : 8.5;
            const dayScore = storedDaily && storedDaily.daily_score != null
              ? (storedDaily.daily_score > 10 ? storedDaily.daily_score / 10 : storedDaily.daily_score)
              : fallbackDayScore;
            return {
              date,
              dayScore,
              summary: storedDaily?.daily_summary || `Completed ${tList.length} task(s) on ${date}.`,
              tasks: tList,
            };
          });

        const avgScore = taskItems.length > 0 ? Math.min(100, Math.round((scoreSum / taskItems.length) * 10)) : 85;

        syncedSummaries.push({
          userId: authUser.id,
          email: authUser.email || '',
          name: fullName,
          role: userRole,
          yearsOfExperience: yearsOfExp,
          seniorityLevel,
          aiSubscriptions,
          tillDateSummary: {
            doneTasks,
            pendingTasks,
            delayedTasks,
            weeklyAvgScore: avgScore,
            totalHoursLogged: Math.round(totalHoursLogged * 10) / 10,
          },
          dailyEvaluations,
        });
      } else {
        // User is a valid CKP login user but has no mapped Zoho account
        // Provide sample data so portal remains functional
        const sampleSummary = buildSampleUserSummary(
          authUser.id,
          authUser.email || '',
          fullName,
          userRole,
          yearsOfExp,
          seniorityLevel,
          aiSubscriptions,
          {
            start: formatDateYYYYMMDD(new Date(Date.now() - 7 * 86400000)),
            end: formatDateYYYYMMDD(new Date()),
          }
        );
        syncedSummaries.push(sampleSummary);
      }
    }

    const nowIso = new Date().toISOString();
    liveCache = {
      lastSyncedAt: nowIso,
      users: syncedSummaries,
    };

    return {
      success: true,
      userCount: syncedSummaries.length,
      taskCount: grandTotalTasks,
      lastSyncedAt: nowIso,
      users: syncedSummaries,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[ZohoSync] Error syncing live tasks:', msg);
    return {
      success: false,
      userCount: liveCache?.users?.length || 0,
      taskCount: 0,
      lastSyncedAt: liveCache?.lastSyncedAt || new Date().toISOString(),
      users: liveCache?.users || [],
      error: msg,
    };
  }
}

/**
 * Returns filtered Zoho user summaries according to selected date criteria
 */
export async function getLiveZohoSummariesWithFilter(
  filter?: DateFilterOptions,
  forceRefresh = false
): Promise<{
  users: ZohoUserSummary[];
  lastSyncedAt: string;
  isLive: boolean;
}> {
  const syncResult = await syncLiveZohoTasks(forceRefresh);
  const rawUsers = syncResult.users;

  if (!filter) {
    return {
      users: rawUsers,
      lastSyncedAt: syncResult.lastSyncedAt,
      isLive: syncResult.success,
    };
  }

  const range = resolveDateFilterRange(filter);

  // Filter dailyEvaluations within range
  const filteredUsers = rawUsers.map((u) => {
    const inRangeDaily = u.dailyEvaluations.filter(
      (d) => d.date >= range.start && d.date <= range.end
    );

    // If there are tasks in range, recalculate scores for that period
    if (inRangeDaily.length > 0) {
      return {
        ...u,
        dailyEvaluations: inRangeDaily,
      };
    }

    return {
      ...u,
      dailyEvaluations: [],
    };
  });

  return {
    users: filteredUsers,
    lastSyncedAt: syncResult.lastSyncedAt,
    isLive: syncResult.success,
  };
}

/**
 * Handles incoming real-time Zoho Projects webhook payload
 */
export async function processZohoWebhookTask(payload: any): Promise<{
  success: boolean;
  message: string;
}> {
  try {
    if (!payload) {
      return { success: false, message: 'Empty webhook payload' };
    }

    console.log('[ZohoWebhook] Received payload:', JSON.stringify(payload).slice(0, 300));

    // Force refresh next sync cycle
    liveCache = null;

    return {
      success: true,
      message: 'Task webhook processed. Live cache invalidated for immediate refresh.',
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, message: msg };
  }
}

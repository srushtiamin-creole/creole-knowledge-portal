import { extractPrUrls, batchVerifyPrUrls, type PullRequestEvidence } from '../github';
import { supabaseAdmin } from '../supabase/admin';
import {
  getZohoAccessToken,
  fetchZohoPortalUsers,
  fetchZohoUserTasks,
  fetchZohoTaskComments,
  fetchZohoTaskDetails,
  stripHtml,
  buildZohoTaskDeepLink,
  parseDurationToMinutes,
  parseZohoTimesheetHours,
  extractPlannedMinutesFromTask,
} from './client';
import { evaluateZohoTask } from './evaluator';
import {
  buildWeeklyHistoricalTasks,
  getRollingWeekStartDate,
  type WeeklyRepetitionCandidate,
} from './heuristics';
import { formatDateYYYYMMDD, formatUserName, isRefreshmentTask } from './service';
import { syncQueuedPlannedTasks } from './planned-task-sync';
import { sendDailyEvaluationEmail, sendDailyDigestEmail } from '../email/service';
import { getDigestRecipientEmails } from './digest-recipients-store';
import type { TaskEmailItem, DailyEvaluationEmailPayload } from '../email/templates/daily-evaluation-email';
import {
  type DailyDigestUserRow,
  type DailyDigestEmailPayload,
  buildEvaluationSummaryPointers,
} from '../email/templates/daily-digest-email';

export interface UserEvaluationDetail {
  userEmail: string;
  userName: string;
  taskCount: number;
  commentCount: number;
  dailyScore: number;
  totalPlannedHours: number;
  totalActualHours: number;
  seniorEmails?: string[];
  emailDelivered?: boolean;
}

export interface DailyZohoEvaluationCronResult {
  success: boolean;
  date: string;
  dryRun: boolean;
  usersEvaluated: number;
  tasksEvaluated: number;
  commentsIngested: number;
  evaluationsCreated: number;
  emailsSent: number;
  emailsFailed: number;
  durationMs: number;
  error?: string;
  details: UserEvaluationDetail[];
  digestDelivered?: boolean;
  digestRecipientsCount?: number;
  skipped?: boolean;
  skipReason?: string;
}

export interface DailyZohoEvaluationCronOptions {
  targetDate?: string;
  dryRun?: boolean;
  allowWeekend?: boolean;
  skipWeekend?: boolean;
  skipNextDaySync?: boolean;
  targetUserEmail?: string;
  skipDigest?: boolean;
  skipSeniorCC?: boolean;
}

/**
 * Strips HTML tags and entities from raw task text
 */
function cleanText(str: string | null | undefined): string {
  if (!str) return '';
  return stripHtml(str);
}

/**
 * Runs the dedicated daily Zoho Evaluation Cron.
 * // Schedule: 08:30 AM IST (03:00 UTC -> "0 3 * * 1-5")
 * // Testing Schedule: 12:05 PM IST (06:35 UTC -> "35 6 * * *")
 * Monday to Friday only (skips Saturday and Sunday unless allowWeekend is true).
 *
 * Steps:
 * 1. Checks if current day is weekend (skips if Saturday/Sunday).
 * 2. Fetches all registered Zoho Portal users and maps them to CKP user profiles.
 * 3. For every user, gathers tasks active or logged for the specified date.
 * 4. For every task, fetches all comments and logged hours (strictly keeping 0 if unlogged).
 * 5. Runs the heuristic + AI task evaluation engine.
 * 6. Persists task records, comments, task evaluations, and daily summary rollups to Supabase.
 * 7. Dispatches evaluation email reports to users and seniors (if daily email is enabled).
 */
export async function runDailyZohoEvaluationCron(
  options?: DailyZohoEvaluationCronOptions
): Promise<DailyZohoEvaluationCronResult> {
  const startTime = Date.now();
  const dryRun = options?.dryRun ?? false;
  const targetDate = options?.targetDate || formatDateYYYYMMDD(new Date());

  // Skip weekends (Saturday and Sunday) by default
  if (!options?.allowWeekend) {
    const [y, m, d] = targetDate.split('-').map(Number);
    const dateObj = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    const dayOfWeek = dateObj.getUTCDay(); // 0 is Sunday, 6 is Saturday
    if (dayOfWeek === 0 || dayOfWeek === 6) {
      const dayName = dayOfWeek === 0 ? 'Sunday' : 'Saturday';
      console.log(`[ZohoCron] Skipping daily evaluation: ${targetDate} is ${dayName} (weekend). Automated evaluations and emails run Monday to Friday only.`);
      return {
        success: true,
        date: targetDate,
        dryRun,
        usersEvaluated: 0,
        tasksEvaluated: 0,
        commentsIngested: 0,
        evaluationsCreated: 0,
        emailsSent: 0,
        emailsFailed: 0,
        durationMs: Date.now() - startTime,
        details: [],
        skipped: true,
        skipReason: `Weekend (${dayName}) - automated evaluations and emails only run Monday to Friday.`,
      };
    }
  }

  const details: UserEvaluationDetail[] = [];
  let totalTasksEvaluated = 0;
  let totalCommentsIngested = 0;
  let totalEvaluationsCreated = 0;
  let totalEmailsSent = 0;
  let totalEmailsFailed = 0;

  try {
    const portalId = process.env.ZOHO_PORTAL_ID || 'creolestudios';
    const token = await getZohoAccessToken();

    if (!token) {
      console.warn('[ZohoCron] Unable to acquire Zoho access token. Check credentials in .env.local.');
      return {
        success: false,
        date: targetDate,
        dryRun,
        usersEvaluated: 0,
        tasksEvaluated: 0,
        commentsIngested: 0,
        evaluationsCreated: 0,
        emailsSent: 0,
        emailsFailed: 0,
        durationMs: Date.now() - startTime,
        error: 'Unable to acquire Zoho access token. Check credentials in .env.local.',
        details: [],
      };
    }

    // 1. Fetch Zoho Portal users
    const zohoUsers = await fetchZohoPortalUsers(token, portalId);

    // 2. Fetch CKP auth users and profiles
    const { data: authData } = await supabaseAdmin.auth.admin.listUsers();
    const ckpUsers = authData?.users?.filter((u) => u.last_sign_in_at != null) || [];
    const { data: profiles } = await supabaseAdmin.from('user_profiles').select('*');

    const targetEmailNormalized = options?.targetUserEmail ? options.targetUserEmail.toLowerCase().trim() : null;

    // Filter out administrators from evaluation (or filter to specific target user)
    const nonAdminUsers = ckpUsers.filter((authUser) => {
      const email = (authUser.email || '').toLowerCase().trim();
      if (targetEmailNormalized) {
        return email === targetEmailNormalized;
      }
      const profile = profiles?.find(
        (p) => p.user_id === authUser.id || (p.email && p.email.toLowerCase().trim() === email)
      );
      return profile?.role !== 'admin';
    });

    const digestUserRows: DailyDigestUserRow[] = [];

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
      const metaSenior = meta.senior_emails as string[] | undefined;
      const seniorEmails: string[] =
        (profile?.senior_emails as string[]) ||
        (Array.isArray(metaSenior) ? metaSenior : []);
      const metaDailyEmail = meta.daily_email_enabled as boolean | undefined;
      const dailyEmailEnabled =
        profile?.daily_email_enabled !== undefined
          ? Boolean(profile.daily_email_enabled)
          : metaDailyEmail !== undefined
          ? Boolean(metaDailyEmail)
          : true;

      // Find matching Zoho user
      const matchedZohoUser = zohoUsers.find(
        (zu) => zu.email && zu.email.toLowerCase().trim() === email
      );

      if (!matchedZohoUser) {
        continue;
      }

      // Upsert user mapping
      if (!dryRun) {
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
          console.warn('[ZohoCron] zoho_user_mappings warning:', mErr);
        }
      }

      // Fetch user's active, open, and completed tasks from Zoho (merging open and recent tasks)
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

      // Also include any tasks already recorded in database for this user & targetDate
      try {
        const query = supabaseAdmin.from('zoho_tasks').select('*');
        const res = typeof query?.eq === 'function'
          ? await query.eq('user_id', authUser.id).eq('task_date', targetDate)
          : { data: [] };
        const dbExistingTasks = res?.data;

        if (Array.isArray(dbExistingTasks)) {
          for (const dbt of dbExistingTasks) {
            const taskIdStr = String(dbt.zoho_task_id || '');
            if (taskIdStr && !taskMap.has(taskIdStr)) {
              taskMap.set(taskIdStr, {
                id_string: dbt.zoho_task_id,
                id: dbt.zoho_task_id,
                name: dbt.task_name,
                description: dbt.task_description,
                project: {
                  id_string: dbt.zoho_project_id,
                  id: dbt.zoho_project_id,
                  name: dbt.project_name,
                },
                status: { name: dbt.zoho_status },
                duration: dbt.planned_hours ? `${dbt.planned_hours}:00` : undefined,
                work: dbt.planned_hours ? `${dbt.planned_hours}:00` : undefined,
                log_hours: {
                  billable_hours: '0.0',
                  non_billable_hours: String(dbt.actual_hours || '0.0'),
                },
                created_time_long: dbt.created_time ? new Date(dbt.created_time).getTime() : undefined,
                last_updated_time_long: dbt.last_modified_time ? new Date(dbt.last_modified_time).getTime() : undefined,
                start_date: dbt.task_date,
              });
            }
          }
        }
      } catch (dbFetchErr) {
        console.warn(`[ZohoCron] Could not load existing db tasks for ${email}:`, dbFetchErr);
      }
      const rawTasks = Array.from(taskMap.values());

      // Collect rolling 7-day weekly tasks for this user (DB history + live Zoho tasks) for weekly repetition checking
      const weeklyStartStr = getRollingWeekStartDate(targetDate);
      const weeklyCandidateMap = new Map<string, WeeklyRepetitionCandidate>();
      try {
        const weeklyQuery = supabaseAdmin.from('zoho_tasks').select('*');
        if (
          typeof weeklyQuery?.eq === 'function' &&
          typeof weeklyQuery?.gte === 'function'
        ) {
          const weeklyRes = await weeklyQuery
            .eq('user_id', authUser.id)
            .gte('task_date', weeklyStartStr)
            .lte('task_date', targetDate);
          if (Array.isArray(weeklyRes?.data)) {
            for (const row of weeklyRes.data) {
              if (isRefreshmentTask(row.task_name, row.task_description)) continue;
              const key = String(row.zoho_task_id || row.id || '');
              if (key) {
                weeklyCandidateMap.set(key, {
                  id: String(row.id || key),
                  zohoTaskId: row.zoho_task_id,
                  projectId: row.zoho_project_id,
                  projectName: row.project_name,
                  taskDate: row.task_date,
                  createdTime: row.created_time,
                  syncStatus: row.sync_status,
                  name: row.task_name || '',
                  description: row.task_description,
                });
              }
            }
          }
        }
      } catch (histErr) {
        console.warn(`[ZohoCron] Could not load 7-day weekly history for ${email}:`, histErr);
      }

      for (const raw of rawTasks) {
        if (isRefreshmentTask(raw.name, raw.description)) continue;
        const tid = String(raw.id_string || raw.id || '');
        if (!tid) continue;
        let candDate = '';
        if (raw.start_date) {
          const p = raw.start_date.split('-');
          if (p.length === 3) {
            candDate = p[0].length === 4 ? `${p[0]}-${p[1].padStart(2, '0')}-${p[2].padStart(2, '0')}` : `${p[2]}-${p[0].padStart(2, '0')}-${p[1].padStart(2, '0')}`;
          }
        } else if (raw.end_date) {
          const p = raw.end_date.split('-');
          if (p.length === 3) {
            candDate = p[0].length === 4 ? `${p[0]}-${p[1].padStart(2, '0')}-${p[2].padStart(2, '0')}` : `${p[2]}-${p[0].padStart(2, '0')}-${p[1].padStart(2, '0')}`;
          }
        }
        if (!candDate && raw.created_time_long) {
          candDate = formatDateYYYYMMDD(new Date(raw.created_time_long));
        }
        if (!candDate) candDate = targetDate;
        if (candDate >= weeklyStartStr && candDate <= targetDate && !weeklyCandidateMap.has(tid)) {
          weeklyCandidateMap.set(tid, {
            id: tid,
            zohoTaskId: tid,
            projectId: String(raw.project?.id_string || raw.project?.id || '0'),
            projectName: cleanText(raw.project?.name || 'General Project'),
            taskDate: candDate,
            createdTime: raw.created_time_long ? new Date(raw.created_time_long).toISOString() : undefined,
            name: cleanText(raw.name),
            description: cleanText(raw.description || raw.name),
          });
        }
      }
      const weeklyCandidates = Array.from(weeklyCandidateMap.values());

      let userDoneTasks = 0;
      let userDelayedTasks = 0;
      let userQATasks = 0;
      let userPlannedHours = 0;
      let userActualHours = 0;
      let userScoreSum = 0;
      let userCommentsCount = 0;
      let userTaskCount = 0;
      const userEmailTasks: TaskEmailItem[] = [];
      const userStrengths: string[] = [];
      const userImprovements: string[] = [];

      for (const raw of rawTasks) {
        // Resolve task date in YYYY-MM-DD
        let taskDateStr = '';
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
            const dYear = nameMatch[3] || String(new Date().getFullYear());
            taskDateStr = `${dYear}-${dMonth}-${dDay}`;
          }
        }

        if (!taskDateStr) {
          taskDateStr = targetDate;
        }

        const lastUpdatedDateStr = raw.last_updated_time_long
          ? formatDateYYYYMMDD(new Date(raw.last_updated_time_long))
          : raw.last_updated_time
          ? (() => {
              const p = String(raw.last_updated_time).split('-');
              return p.length === 3 ? `${p[2]}-${p[0].padStart(2, '0')}-${p[1].padStart(2, '0')}` : '';
            })()
          : '';

        // Skip refreshment and non-work break entries
        if (isRefreshmentTask(raw.name, raw.description)) {
          continue;
        }

        // Strictly evaluate tasks for the target date only
        const isTargetDay = taskDateStr === targetDate;
        if (!isTargetDay) {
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

        userPlannedHours += (plannedMins / 60);
        userActualHours += (actualMins / 60);

        const statusName = raw.status?.name || 'In Progress';
        const statusLower = statusName.toLowerCase();
        const isDone =
          statusLower.includes('completed') ||
          statusLower.includes('closed') ||
          raw.completed === true;
        const isDelayed =
          statusLower.includes('delay') ||
          statusLower.includes('overdue') ||
          statusLower.includes('hold');
        const isQAReview =
          statusLower.includes('qa') ||
          statusLower.includes('review') ||
          (raw.name && raw.name.toLowerCase().includes('qa'));

        if (isDone) userDoneTasks++;
        if (isDelayed) userDelayedTasks++;
        if (isQAReview) userQATasks++;

        const taskName = cleanText(raw.name);
        const projectName = cleanText(raw.project?.name || 'General Project');
        const projectId = String(raw.project?.id_string || raw.project?.id || '0');
        const taskId = String(raw.id_string || raw.id || '0');
        const zohoLink = raw.link?.web?.url || buildZohoTaskDeepLink(portalId, projectId, taskId);

        let taskDescription = cleanText(raw.description || raw.name);
        if (taskDescription.length < 50) {
          try {
            const details = await fetchZohoTaskDetails(token, portalId, projectId, taskId);
            if (details?.description) {
              taskDescription = cleanText(details.description);
            }
          } catch {
            // Keep existing description
          }
        }

        // Fetch all task comments (only if comments exist to respect Zoho 100 req/2min throttle)
        let apiComments: Array<{ author_name: string; content: string; added_time: string }> = [];
        if (raw.is_comment_added !== false) {
          try {
            await new Promise((r) => setTimeout(r, 80));
            apiComments = await fetchZohoTaskComments(token, portalId, projectId, taskId);
            userCommentsCount += apiComments.length;
          } catch (commErr) {
            console.warn(`[ZohoCron] Task comments fetch warning for ${taskId}:`, commErr);
          }
        }

        let dbTaskUuid: string | null = null;

        // Persist task and comments if not dryRun
        if (!dryRun) {
          try {
            const { data: upsertedTask } = await supabaseAdmin.from('zoho_tasks').upsert(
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
                // Note: planned_minutes and actual_minutes are GENERATED ALWAYS columns in Postgres and must NOT be in upsert
                task_date: taskDateStr,
                zoho_link: zohoLink,
                created_time: raw.created_time_long
                  ? new Date(raw.created_time_long).toISOString()
                  : new Date().toISOString(),
                last_modified_time: raw.last_updated_time_long
                  ? new Date(raw.last_updated_time_long).toISOString()
                  : new Date().toISOString(),
                synced_at: new Date().toISOString(),
              },
              { onConflict: 'zoho_task_id' }
            ).select('id').single();

            dbTaskUuid = upsertedTask?.id || null;

            for (const c of apiComments) {
              if (c.content) {
                const commentId = (c as any).id || `zc-${taskId}-${c.added_time || Date.now()}`;
                await supabaseAdmin.from('zoho_task_comments').upsert(
                  {
                    zoho_comment_id: String(commentId),
                    zoho_task_id: taskId,
                    author_name: c.author_name || 'Team Member',
                    comment_content: c.content,
                    comment_added_time: c.added_time || new Date().toISOString(),
                  },
                  { onConflict: 'zoho_comment_id' }
                );
              }
            }
          } catch (dbErr) {
            console.warn(`[ZohoCron] Task persistence warning for ${taskId}:`, dbErr);
          }
        }

        // GitHub PR verification avoided for now
        const prEvidence: PullRequestEvidence[] = [];
        const weeklyHistoricalTasks = buildWeeklyHistoricalTasks(
          {
            id: dbTaskUuid || taskId,
            zohoTaskId: taskId,
            projectId,
            projectName,
            taskDate: taskDateStr,
            createdTime: raw.created_time_long ? new Date(raw.created_time_long).toISOString() : undefined,
            name: taskName,
            description: taskDescription,
          },
          weeklyCandidates
        );

        // Run full evaluation engine
        const evalResult = await evaluateZohoTask(
          {
            taskName,
            taskDescription,
            projectName,
            plannedMinutes: plannedMins || 240,
            actualMinutes: actualMins,
            zohoStatus: statusName,
            isQAReview,
            comments: apiComments.map((c) => `${c.author_name}: ${c.content}`),
            userExperienceYears: yearsOfExp,
            seniorityLevel,
            aiSubscriptions,
            historicalTasks: weeklyHistoricalTasks,
            userEmail: email,
            userName: fullName,
            githubUsername: (profile as any)?.github_username || null,
            prEvidence,
          },
          { useAi: false }
        );

        userScoreSum += evalResult.overallScore;
        userTaskCount++;
        totalTasksEvaluated++;

        userEmailTasks.push({
          taskName,
          projectName,
          plannedHours,
          actualHours,
          status: statusName,
          timeAssessmentLabel: evalResult.timeAssessmentLabel,
          score: Math.round(evalResult.overallScore * 10),
          timeScore: Math.round(evalResult.timeScore * 10),
          workMatchScore: Math.round((evalResult.workMatchScore || evalResult.commentQualityScore || 0) * 10),
          feedback: evalResult.summaryFeedback,
          whereLacked: evalResult.whereLacked,
          whereToImprove: evalResult.whereToImprove,
          improvementItems: evalResult.improvementItems,
          prEvidence: evalResult.prEvidence || prEvidence,
        });

        if (Array.isArray(evalResult.strengths)) {
          userStrengths.push(...evalResult.strengths);
        }
        if (Array.isArray(evalResult.improvements)) {
          userImprovements.push(...evalResult.improvements);
        }

        // Persist task evaluation record if not dryRun and task ID exists
        if (!dryRun && dbTaskUuid) {
          try {
            await supabaseAdmin.from('zoho_task_evaluations').insert({
              task_id: dbTaskUuid,
              user_id: authUser.id,
              evaluation_date: targetDate,
              overall_score: Math.round(evalResult.overallScore * 10),
              time_score: Math.round(evalResult.timeScore * 10),
              comment_quality_score: Math.round(evalResult.commentQualityScore * 10),
              complexity_score: Math.round(evalResult.complexityScore * 10),
              repetition_score: Math.round(evalResult.repetitionScore * 10),
              time_variance_minutes: evalResult.timeVarianceMinutes,
              time_assessment_label: evalResult.timeAssessmentLabel,
              is_repetitive: evalResult.isRepetitive,
              repetition_similarity_pct: evalResult.repetitionSimilarityPct,
              matched_repetitive_task_id: evalResult.matchedTaskId,
              summary_feedback: evalResult.summaryFeedback,
              strengths: evalResult.strengths,
              improvements: evalResult.improvements,
              ai_model_used: evalResult.aiModelUsed,
            });
            totalEvaluationsCreated++;
          } catch (evalErr) {
            console.warn(`[ZohoCron] Task evaluation persistence error for ${taskId}:`, evalErr);
          }
        }
      }

      totalCommentsIngested += userCommentsCount;

      const dailyScore = userTaskCount > 0 ? Math.round((userScoreSum / userTaskCount) * 10) : 0;
      const formattedPlannedHours = Math.round(userPlannedHours * 100) / 100;
      const formattedActualHours = Math.round(userActualHours * 100) / 100;
      const dailySummary = `Completed ${userDoneTasks}/${userTaskCount} task(s) on ${targetDate}. Logged ${formattedActualHours}h vs ${formattedPlannedHours}h planned. Average score: ${dailyScore / 10}/10.`;

      // Persist daily evaluation aggregation
      if (!dryRun && userTaskCount > 0) {
        try {
          await supabaseAdmin.from('zoho_daily_evaluations').upsert(
            {
              user_id: authUser.id,
              evaluation_date: targetDate,
              total_tasks: userTaskCount,
              done_tasks: userDoneTasks,
              qa_review_tasks: userQATasks,
              delayed_tasks: userDelayedTasks,
              total_planned_hours: formattedPlannedHours,
              total_actual_hours: formattedActualHours,
              daily_score: dailyScore,
              daily_summary: dailySummary,
            },
            { onConflict: 'user_id,evaluation_date' }
          );
        } catch (dayErr) {
          console.warn(`[ZohoCron] zoho_daily_evaluations upsert warning for ${email}:`, dayErr);
        }
      }

      // Dispatch daily evaluation email to user and senior CC emails (if enabled)
      let emailDelivered = false;
      if (userTaskCount > 0 && dailyEmailEnabled) {
        try {
          const emailPayload: DailyEvaluationEmailPayload = {
            userName: fullName,
            userEmail: email,
            userRole: (profile?.current_role as string) || (profile?.role as string) || 'Developer',
            date: targetDate,
            dailyScore,
            totalPlannedHours: formattedPlannedHours,
            totalActualHours: formattedActualHours,
            taskCount: userTaskCount,
            doneTasks: userDoneTasks,
            delayedTasks: userDelayedTasks,
            qaTasks: userQATasks,
            dailySummary,
            strengths: Array.from(new Set(userStrengths)).slice(0, 4),
            improvements: Array.from(new Set(userImprovements)).slice(0, 4),
            tasks: userEmailTasks,
            portalUrl: process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
          };

          const ccEmails = options?.skipSeniorCC ? [] : seniorEmails;
          const emailResult = await sendDailyEvaluationEmail({
            to: email,
            cc: ccEmails,
            payload: emailPayload,
            dryRun,
          });

          if (emailResult.success) {
            totalEmailsSent++;
            emailDelivered = true;
          } else {
            totalEmailsFailed++;
          }
        } catch (emailErr) {
          totalEmailsFailed++;
          console.warn(`[ZohoCron] Daily evaluation email dispatch failed for ${email}:`, emailErr);
        }
      } else if (userTaskCount > 0 && !dailyEmailEnabled) {
        console.log(`[ZohoCron] Daily evaluation email is disabled for ${email}. Skipping dispatch.`);
      }

      if (userTaskCount > 0) {
        const rowData: DailyDigestUserRow = {
          userId: authUser.id,
          userName: fullName,
          userEmail: email,
          role: profile?.role || 'user',
          seniorityLevel,
          totalTasks: userTaskCount,
          doneTasks: userDoneTasks,
          delayedTasks: userDelayedTasks,
          qaTasks: userQATasks,
          totalPlannedHours: Math.round(userPlannedHours * 100) / 100,
          totalActualHours: Math.round(userActualHours * 100) / 100,
          dailyScore,
          reason: dailySummary || 'Daily evaluation completed.',
          importantNotes: Array.from(new Set(userImprovements)).slice(0, 3),
          taskStatuses: userEmailTasks.map((t) => t.status || 'In Progress'),
        };
        rowData.summaryPointers = buildEvaluationSummaryPointers(rowData);
        digestUserRows.push(rowData);
      }

      details.push({
        userEmail: email,
        userName: fullName,
        taskCount: userTaskCount,
        commentCount: userCommentsCount,
        dailyScore,
        totalPlannedHours: Math.round(userPlannedHours * 100) / 100,
        totalActualHours: Math.round(userActualHours * 100) / 100,
        seniorEmails,
        emailDelivered,
      });
    }

    // Dispatch consolidated Daily Digest Email to Admins & Managers
    let digestDelivered = false;
    let digestRecipientsCount = 0;

    const shouldSendDigest = !options?.skipDigest && !targetEmailNormalized;
    if (digestUserRows.length > 0 && shouldSendDigest) {
      try {
        const adminEmails = await getDigestRecipientEmails();

        if (adminEmails.length > 0) {
          const teamAvgScore =
            digestUserRows.reduce((acc, u) => acc + u.dailyScore, 0) / digestUserRows.length;
          const totalPlanned = digestUserRows.reduce((acc, u) => acc + u.totalPlannedHours, 0);
          const totalActual = digestUserRows.reduce((acc, u) => acc + u.totalActualHours, 0);
          const totalTasks = digestUserRows.reduce((acc, u) => acc + u.totalTasks, 0);
          const totalDone = digestUserRows.reduce((acc, u) => acc + u.doneTasks, 0);
          const totalDelayed = digestUserRows.reduce((acc, u) => acc + u.delayedTasks, 0);

          const digestPayload: DailyDigestEmailPayload = {
            date: targetDate,
            teamAvgScore: Math.round(teamAvgScore * 10) / 10,
            totalUsersEvaluated: digestUserRows.length,
            totalTasks,
            totalDoneTasks: totalDone,
            totalDelayedTasks: totalDelayed,
            totalPlannedHours: Math.round(totalPlanned * 100) / 100,
            totalActualHours: Math.round(totalActual * 100) / 100,
            users: digestUserRows,
            portalUrl: process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
          };

          const digestResult = await sendDailyDigestEmail({
            to: adminEmails,
            payload: digestPayload,
            dryRun,
          });

          if (digestResult.success) {
            digestDelivered = true;
            digestRecipientsCount = digestResult.recipientCount;
          }
        }
      } catch (dErr) {
        console.warn('[ZohoCron] Daily digest dispatch to admins failed:', dErr);
      }
    }

    // Phase 2: Ingest queued tasks planned for tomorrow (if not skipped for morning 8:45 AM cron)
    if (!options?.skipNextDaySync) {
      try {
        const [y, m, d] = targetDate.split('-').map(Number);
        const currentDateObj = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
        const dayOfWeek = currentDateObj.getUTCDay(); // 1: Mon, ..., 4: Thu, 5: Fri

        if (dayOfWeek >= 1 && dayOfWeek <= 4) {
          const nextDayObj = new Date(currentDateObj.getTime() + 86400000);
          const ny = nextDayObj.getUTCFullYear();
          const nm = String(nextDayObj.getUTCMonth() + 1).padStart(2, '0');
          const nd = String(nextDayObj.getUTCDate()).padStart(2, '0');
          const tomorrowDateStr = `${ny}-${nm}-${nd}`;

          console.log(`[ZohoCron] Ingesting next-day planned tasks for ${tomorrowDateStr}...`);
          await syncQueuedPlannedTasks(tomorrowDateStr, { dryRun });
        } else if (dayOfWeek === 5) {
          console.log('[ZohoCron] Friday night: Next-day tasks remain queued for the Monday 9:00 AM cron.');
        }
      } catch (syncErr) {
        console.warn('[ZohoCron] Next-day planned tasks sync encountered warning:', syncErr);
      }
    }

    return {
      success: true,
      date: targetDate,
      dryRun,
      usersEvaluated: details.length,
      tasksEvaluated: totalTasksEvaluated,
      commentsIngested: totalCommentsIngested,
      evaluationsCreated: totalEvaluationsCreated,
      emailsSent: totalEmailsSent,
      emailsFailed: totalEmailsFailed,
      durationMs: Date.now() - startTime,
      details,
      digestDelivered,
      digestRecipientsCount,
    };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    console.error('[ZohoCron] Error executing daily evaluation cron:', err);
    return {
      success: false,
      date: targetDate,
      dryRun,
      usersEvaluated: details.length,
      tasksEvaluated: totalTasksEvaluated,
      commentsIngested: totalCommentsIngested,
      evaluationsCreated: totalEvaluationsCreated,
      emailsSent: totalEmailsSent,
      emailsFailed: totalEmailsFailed,
      durationMs: Date.now() - startTime,
      error: errorMsg,
      details,
    };
  }
}

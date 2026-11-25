import { NextResponse } from 'next/server';
import { supabaseAdmin, requireAdminUser } from '@/lib/supabase/admin';
import {
  resolveDateFilterRange,
  getMockZohoData,
  ZohoUserSummary,
  ZohoTaskItem,
  formatUserName,
  buildSampleUserSummary,
  isRefreshmentTask,
} from '@/lib/zoho/service';
import { getLiveZohoSummariesWithFilter } from '@/lib/zoho/sync';
import { parseDurationToMinutes, parseZohoTimesheetHours } from '@/lib/zoho/client';
import {
  generateDynamicPerformanceSummary,
  evaluateWorkAndCommentMatch,
  calculateTimeAdherence,
  computeCompositeTaskScore,
  calculateItemizedDeductions,
  resolveTaskRepetitionEvaluation,
  type WeeklyRepetitionCandidate,
} from '@/lib/zoho/heuristics';
import { getZohoEvaluationRules } from '@/lib/zoho/rules-store';

export async function GET(request: Request) {
  try {
    const adminCheck = await requireAdminUser();
    const isDev = process.env.NODE_ENV === 'development';
    if (!adminCheck && !isDev) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const filterType = (searchParams.get('type') || 'week') as 'week' | 'month' | 'range';
    const weekOffset = parseInt(searchParams.get('weekOffset') || '0', 10);
    const monthOffset = parseInt(searchParams.get('monthOffset') || '0', 10);
    const startDate = searchParams.get('startDate') || undefined;
    const endDate = searchParams.get('endDate') || undefined;
    const searchQuery = (searchParams.get('search') || '').toLowerCase().trim();

    const dateRange = resolveDateFilterRange({
      type: filterType,
      weekOffset,
      monthOffset,
      startDate,
      endDate,
    });

    let userSummaries: ZohoUserSummary[] = [];
    let isLive = true;
    let lastSyncedAt = new Date().toISOString();
    const todayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    const forceSync = searchParams.get('refresh') === 'true' || searchParams.get('sync') === 'true';

    if (forceSync) {
      try {
        const liveResult = await getLiveZohoSummariesWithFilter(
          {
            type: filterType,
            weekOffset,
            monthOffset,
            startDate,
            endDate,
          },
          true
        );
        if (liveResult && liveResult.users && liveResult.users.length > 0) {
          userSummaries = liveResult.users;
          isLive = liveResult.isLive;
          lastSyncedAt = liveResult.lastSyncedAt;
        }
      } catch (liveErr) {
        console.warn('[Admin Zoho Users API] Live Zoho fetch fallback:', liveErr);
      }
    }

    // Fallback: If live data not available or running in mock/test environment without Zoho access
    if (userSummaries.length === 0) {
      // 1. Fetch authenticated login users from Supabase Auth
      let authUsers: any[] = [];
      try {
        const { data: authData, error: authError } = await supabaseAdmin.auth.admin.listUsers();
        if (!authError && authData?.users) {
          // Requirement: "in zoho tab we have to list all the login users only"
          authUsers = authData.users.filter((u) => u.last_sign_in_at != null);
        }
      } catch (authErr) {
        console.warn('[Admin Zoho Users API] Could not list auth users:', authErr);
      }

      // 2. Fetch all user profiles from database
      let profiles: any[] = [];
      try {
        const { data: profileData, error: profileErr } = await supabaseAdmin
          .from('user_profiles')
          .select('*');
        if (!profileErr && profileData) {
          profiles = profileData;
        }
      } catch (profErr) {
        console.warn('[Admin Zoho Users API] Could not fetch user_profiles:', profErr);
      }

      // 2b. Fetch user mappings from zoho_user_mappings
      let userMappings: any[] = [];
      try {
        const { data: mappingData, error: mapErr } = await supabaseAdmin
          .from('zoho_user_mappings')
          .select('*');
        if (!mapErr && mappingData) {
          userMappings = mappingData;
        }
      } catch (mErr) {
        console.warn('[Admin Zoho Users API] Could not fetch zoho_user_mappings:', mErr);
      }

      // 3. Fetch all tasks from zoho_tasks table in Supabase
      let dbTasks: any[] = [];
      try {
        let from = 0;
        const pageSize = 1000;
        let hasMore = true;
        while (hasMore) {
          const { data: batch, error: taskErr } = await supabaseAdmin
            .from('zoho_tasks')
            .select(`
              *,
              zoho_task_comments (*),
              zoho_task_evaluations (*)
            `)
            .order('task_date', { ascending: false })
            .range(from, from + pageSize - 1);
          if (taskErr) {
            console.warn('[Admin Zoho Users API] Could not fetch zoho_tasks batch:', taskErr);
            break;
          }
          if (batch && batch.length > 0) {
            dbTasks.push(...batch);
            if (batch.length < pageSize) {
              hasMore = false;
            } else {
              from += pageSize;
            }
          } else {
            hasMore = false;
          }
        }
      } catch (taskErr) {
        console.warn('[Admin Zoho Users API] Could not fetch zoho_tasks:', taskErr);
      }

      // 3b. Fetch all daily evaluations from zoho_daily_evaluations table in Supabase (single source of truth)
      let dbDailyEvals: any[] = [];
      try {
        const { data: dData, error: dErr } = await supabaseAdmin
          .from('zoho_daily_evaluations')
          .select('*');
        if (!dErr && dData) {
          dbDailyEvals = dData;
        }
      } catch (dErr) {
        console.warn('[Admin Zoho Users API] Could not fetch zoho_daily_evaluations:', dErr);
      }

      const activeRules = await getZohoEvaluationRules();

      // 4. Build ZohoUserSummary for each login user (excluding admins)
      const nonAdminAuthUsers = authUsers.filter((authUser) => {
        const email = (authUser.email || '').toLowerCase().trim();
        const profile = profiles.find((p) => p.user_id === authUser.id || (p.email && p.email.toLowerCase().trim() === email));
        return profile?.role !== 'admin';
      });

      if (nonAdminAuthUsers.length > 0) {
        userSummaries = nonAdminAuthUsers.map((authUser) => {
          const email = (authUser.email || '').toLowerCase().trim();
          const profile = profiles.find((p) => p.user_id === authUser.id || (p.email && p.email.toLowerCase().trim() === email));
          const mapping = userMappings.find((m) => m.user_id === authUser.id || (m.zoho_user_email && m.zoho_user_email.toLowerCase().trim() === email));
          const meta = (authUser.user_metadata as Record<string, unknown> | undefined) || {};
          const fullName = formatUserName(
            authUser.email || '',
            (meta.full_name as string) || (meta.name as string) || (profile?.name as string)
          );
          const role = (profile?.current_role as string) || 'Developer';
          const metaYears = typeof meta.years_of_experience === 'number'
            ? meta.years_of_experience
            : (meta.years_of_experience !== undefined && meta.years_of_experience !== null && meta.years_of_experience !== ''
                ? Number.parseFloat(String(meta.years_of_experience))
                : null);
          const yearsOfExp = (metaYears !== null && !Number.isNaN(metaYears) && metaYears >= 0)
            ? metaYears
            : (profile?.years_of_experience != null ? Number(profile.years_of_experience) : 2);
          const seniorityLevel = yearsOfExp >= 5 ? 'Senior' : yearsOfExp >= 2 ? 'Mid' : 'Junior';

          // Robust AI Subscriptions extraction from profile, user_metadata, and mapping
          const profileSubs = Array.isArray(profile?.ai_subscriptions) && profile.ai_subscriptions.length > 0
            ? profile.ai_subscriptions
            : null;
          const metaSubs = Array.isArray(meta?.ai_subscriptions) && meta.ai_subscriptions.length > 0
            ? (meta.ai_subscriptions as string[])
            : null;
          const mappingSubs = Array.isArray(mapping?.ai_subscriptions) && mapping.ai_subscriptions.length > 0
            ? (mapping.ai_subscriptions as string[])
            : null;

          const aiSubscriptions: string[] = profileSubs || metaSubs || mappingSubs || [];

          const metaSenior = meta.senior_emails as string[] | undefined;
          const seniorEmails = (profile?.senior_emails as string[]) || (Array.isArray(metaSenior) ? metaSenior : []);
          const metaDailyEmail = meta.daily_email_enabled as boolean | undefined;
          const dailyEmailEnabled =
            profile?.daily_email_enabled !== undefined
              ? Boolean(profile.daily_email_enabled)
              : metaDailyEmail !== undefined
              ? Boolean(metaDailyEmail)
              : true;

          const mappedZohoEmail = (mapping?.zoho_user_email || '').toLowerCase().trim();
          const userDbTasks = dbTasks.filter((t) => {
            const taskEmail = (t.user_email || '').toLowerCase().trim();
            const isUser = (t.user_id && t.user_id === authUser.id) ||
                   (taskEmail && (taskEmail === email || taskEmail === mappedZohoEmail));
            if (!isUser) return false;
            if (isRefreshmentTask(t.task_name, t.task_description)) return false;
            return true;
          });

          const weeklyCandidates: WeeklyRepetitionCandidate[] = userDbTasks.map((row: any) => ({
            id: String(row.id),
            zohoTaskId: row.zoho_task_id,
            projectId: row.zoho_project_id,
            projectName: row.project_name,
            taskDate: row.task_date,
            createdTime: row.created_time,
            syncStatus: row.sync_status,
            name: row.task_name || '',
            description: row.task_description,
          }));

          // Helper to build a unified ZohoTaskItem with authoritative strict evaluation
          const buildTaskItemWithEvaluation = (t: any): ZohoTaskItem => {
            const plannedMins = (() => {
              const fromTimesheet = parseZohoTimesheetHours(t.planned_hours);
              if (fromTimesheet > 0) return fromTimesheet;
              if (t.planned_minutes != null && Number(t.planned_minutes) > 0) {
                return Number(t.planned_minutes);
              }
              return 240;
            })();

            const actualMins = (() => {
              const fromTimesheet = parseZohoTimesheetHours(t.actual_hours);
              if (fromTimesheet > 0) {
                if (t.actual_minutes != null) {
                  const pgRound = Math.round((Number(t.actual_hours) || 0) * 60);
                  if (Number(t.actual_minutes) === pgRound) {
                    return fromTimesheet;
                  }
                  return Number(t.actual_minutes);
                }
                return fromTimesheet;
              }
              if (t.actual_minutes != null && Number(t.actual_minutes) > 0) {
                return Number(t.actual_minutes);
              }
              return 0;
            })();
            const dynamicTimeAdh = calculateTimeAdherence(plannedMins, actualMins, activeRules);

            const taskCommentsList = (t.zoho_task_comments || []).map((c: any) => c.comment_content || c.content || '');
            const hasComments = taskCommentsList.length > 0;
            const workMatchResult = evaluateWorkAndCommentMatch(t.task_description, taskCommentsList, {
              userExperienceYears: yearsOfExp,
              seniorityLevel,
              aiSubscriptions,
              plannedMinutes: plannedMins,
              actualMinutes: actualMins,
              taskName: t.task_name,
              rules: activeRules,
            });

            const workMatchScore = workMatchResult.workMatchScore;
            const timeScore = dynamicTimeAdh.timeScore;
            const timeAssessmentLabel = dynamicTimeAdh.assessmentLabel;
            const variance = dynamicTimeAdh.timeVarianceMinutes;
            const raw = t.zoho_task_evaluations?.[0];
            const isHistoricalLocked = Boolean(
              raw &&
              typeof raw.overall_score === 'number' &&
              t.task_date &&
              t.task_date < todayStr
            );

            const storedOverallScore = raw?.overall_score != null
              ? (raw.overall_score > 10 ? raw.overall_score / 10 : raw.overall_score)
              : null;
            const complexityScore = raw?.complexity_score != null
              ? (raw.complexity_score > 10 ? raw.complexity_score / 10 : raw.complexity_score)
              : 8.0;
            const repEval = resolveTaskRepetitionEvaluation({
              currentTask: {
                id: String(t.id),
                zohoTaskId: t.zoho_task_id,
                projectId: t.zoho_project_id,
                projectName: t.project_name,
                taskDate: t.task_date,
                createdTime: t.created_time,
                syncStatus: t.sync_status,
                name: t.task_name || '',
                description: t.task_description,
              },
              weeklyCandidates,
              storedRepetitionScore: raw?.repetition_score,
              storedIsRepetitive: raw?.is_repetitive,
              storedSimilarityPct: raw?.repetition_similarity_pct,
              storedMatchedTaskId: raw?.matched_repetitive_task_id,
            });
            const repetitionScore = repEval.repetitionScore;
            
            const rawTimeNorm = raw?.time_score != null
              ? (raw.time_score > 10 ? raw.time_score / 10 : raw.time_score)
              : null;
            // Honor fresh deterministic buffer evaluation when an older DB row holds a stale penalty
            const hasStaleBufferedPenalty = rawTimeNorm !== null && timeScore === 10 && rawTimeNorm < 10;
            const effectiveTimeScore = hasStaleBufferedPenalty
              ? 10
              : (rawTimeNorm ?? timeScore);
            const effectiveWorkScore = raw?.comment_quality_score != null
              ? (raw.comment_quality_score > 10 ? raw.comment_quality_score / 10 : raw.comment_quality_score)
              : workMatchScore;
            const effectiveVariance = hasStaleBufferedPenalty
              ? variance
              : (raw?.time_variance_minutes != null ? raw.time_variance_minutes : variance);
            const effectiveTimeLabel = hasStaleBufferedPenalty
              ? timeAssessmentLabel
              : (raw?.time_assessment_label || timeAssessmentLabel);
            let adjustedStoredOverall = storedOverallScore;
            if (adjustedStoredOverall !== null) {
              if (hasStaleBufferedPenalty && rawTimeNorm !== null) {
                adjustedStoredOverall += (10 - rawTimeNorm) * activeRules.timeAdherenceWeight;
              }
              if (repEval.hasNewWeeklyRepetition) {
                adjustedStoredOverall -= Math.max(0, repEval.storedRepNorm - repEval.repetitionScore) * activeRules.repetitionWeight;
              }
              adjustedStoredOverall = Math.max(0, Math.min(10.0, Number(adjustedStoredOverall.toFixed(1))));
            }

            // Prioritize authoritative stored score from database if already evaluated
            const overallScore = adjustedStoredOverall !== null
              ? adjustedStoredOverall
              : computeCompositeTaskScore({
                  timeScore: effectiveTimeScore,
                  commentQualityScore: effectiveWorkScore,
                  complexityScore,
                  repetitionScore,
                  isQAReview: Boolean(t.is_qa_review || (t.zoho_status || '').toLowerCase().includes('qa') || (t.zoho_status || '').toLowerCase().includes('review')),
                  isBriefDescription: workMatchResult.isBriefDescription,
                  rules: activeRules,
                });

            const dyn = generateDynamicPerformanceSummary({
              taskDescription: t.task_description || '',
              comments: taskCommentsList,
              timeAssessmentLabel: effectiveTimeLabel,
              workMatchScore: effectiveWorkScore,
              seniorityLevel,
              userExperienceYears: yearsOfExp,
              aiSubscriptions,
              isQAReview: t.is_qa_review,
              complexityScore,
              repetitionScore,
              plannedMinutes: plannedMins,
              actualMinutes: actualMins,
              timeScore: effectiveTimeScore,
              rules: activeRules,
            });

            const performanceSummary = isHistoricalLocked && raw?.summary_feedback
              ? raw.summary_feedback
              : dyn.performanceSummary;

            const isStalePraise = raw?.summary_feedback && (
              effectiveWorkScore < 7.0 ||
              (workMatchResult.hasPendingScope && !workMatchResult.hasDocumentedBlockers) ||
              workMatchResult.isChecklistComment ||
              workMatchResult.alignmentLabel === 'OFF_TOPIC' ||
              workMatchResult.alignmentLabel === 'PARTIAL_DELIVERY' ||
              workMatchResult.alignmentLabel === 'VERBATIM_COPY_PASTE'
            );

            const { deductions } = calculateItemizedDeductions({
              timeScore: effectiveTimeScore,
              timeAssessmentLabel: effectiveTimeLabel,
              timeVarianceMinutes: effectiveVariance,
              workMatchScore: effectiveWorkScore,
              isMissingDescription: workMatchResult.isMissingDescription,
              isBriefDescription: workMatchResult.isBriefDescription,
              descriptionDeduction: workMatchResult.descriptionDeduction,
              isVerbatimMirror: workMatchResult.isVerbatimMirror,
              isChecklistComment: workMatchResult.isChecklistComment,
              hasPendingScope: workMatchResult.hasPendingScope,
              isPartialDelivery: workMatchResult.isPartialDelivery,
              isRepetitive: repEval.isRepetitive,
              repetitionSimilarityPct: repEval.repetitionSimilarityPct,
            });

            const evalItem = {
              overallScore: Math.min(10.0, overallScore),
              timeScore: effectiveTimeScore,
              workMatchScore: effectiveWorkScore,
              commentQualityScore: effectiveWorkScore,
              complexityScore,
              repetitionScore,
              timeVarianceMinutes: effectiveVariance,
              timeAssessmentLabel: effectiveTimeLabel,
              isRepetitive: repEval.isRepetitive,
              repetitionSimilarityPct: repEval.repetitionSimilarityPct,
              matchedTaskId: repEval.matchedTaskId,
              matchedTaskName: repEval.matchedTaskName,
              workMatchFeedback: raw?.work_match_feedback || workMatchResult.explanation,
              summaryFeedback: performanceSummary,
              whereLacked: raw?.where_lacked || dyn.whereLacked,
              whereToImprove: raw?.where_to_improve || dyn.whereToImprove,
              improvementItems: raw?.improvements?.length ? raw.improvements : dyn.improvementItems,
              deductions,
              strengths: raw?.strengths?.length
                ? raw.strengths
                : [
                    effectiveWorkScore >= 8.5 ? 'Progress comments justify the task implementation scope.' : 'Task actively tracked in Zoho Projects.',
                    effectiveTimeScore === 10 ? 'Maintained disciplined delivery within permitted time tolerance buffer.' : 'Work logged and reviewed.',
                  ],
              improvements: raw?.improvements?.length ? raw.improvements : dyn.improvementItems,
              aiModelUsed: raw?.ai_model_used || 'engineering-rule-engine',
              isHistoricalLocked,
              scoringWeights: {
                workMatchWeight: activeRules.workMatchWeight,
                timeAdherenceWeight: activeRules.timeAdherenceWeight,
                complexityWeight: activeRules.complexityWeight,
                repetitionWeight: activeRules.repetitionWeight,
                overtimeGraceMinutes: activeRules.overtimeGraceMinutes,
                earlyCompletionBufferMinutes: activeRules.earlyCompletionBufferMinutes,
                nonQAReviewDeduction: activeRules.nonQAReviewDeduction,
              },
            };

            return {
              id: t.id,
              zohoTaskId: t.zoho_task_id,
              projectId: t.zoho_project_id,
              projectName: t.project_name,
              taskName: t.task_name,
              taskDescription: t.task_description,
              zohoStatus: t.zoho_status,
              isQAReview: t.is_qa_review,
              plannedHours: Number(t.planned_hours) || 0,
              actualHours: Number(t.actual_hours) || 0,
              plannedMinutes: plannedMins,
              actualMinutes: actualMins,
              taskDate: t.task_date,
              zohoLink: t.zoho_link,
              comments: (t.zoho_task_comments || []).map((c: any) => ({
                author: c.author_name || 'Team Member',
                content: c.comment_content,
                time: c.comment_added_time || t.task_date,
              })),
              evaluation: evalItem,
            };
          };

          // 1. All tasks from beginning of history up to today (true cumulative Till-Date)
          const upToDateDbTasks = userDbTasks;
          const mappedUpToDateTasks = upToDateDbTasks.map(buildTaskItemWithEvaluation);

          let tillDateDone = 0;
          let tillDateQAReview = 0;
          let tillDatePending = 0;
          let tillDateDelayed = 0;
          let tillDateTotalHours = 0;
          let tillDateScoreSum = 0;

          const upToDateDaysMap = new Map<string, ZohoTaskItem[]>();
          for (const item of mappedUpToDateTasks) {
            const date = item.taskDate;
            if (!upToDateDaysMap.has(date)) upToDateDaysMap.set(date, []);
            upToDateDaysMap.get(date)!.push(item);

            tillDateTotalHours += (item.actualMinutes != null ? item.actualMinutes / 60 : parseZohoTimesheetHours(item.actualHours) / 60);
            tillDateScoreSum += item.evaluation?.overallScore || 0;
            if (item.evaluation?.timeAssessmentLabel === 'OVERDUE') tillDateDelayed++;

            const st = (item.zohoStatus || '').toLowerCase();
            const isClosed = st.includes('closed') || st.includes('completed') || (st.includes('done') && !st.includes('qa'));
            const isQA = Boolean(item.isQAReview || st.includes('qa') || st.includes('review'));

            if (isClosed) {
              tillDateDone++;
            } else if (isQA) {
              tillDateQAReview++;
            } else {
              tillDatePending++;
            }
          }

          const allDailyEvaluationsUpToDate = Array.from(upToDateDaysMap.entries()).map(([date, tList]) => {
            const storedDaily = dbDailyEvals.find((d) => d.user_id === authUser.id && d.evaluation_date === date);
            const dayScoreSum = tList.reduce((sum, it) => sum + (it.evaluation?.overallScore || 0), 0);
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

          // 2. Active tasks strictly within date range (e.g. current week or selected month)
          const activeTasks = mappedUpToDateTasks.filter((t) => t.taskDate >= dateRange.start && t.taskDate <= dateRange.end);

          let activeDone = 0;
          let activeQAReview = 0;
          let activePending = 0;
          let activeDelayed = 0;
          let activeTotalHours = 0;
          let activeScoreSum = 0;

          const activeDaysMap = new Map<string, ZohoTaskItem[]>();
          for (const item of activeTasks) {
            const date = item.taskDate;
            if (!activeDaysMap.has(date)) activeDaysMap.set(date, []);
            activeDaysMap.get(date)!.push(item);

            activeTotalHours += (item.actualMinutes != null ? item.actualMinutes / 60 : parseZohoTimesheetHours(item.actualHours) / 60);
            activeScoreSum += item.evaluation?.overallScore || 0;
            if (item.evaluation?.timeAssessmentLabel === 'OVERDUE') activeDelayed++;

            const st = (item.zohoStatus || '').toLowerCase();
            const isClosed = st.includes('closed') || st.includes('completed') || (st.includes('done') && !st.includes('qa'));
            const isQA = Boolean(item.isQAReview || st.includes('qa') || st.includes('review'));

            if (isClosed) {
              activeDone++;
            } else if (isQA) {
              activeQAReview++;
            } else {
              activePending++;
            }
          }

          const dailyEvaluations = Array.from(activeDaysMap.entries()).map(([date, tList]) => {
            const storedDaily = dbDailyEvals.find((d) => d.user_id === authUser.id && d.evaluation_date === date);
            const dayScoreSum = tList.reduce((sum, it) => sum + (it.evaluation?.overallScore || 0), 0);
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

          const filterSummary = {
            doneTasks: activeDone,
            qaReviewTasks: activeQAReview,
            pendingTasks: activePending,
            delayedTasks: activeDelayed,
            weeklyAvgScore: activeTasks.length > 0 ? Math.min(100, Math.round((activeScoreSum / activeTasks.length) * 10)) : 0,
            totalHoursLogged: Math.round(activeTotalHours * 10) / 10,
          };

          const tillDateSummary = {
            doneTasks: tillDateDone,
            qaReviewTasks: tillDateQAReview,
            pendingTasks: tillDatePending,
            delayedTasks: tillDateDelayed,
            weeklyAvgScore: mappedUpToDateTasks.length > 0 ? Math.min(100, Math.round((tillDateScoreSum / mappedUpToDateTasks.length) * 10)) : 88,
            totalHoursLogged: Math.round(tillDateTotalHours * 10) / 10,
          };

          const onboardedDate = (profile?.created_at as string) || (authUser.created_at as string) || null;

          return {
            userId: authUser.id,
            email: authUser.email || '',
            name: fullName,
            role,
            yearsOfExperience: yearsOfExp,
            seniorityLevel,
            onboardedDate,
            aiSubscriptions,
            seniorEmails,
            dailyEmailEnabled,
            filterSummary,
            tillDateSummary,
            dailyEvaluations,
            allDailyEvaluationsUpToDate,
          };
        });
      } else {
        userSummaries = getMockZohoData();
      }
    }

    // Append test dataset users for evaluation testing without modifying existing Zoho fetching logic
    // Enabled in development, preview, or when includeTestCases=true (disabled during automated vitest runs)
    if (searchParams.get('includeTestCases') === 'true') {
      try {
        const { getTestDatasetUsers } = await import('@/lib/mock/zoho-test-dataset');
        const testUsers = getTestDatasetUsers(dateRange);
        if (testUsers && testUsers.length > 0) {
          userSummaries = [...userSummaries, ...testUsers];
        }
      } catch {
        // Ignored if test dataset file is removed
      }
    }

    userSummaries.sort((a, b) => a.email.localeCompare(b.email));

    // Filter by search query if provided
    const filteredUsers = searchQuery
      ? userSummaries.filter((u) =>
          u.name.toLowerCase().includes(searchQuery) ||
          u.email.toLowerCase().includes(searchQuery) ||
          u.role.toLowerCase().includes(searchQuery)
        )
      : userSummaries;

    return NextResponse.json({
      filter: {
        type: filterType,
        weekOffset,
        monthOffset,
        range: dateRange,
      },
      users: filteredUsers,
      lastSyncedAt,
      isLive,
    });
  } catch (error: any) {
    console.error('API Error in GET /api/admin/zoho/users:', error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}

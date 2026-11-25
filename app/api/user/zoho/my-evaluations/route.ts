import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import {
  resolveDateFilterRange,
  getMockZohoData,
  buildSampleUserSummary,
  formatUserName,
  ZohoUserSummary,
  ZohoTaskItem,
  isRefreshmentTask,
} from '@/lib/zoho/service';
import { getLiveZohoSummariesWithFilter } from '@/lib/zoho/sync';
import { parseZohoTimesheetHours } from '@/lib/zoho/client';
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
    let user: any = null;
    try {
      const supabase = await createClient();
      const {
        data: { user: authUser },
      } = await supabase.auth.getUser();
      user = authUser;
    } catch {
      // In standalone tests or background jobs where cookies() is not available
    }

    const { searchParams } = new URL(request.url);
    const filterType = (searchParams.get('type') || 'week') as 'week' | 'month' | 'range';
    const weekOffset = parseInt(searchParams.get('weekOffset') || '0', 10);
    const monthOffset = parseInt(searchParams.get('monthOffset') || '0', 10);
    const startDate = searchParams.get('startDate') || undefined;
    const endDate = searchParams.get('endDate') || undefined;
    const forceSync = searchParams.get('refresh') === 'true' || searchParams.get('sync') === 'true';

    const dateRange = resolveDateFilterRange({
      type: filterType,
      weekOffset,
      monthOffset,
      startDate,
      endDate,
    });

    const todayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

    let myData: ZohoUserSummary | undefined;

    const userEmail = user?.email?.toLowerCase().trim() || searchParams.get('email')?.toLowerCase().trim() || undefined;
    let targetUserId = user?.id || searchParams.get('userId') || undefined;

    // 1. If explicit sync is requested, attempt live Zoho sync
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
          if (userEmail) {
            myData = liveResult.users.find(
              (u) =>
                (u.email && u.email.toLowerCase().trim() === userEmail) ||
                (targetUserId && u.userId === targetUserId)
            );
          } else {
            myData = liveResult.users[0];
          }
        }
      } catch (liveErr) {
        console.warn('[User Zoho Evaluations API] Live fetch error:', liveErr);
      }
    }

    // 2. Primary source: Fetch from Supabase Database (zoho_tasks, comments, evaluations)
    if (!myData) {
      try {
        let profile: any = null;
        if (targetUserId) {
          const { data: profData } = await supabaseAdmin
            .from('user_profiles')
            .select('*')
            .eq('user_id', targetUserId)
            .single();
          profile = profData;
        } else if (userEmail) {
          const { data: profData } = await supabaseAdmin
            .from('user_profiles')
            .select('*')
            .eq('email', userEmail)
            .single();
          profile = profData;
          if (profile?.user_id) {
            targetUserId = profile.user_id;
          }
        }

        // In dev environment with unauthenticated test session, pick first user profile with tasks
        if (!targetUserId && !userEmail && process.env.NODE_ENV === 'development') {
          const { data: firstTask } = await supabaseAdmin
            .from('zoho_tasks')
            .select('user_id')
            .not('user_id', 'is', null)
            .limit(1)
            .single();
          if (firstTask?.user_id) {
            targetUserId = firstTask.user_id;
            const { data: profData } = await supabaseAdmin
              .from('user_profiles')
              .select('*')
              .eq('user_id', targetUserId)
              .single();
            profile = profData;
          }
        }

        let query = supabaseAdmin
          .from('zoho_tasks')
          .select(`
            *,
            zoho_task_comments (*),
            zoho_task_evaluations (*)
          `)
          .order('task_date', { ascending: false });

        if (targetUserId) {
          query = query.eq('user_id', targetUserId);
        }

        const { data: dbTasks, error: taskErr } = await query;

        // Fetch daily evaluations from zoho_daily_evaluations (single source of truth)
        let userDailyEvals: any[] = [];
        try {
          let dQuery = supabaseAdmin.from('zoho_daily_evaluations').select('*');
          if (targetUserId) {
            dQuery = dQuery.eq('user_id', targetUserId);
          }
          const { data: dData, error: dErr } = await dQuery;
          if (!dErr && dData) {
            userDailyEvals = dData;
          }
        } catch (dErr) {
          console.warn('[User Zoho Evaluations API] Could not fetch zoho_daily_evaluations:', dErr);
        }

        if (!taskErr && dbTasks && dbTasks.length > 0) {
          const activeRules = await getZohoEvaluationRules();
          const meta = (user?.user_metadata as Record<string, unknown> | undefined) || {};
          const fullName = formatUserName(
            userEmail || profile?.email || '',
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
          const profileSubs = Array.isArray(profile?.ai_subscriptions) && profile.ai_subscriptions.length > 0
            ? profile.ai_subscriptions
            : null;
          const metaSubs = Array.isArray(meta?.ai_subscriptions) && meta.ai_subscriptions.length > 0
            ? (meta.ai_subscriptions as string[])
            : null;
          const aiSubscriptions: string[] = profileSubs || metaSubs || [];

          const validDbTasks = dbTasks.filter((t: any) => !isRefreshmentTask(t.task_name, t.task_description));
          const weeklyCandidates: WeeklyRepetitionCandidate[] = validDbTasks.map((row: any) => ({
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
            const storedOverallScore = raw?.overall_score != null
              ? (raw.overall_score > 10 ? raw.overall_score / 10 : raw.overall_score)
              : null;
            const isStoredEval = Boolean(raw && typeof raw.overall_score === 'number' && t.task_date <= todayStr);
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
                  isQAReview: Boolean(t.is_qa_review || (t.zoho_status || '').toLowerCase().includes('qa')),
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
              isQAReview: Boolean(t.is_qa_review || (t.zoho_status || '').toLowerCase().includes('qa')),
              complexityScore,
              repetitionScore,
              plannedMinutes: plannedMins,
              actualMinutes: actualMins,
              timeScore: effectiveTimeScore,
              rules: activeRules,
            });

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
              summaryFeedback: raw?.summary_feedback || dyn.performanceSummary,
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
              isEvaluated: isStoredEval,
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
              projectName: t.project_name || 'Creole Knowledge Portal',
              taskName: t.task_name,
              taskDescription: t.task_description,
              zohoStatus: t.zoho_status,
              isQAReview: Boolean(t.is_qa_review || (t.zoho_status || '').toLowerCase().includes('qa')),
              plannedHours: Number(t.planned_hours) || 4,
              actualHours: Number.isFinite(Number(t.actual_hours)) ? Number(t.actual_hours) : 0,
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
          const mappedUpToDateTasks = validDbTasks.map(buildTaskItemWithEvaluation);

          let tillDateDone = 0;
          let tillDateQAReview = 0;
          let tillDatePending = 0;
          let tillDateDelayed = 0;
          let tillDateTotalHours = 0;
          let tillDateScoreSum = 0;
          let evaluatedTillDateCount = 0;

          const upToDateDaysMap = new Map<string, ZohoTaskItem[]>();
          for (const item of mappedUpToDateTasks) {
            const date = item.taskDate;
            if (!upToDateDaysMap.has(date)) upToDateDaysMap.set(date, []);
            upToDateDaysMap.get(date)!.push(item);

            tillDateTotalHours += (item.actualMinutes != null ? item.actualMinutes / 60 : parseZohoTimesheetHours(item.actualHours) / 60);
            if ((item.evaluation as any)?.isEvaluated) {
              tillDateScoreSum += (item.evaluation?.overallScore || 0) * 10;
              evaluatedTillDateCount++;
            }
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

          const allDailyEvaluationsUpToDate = Array.from(upToDateDaysMap.entries())
            .filter(([date, tList]) => {
              if (date > todayStr) return false;
              const storedDaily = userDailyEvals.find((d) => d.evaluation_date === date);
              if (storedDaily && storedDaily.daily_score != null) return true;
              return tList.some((t) => (t.evaluation as any)?.isEvaluated);
            })
            .map(([date, tList]) => {
              const storedDaily = userDailyEvals.find((d) => d.evaluation_date === date);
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
                isEvaluated: true,
              };
            });

          // 2. Active tasks strictly within date range
          const activeTasks = mappedUpToDateTasks.filter((t) => t.taskDate >= dateRange.start && t.taskDate <= dateRange.end);

          let activeDone = 0;
          let activeQAReview = 0;
          let activePending = 0;
          let activeDelayed = 0;
          let activeTotalHours = 0;
          let activeScoreSum = 0;
          let evaluatedActiveTasksCount = 0;

          const activeDaysMap = new Map<string, ZohoTaskItem[]>();
          for (const item of activeTasks) {
            const date = item.taskDate;
            if (!activeDaysMap.has(date)) activeDaysMap.set(date, []);
            activeDaysMap.get(date)!.push(item);

            activeTotalHours += (item.actualMinutes != null ? item.actualMinutes / 60 : parseZohoTimesheetHours(item.actualHours) / 60);
            if ((item.evaluation as any)?.isEvaluated) {
              activeScoreSum += (item.evaluation?.overallScore || 0) * 10;
              evaluatedActiveTasksCount++;
            }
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

          // Rule: In user evaluation view, only show days that have actually been evaluated!
          // Future dates or un-evaluated days are excluded until their evaluation runs and email is sent.
          const dailyEvaluations = Array.from(activeDaysMap.entries())
            .filter(([date, tList]) => {
              if (date > todayStr) return false;
              const storedDaily = userDailyEvals.find((d) => d.evaluation_date === date);
              if (storedDaily && storedDaily.daily_score != null) return true;
              return tList.some((t) => (t.evaluation as any)?.isEvaluated);
            })
            .map(([date, tList]) => {
              const storedDaily = userDailyEvals.find((d) => d.evaluation_date === date);
              const dayScoreSum = tList.reduce((sum, it) => sum + (it.evaluation?.overallScore || 0), 0);
              const fallbackDayScore = tList.length > 0 ? Math.round((dayScoreSum / tList.length) * 10) / 10 : 8.5;
              const dayScore = storedDaily && storedDaily.daily_score != null
                ? (storedDaily.daily_score > 10 ? storedDaily.daily_score / 10 : storedDaily.daily_score)
                : fallbackDayScore;
              return {
                date,
                dayScore, // strictly 0.0 - 10.0 scale!
                summary: storedDaily?.daily_summary || `Completed ${tList.length} task(s) on ${date}.`,
                tasks: tList,
                isEvaluated: true,
              };
            });

          const filterWeeklyAvg = evaluatedActiveTasksCount > 0
            ? Math.round(activeScoreSum / evaluatedActiveTasksCount)
            : (evaluatedTillDateCount > 0 ? Math.round(tillDateScoreSum / evaluatedTillDateCount) : 85);

          const tillDateWeeklyAvg = evaluatedTillDateCount > 0
            ? Math.round(tillDateScoreSum / evaluatedTillDateCount)
            : 85;

          myData = {
            userId: targetUserId || 'user-db',
            email: userEmail || profile?.email || '',
            name: fullName,
            role,
            yearsOfExperience: yearsOfExp,
            seniorityLevel,
            onboardedDate: (profile?.created_at as string) || (user?.created_at as string) || null,
            aiSubscriptions,
            filterSummary: {
              doneTasks: activeDone,
              qaReviewTasks: activeQAReview,
              pendingTasks: activePending,
              delayedTasks: activeDelayed,
              weeklyAvgScore: filterWeeklyAvg,
              totalHoursLogged: Math.round(activeTotalHours * 10) / 10,
            },
            tillDateSummary: {
              doneTasks: tillDateDone,
              qaReviewTasks: tillDateQAReview,
              pendingTasks: tillDatePending,
              delayedTasks: tillDateDelayed,
              weeklyAvgScore: tillDateWeeklyAvg,
              totalHoursLogged: Math.round(tillDateTotalHours * 10) / 10,
            },
            dailyEvaluations,
            allDailyEvaluationsUpToDate,
          };
        }
      } catch (dbErr) {
        console.warn('[User Zoho Evaluations API] DB fetch fallback:', dbErr);
      }
    }

    // 3. Fallback to mock / sample data
    if (!myData) {
      const allUsers = getMockZohoData();
      if (userEmail) {
        myData = allUsers.find((u) => u.email.toLowerCase() === userEmail);
      }
      if (!myData) {
        myData = {
          ...allUsers[0],
          email: user?.email || allUsers[0].email,
          name: user?.user_metadata?.full_name || allUsers[0].name,
        };
      }

      // Filter mock dailyEvaluations by dateRange
      const inRangeDaily = myData.dailyEvaluations.filter(
        (d) => d.date >= dateRange.start && d.date <= dateRange.end
      );

      // If mock tasks don't match selected dateRange, generate sample tasks for this date range
      if (inRangeDaily.length === 0) {
        myData = buildSampleUserSummary(
          myData.userId,
          myData.email,
          myData.name,
          myData.role,
          myData.yearsOfExperience,
          myData.seniorityLevel,
          myData.aiSubscriptions,
          dateRange
        );
      } else {
        myData = {
          ...myData,
          dailyEvaluations: inRangeDaily,
        };
      }
    }

    return NextResponse.json({
      readOnly: true,
      filter: {
        type: filterType,
        range: dateRange,
      },
      evaluation: myData,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Internal Server Error';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

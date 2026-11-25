'use client';

import React from 'react';
import {
  X,
  ExternalLink,
  Clock,
  MessageSquare,
  Sparkles,
  Folder,
} from 'lucide-react';
import { ZohoTaskItem } from '@/lib/zoho/service';
import { formatZohoDurationToClock, formatMinutesToClock, formatZohoTaskWebUrl } from '@/lib/zoho/client';
import {
  generateDynamicPerformanceSummary,
  evaluateWorkAndCommentMatch,
  calculateTimeAdherence,
  computeCompositeTaskScore,
  calculateItemizedDeductions,
} from '@/lib/zoho/heuristics';
import { DEFAULT_ZOHO_RULES } from '@/lib/zoho/rules-types';
import { ZohoMetricTooltip } from './zoho-metric-tooltip';

interface ZohoTaskModalProps {
  task: ZohoTaskItem | null;
  onClose: () => void;
  hideZohoLink?: boolean;
}

interface CriterionBreakdown {
  key: 'workMatch' | 'timeLogged' | 'complexity' | 'repetition';
  label: string;
  weightPct: number;
  maxMarks: number;
  earnedMarks: number;
  deductedMarks: number;
  tooltip: string;
  align: 'left' | 'center' | 'right';
}

function formatWeightedMark(value: number): string {
  const safe = Number.isFinite(value) ? Math.max(0, value) : 0;
  const rounded2 = Math.round(safe * 100) / 100;
  const rounded1 = Math.round(rounded2 * 10) / 10;
  return Math.abs(rounded2 - rounded1) < 0.005 ? rounded1.toFixed(1) : rounded2.toFixed(2);
}

function formatCommentTime(timeStr?: string): string {
  if (!timeStr) return '';
  if (timeStr.includes('T')) {
    try {
      const d = new Date(timeStr);
      if (!Number.isNaN(d.getTime())) {
        return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      }
    } catch {
      // Fallback
    }
  }
  return timeStr;
}

export default function ZohoTaskModal({ task, onClose, hideZohoLink }: ZohoTaskModalProps) {
  React.useEffect(() => {
    if (!task) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);

    // Prevent background scrolling while modal is open
    const originalBodyOverflow = document.body.style.overflow;
    const originalHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = originalBodyOverflow;
      document.documentElement.style.overflow = originalHtmlOverflow;
    };
  }, [task, onClose]);

  // Dynamic evaluation with buffer: up to +5m more and -30m less
  const evalData = React.useMemo(() => {
    if (!task) return null;

    const plannedHoursNum = Number(task.plannedHours);
    const plannedMins =
      task.plannedMinutes != null && Number.isFinite(task.plannedMinutes) && task.plannedMinutes > 0
        ? Math.round(task.plannedMinutes)
        : Math.round((Number.isFinite(plannedHoursNum) && plannedHoursNum > 0 ? plannedHoursNum : 4) * 60);
    const actualHoursNum = Number(task.actualHours);
    const actualMins =
      task.actualMinutes != null && Number.isFinite(task.actualMinutes) && task.actualMinutes >= 0
        ? Math.round(task.actualMinutes)
        : Math.round((Number.isFinite(actualHoursNum) && actualHoursNum >= 0 ? actualHoursNum : 0) * 60);

    const modalRules = {
      overtimeGraceMinutes:
        task.evaluation?.scoringWeights?.overtimeGraceMinutes ?? DEFAULT_ZOHO_RULES.overtimeGraceMinutes,
      earlyCompletionBufferMinutes:
        task.evaluation?.scoringWeights?.earlyCompletionBufferMinutes ??
        DEFAULT_ZOHO_RULES.earlyCompletionBufferMinutes,
    };
    const timeAdh = calculateTimeAdherence(plannedMins, actualMins, modalRules);

    const commentContents = (task.comments || []).map((c) => c.content || '');
    const workMatchResult = evaluateWorkAndCommentMatch(task.taskDescription, commentContents, {
      taskName: task.taskName,
      plannedMinutes: plannedMins,
      actualMinutes: actualMins,
    });

    const isUnlogged = actualMins === 0;
    const isChecklistOrVagueOrOffTopic =
      workMatchResult.isMissingDescription ||
      workMatchResult.isVerbatimMirror ||
      workMatchResult.isChecklistComment ||
      workMatchResult.hasPendingScope ||
      workMatchResult.alignmentLabel === 'PARTIAL_DELIVERY' ||
      workMatchResult.alignmentLabel === 'PARTIAL_ALIGNMENT' ||
      workMatchResult.alignmentLabel === 'MISSING_TASK_DESCRIPTION' ||
      workMatchResult.alignmentLabel === 'OFF_TOPIC';

    // CRITICAL: Always use the authoritative evaluation stored on the server/DB when available,
    // unless the task is completely unlogged or flagged with severe checklist/verbatim mismatch
    if (task.evaluation && !isUnlogged && !isChecklistOrVagueOrOffTopic) {
      const serverOverall = task.evaluation.overallScore > 10 ? task.evaluation.overallScore / 10 : task.evaluation.overallScore;
      const rawServerTime = task.evaluation.timeScore > 10 ? task.evaluation.timeScore / 10 : task.evaluation.timeScore;
      const hasStaleBufferedPenalty = timeAdh.timeScore === 10 && rawServerTime < 10;
      const serverTime = hasStaleBufferedPenalty ? 10 : rawServerTime;
      const timeWeight =
        task.evaluation.scoringWeights?.timeAdherenceWeight ?? DEFAULT_ZOHO_RULES.timeAdherenceWeight;
      const adjustedOverall = hasStaleBufferedPenalty
        ? Math.min(10.0, Number((serverOverall + (10 - rawServerTime) * timeWeight).toFixed(1)))
        : serverOverall;
      const rawWork = task.evaluation.workMatchScore ?? task.evaluation.commentQualityScore ?? 0;
      const serverWork = rawWork > 10 ? rawWork / 10 : rawWork;
      const rawComp = task.evaluation.complexityScore ?? 8.0;
      const serverComplexity = rawComp > 10 ? rawComp / 10 : rawComp;
      const rawRep = task.evaluation.repetitionScore ?? 10.0;
      const serverRepetition = rawRep > 10 ? rawRep / 10 : rawRep;

      const deductionsData = task.evaluation.deductions && task.evaluation.deductions.length > 0 && !hasStaleBufferedPenalty
        ? task.evaluation.deductions
        : calculateItemizedDeductions({
            timeScore: serverTime,
            timeAssessmentLabel: hasStaleBufferedPenalty ? timeAdh.assessmentLabel : (task.evaluation.timeAssessmentLabel || timeAdh.assessmentLabel),
            timeVarianceMinutes: hasStaleBufferedPenalty ? timeAdh.timeVarianceMinutes : (task.evaluation.timeVarianceMinutes ?? timeAdh.timeVarianceMinutes),
            workMatchScore: serverWork,
            isMissingDescription: workMatchResult.isMissingDescription,
            isBriefDescription: workMatchResult.isBriefDescription,
            descriptionDeduction: workMatchResult.descriptionDeduction,
            isVerbatimMirror: workMatchResult.isVerbatimMirror,
            isChecklistComment: workMatchResult.isChecklistComment,
            hasPendingScope: workMatchResult.hasPendingScope,
            isPartialDelivery: workMatchResult.isPartialDelivery,
            isRepetitive: task.evaluation.isRepetitive,
            repetitionSimilarityPct: task.evaluation.repetitionSimilarityPct,
          }).deductions;

      return {
        ...task.evaluation,
        overallScore: adjustedOverall,
        timeScore: serverTime,
        workMatchScore: serverWork,
        commentQualityScore: serverWork,
        complexityScore: serverComplexity,
        repetitionScore: serverRepetition,
        timeAssessmentLabel: hasStaleBufferedPenalty ? timeAdh.assessmentLabel : (task.evaluation.timeAssessmentLabel || timeAdh.assessmentLabel),
        timeVarianceMinutes: hasStaleBufferedPenalty ? timeAdh.timeVarianceMinutes : (task.evaluation.timeVarianceMinutes ?? timeAdh.timeVarianceMinutes),
        workMatchFeedback: task.evaluation.workMatchFeedback || workMatchResult.explanation,
        summaryFeedback: task.evaluation.summaryFeedback || task.evaluation.workMatchFeedback || 'Task logged and reviewed.',
        improvementItems: task.evaluation.improvementItems || task.evaluation.improvements || [],
        whereToImprove: task.evaluation.whereToImprove || (task.evaluation.improvements && task.evaluation.improvements[0]) || 'Continue maintaining disciplined task delivery.',
        deductions: deductionsData,
        plannedMins,
        actualMins,
      };
    }

    const timeScore = timeAdh.timeScore;
    const timeAssessmentLabel = timeAdh.assessmentLabel;
    const variance = timeAdh.timeVarianceMinutes;
    const workMatchScore = workMatchResult.workMatchScore;

    const overallScore = computeCompositeTaskScore({
      timeScore,
      commentQualityScore: workMatchScore,
      complexityScore: 8.0,
      repetitionScore: 10.0,
      isQAReview: task.isQAReview || task.zohoStatus.toLowerCase().includes('qa'),
    });

    const dyn = generateDynamicPerformanceSummary({
      taskDescription: task.taskDescription || '',
      comments: commentContents,
      timeAssessmentLabel,
      workMatchScore,
      seniorityLevel: (task as any).seniorityLevel,
      userExperienceYears: (task as any).yearsOfExperience,
      aiSubscriptions: (task as any).aiSubscriptions,
      isQAReview: task.isQAReview || task.zohoStatus.toLowerCase().includes('qa'),
      complexityScore: task.evaluation?.complexityScore ?? 8.0,
      repetitionScore: task.evaluation?.repetitionScore ?? 10.0,
      isRepetitive: task.evaluation?.isRepetitive,
      plannedMinutes: plannedMins,
      actualMinutes: actualMins,
      timeScore,
    });

    const { deductions } = calculateItemizedDeductions({
      timeScore,
      timeAssessmentLabel,
      timeVarianceMinutes: variance,
      workMatchScore,
      workMatchResult,
      isMissingDescription: workMatchResult.isMissingDescription,
      isBriefDescription: workMatchResult.isBriefDescription,
      descriptionDeduction: workMatchResult.descriptionDeduction,
      isVerbatimMirror: workMatchResult.isVerbatimMirror,
      isChecklistComment: workMatchResult.isChecklistComment,
      hasPendingScope: workMatchResult.hasPendingScope,
      isPartialDelivery: workMatchResult.isPartialDelivery,
      isRepetitive: false,
    });

    return {
      overallScore: Math.min(10.0, overallScore),
      timeScore,
      workMatchScore,
      commentQualityScore: workMatchScore,
      complexityScore: task.evaluation?.complexityScore ?? 8.0,
      repetitionScore: task.evaluation?.repetitionScore ?? 10.0,
      timeVarianceMinutes: variance,
      timeAssessmentLabel,
      isRepetitive: task.evaluation?.isRepetitive ?? false,
      repetitionSimilarityPct: task.evaluation?.repetitionSimilarityPct ?? 0,
      matchedTaskId: null,
      workMatchFeedback: workMatchResult.explanation,
      summaryFeedback: dyn.performanceSummary,
      whereLacked: dyn.whereLacked,
      whereToImprove: dyn.whereToImprove,
      improvementItems: dyn.improvementItems,
      deductions,
      strengths: [
        workMatchScore >= 8.5 ? 'Progress comments justify the task implementation scope.' : 'Task actively tracked in Zoho Projects.',
        timeScore === 10 ? 'Maintained disciplined delivery within permitted time tolerance buffer.' : 'Work logged and reviewed.',
      ],
      improvements: dyn.improvementItems,
      hasPendingScope: workMatchResult.hasPendingScope,
      isPartialDelivery: workMatchResult.isPartialDelivery,
      hasMeetingLogged: workMatchResult.hasMeetingLogged,
      hasDocumentedBlockers: workMatchResult.hasDocumentedBlockers,
      scoringWeights: task.evaluation?.scoringWeights,
      aiModelUsed: 'engineering-rule-engine',
      plannedMins,
      actualMins,
    };
  }, [task]);

  // Normalize scores to 0-10 scale
  const format10 = (score: number | undefined | null, fallback = 8.0) => {
    if (score === 0) return '0.0';
    if (score === undefined || score === null || Number.isNaN(score)) return fallback.toFixed(1);
    const val = score > 10 ? score / 10 : score;
    return val.toFixed(1);
  };

  const hasComments = Boolean(task?.comments && task.comments.length > 0);
  const cleanTaskDesc = (task?.taskDescription || '').trim();
  const isNoDescription =
    !cleanTaskDesc ||
    cleanTaskDesc.toLowerCase() === 'no description provided' ||
    cleanTaskDesc.toLowerCase() === 'no description provided.' ||
    cleanTaskDesc.toLowerCase() === 'no description provided in zoho projects.' ||
    cleanTaskDesc.toLowerCase() === 'no description provided in zoho projects';

  if (!task || !evalData) return null;

  const overallScore10 = format10(evalData.overallScore);
  const plannedClock =
    task.plannedMinutes != null
      ? formatMinutesToClock(task.plannedMinutes)
      : formatZohoDurationToClock(task.plannedHours);
  const actualClock =
    task.actualMinutes != null
      ? formatMinutesToClock(task.actualMinutes)
      : formatZohoDurationToClock(task.actualHours);

  const weights = evalData.scoringWeights ?? {
    workMatchWeight: DEFAULT_ZOHO_RULES.workMatchWeight,
    timeAdherenceWeight: DEFAULT_ZOHO_RULES.timeAdherenceWeight,
    complexityWeight: DEFAULT_ZOHO_RULES.complexityWeight,
    repetitionWeight: DEFAULT_ZOHO_RULES.repetitionWeight,
    overtimeGraceMinutes: DEFAULT_ZOHO_RULES.overtimeGraceMinutes,
    earlyCompletionBufferMinutes: DEFAULT_ZOHO_RULES.earlyCompletionBufferMinutes,
    nonQAReviewDeduction: DEFAULT_ZOHO_RULES.nonQAReviewDeduction,
  };
  const overtimeGraceMins = weights.overtimeGraceMinutes ?? DEFAULT_ZOHO_RULES.overtimeGraceMinutes;
  const earlyGraceMins = weights.earlyCompletionBufferMinutes ?? DEFAULT_ZOHO_RULES.earlyCompletionBufferMinutes;
  const weightSum =
    (weights.workMatchWeight || 0) +
    (weights.timeAdherenceWeight || 0) +
    (weights.complexityWeight || 0) +
    (weights.repetitionWeight || 0) || 1;

  const rawWork = Math.max(0, Math.min(10, Number(evalData.workMatchScore ?? evalData.commentQualityScore ?? 0)));
  const rawTime = Math.max(0, Math.min(10, Number(evalData.timeScore ?? 0)));
  const rawComp = Math.max(0, Math.min(10, Number(evalData.complexityScore ?? 8.0)));
  const rawRep = Math.max(0, Math.min(10, Number(evalData.repetitionScore ?? 10.0)));

  const buildCriterion = (
    key: CriterionBreakdown['key'],
    label: string,
    weightVal: number,
    rawScore: number,
    align: CriterionBreakdown['align'],
    buildTooltip: (maxMarks: number, earnedMarks: number, deductedMarks: number) => string
  ): CriterionBreakdown => {
    const normalizedRatio = weightVal / weightSum;
    const weightPct = Math.round(normalizedRatio * 100);
    const maxMarks = Number((normalizedRatio * 10).toFixed(2));
    const earnedMarks = Number(((rawScore / 10) * maxMarks).toFixed(2));
    const deductedMarks = Math.max(0, Number((maxMarks - earnedMarks).toFixed(2)));
    return {
      key,
      label,
      weightPct,
      maxMarks,
      earnedMarks,
      deductedMarks,
      tooltip: buildTooltip(maxMarks, earnedMarks, deductedMarks),
      align,
    };
  };

  const criteriaList: CriterionBreakdown[] = [
    buildCriterion('workMatch', 'Work Match', weights.workMatchWeight, rawWork, 'left', (_maxM, _earnedM, cutM) => {
      const cutStr = formatWeightedMark(cutM);
      if (cutM === 0) {
        return 'Comments clearly substantiate the task scope — 0.0 marks cut.';
      }
      if (isNoDescription) {
        return `No task description provided in Zoho Projects — -${cutStr} marks cut.`;
      }
      if (!hasComments) {
        return `No Zoho comments logged to substantiate work done — -${cutStr} marks cut.`;
      }
      const feedback = (evalData.workMatchFeedback || '').trim();
      return feedback
        ? `${feedback} — -${cutStr} marks cut.`
        : `Work & comment alignment scored ${rawWork.toFixed(1)}/10 — -${cutStr} marks cut.`;
    }),
    buildCriterion('timeLogged', 'Time Logged', weights.timeAdherenceWeight, rawTime, 'center', (_maxM, _earnedM, cutM) => {
      const cutStr = formatWeightedMark(cutM);
      const liveVariance =
        evalData.plannedMins > 0 && evalData.actualMins > 0
          ? evalData.actualMins - evalData.plannedMins
          : (evalData.timeVarianceMinutes ?? 0);

      if (evalData.actualMins === 0 || evalData.timeAssessmentLabel === 'NOT_LOGGED') {
        return `No hours logged in Zoho against ${plannedClock} hrs planned — -${cutStr} marks cut.`;
      }
      if (liveVariance > 0) {
        if (cutM > 0) {
          return `Exceeded planned time by ${liveVariance} min (${actualClock} hrs spent vs ${plannedClock} hrs planned, beyond +${overtimeGraceMins}m buffer) — -${cutStr} marks cut.`;
        }
        return `Finished ${liveVariance} min over planned time (${actualClock} hrs spent vs ${plannedClock} hrs planned, within +${overtimeGraceMins}m buffer) — 0.0 marks cut.`;
      }
      if (liveVariance < 0) {
        const earlyMins = Math.abs(liveVariance);
        if (cutM > 0) {
          return `Completed ${earlyMins} min early (${actualClock} hrs spent vs ${plannedClock} hrs planned${earlyMins > earlyGraceMins ? `, outside ${earlyGraceMins}m buffer` : ''}) — -${cutStr} marks cut.`;
        }
        return `Completed ${earlyMins} min early (${actualClock} hrs spent vs ${plannedClock} hrs planned, within ${earlyGraceMins}m buffer) — 0.0 marks cut.`;
      }
      return cutM === 0
        ? `Logged exact planned time (${actualClock} hrs vs ${plannedClock} hrs planned) — 0.0 marks cut.`
        : `Logged ${actualClock} hrs vs ${plannedClock} hrs planned — -${cutStr} marks cut.`;
    }),
    buildCriterion('complexity', 'Complexity', weights.complexityWeight, rawComp, 'center', (_maxM, _earnedM, cutM) => {
      const cutStr = formatWeightedMark(cutM);
      if (cutM === 0) {
        return `High technical complexity evaluated for ${plannedClock} hrs scope — 0.0 marks cut.`;
      }
      return `Technical complexity rated ${rawComp.toFixed(1)}/10 for ${plannedClock} hrs planned scope — -${cutStr} marks cut.`;
    }),
    buildCriterion('repetition', 'Repetition', weights.repetitionWeight, rawRep, 'right', (_maxM, _earnedM, cutM) => {
      const cutStr = formatWeightedMark(cutM);
      if (cutM === 0) {
        return 'Unique task within the past 7 days — 0.0 marks cut.';
      }
      const simText =
        evalData.repetitionSimilarityPct && evalData.repetitionSimilarityPct > 0
          ? `${evalData.repetitionSimilarityPct}% similarity`
          : 'Similar work';
      const matchedTaskName = (evalData as { matchedTaskName?: string }).matchedTaskName;
      const matchedName = matchedTaskName ? ` ("${matchedTaskName}")` : '';
      return `${simText} detected with an earlier task this week${matchedName} — -${cutStr} marks cut.`;
    }),
  ];

  const isStatusQA = Boolean(
    task.isQAReview ||
      task.zohoStatus.toLowerCase().includes('qa') ||
      task.zohoStatus.toLowerCase().includes('review')
  );
  const weightedCriteriaTotal = criteriaList.reduce((sum, c) => sum + c.earnedMarks, 0);
  const overallNumeric = Number(overallScore10) || 0;
  const statusPenaltyGap = !isStatusQA && overallNumeric > 0 && weightedCriteriaTotal - overallNumeric >= 0.4
    ? Number((weightedCriteriaTotal - overallNumeric).toFixed(1))
    : 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/60 backdrop-blur-xs overscroll-contain animate-in fade-in duration-200 cursor-pointer"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-[#14161b] border border-zinc-200 dark:border-zinc-800 rounded-2xl w-full max-w-6xl max-h-[94vh] overflow-hidden flex flex-col shadow-2xl overscroll-contain cursor-default"
      >
        {/* Modal Header */}
        <div className="px-5 py-3 border-b border-zinc-100 dark:border-zinc-800/80 flex items-center justify-between gap-4 bg-white/95 dark:bg-[#14161b]/95 backdrop-blur-xs z-10 shrink-0">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 mb-1.5 flex-wrap">
              <span className="text-[11px] font-bold text-[#34c4f2] bg-[#34c4f2]/10 border border-[#34c4f2]/20 px-2.5 py-0.5 rounded-full flex items-center gap-1.5 shadow-2xs">
                <Folder className="w-3 h-3" />
                {task.projectName}
              </span>
              <span
                className={`text-[11px] font-bold px-2.5 py-0.5 rounded-full border ${
                  isStatusQA
                    ? 'bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 border-blue-200 dark:border-blue-800'
                    : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-700'
                }`}
              >
                {task.zohoStatus}
              </span>

              {/* Planned Time & Time Spent beside QA Status */}
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-zinc-100/90 dark:bg-zinc-800/80 text-zinc-700 dark:text-zinc-300 border border-zinc-200/80 dark:border-zinc-700/80">
                <Clock className="w-3 h-3 text-zinc-400" />
                <span className="text-zinc-500 dark:text-zinc-400">Planned Time:</span>
                <span className="font-bold text-zinc-900 dark:text-white">{plannedClock} hrs</span>
                <ZohoMetricTooltip text="Time planned for this task." position="bottom" />
              </span>

              <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 border border-sky-200/80 dark:border-sky-800/60">
                <Clock className="w-3 h-3 text-sky-500" />
                <span className="text-sky-600/80 dark:text-sky-400/80">Time Spent:</span>
                <span className="font-bold text-sky-700 dark:text-sky-300">{actualClock} hrs</span>
                <ZohoMetricTooltip text="Total time logged in Zoho." position="bottom" />
              </span>
            </div>
            <h3 className="text-base sm:text-lg font-bold text-zinc-900 dark:text-white leading-snug line-clamp-1" title={task.taskName}>
              {task.taskName}
            </h3>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Direct Zoho Deep-Link Button (Hidden for regular users in user portal) */}
            {!hideZohoLink && task.zohoLink && (
              <a
                href={formatZohoTaskWebUrl(task.zohoLink, task.zohoTaskId, task.projectId)}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-bold text-zinc-600 dark:text-zinc-300 hover:text-[#34c4f2] dark:hover:text-[#34c4f2] flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors shadow-2xs"
              >
                <span>Open in Zoho</span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              aria-label="Close dialog"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Body */}
        <div className="p-4 overflow-y-auto overscroll-contain max-h-[calc(94vh-90px)] space-y-3.5">
          {/* ======================================================== */}
          {/* UPPER SECTION: Evaluation & 4 Criteria (Cut Marks Only)  */}
          {/* ======================================================== */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between pb-1 border-b border-zinc-100 dark:border-zinc-800 flex-wrap gap-2">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-purple-500" />
                  Evaluation
                </span>
                {statusPenaltyGap > 0 && (
                  <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200/70 dark:border-amber-800/50">
                    -{statusPenaltyGap.toFixed(1)} status penalty (Not in QA Review)
                  </span>
                )}
              </div>

              <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-purple-500/10 border border-purple-500/20 text-purple-600 dark:text-purple-400">
                <span className="text-base font-black leading-none">{overallScore10}</span>
                <span className="text-[10px] text-zinc-400 font-bold leading-none">/ 10</span>
              </div>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
              {criteriaList.map((criterion) => {
                const cutStr = formatWeightedMark(criterion.deductedMarks);
                const hasDeduction = criterion.deductedMarks > 0;

                return (
                  <div
                    key={criterion.key}
                    className={`px-3.5 py-2.5 rounded-xl border transition-colors flex items-center justify-between gap-2 ${
                      hasDeduction
                        ? 'bg-rose-50/40 dark:bg-rose-950/15 border-rose-200/80 dark:border-rose-900/50'
                        : 'bg-zinc-50/80 dark:bg-zinc-800/40 border-zinc-200/80 dark:border-zinc-800'
                    }`}
                  >
                    <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-800 dark:text-zinc-200 truncate">
                      {criterion.label}
                    </span>

                    <div className="inline-flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-xs font-black tabular-nums px-2 py-0.5 rounded-md leading-none ${
                          hasDeduction
                            ? 'bg-rose-100/80 dark:bg-rose-950/60 text-rose-600 dark:text-rose-400'
                            : 'bg-emerald-100/80 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {hasDeduction ? `-${cutStr}` : '0.0'}
                      </span>
                      <ZohoMetricTooltip
                        title={criterion.label}
                        text={criterion.tooltip}
                        position="bottom"
                        align={criterion.align}
                        iconClassName="w-3.5 h-3.5"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* ======================================================== */}
          {/* BOTTOM SECTION: 50/50 Split (Description | Comments)     */}
          {/* ======================================================== */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            {/* Left Half: Task Description Only */}
            <div className="space-y-1.5 flex flex-col">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100">
                Task Description
              </h4>
              <div className="p-3 rounded-xl bg-white dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 text-[12.5px] text-black dark:text-zinc-100 leading-relaxed whitespace-pre-line max-h-[46vh] overflow-y-auto overscroll-contain shadow-2xs">
                {task.taskDescription || 'No description provided in Zoho Projects.'}
              </div>
            </div>

            {/* Right Half: Comments Only (with count) */}
            <div className="space-y-1.5 flex flex-col">
              <h4 className="text-[11px] font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
                <MessageSquare className="w-3.5 h-3.5 text-[#34c4f2]" />
                <span>Comments ({task.comments?.length || 0})</span>
              </h4>

              {hasComments ? (
                <div className="space-y-2 max-h-[46vh] overflow-y-auto overscroll-contain pr-1">
                  {task.comments.map((comment, index) => (
                    <div
                      key={index}
                      className="p-3 rounded-xl bg-white dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 text-[12.5px] space-y-1 shadow-2xs"
                    >
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="font-bold text-black dark:text-white">{comment.author}</span>
                        <span className="text-zinc-500 dark:text-zinc-400">{formatCommentTime(comment.time)}</span>
                      </div>
                      <p className="text-black dark:text-zinc-100 leading-relaxed whitespace-pre-line">
                        {comment.content}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center justify-center gap-2 px-3 py-5 rounded-xl bg-white dark:bg-zinc-900/40 border border-dashed border-zinc-200 dark:border-zinc-800 text-xs text-zinc-500 dark:text-zinc-400">
                  <MessageSquare className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-600 shrink-0" />
                  <span className="italic text-[11px]">No comments logged for this task in Zoho Projects.</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-5 py-2.5 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-between bg-zinc-50/50 dark:bg-zinc-900/50 shrink-0">
          <span className="text-[11px] text-zinc-400">
            Press <kbd className="px-1.5 py-0.5 rounded bg-zinc-200/70 dark:bg-zinc-800 text-[10px] font-mono text-zinc-600 dark:text-zinc-400">ESC</kbd> or click outside to dismiss
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-bold rounded-xl bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-colors shadow-2xs cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

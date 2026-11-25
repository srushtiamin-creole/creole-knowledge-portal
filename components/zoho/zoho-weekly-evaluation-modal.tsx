'use client';

import React from 'react';
import { createPortal } from 'react-dom';
import {
  X,
  Printer,
  Sparkles,
  Calendar,
  CheckCircle2,
  AlertTriangle,
  Award,
  BarChart3,
  ExternalLink,
  Zap,
  ShieldCheck,
  Clock3,
  FolderArchive,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { formatMinutesToClock, formatZohoDurationToClock } from '@/lib/zoho/client';
import {
  ZohoUserSummary,
  buildWeeklyPerformanceReports,
  WeeklyEvaluationReportItem,
  ZohoTaskItem,
  isRefreshmentTask,
  ZohoCanonicalStatus,
  normalizeZohoStatus,
  generateSimpleTillDateSummary,
} from '@/lib/zoho/service';

export interface ZohoWeeklyEvaluationModalProps {
  user: ZohoUserSummary;
  onClose: () => void;
  hideZohoLink?: boolean;
}

function formatDisplayDate(dateStr: string): string {
  if (!dateStr || dateStr === 'Undated') return 'Undated Tasks';
  const clean = dateStr.includes('T') ? dateStr.split('T')[0] : dateStr;
  const parts = clean.split('-');
  if (parts.length === 3) {
    const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
    if (!Number.isNaN(d.getTime())) {
      const dayName = d.toLocaleDateString('en-US', { weekday: 'short' });
      const day = parts[2].padStart(2, '0');
      const monthName = d.toLocaleDateString('en-US', { month: 'short' });
      const year = parts[0];
      return `${dayName}, ${day} ${monthName} ${year}`;
    }
  }
  return clean;
}

function formatOnboardDate(dateStr?: string | null): string {
  if (!dateStr || dateStr === 'Undated') return 'Recent';
  const d = new Date(dateStr);
  if (Number.isNaN(d.getTime())) {
    const clean = dateStr.split('T')[0] || dateStr;
    const parts = clean.split('-');
    if (parts.length === 3) {
      const parsed = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      if (!Number.isNaN(parsed.getTime())) {
        return `${parsed.getDate()} ${parsed.toLocaleDateString('en-US', { month: 'short' })} ${parsed.getFullYear()}`;
      }
    }
    return clean;
  }
  const day = d.getDate();
  const monthName = d.toLocaleDateString('en-US', { month: 'short' });
  const year = d.getFullYear();
  return `${day} ${monthName} ${year}`;
}

export default function ZohoWeeklyEvaluationModal({
  user,
  onClose,
  hideZohoLink = false,
}: ZohoWeeklyEvaluationModalProps) {
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    setMounted(true);
  }, []);

  // Generate multi-week performance timeline (starts with this week, past weeks appended)
  const weeklyReports: WeeklyEvaluationReportItem[] = React.useMemo(() => {
    return buildWeeklyPerformanceReports(user);
  }, [user]);

  const thisWeek = weeklyReports[0];

  const allTasks: ZohoTaskItem[] = React.useMemo(() => {
    const rawList = (user.allDailyEvaluationsUpToDate || user.dailyEvaluations || []).flatMap((d) => d.tasks || []);
    const seen = new Set<string>();
    const unique: ZohoTaskItem[] = [];
    for (const t of rawList) {
      if (isRefreshmentTask(t.taskName, t.taskDescription)) continue;
      const key = t.id || t.zohoTaskId || `${t.taskName}-${t.taskDate}`;
      if (!seen.has(key)) {
        seen.add(key);
        unique.push(t);
      }
    }
    return unique.length > 0 ? unique : rawList.filter((t) => !isRefreshmentTask(t.taskName, t.taskDescription));
  }, [user]);

  // Derive formatted onboarding date
  const onboardedDateStr = React.useMemo(() => {
    if (user.onboardedDate) {
      return formatOnboardDate(user.onboardedDate);
    }
    const rawDates = (user.allDailyEvaluationsUpToDate || user.dailyEvaluations || [])
      .flatMap((d) => d.tasks || [])
      .map((t) => t.taskDate)
      .filter((d): d is string => Boolean(d && d !== 'Undated'))
      .sort();
    if (rawDates.length > 0) {
      return formatOnboardDate(rawDates[0]);
    }
    return 'Recent';
  }, [user]);

  // Cumulative totals
  const cumulativeHours = user.tillDateSummary?.totalHoursLogged ?? Math.round(weeklyReports.reduce((sum, w) => sum + w.totalActualHours, 0) * 10) / 10;
  const rawScore = user.tillDateSummary?.weeklyAvgScore ?? thisWeek?.overallScore ?? 88;
  const cumulativeScore = rawScore <= 10 ? Math.round(rawScore * 10) : Math.round(rawScore);

  // Status counts across all canonical Zoho statuses
  const statusCounts = React.useMemo(() => {
    const counts: Record<ZohoCanonicalStatus, number> = {
      'Backlog': 0,
      'In Progress': 0,
      'In QA Review': 0,
      'Completed': 0,
      'Delay & Incomplete': 0,
      'Delayed due to client': 0,
    };
    for (const t of allTasks) {
      const st = normalizeZohoStatus(t.zohoStatus, t.isQAReview, t.evaluation?.timeAssessmentLabel);
      counts[st] = (counts[st] || 0) + 1;
    }
    return counts;
  }, [allTasks]);

  // Simplified one-paragraph summary focusing on where user is constantly lacking
  const simpleTillDateSummary: string = React.useMemo(() => {
    return generateSimpleTillDateSummary(user, allTasks, weeklyReports);
  }, [user, allTasks, weeklyReports]);

  const [popupCategory, setPopupCategory] = React.useState<ZohoCanonicalStatus | null>(null);

  const popupTasks = React.useMemo(() => {
    if (!popupCategory) return [];
    return allTasks.filter((t) => {
      return normalizeZohoStatus(t.zohoStatus, t.isQAReview, t.evaluation?.timeAssessmentLabel) === popupCategory;
    });
  }, [allTasks, popupCategory]);

  // Group popup tasks by date (newest first)
  const groupedPopupTasks = React.useMemo(() => {
    if (!popupCategory || popupTasks.length === 0) return [];
    const dateMap = new Map<string, ZohoTaskItem[]>();
    for (const t of popupTasks) {
      const d = t.taskDate || 'Undated';
      if (!dateMap.has(d)) dateMap.set(d, []);
      dateMap.get(d)!.push(t);
    }
    return Array.from(dateMap.entries())
      .sort((a, b) => {
        if (a[0] === 'Undated') return 1;
        if (b[0] === 'Undated') return -1;
        return b[0].localeCompare(a[0]);
      })
      .map(([date, tasks]) => {
        const totalActualHours = Math.round(tasks.reduce((sum, t) => sum + (Number(t.actualHours) || 0), 0) * 10) / 10;
        return {
          date,
          tasks,
          totalActualHours,
        };
      });
  }, [popupCategory, popupTasks]);

  // Pagination for weekly report (10 per page)
  const [currentPage, setCurrentPage] = React.useState(1);
  const [isPrinting, setIsPrinting] = React.useState(false);
  const WEEKS_PER_PAGE = 10;
  const totalPages = Math.max(1, Math.ceil(weeklyReports.length / WEEKS_PER_PAGE));

  const visibleReports = React.useMemo(() => {
    if (isPrinting) return weeklyReports;
    const start = (currentPage - 1) * WEEKS_PER_PAGE;
    return weeklyReports.slice(start, start + WEEKS_PER_PAGE);
  }, [weeklyReports, currentPage, isPrinting]);

  const handlePrint = () => {
    const originalBodyOverflow = document.body.style.overflow;
    const originalHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'visible';
    document.documentElement.style.overflow = 'visible';
    setIsPrinting(true);
    setTimeout(() => {
      window.print();
      setTimeout(() => {
        setIsPrinting(false);
        document.body.style.overflow = originalBodyOverflow;
        document.documentElement.style.overflow = originalHtmlOverflow;
      }, 500);
    }, 100);
  };

  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (popupCategory) {
          setPopupCategory(null);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    const originalBodyOverflow = document.body.style.overflow;
    const originalHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = originalBodyOverflow;
      document.documentElement.style.overflow = originalHtmlOverflow;
    };
  }, [onClose, popupCategory]);

  const modalContent = (
    <>
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 10mm;
          }
          html, body {
            overflow: visible !important;
            height: auto !important;
            background: #ffffff !important;
            color: #000000 !important;
          }
          /* Hide the entire background web application / dashboard from print */
          body > *:not(#overall-performance-modal-portal) {
            display: none !important;
          }
          #overall-performance-modal-portal {
            display: block !important;
            position: static !important;
            inset: auto !important;
            width: 100% !important;
            max-width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            background: #ffffff !important;
            box-shadow: none !important;
            border: none !important;
            overflow: visible !important;
            height: auto !important;
            max-height: none !important;
          }
          .print-hide {
            display: none !important;
          }
          .print-full-container {
            position: static !important;
            inset: auto !important;
            width: 100% !important;
            max-width: 100% !important;
            height: auto !important;
            max-height: none !important;
            overflow: visible !important;
            box-shadow: none !important;
            border: none !important;
            background: #ffffff !important;
            padding: 0 !important;
            margin: 0 !important;
          }
          .print-full-body {
            overflow: visible !important;
            max-height: none !important;
            height: auto !important;
          }
          .print-break-inside-avoid {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
          }
        }
      `}</style>

      <div
        id="overall-performance-modal-portal"
        role="dialog"
        aria-modal="true"
        onClick={onClose}
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 sm:p-6 overflow-y-auto overscroll-contain cursor-pointer animate-in fade-in duration-150 print-full-container"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl w-full max-w-6xl xl:max-w-[1220px] max-h-[88vh] shadow-2xl relative my-auto cursor-default flex flex-col overflow-hidden print-full-container"
        >
          {/* Modal Header */}
          <div className="px-5 py-3 flex items-center justify-between gap-4 sticky top-0 bg-white/95 dark:bg-zinc-900/95 backdrop-blur-md z-10 border-b border-zinc-150 dark:border-zinc-800 shrink-0 print-break-inside-avoid">
            <div className="min-w-0">
              <div className="flex items-center gap-2 mb-1 flex-wrap">
                {/* Onboarded Date Tag */}
                <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-bold bg-purple-100 dark:bg-purple-950/60 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800">
                  <span className="w-1.5 h-1.5 rounded-full bg-purple-500 animate-pulse" />
                  Onboarded: {onboardedDateStr}
                </span>
                <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">
                  {user.name} • {user.role} ({user.seniorityLevel})
                </span>
              </div>
              <h2 className="text-lg sm:text-xl font-black text-zinc-900 dark:text-white tracking-tight flex items-center gap-2 leading-snug">
                <Sparkles className="w-4 h-4 text-purple-500 shrink-0" />
                Overall Performance
              </h2>
            </div>

            <div className="flex items-center gap-2 shrink-0 print-hide">
              <button
                type="button"
                onClick={handlePrint}
                className="text-xs font-bold text-zinc-600 dark:text-zinc-300 hover:text-[#34c4f2] flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-zinc-200 dark:border-zinc-700 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print / PDF</span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
                title="Close report"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Modal Body */}
          <div className="px-5 py-3 flex-1 min-h-0 overflow-y-auto space-y-3 scrollbar-thin print-full-body">
            {/* ======================================================== */}
            {/* SECTION 1: ZOHO STATUS SCORECARD (6 Zoho Statuses)       */}
            {/* ======================================================== */}
            <div className="space-y-2 print-break-inside-avoid">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                <span className="text-xs font-bold uppercase tracking-wider text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                  <Award className="w-3.5 h-3.5 text-purple-500" />
                  Total Scorecard
                </span>
                <div className="flex items-center gap-2 flex-wrap">
                  <div className="inline-flex items-center gap-1.5 py-0.5 px-2 rounded-lg bg-zinc-100 dark:bg-zinc-800 text-xs">
                    <Zap className="w-3.5 h-3.5 text-[#34c4f2]" />
                    <span className="text-[11px] font-medium text-zinc-500 dark:text-zinc-400">Logged Hours</span>
                    <strong className="text-xs font-black text-zinc-900 dark:text-white">{cumulativeHours}h</strong>
                  </div>
                  <div className="inline-flex items-center gap-1.5 py-0.5 px-2 rounded-lg bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800 text-xs">
                    <Award className="w-3.5 h-3.5 text-purple-500" />
                    <span className="text-[11px] font-semibold text-purple-700 dark:text-purple-300">Overall Score</span>
                    <span className="text-xs font-black text-purple-600 dark:text-purple-400">{cumulativeScore}</span>
                    <span className="text-[10px] text-purple-400">/ 100</span>
                  </div>
                </div>
              </div>

              {/* 6 Interactive Status Cards for Zoho Projects */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {/* 1. Backlog */}
                <button
                  type="button"
                  onClick={() => setPopupCategory('Backlog')}
                  title={`Click to view all ${statusCounts['Backlog']} Backlog Tasks in a popup`}
                  className="py-2.5 px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-850 shadow-2xs flex flex-col justify-between gap-1 cursor-pointer transition-all hover:border-pink-400 dark:hover:border-pink-600 hover:bg-pink-50/20 dark:hover:bg-pink-950/20 hover:scale-[1.01] active:scale-[0.99] text-left group"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-pink-500 shrink-0" />
                    <span className="text-[11px] font-bold text-zinc-700 dark:text-zinc-300 uppercase tracking-wider truncate">
                      Backlog
                    </span>
                  </div>
                  <span className="text-xl sm:text-2xl font-black text-zinc-900 dark:text-white leading-none">
                    {statusCounts['Backlog']}
                  </span>
                </button>

                {/* 2. In Progress */}
                <button
                  type="button"
                  onClick={() => setPopupCategory('In Progress')}
                  title={`Click to view all ${statusCounts['In Progress']} In Progress Tasks in a popup`}
                  className="py-2.5 px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-850 shadow-2xs flex flex-col justify-between gap-1 cursor-pointer transition-all hover:border-amber-400 dark:hover:border-amber-600 hover:bg-amber-50/20 dark:hover:bg-amber-950/20 hover:scale-[1.01] active:scale-[0.99] text-left group"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" />
                    <span className="text-[11px] font-bold text-zinc-700 dark:text-zinc-300 uppercase tracking-wider truncate">
                      In Progress
                    </span>
                  </div>
                  <span className="text-xl sm:text-2xl font-black text-zinc-900 dark:text-white leading-none">
                    {statusCounts['In Progress']}
                  </span>
                </button>

                {/* 3. In QA Review */}
                <button
                  type="button"
                  onClick={() => setPopupCategory('In QA Review')}
                  title={`Click to view all ${statusCounts['In QA Review']} In QA Review Tasks in a popup`}
                  className="py-2.5 px-3 rounded-xl border border-sky-200 dark:border-sky-850 bg-sky-50/20 dark:bg-sky-950/20 shadow-2xs flex flex-col justify-between gap-1 cursor-pointer transition-all hover:border-sky-400 dark:hover:border-sky-600 hover:bg-sky-50/40 dark:hover:bg-sky-950/40 hover:scale-[1.01] active:scale-[0.99] text-left group"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-sky-500 shrink-0" />
                    <span className="text-[11px] font-bold text-sky-700 dark:text-sky-300 uppercase tracking-wider truncate">
                      In QA Review
                    </span>
                  </div>
                  <span className="text-xl sm:text-2xl font-black text-sky-600 dark:text-sky-400 leading-none">
                    {statusCounts['In QA Review']}
                  </span>
                </button>

                {/* 4. Completed */}
                <button
                  type="button"
                  onClick={() => setPopupCategory('Completed')}
                  title={`Click to view all ${statusCounts['Completed']} Completed Tasks in a popup`}
                  className="py-2.5 px-3 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-850 shadow-2xs flex flex-col justify-between gap-1 cursor-pointer transition-all hover:border-emerald-400 dark:hover:border-emerald-600 hover:bg-emerald-50/20 dark:hover:bg-emerald-950/20 hover:scale-[1.01] active:scale-[0.99] text-left group"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 shrink-0" />
                    <span className="text-[11px] font-bold text-zinc-700 dark:text-zinc-300 uppercase tracking-wider truncate">
                      Completed
                    </span>
                  </div>
                  <span className="text-xl sm:text-2xl font-black text-zinc-900 dark:text-white leading-none">
                    {statusCounts['Completed']}
                  </span>
                </button>

                {/* 5. Delay & Incomplete */}
                <button
                  type="button"
                  onClick={() => setPopupCategory('Delay & Incomplete')}
                  title={`Click to view all ${statusCounts['Delay & Incomplete']} Delay & Incomplete Tasks in a popup`}
                  className="py-2.5 px-3 rounded-xl border border-rose-200 dark:border-rose-900/60 bg-rose-50/15 dark:bg-rose-950/15 shadow-2xs flex flex-col justify-between gap-1 cursor-pointer transition-all hover:border-rose-400 dark:hover:border-rose-600 hover:bg-rose-50/40 dark:hover:bg-rose-950/30 hover:scale-[1.01] active:scale-[0.99] text-left group"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0" />
                    <span className="text-[11px] font-bold text-zinc-700 dark:text-zinc-300 uppercase tracking-wider truncate">
                      Delay & Incomp.
                    </span>
                  </div>
                  <span className="text-xl sm:text-2xl font-black text-zinc-900 dark:text-white leading-none">
                    {statusCounts['Delay & Incomplete']}
                  </span>
                </button>

                {/* 6. Delayed due to client */}
                <button
                  type="button"
                  onClick={() => setPopupCategory('Delayed due to client')}
                  title={`Click to view all ${statusCounts['Delayed due to client']} Client Delayed Tasks in a popup`}
                  className="py-2.5 px-3 rounded-xl border border-orange-200 dark:border-orange-900/60 bg-orange-50/15 dark:bg-orange-950/15 shadow-2xs flex flex-col justify-between gap-1 cursor-pointer transition-all hover:border-orange-400 dark:hover:border-orange-600 hover:bg-orange-50/40 dark:hover:bg-orange-950/30 hover:scale-[1.01] active:scale-[0.99] text-left group"
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="w-2.5 h-2.5 rounded-full bg-orange-500 shrink-0" />
                    <span className="text-[11px] font-bold text-orange-700 dark:text-orange-300 uppercase tracking-wider truncate">
                      Client Delayed
                    </span>
                  </div>
                  <span className="text-xl sm:text-2xl font-black text-orange-600 dark:text-orange-400 leading-none">
                    {statusCounts['Delayed due to client']}
                  </span>
                </button>
              </div>
            </div>

            {/* ======================================================== */}
            {/* SECTION 2: TILL-DATE SUMMARY                             */}
            {/* (Single clean paragraph highlighting recurring lacks)    */}
            {/* ======================================================== */}
            <div className="space-y-1 print-break-inside-avoid">
              <span className="text-xs font-bold uppercase tracking-wider text-purple-700 dark:text-purple-300 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-purple-500" />
                Till-Date Summary
              </span>
              <div className="p-3 sm:p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-800/50 border border-zinc-200/80 dark:border-zinc-800 shadow-2xs">
                <p className="text-xs sm:text-sm text-zinc-700 dark:text-zinc-200 leading-relaxed font-normal">
                  {simpleTillDateSummary}
                </p>
              </div>
            </div>

            {/* ======================================================== */}
            {/* SECTION 3: WEEKLY PERFORMANCE BREAKDOWN (PAGINATED: 10)  */}
            {/* ======================================================== */}
            <div className="space-y-1.5 pt-0.5 print-break-inside-avoid">
              <div className="flex items-center justify-between pb-1 border-b border-zinc-150 dark:border-zinc-800">
                <span className="text-xs font-bold uppercase tracking-wider text-zinc-600 dark:text-zinc-300 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-purple-500" />
                  Weekly Performance Breakdown
                </span>
                <span className="text-[11px] text-zinc-400 font-medium">
                  {weeklyReports.length} {weeklyReports.length === 1 ? 'Week' : 'Weeks'} Recorded
                </span>
              </div>

              <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden shadow-xs bg-white dark:bg-zinc-900">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-zinc-100/90 dark:bg-zinc-800/90 text-zinc-600 dark:text-zinc-400 text-[10px] uppercase font-bold tracking-wider border-b border-zinc-200 dark:border-zinc-700">
                    <tr>
                      <th className="py-2.5 px-4 w-[45%] min-w-[200px]">Week & Period</th>
                      <th className="py-2.5 px-4 w-[30%] min-w-[150px] text-center">Hours (Act / Plan)</th>
                      <th className="py-2.5 px-4 w-[25%] min-w-[100px] text-right">Weekly Score</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                    {weeklyReports.length === 0 ? (
                      <tr>
                        <td colSpan={3} className="py-8 text-center text-zinc-400">
                          <p className="font-semibold text-xs text-zinc-600 dark:text-zinc-400">
                            No weekly evaluations recorded.
                          </p>
                        </td>
                      </tr>
                    ) : (
                      visibleReports.map((w) => {
                        return (
                          <tr key={`${w.year}-W${w.weekNumber}`} className="hover:bg-zinc-50/60 dark:hover:bg-zinc-800/40">
                            <td className="py-3 px-4 font-bold text-zinc-900 dark:text-white">
                              <div className="flex flex-col">
                                <span className="text-xs font-black">Week {w.weekNumber}</span>
                                <span className="text-[10px] font-normal text-zinc-500 dark:text-zinc-400">
                                  {w.startDate} to {w.endDate}
                                </span>
                              </div>
                            </td>
                            <td className="py-3 px-4 text-center font-bold text-zinc-700 dark:text-zinc-200">
                              <span className="text-sky-600 dark:text-[#34c4f2] font-black">{w.totalActualHours}h</span>
                              <span className="text-zinc-400 font-normal text-[11px] ml-1">/ {w.totalPlannedHours}h</span>
                            </td>
                            <td className="py-3 px-4 text-right font-black text-xs text-purple-600 dark:text-purple-400">
                              {w.overallScore} <span className="text-[10px] text-zinc-400 font-normal">/ 100</span>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>

                {/* Pagination Controls (10 Weeks Per Page) */}
                {weeklyReports.length > WEEKS_PER_PAGE && (
                  <div className="px-4 py-3 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between bg-zinc-50/80 dark:bg-zinc-850/60 print-hide">
                    <span className="text-xs text-zinc-500 dark:text-zinc-400 font-medium">
                      Showing <strong className="text-zinc-800 dark:text-zinc-200">{(currentPage - 1) * WEEKS_PER_PAGE + 1}</strong> to <strong className="text-zinc-800 dark:text-zinc-200">{Math.min(currentPage * WEEKS_PER_PAGE, weeklyReports.length)}</strong> of <strong className="text-zinc-800 dark:text-zinc-200">{weeklyReports.length}</strong> weeks
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={currentPage === 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                        className="px-3 py-1.5 text-xs font-bold rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors flex items-center gap-1"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Previous</span>
                      </button>
                      <span className="text-xs font-bold px-2 text-zinc-700 dark:text-zinc-200">
                        Page {currentPage} of {totalPages}
                      </span>
                      <button
                        type="button"
                        disabled={currentPage === totalPages}
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                        className="px-3 py-1.5 text-xs font-bold rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors flex items-center gap-1"
                      >
                        <span>Next</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* ======================================================== */}
          {/* POPUP DIALOG FOR SELECTED ZOHO STATUS TASKS              */}
          {/* ======================================================== */}
          {popupCategory && (
            <div
              role="dialog"
              aria-modal="true"
              data-testid="category-task-popup"
              className="fixed inset-0 z-60 bg-black/70 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4 md:p-6 print-hide"
              onClick={() => setPopupCategory(null)}
            >
              <div
                className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl w-full max-w-6xl xl:max-w-7xl h-[88vh] max-h-[92vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150"
                onClick={(e) => e.stopPropagation()}
              >
                {/* Popup Header */}
                <div className="px-5 py-4 border-b border-zinc-200/80 dark:border-zinc-800 flex items-center justify-between gap-4 bg-zinc-50/90 dark:bg-zinc-900/90 backdrop-blur-md shrink-0">
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div
                      className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 shadow-xs ${
                        popupCategory === 'Completed'
                          ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                          : popupCategory === 'In QA Review'
                          ? 'bg-sky-500/10 text-sky-600 dark:text-sky-400 border border-sky-500/20'
                          : popupCategory === 'In Progress'
                          ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20'
                          : popupCategory === 'Delayed due to client'
                          ? 'bg-orange-500/10 text-orange-600 dark:text-orange-400 border border-orange-500/20'
                          : popupCategory === 'Backlog'
                          ? 'bg-pink-500/10 text-pink-600 dark:text-pink-400 border border-pink-500/20'
                          : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
                      }`}
                    >
                      {popupCategory === 'Completed' && <CheckCircle2 className="w-5 h-5" />}
                      {popupCategory === 'In QA Review' && <ShieldCheck className="w-5 h-5" />}
                      {popupCategory === 'In Progress' && <BarChart3 className="w-5 h-5" />}
                      {popupCategory === 'Delayed due to client' && <Clock3 className="w-5 h-5" />}
                      {popupCategory === 'Backlog' && <FolderArchive className="w-5 h-5" />}
                      {popupCategory === 'Delay & Incomplete' && <AlertTriangle className="w-5 h-5" />}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <h3 className="text-base sm:text-lg font-black text-zinc-900 dark:text-white tracking-tight">
                          {popupCategory} Tasks
                        </h3>
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-black shrink-0 bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700">
                          {popupTasks.length} {popupTasks.length === 1 ? 'Task' : 'Tasks'} across {groupedPopupTasks.length} {groupedPopupTasks.length === 1 ? 'Date' : 'Dates'}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 truncate">
                        {popupCategory === 'Completed' && 'All completed tasks across recorded evaluation history.'}
                        {popupCategory === 'In QA Review' && 'Tasks currently submitted for quality assurance or code review.'}
                        {popupCategory === 'In Progress' && 'Tasks actively being worked on in development.'}
                        {popupCategory === 'Delayed due to client' && 'Tasks blocked or pending external client feedback/requirements.'}
                        {popupCategory === 'Backlog' && 'Queued backlog items pending sprint assignment.'}
                        {popupCategory === 'Delay & Incomplete' && 'Tasks evaluated as overdue past allowed tolerances.'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPopupCategory(null)}
                    className="p-2 rounded-xl text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer shrink-0"
                    title="Close"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Popup Table Container */}
                <div className="p-3 sm:p-5 flex-1 min-h-0 overflow-y-auto">
                  {popupTasks.length === 0 ? (
                    <div className="py-16 text-center text-zinc-400 dark:text-zinc-500">
                      <p className="font-semibold text-sm">No tasks found in this category.</p>
                    </div>
                  ) : (
                    <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden shadow-xs bg-white dark:bg-zinc-900">
                      <table className="w-full text-left text-xs border-collapse">
                        <thead className="bg-zinc-100/95 dark:bg-zinc-800/95 text-zinc-600 dark:text-zinc-400 text-[10px] uppercase font-bold tracking-wider sticky top-0 z-20 backdrop-blur-md border-b border-zinc-200 dark:border-zinc-700">
                          <tr>
                            <th className="py-3 px-4 w-[42%] min-w-[320px]">Task Name</th>
                            <th className="py-3 px-4 w-[24%] min-w-[180px]">Project</th>
                            <th className="py-3 px-4 w-[16%] min-w-[140px] text-center">Hours (Act / Plan)</th>
                            <th className="py-3 px-4 w-[10%] min-w-[100px] text-center">Status</th>
                            <th className="py-3 px-4 w-[8%] min-w-[80px] text-right">Score</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                          {groupedPopupTasks.map((group) => (
                            <React.Fragment key={group.date}>
                              {/* Date Group Header Row */}
                              <tr className="bg-zinc-100/90 dark:bg-zinc-800/90 border-y border-zinc-200/90 dark:border-zinc-700/80 sticky top-[37px] z-10 backdrop-blur-md">
                                <td colSpan={5} className="py-2.5 px-4">
                                  <div className="flex items-center justify-between text-xs font-bold">
                                    <div className="flex items-center gap-2 text-zinc-900 dark:text-white">
                                      <Calendar className="w-3.5 h-3.5 text-[#34c4f2]" />
                                      <span className="text-xs font-black tracking-tight">{formatDisplayDate(group.date)}</span>
                                      {group.date !== 'Undated' && (
                                        <span className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 bg-white dark:bg-zinc-900 px-2 py-0.5 rounded-md border border-zinc-200 dark:border-zinc-700">
                                          {group.date}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[11px] text-zinc-500 dark:text-zinc-400 font-semibold flex items-center gap-2">
                                      <span className="px-2.5 py-0.5 rounded-md bg-white dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700 font-bold">
                                        {group.tasks.length} {group.tasks.length === 1 ? 'task' : 'tasks'}
                                      </span>
                                      <span>•</span>
                                      <span className="text-sky-600 dark:text-[#34c4f2] font-black">
                                        {group.totalActualHours}h logged
                                      </span>
                                    </div>
                                  </div>
                                </td>
                              </tr>

                              {/* Task Rows for this date */}
                              {group.tasks.map((t, tIdx) => {
                                const scoreNum = Number(t.evaluation?.overallScore);
                                const hasScore = t.evaluation?.overallScore != null && !Number.isNaN(scoreNum);
                                const scoreColor = hasScore
                                  ? scoreNum >= 8
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : scoreNum >= 5
                                    ? 'text-amber-500 dark:text-amber-400'
                                    : 'text-rose-500 dark:text-rose-400'
                                  : 'text-zinc-400';

                                return (
                                  <tr
                                    key={`${t.id || t.zohoTaskId || t.taskName}-${t.taskDate || ''}-${tIdx}`}
                                    className="hover:bg-zinc-50/80 dark:hover:bg-zinc-800/40 transition-colors group"
                                  >
                                    <td className="py-3 px-4 font-semibold text-zinc-900 dark:text-white">
                                      <div className="flex flex-col gap-1">
                                        <div className="flex items-center gap-1.5 leading-snug">
                                          <span className="group-hover:text-sky-600 dark:group-hover:text-[#34c4f2] transition-colors">
                                            {t.taskName}
                                          </span>
                                          {!hideZohoLink && t.zohoLink && (
                                            <a
                                              href={t.zohoLink}
                                              target="_blank"
                                              rel="noopener noreferrer"
                                              className="p-1 text-zinc-400 hover:text-[#34c4f2] transition-colors rounded hover:bg-zinc-100 dark:hover:bg-zinc-800 shrink-0"
                                              title="Open in Zoho Projects"
                                            >
                                              <ExternalLink className="w-3.5 h-3.5" />
                                            </a>
                                          )}
                                        </div>
                                        {t.taskDate && (
                                          <span className="text-[10px] text-zinc-400 dark:text-zinc-500 font-mono">
                                            Date: {t.taskDate}
                                          </span>
                                        )}
                                      </div>
                                    </td>
                                    <td className="py-3 px-4 text-zinc-600 dark:text-zinc-300 font-medium">
                                      {t.projectName}
                                    </td>
                                    <td className="py-3 px-4 text-center font-bold text-zinc-700 dark:text-zinc-200 whitespace-nowrap">
                                      <span className="text-zinc-900 dark:text-white font-black">
                                        {t.actualMinutes != null ? formatMinutesToClock(t.actualMinutes) : formatZohoDurationToClock(t.actualHours)} hrs
                                      </span>
                                      <span className="text-zinc-400 dark:text-zinc-500 font-normal text-[11px] ml-1">
                                        / {t.plannedMinutes != null ? formatMinutesToClock(t.plannedMinutes) : formatZohoDurationToClock(t.plannedHours)} hrs
                                      </span>
                                    </td>
                                    <td className="py-3 px-4 text-center whitespace-nowrap">
                                      <span className="px-2.5 py-1 rounded-md text-[10px] font-bold inline-block bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-700">
                                        {t.zohoStatus}
                                      </span>
                                    </td>
                                    <td className="py-3 px-4 text-right font-black text-sm whitespace-nowrap">
                                      <span className={scoreColor}>
                                        {hasScore ? t.evaluation!.overallScore : 'N/A'}
                                      </span>
                                    </td>
                                  </tr>
                                );
                              })}
                            </React.Fragment>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Popup Footer */}
                <div className="px-5 py-3.5 border-t border-zinc-200/80 dark:border-zinc-800 flex items-center justify-between bg-zinc-50/80 dark:bg-zinc-900/80 backdrop-blur-md shrink-0">
                  <span className="text-xs text-zinc-500 dark:text-zinc-400 font-medium">
                    Showing <strong className="text-zinc-700 dark:text-zinc-200">{popupTasks.length}</strong> tasks across <strong className="text-zinc-700 dark:text-zinc-200">{groupedPopupTasks.length}</strong> active dates
                  </span>
                  <button
                    type="button"
                    data-testid="close-popup-card-btn"
                    onClick={() => setPopupCategory(null)}
                    className="px-6 py-2 text-xs font-bold rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-zinc-100 transition-colors cursor-pointer shadow-xs"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Modal Footer */}
          <div className="p-4 border-t border-zinc-100 dark:border-zinc-800 flex justify-end bg-zinc-50/50 dark:bg-zinc-900/50 sticky bottom-0 print-hide">
            <button
              type="button"
              onClick={onClose}
              className="px-6 py-2.5 text-xs font-bold rounded-xl bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-zinc-100 transition-colors cursor-pointer shadow-xs"
            >
              Close Report
            </button>
          </div>
        </div>
      </div>
    </>
  );

  if (!mounted) return null;
  return createPortal(modalContent, document.body);
}

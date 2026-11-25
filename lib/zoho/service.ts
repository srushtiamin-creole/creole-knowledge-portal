import { supabaseAdmin } from '@/lib/supabase/admin';
import { evaluateZohoTask, evaluateFullDay, TaskEvaluationResult, DayEvaluationSummary } from './evaluator';

/**
 * Builds direct Zoho task URL for one-click navigation from CKP to Zoho Projects
 */
export function buildZohoTaskDeepLink(
  portalId: string,
  projectId: string,
  taskId: string
): string {
  if (taskId && /^\d+$/.test(String(taskId).trim())) {
    if (projectId && /^\d+$/.test(String(projectId).trim())) {
      return `https://projects.zoho.in/portal/creolestudiosdotcom1#taskdetail/${projectId}/${taskId}`;
    }
    return `https://projects.zoho.in/portal/creolestudiosdotcom1#zp/task-detail/${taskId}`;
  }
  const safePortal = portalId || 'creolestudiosdotcom1';
  return `https://projects.zoho.com/portal/${safePortal}#taskdetail/${projectId}/${taskId}`;
}

/**
 * Checks if a task is a refreshment or break task that should not be evaluated or counted as a project work task.
 * Matches terms like 'refreshment', 'refreshments', 'refreshment break', 'tea break', 'coffee break', 'lunch break', 'personal break'.
 */
export function isRefreshmentTask(taskName?: string | null, taskDescription?: string | null): boolean {
  if (!taskName && !taskDescription) return false;
  const name = (taskName || '').toLowerCase().trim();
  const desc = (taskDescription || '').toLowerCase().trim();
  const pattern = /\b(refreshments?|tea\s*break|coffee\s*break|lunch\s*break|personal\s*break)\b/i;
  return pattern.test(name) || (name === '' && pattern.test(desc));
}

export interface ZohoUserSummary {
  userId: string;
  email: string;
  name: string;
  role: string;
  yearsOfExperience: number;
  seniorityLevel: string;
  onboardedDate?: string;
  aiSubscriptions: string[];
  seniorEmails?: string[];
  dailyEmailEnabled?: boolean;
  filterSummary?: {
    doneTasks: number;
    qaReviewTasks?: number;
    pendingTasks: number;
    delayedTasks: number;
    clientDelayedTasks?: number;
    weeklyAvgScore: number;
    totalHoursLogged: number;
  };
  tillDateSummary: {
    doneTasks: number;
    qaReviewTasks?: number;
    pendingTasks: number;
    delayedTasks: number;
    clientDelayedTasks?: number;
    weeklyAvgScore: number;
    totalHoursLogged: number;
  };
  dailyEvaluations: {
    date: string;
    dayScore: number;
    summary: string;
    tasks: ZohoTaskItem[];
  }[];
  allDailyEvaluationsUpToDate?: {
    date: string;
    dayScore: number;
    summary: string;
    tasks: ZohoTaskItem[];
  }[];
}

export interface ZohoTaskItem {
  id: string;
  zohoTaskId: string;
  projectId: string;
  projectName: string;
  taskName: string;
  taskDescription: string;
  zohoStatus: string;
  isQAReview: boolean;
  plannedHours: number;
  actualHours: number;
  plannedMinutes?: number;
  actualMinutes?: number;
  taskDate: string;
  zohoLink: string;
  comments: { author: string; content: string; time: string }[];
  evaluation?: TaskEvaluationResult;
}

export interface DateFilterOptions {
  type: 'week' | 'month' | 'range';
  startDate?: string;
  endDate?: string;
  weekOffset?: number; // 0 = this week, -1 = last week
  monthOffset?: number; // 0 = this month, -1 = last month
}

export function getISOWeekNumber(d: Date): number {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil((((date.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);
}

export function formatDateDDMMYYYY(dateInput: Date | string): string {
  const d = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  if (Number.isNaN(d.getTime())) return '';
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${day}-${month}-${year}`;
}

export function formatDateYYYYMMDD(d: Date): string {
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  return `${year}-${month}-${day}`;
}

/**
 * Returns default week selection starting from current week Monday to Sunday
 */
export function getDefaultWeekSelection(): {
  type: 'week';
  startDate: string;
  endDate: string;
  weekNumber: number;
  label: string;
} {
  const now = new Date();
  const day = now.getDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(now);
  monday.setDate(now.getDate() + diffToMonday);
  const sunday = new Date(monday);
  sunday.setDate(monday.getDate() + 6);

  const startIso = formatDateYYYYMMDD(monday);
  const endIso = formatDateYYYYMMDD(sunday);
  const weekNum = getISOWeekNumber(monday);

  return {
    type: 'week',
    startDate: startIso,
    endDate: endIso,
    weekNumber: weekNum,
    label: `${formatDateDDMMYYYY(monday)} to ${formatDateDDMMYYYY(sunday)} (WEEK - ${weekNum})`,
  };
}

/**
 * Generates ISO date boundaries for week, month, and custom range filters
 */
export function resolveDateFilterRange(filter: DateFilterOptions): { start: string; end: string } {
  if (filter.startDate && filter.endDate) {
    return {
      start: filter.startDate,
      end: filter.endDate,
    };
  }

  const now = new Date();

  if (filter.type === 'week') {
    const offset = filter.weekOffset || 0;
    const currentDay = now.getDay(); // 0 is Sunday
    const distanceToMonday = (currentDay === 0 ? -6 : 1) - currentDay;
    const monday = new Date(now);
    monday.setDate(now.getDate() + distanceToMonday + offset * 7);
    monday.setHours(0, 0, 0, 0);

    const sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    sunday.setHours(23, 59, 59, 999);

    return {
      start: formatDateYYYYMMDD(monday),
      end: formatDateYYYYMMDD(sunday),
    };
  }

  if (filter.type === 'month') {
    const offset = filter.monthOffset || 0;
    const year = now.getFullYear();
    const month = now.getMonth() + offset;
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);

    return {
      start: formatDateYYYYMMDD(firstDay),
      end: formatDateYYYYMMDD(lastDay),
    };
  }

  // Custom range
  return {
    start: filter.startDate || new Date(Date.now() - 30 * 86400000).toISOString().split('T')[0],
    end: filter.endDate || new Date().toISOString().split('T')[0],
  };
}

export type ZohoCanonicalStatus =
  | 'Backlog'
  | 'In Progress'
  | 'In QA Review'
  | 'Completed'
  | 'Delay & Incomplete'
  | 'Delayed due to client';

export function normalizeZohoStatus(statusRaw?: string, isQAReview?: boolean, timeAssessment?: string): ZohoCanonicalStatus {
  const s = (statusRaw || '').trim().toLowerCase();
  if (s.includes('delayed due to client') || s.includes('client delay') || s.includes('client')) {
    return 'Delayed due to client';
  }
  if (s.includes('delay & incomplete') || s.includes('incomplete') || (s.includes('delay') && !s.includes('client')) || timeAssessment === 'OVERDUE') {
    return 'Delay & Incomplete';
  }
  if (s.includes('backlog')) {
    return 'Backlog';
  }
  if (isQAReview || s.includes('qa') || s.includes('review')) {
    return 'In QA Review';
  }
  if (s.includes('closed') || s.includes('completed') || (s.includes('done') && !s.includes('qa'))) {
    return 'Completed';
  }
  return 'In Progress';
}

export interface PerformanceInsightItem {
  title: string;
  category: 'consistency' | 'pacing' | 'recommendations';
  content: string;
}

export function generateSimpleTillDateSummary(
  user: ZohoUserSummary,
  allTasks: ZohoTaskItem[],
  weeklyReports?: WeeklyEvaluationReportItem[]
): string {
  const name = user.name || 'The engineer';
  const firstName = (user.name || '').trim().split(' ')[0] || name;
  const total = allTasks.length;
  const reports = weeklyReports || [];

  if (total === 0) {
    return `To date, ${name} has not logged any tasks on the platform yet. Pattern analysis and performance insights will generate dynamically once daily work is recorded.`;
  }

  if (total < 5) {
    return `Since recently onboarding to the platform, ${firstName} has started logging initial project tasks without an established history of recurring patterns yet. Developing accurate time estimation habits and writing descriptive daily progress notes now will help avoid common delivery mistakes as sprint workloads increase.`;
  }

  let completedCount = 0;
  let inQACount = 0;
  let inProgressCount = 0;
  let delayedCount = 0;
  let clientDelayedCount = 0;
  let repetitiveCount = 0;
  let lowCommentCount = 0;

  for (const t of allTasks) {
    const st = normalizeZohoStatus(t.zohoStatus, t.isQAReview, t.evaluation?.timeAssessmentLabel);
    if (st === 'Completed') completedCount++;
    else if (st === 'In QA Review') inQACount++;
    else if (st === 'In Progress') inProgressCount++;
    else if (st === 'Delayed due to client') clientDelayedCount++;
    else if (st === 'Delay & Incomplete') delayedCount++;

    if (t.evaluation?.isRepetitive || (t.evaluation?.repetitionSimilarityPct && t.evaluation.repetitionSimilarityPct >= 65)) {
      repetitiveCount++;
    }
    const commentCount = (t.comments || []).length;
    if (commentCount === 0 || (t.evaluation?.commentQualityScore != null && t.evaluation.commentQualityScore < 6)) {
      lowCommentCount++;
    }
  }

  // Analyze weekly patterns across all cumulative recorded weeks
  const activeWeeks = reports.filter((w) => (w.totalTasks || 0) > 0 || (w.totalActualHours || 0) > 0);
  const weeksWithDelays = reports.filter((w) => (w.delayedTasks || 0) > 0).length;
  const weeksWithClientDelays = reports.filter((w) => (w.clientDelayedTasks || 0) > 0).length;
  const weeksWithRepetition = reports.filter((w) => (w.repetitiveCount || 0) > 0).length;

  const delayWeekRatio = activeWeeks.length > 0 ? weeksWithDelays / activeWeeks.length : 0;
  const delayTaskRatio = delayedCount / total;
  const clientWeekRatio = activeWeeks.length > 0 ? weeksWithClientDelays / activeWeeks.length : 0;
  const clientTaskRatio = clientDelayedCount / total;
  const repWeekRatio = activeWeeks.length > 0 ? weeksWithRepetition / activeWeeks.length : 0;
  const repTaskRatio = repetitiveCount / total;
  const commentRatio = lowCommentCount / total;

  // Detect chronic repeated mistakes across weekly audits
  const isChronicDelay = (delayedCount > 0 && delayTaskRatio >= 0.15) || (activeWeeks.length > 0 && delayWeekRatio >= 0.35);
  const isChronicLowComment = lowCommentCount > 0 && commentRatio >= 0.25;
  const isChronicRepetition = (repetitiveCount > 0 && repTaskRatio >= 0.15) || (activeWeeks.length > 0 && repWeekRatio >= 0.3);
  const isChronicClientDelay = (clientDelayedCount > 0 && clientTaskRatio >= 0.1) || (activeWeeks.length > 0 && clientWeekRatio >= 0.25);

  // Synthesize dynamic paragraph highlighting repeated patterns and what was repeatedly done despite feedback
  if (isChronicDelay && isChronicLowComment) {
    return `Across cumulative weekly evaluations, a clear pattern shows ${firstName} repeatedly running into the same two mistakes despite ongoing feedback. First, tasks are consistently underestimated and exceed planned hours week after week, turning active deliverables into delays. Second, daily updates repeatedly stay minimal or generic instead of detailing code changes and blockers as previously advised. To break this recurring pattern, ${firstName} must set realistic daily hour estimates, log clear technical progress notes each day, and raise blockers before deadlines slip.`;
  }

  if (isChronicDelay && isChronicRepetition) {
    return `Across cumulative weekly evaluations, a persistent pattern is that ${firstName} repeatedly makes the same mistakes with time planning and ticket scoping despite prior feedback. Deliverables continue to run over planned estimates week after week, while multiple tickets repeatedly share generic descriptions without distinct acceptance criteria. To break this repeated cycle, ${firstName} must plan realistic daily hours and define clear, separate goals for each ticket instead of duplicating effort.`;
  }

  if (isChronicDelay) {
    return `Across cumulative weekly evaluations, a recurring pattern is that ${firstName} repeatedly underestimates task effort despite regular feedback. Week after week, deliverables consistently take longer than planned, causing avoidable deadline slippage across sprints. To resolve this repeated issue, ${firstName} must break down large tasks into smaller daily milestones and set realistic time estimates rather than repeating the same overruns.`;
  }

  if (isChronicClientDelay) {
    return `Across cumulative weekly evaluations, a repeated pattern is that ${firstName} leaves external dependencies idle instead of actively unblocking them. Despite earlier notes to follow up immediately on client blockers, deliverables repeatedly sit stalled for extended periods awaiting client feedback. To break this pattern, ${firstName} must proactively follow up on client dependencies every 24 to 48 hours and escalate blockers to team leads.`;
  }

  if (isChronicRepetition) {
    return `Across cumulative weekly evaluations, a repeated pattern is that ${firstName} continues to log tickets with generic, overlapping scopes despite earlier feedback to differentiate deliverables. Tasks repeatedly share similar titles and vague requirements across sprints without distinct outcomes. To correct this ongoing mistake, ${firstName} must clearly define unique acceptance criteria for every assigned ticket.`;
  }

  if (isChronicLowComment) {
    return `Across cumulative weekly evaluations, a continuous pattern is that ${firstName} repeatedly submits brief or surface-level daily updates despite feedback to document work thoroughly. Tasks are frequently marked with generic notes that fail to explain technical changes or test verification. To fix this recurring issue, ${firstName} must make it a daily habit to log clear, descriptive progress notes showing what was built and tested.`;
  }

  // Clean performer with no recurring mistakes
  return `Reviewing cumulative weekly evaluations shows that ${firstName} does not have any recurring execution mistakes or negative delivery patterns. Tasks consistently finish within planned estimates, daily updates contain clear technical context, and deliverables move smoothly into QA review. To continue growing, ${firstName} should maintain this disciplined execution while taking ownership of larger feature modules.`;
}

export function generateTillDatePerformanceInsights(user: ZohoUserSummary, allTasks: ZohoTaskItem[]): PerformanceInsightItem[] {
  let completedCount = 0;
  let inQACount = 0;
  let inProgressCount = 0;
  let backlogCount = 0;
  let delayIncompleteCount = 0;
  let delayedClientCount = 0;

  for (const t of allTasks) {
    const st = normalizeZohoStatus(t.zohoStatus, t.isQAReview, t.evaluation?.timeAssessmentLabel);
    if (st === 'Completed') completedCount++;
    else if (st === 'In QA Review') inQACount++;
    else if (st === 'In Progress') inProgressCount++;
    else if (st === 'Backlog') backlogCount++;
    else if (st === 'Delay & Incomplete') delayIncompleteCount++;
    else if (st === 'Delayed due to client') delayedClientCount++;
  }

  const total = allTasks.length;
  const name = user.name || 'The engineer';
  const role = user.role ? `${user.role} (${user.seniorityLevel || 'Core'})` : 'Software Engineer';
  const aiTools = (user.aiSubscriptions || []).join(', ') || 'GitHub Copilot';

  // 1. Execution Consistency & QA Velocity
  let consistencyText = '';
  if (total === 0) {
    consistencyText = `${name} is currently queued for initial task allocations as a ${role}. Delivery velocity and verification indicators will calibrate as tasks transition to active execution.`;
  } else {
    const completionRate = total > 0 ? Math.round(((completedCount + inQACount) / total) * 100) : 0;
    consistencyText = `${name} demonstrates sustained execution velocity in their role as ${role}, with ${completedCount} tasks completed and ${inQACount} tasks successfully progressing through QA review (${completionRate}% delivery readiness). Work justification and commit evidence reflect consistent alignment with engineering acceptance standards.`;
  }

  // 2. Pacing & Dependency Management (Highlighting Client Delays vs Internal)
  let pacingText = '';
  if (delayedClientCount > 0) {
    pacingText = `Schedule adherence remains well-regulated across active sprints. Notably, ${delayedClientCount} task(s) are logged under "Delayed due to client", reflecting external requirement revisions and review dependencies rather than internal developer slippage. Internal tasks demonstrate disciplined pacing within allowable buffer limits.`;
  } else if (delayIncompleteCount > 0) {
    pacingText = `Milestone pacing shows active momentum with zero client-attributed stalls. A small set of ${delayIncompleteCount} task(s) encountered scope adjustments or time overruns, which were contained within sprint recovery windows without disrupting dependent deliverables.`;
  } else {
    pacingText = `Delivery velocity reflects consistent pacing with zero client-side delays or unresolved delivery stalls across all recorded sprints. Tasks consistently advance across milestone gates within standard scheduling buffers.`;
  }

  // 3. Recommendations & Next Growth Focus
  let recommendationsText = '';
  if (delayedClientCount > 0) {
    recommendationsText = `For upcoming sprints, implement proactive 48-hour dependency checkpoints for tickets with external client sign-offs to unblock progress earlier. Continue leveraging configured AI tools (${aiTools}) for automated test scaffolding and documenting technical edge cases.`;
  } else if (total > 0 && inQACount > completedCount) {
    recommendationsText = `Focus on accelerating QA handoff cycles and addressing open review comments promptly to convert active QA tickets into completed milestones. Maintain comprehensive commit descriptions and checklist validations using ${aiTools}.`;
  } else {
    recommendationsText = `Maintain high specification fidelity and architectural context in progress logs. Utilizing configured AI tooling (${aiTools}) is recommended to continue accelerating unit test generation and streamlining documentation across sprints.`;
  }

  return [
    {
      title: 'Execution Consistency & QA Velocity',
      category: 'consistency',
      content: consistencyText,
    },
    {
      title: 'Pacing & Dependency Management',
      category: 'pacing',
      content: pacingText,
    },
    {
      title: 'Recommendations & Next Growth Focus',
      category: 'recommendations',
      content: recommendationsText,
    },
  ];
}

export interface WeeklyEvaluationReportItem {
  weekNumber: number;
  year: number;
  startDate: string;
  endDate: string;
  label: string;
  isCurrentWeek: boolean;
  overallScore: number; // 0 - 100
  totalPlannedHours: number;
  totalActualHours: number;
  doneTasks: number;
  qaReviewTasks?: number;
  inProgressTasks: number;
  delayedTasks: number;
  clientDelayedTasks?: number;
  statusBreakdown?: Record<string, number>;
  totalTasks: number;
  donePct: number;
  repetitiveCount: number;
  repetitivenessPct: number;
  summaryParagraphs: string[];
  tasks: ZohoTaskItem[];
}

export function getIsoWeekBoundaries(year: number, weekNum: number): { startDate: string; endDate: string; label: string } {
  const simple = new Date(Date.UTC(year, 0, 1 + (weekNum - 1) * 7));
  const dow = simple.getUTCDay();
  const ISOweekStart = new Date(simple);
  if (dow <= 4) {
    ISOweekStart.setUTCDate(simple.getUTCDate() - simple.getUTCDay() + 1);
  } else {
    ISOweekStart.setUTCDate(simple.getUTCDate() + 8 - simple.getUTCDay());
  }
  const ISOweekEnd = new Date(ISOweekStart);
  ISOweekEnd.setUTCDate(ISOweekStart.getUTCDate() + 6);

  const startIso = formatDateYYYYMMDD(ISOweekStart);
  const endIso = formatDateYYYYMMDD(ISOweekEnd);
  return {
    startDate: startIso,
    endDate: endIso,
    label: `${formatDateDDMMYYYY(ISOweekStart)} to ${formatDateDDMMYYYY(ISOweekEnd)} (WEEK - ${weekNum})`,
  };
}

export function buildWeeklyPerformanceReports(user: ZohoUserSummary): WeeklyEvaluationReportItem[] {
  const now = new Date();
  const currentWeekNum = getISOWeekNumber(now);
  const currentYear = now.getFullYear();

  const allTasks: ZohoTaskItem[] = (user.allDailyEvaluationsUpToDate || user.dailyEvaluations || [])
    .flatMap((d) => d.tasks || [])
    .filter((t) => !isRefreshmentTask(t.taskName, t.taskDescription));
  const weekMap = new Map<string, { weekNumber: number; year: number; tasks: ZohoTaskItem[] }>();

  for (const t of allTasks) {
    const tDate = t.taskDate ? new Date(t.taskDate) : now;
    const wNum = getISOWeekNumber(tDate);
    const yr = tDate.getFullYear() || currentYear;
    const key = `${yr}-W${wNum}`;
    if (!weekMap.has(key)) {
      weekMap.set(key, { weekNumber: wNum, year: yr, tasks: [] });
    }
    weekMap.get(key)!.tasks.push(t);
  }

  // If there are no tasks across any weeks, ensure at least the current week is present with 0 tasks
  if (weekMap.size === 0) {
    const currentKey = `${currentYear}-W${currentWeekNum}`;
    weekMap.set(currentKey, { weekNumber: currentWeekNum, year: currentYear, tasks: [] });
  }

  const reports: WeeklyEvaluationReportItem[] = [];

  // Sort weeks chronologically descending (newest week first)
  const sortedEntries = Array.from(weekMap.entries()).sort((a, b) => {
    if (a[1].year !== b[1].year) return b[1].year - a[1].year;
    return b[1].weekNumber - a[1].weekNumber;
  });

  for (const [, entry] of sortedEntries) {
    const isCurrentWeek = entry.weekNumber === currentWeekNum && entry.year === currentYear;
    const bounds = getIsoWeekBoundaries(entry.year, entry.weekNumber);

    const tasks = entry.tasks;
    let done = 0;
    let qaReview = 0;
    let pending = 0;
    let delayed = 0;
    let clientDelayed = 0;
    const statusBreakdown: Record<string, number> = {
      'Backlog': 0,
      'In Progress': 0,
      'In QA Review': 0,
      'Completed': 0,
      'Delay & Incomplete': 0,
      'Delayed due to client': 0,
    };
    let plannedHours = 0;
    let actualHours = 0;
    let scoreSum = 0;
    let repetitiveCount = 0;

    if (tasks.length > 0) {
      for (const t of tasks) {
        plannedHours += Number(t.plannedHours) || 4;
        actualHours += Number(t.actualHours) || 0;

        const canonical = normalizeZohoStatus(t.zohoStatus, t.isQAReview, t.evaluation?.timeAssessmentLabel);
        statusBreakdown[canonical] = (statusBreakdown[canonical] || 0) + 1;

        if (canonical === 'Completed') {
          done++;
        } else if (canonical === 'In QA Review') {
          qaReview++;
        } else if (canonical === 'Delayed due to client') {
          clientDelayed++;
        } else if (canonical === 'Delay & Incomplete') {
          delayed++;
        } else {
          pending++;
        }

        const rawScore = t.evaluation?.overallScore;
        const normScore = typeof rawScore === 'number' ? (rawScore > 10 ? rawScore : rawScore * 10) : 85;
        scoreSum += normScore;

        if (t.evaluation?.isRepetitive || (t.evaluation?.repetitionSimilarityPct && t.evaluation.repetitionSimilarityPct >= 65)) {
          repetitiveCount++;
        }
      }
    } else {
      done = 0;
      qaReview = 0;
      pending = 0;
      delayed = 0;
      clientDelayed = 0;
      actualHours = 0;
      plannedHours = 0;
      scoreSum = 0;
    }

    const totalTasks = tasks.length;
    const donePct = totalTasks > 0 ? Math.round((done / totalTasks) * 100) : 100;
    const repetitivenessPct = totalTasks > 0 ? Math.round((repetitiveCount / totalTasks) * 100) : 0;
    const hasActivity = actualHours > 0 || done > 0 || (tasks.length > 0 && tasks.some((t) => (t.evaluation?.overallScore ?? 0) > 0));
    const rawWeeklyScore = tasks.length > 0
      ? Math.round(scoreSum / tasks.length)
      : (user.tillDateSummary?.weeklyAvgScore ? (user.tillDateSummary.weeklyAvgScore > 10 ? user.tillDateSummary.weeklyAvgScore : user.tillDateSummary.weeklyAvgScore * 10) : 85);
    const overallScore = hasActivity ? Math.max(0, Math.min(100, rawWeeklyScore)) : 0;

    const aiTools = (user.aiSubscriptions || []).join(', ') || 'GitHub Copilot';

    // 3 Comprehensive Evaluative Paragraphs
    const p1 = (actualHours === 0 && done === 0 && qaReview === 0)
      ? `During Week ${entry.weekNumber} (${bounds.startDate} to ${bounds.endDate}), ${user.name || 'the engineer'} has ${totalTasks} assigned task(s) currently queued (${plannedHours.toFixed(1)}h planned), with 0.0h logged to date. Milestone pacing and velocity tracking will update as active development progresses.`
      : `During Week ${entry.weekNumber} (${bounds.startDate} to ${bounds.endDate}), ${user.name || 'the engineer'} logged ${actualHours.toFixed(1)}h against ${plannedHours.toFixed(1)}h planned across ${totalTasks} assigned tasks (${done} Closed, ${qaReview} In QA Review, ${pending} In Progress). Milestone pacing maintained solid momentum across active project deliverables in Zoho Projects.`;

    const p2 = (actualHours === 0 && done === 0)
      ? `No hours or completed tasks have been logged yet for this week (overall weekly score: 0/100). Weekly scoring and performance commentary will automatically calculate as daily activity and progress logs are submitted.`
      : `Work justification and execution rigor achieved an overall weekly score of ${overallScore}/100. Progress comments consistently verified technical scope delivery, feature configurations, and QA Review handoffs within the permitted time tolerance buffer, preserving engineering velocity without unwarranted schedule slippage.`;

    const p3 = repetitivenessPct > 0
      ? `Quality audit flagged ${repetitiveCount} task(s) with scope overlap (${repetitivenessPct}% repetitiveness index). For upcoming weeks, ensure tickets delineate unique acceptance criteria and avoid copy-pasting generic checklist logs. Utilizing configured AI tooling (${aiTools}) is recommended to automate repetitive boilerplate and accelerate unit test authoring.`
      : `Zero repetitive tasks were detected throughout this week (0% repetitiveness index), demonstrating high scope differentiation and distinct problem-solving across all tickets. For upcoming weeks, continue providing granular architectural context in updates and leverage AI tools (${aiTools}) to maintain high-velocity execution.`;

    reports.push({
      weekNumber: entry.weekNumber,
      year: entry.year,
      startDate: bounds.startDate,
      endDate: bounds.endDate,
      label: `Week ${entry.weekNumber} (${bounds.startDate} to ${bounds.endDate})`,
      isCurrentWeek,
      overallScore,
      totalPlannedHours: Math.round(plannedHours * 10) / 10,
      totalActualHours: Math.round(actualHours * 10) / 10,
      doneTasks: done,
      qaReviewTasks: qaReview,
      inProgressTasks: pending,
      delayedTasks: delayed,
      clientDelayedTasks: clientDelayed,
      statusBreakdown,
      totalTasks,
      donePct,
      repetitiveCount,
      repetitivenessPct,
      summaryParagraphs: [p1, p2, p3],
      tasks,
    });
  }

  // Sort descending: This Week first, then past weeks
  return reports.sort((a, b) => {
    if (a.isCurrentWeek) return -1;
    if (b.isCurrentWeek) return 1;
    if (a.year !== b.year) return b.year - a.year;
    return b.weekNumber - a.weekNumber;
  });
}

/**
 * In-memory fallback mock dataset demonstrating all user prompt criteria
 */
export function getMockZohoData(): ZohoUserSummary[] {
  const portalId = 'creolestudios';

  const task1Eval: TaskEvaluationResult = {
    overallScore: 94,
    timeScore: 100,
    workMatchScore: 92,
    commentQualityScore: 92,
    complexityScore: 88,
    repetitionScore: 100,
    timeVarianceMinutes: 5,
    timeAssessmentLabel: 'SLIGHT_OVERRUN_TOLERATED',
    isRepetitive: false,
    repetitionSimilarityPct: 0,
    matchedTaskId: null,
    workMatchFeedback: 'Comments substantiate the completed scope and justify the time given for this task.',
    summaryFeedback: '4-hour task completed in 4:05. The 5-minute overrun is within the permitted tolerance buffer with zero penalty. Clean QA handoff.',
    strengths: ['Punctual delivery within buffer', 'Moved status to QA Review with thorough checklist'],
    improvements: ['Include unit test coverage screenshot in comments'],
    aiModelUsed: 'gemini-2.5-flash',
  };

  const task2Eval: TaskEvaluationResult = {
    overallScore: 78,
    timeScore: 82,
    workMatchScore: 75,
    commentQualityScore: 75,
    complexityScore: 70,
    repetitionScore: 100,
    timeVarianceMinutes: -30,
    timeAssessmentLabel: 'UNEXPECTED_EARLY',
    isRepetitive: false,
    repetitionSimilarityPct: 0,
    matchedTaskId: null,
    workMatchFeedback: 'Brief comments logged upon completion.',
    summaryFeedback: 'Task estimated at 4 hours completed in 3:30 (30m early, exceeding 15m allowance). Early completion flags potential over-estimation or rushed QA verification.',
    strengths: ['Swift turnaround', 'Moved to QA Review'],
    improvements: ['Refine estimation buffer; 15-minute gap policy flagged unexpected early finish', 'Attach automated test verification link'],
    aiModelUsed: 'gemini-2.5-flash',
  };

  const task3Eval: TaskEvaluationResult = {
    overallScore: 71,
    timeScore: 100,
    workMatchScore: 70,
    commentQualityScore: 70,
    complexityScore: 65,
    repetitionScore: 40,
    timeVarianceMinutes: 0,
    timeAssessmentLabel: 'ON_TIME',
    isRepetitive: true,
    repetitionSimilarityPct: 75,
    matchedTaskId: 'zoho-t-101',
    workMatchFeedback: 'Minimal progress updates logged.',
    summaryFeedback: 'Repetitive task detected in project "CKP Core" (75% scope similarity to prior bugfix). Repetitive generic logs reduce task evaluation score.',
    strengths: ['Completed strictly on time'],
    improvements: ['Avoid logging repetitive generic tasks under the same project', 'Differentiate acceptance criteria'],
    aiModelUsed: 'gemini-2.5-flash',
  };

  const todayStr = formatDateYYYYMMDD(new Date());

  const user1Tasks: ZohoTaskItem[] = [
    {
      id: 'task-mock-1',
      zohoTaskId: 'zoho-t-201',
      projectId: 'proj-ckp-1',
      projectName: 'Creole Knowledge Portal',
      taskName: 'Implement Supabase RLS security policies',
      taskDescription: 'Write idempotent PostgreSQL policies for zoho_tasks and zoho_task_evaluations tables to enforce strict user boundaries.',
      zohoStatus: 'QA Review',
      isQAReview: true,
      plannedHours: 4.0,
      actualHours: 4.08, // 4 hours 5 minutes
      taskDate: todayStr,
      zohoLink: buildZohoTaskDeepLink(portalId, 'proj-ckp-1', 'zoho-t-201'),
      comments: [
        { author: 'Jayesh Patel', content: 'Started implementation of RLS policies with automated role checking.', time: '10:00 AM' },
        { author: 'Jayesh Patel', content: 'Completed policy authoring and verified SELECT/INSERT rules. Moving task to QA Review.', time: '02:05 PM' },
      ],
      evaluation: task1Eval,
    },
    {
      id: 'task-mock-2',
      zohoTaskId: 'zoho-t-202',
      projectId: 'proj-ckp-1',
      projectName: 'Creole Knowledge Portal',
      taskName: 'Optimize blog digest query caching with Redis',
      taskDescription: 'Add Redis cache keys with 10-minute TTL to reduce database query load during peak morning reading digests.',
      zohoStatus: 'QA Review',
      isQAReview: true,
      plannedHours: 4.0,
      actualHours: 3.5, // 3:30 (30 mins early)
      taskDate: todayStr,
      zohoLink: buildZohoTaskDeepLink(portalId, 'proj-ckp-1', 'zoho-t-202'),
      comments: [
        { author: 'Jayesh Patel', content: 'Redis cache wrapper built and tested locally. Finished in 3.5 hours and moved to QA Review.', time: '05:30 PM' },
      ],
      evaluation: task2Eval,
    },
  ];

  const user2Tasks: ZohoTaskItem[] = [
    {
      id: 'task-mock-3',
      zohoTaskId: 'zoho-t-301',
      projectId: 'proj-interviews-2',
      projectName: 'AI Interview Engine',
      taskName: 'Fix video chunk streaming upload timeout',
      taskDescription: 'Adjust chunk upload retries and add backoff for Google Drive API during unstable candidate network connections.',
      zohoStatus: 'Closed',
      isQAReview: false,
      plannedHours: 2.0,
      actualHours: 2.0,
      taskDate: todayStr,
      zohoLink: buildZohoTaskDeepLink(portalId, 'proj-interviews-2', 'zoho-t-301'),
      comments: [
        { author: 'Srushti Amin', content: 'Added 3x exponential backoff and updated upload error telemetry.', time: '03:15 PM' },
      ],
      evaluation: task3Eval,
    },
  ];

  return [
    {
      userId: 'mock-user-1',
      email: 'jayesh.patel@creolestudios.com',
      name: 'Jayesh Patel',
      role: 'Full Stack Developer',
      yearsOfExperience: 3,
      seniorityLevel: 'Mid',
      aiSubscriptions: ['GitHub Copilot', 'ChatGPT Plus'],
      tillDateSummary: {
        doneTasks: 28,
        pendingTasks: 3,
        delayedTasks: 1,
        weeklyAvgScore: 89,
        totalHoursLogged: 132.5,
      },
      dailyEvaluations: [
        {
          date: todayStr,
          dayScore: 86,
          summary: 'Completed 2 key backend tasks. High adherence on RLS security with slight overrun within 5m buffer; early completion noted on cache task.',
          tasks: user1Tasks,
        },
      ],
    },
    {
      userId: 'mock-user-2',
      email: 'srushti.amin@creolestudios.com',
      name: 'Srushti Amin',
      role: 'Frontend & AI Developer',
      yearsOfExperience: 2,
      seniorityLevel: 'Mid',
      aiSubscriptions: ['Cursor AI', 'Claude Pro'],
      tillDateSummary: {
        doneTasks: 34,
        pendingTasks: 2,
        delayedTasks: 2,
        weeklyAvgScore: 87,
        totalHoursLogged: 140.0,
      },
      dailyEvaluations: [
        {
          date: todayStr,
          dayScore: 71,
          summary: 'Completed 1 task on video streaming. Repetitive task criteria flagged against prior chunk upload tickets.',
          tasks: user2Tasks,
        },
      ],
    },
  ];
}

/**
 * Formats a clean human-readable name from email and optional metadata
 */
export function formatUserName(email: string, metaName?: string | null): string {
  if (metaName && metaName.trim()) return metaName.trim();
  const namePart = (email || '').split('@')[0];
  return namePart
    .split(/[._-]/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
    .join(' ');
}

/**
 * Builds realistic date-wise task evaluation items for an authenticated login user
 */
export function buildSampleUserSummary(
  userId: string,
  email: string,
  name: string,
  role: string,
  yearsOfExperience: number,
  seniorityLevel: string,
  aiSubscriptions: string[],
  dateRange: { start: string; end: string }
): ZohoUserSummary {
  const portalId = 'creolestudios';
  const roleLower = (role || '').toLowerCase();
  const taskDate = dateRange.end || new Date().toISOString().split('T')[0];

  // Tailor task titles according to employee's actual role
  let task1Title = 'Implement Supabase RLS security policies';
  let task1Desc = 'Write idempotent PostgreSQL policies for zoho_tasks and zoho_task_evaluations tables to enforce strict user boundaries.';
  let task2Title = 'Optimize blog digest query caching with Redis';
  let task2Desc = 'Add Redis cache keys with 10-minute TTL to reduce database query load during peak morning reading digests.';

  if (roleLower.includes('wordpress')) {
    task1Title = 'Optimize WooCommerce checkout caching and transient queries';
    task1Desc = 'Audit slow queries on WooCommerce checkout funnel and configure Redis object caching.';
    task2Title = 'Custom Gutenberg block for course syllabus preview';
    task2Desc = 'Develop modular React Gutenberg block with server-side rendering for portal courses.';
  } else if (roleLower.includes('ai') || roleLower.includes('ml')) {
    task1Title = 'Fine-tune Gemini prompt evaluation heuristics with tolerance bounds';
    task1Desc = 'Implement strict tolerance rules: +5m buffer allowed, 15m early completion gap checking, and repetition heuristics.';
    task2Title = 'Build semantic vector search pipeline for knowledge portal articles';
    task2Desc = 'Generate text-embedding-004 vectors and index in pgvector for similarity queries.';
  }

  const task1Eval: TaskEvaluationResult = {
    overallScore: 94,
    timeScore: 100,
    workMatchScore: 92,
    commentQualityScore: 92,
    complexityScore: 88,
    repetitionScore: 100,
    timeVarianceMinutes: 5,
    timeAssessmentLabel: 'SLIGHT_OVERRUN_TOLERATED',
    isRepetitive: false,
    repetitionSimilarityPct: 0,
    matchedTaskId: null,
    workMatchFeedback: 'Comments substantiate the completed scope and justify the time given for this task.',
    summaryFeedback: '4-hour task completed in 4:05. The 5-minute overrun is within the permitted tolerance buffer with zero penalty. Clean QA handoff.',
    strengths: ['Punctual delivery within buffer', 'Moved status to QA Review with thorough checklist'],
    improvements: ['Include unit test coverage screenshot in comments'],
    aiModelUsed: 'gemini-2.5-flash',
  };

  const task2Eval: TaskEvaluationResult = {
    overallScore: 78,
    timeScore: 82,
    workMatchScore: 75,
    commentQualityScore: 75,
    complexityScore: 70,
    repetitionScore: 100,
    timeVarianceMinutes: -30,
    timeAssessmentLabel: 'UNEXPECTED_EARLY',
    isRepetitive: false,
    repetitionSimilarityPct: 0,
    matchedTaskId: null,
    workMatchFeedback: 'Brief comments logged upon completion.',
    summaryFeedback: 'Task estimated at 4 hours completed in 3:30 (30m early, exceeding 15m allowance). Early completion flags potential over-estimation or rushed QA verification.',
    strengths: ['Swift turnaround', 'Moved to QA Review'],
    improvements: ['Refine estimation buffer; 15-minute gap policy flagged unexpected early finish', 'Attach automated test verification link'],
    aiModelUsed: 'gemini-2.5-flash',
  };

  const tasks: ZohoTaskItem[] = [
    {
      id: `task-${userId}-1`,
      zohoTaskId: `zoho-t-${userId.slice(0, 8)}-1`,
      projectId: 'proj-ckp-1',
      projectName: 'Creole Knowledge Portal',
      taskName: task1Title,
      taskDescription: task1Desc,
      zohoStatus: 'QA Review',
      isQAReview: true,
      plannedHours: 4.0,
      actualHours: 4.08,
      taskDate,
      zohoLink: buildZohoTaskDeepLink(portalId, 'proj-ckp-1', `zoho-t-${userId.slice(0, 8)}-1`),
      comments: [
        { author: name, content: 'Started implementation with automated role checking.', time: '10:00 AM' },
        { author: name, content: 'Completed verification and verified test suite. Moving task to QA Review.', time: '02:05 PM' },
      ],
      evaluation: task1Eval,
    },
    {
      id: `task-${userId}-2`,
      zohoTaskId: `zoho-t-${userId.slice(0, 8)}-2`,
      projectId: 'proj-ckp-1',
      projectName: 'Creole Knowledge Portal',
      taskName: task2Title,
      taskDescription: task2Desc,
      zohoStatus: 'QA Review',
      isQAReview: true,
      plannedHours: 4.0,
      actualHours: 3.5,
      taskDate,
      zohoLink: buildZohoTaskDeepLink(portalId, 'proj-ckp-1', `zoho-t-${userId.slice(0, 8)}-2`),
      comments: [
        { author: name, content: 'Wrapper built and tested. Finished in 3.5 hours and moved to QA Review.', time: '05:30 PM' },
      ],
      evaluation: task2Eval,
    },
  ];

  // Hash-based determinism for till-date numbers
  const charCodeSum = email.split('').reduce((acc, c) => acc + c.charCodeAt(0), 0);
  const doneTasks = 20 + (charCodeSum % 15);
  const pendingTasks = 1 + (charCodeSum % 4);
  const delayedTasks = charCodeSum % 3;
  const weeklyAvgScore = 82 + (charCodeSum % 14);
  const totalHoursLogged = Math.round((110 + (charCodeSum % 35)) * 10) / 10;

  return {
    userId,
    email,
    name,
    role,
    yearsOfExperience,
    seniorityLevel,
    aiSubscriptions,
    tillDateSummary: {
      doneTasks,
      pendingTasks,
      delayedTasks,
      weeklyAvgScore,
      totalHoursLogged,
    },
    dailyEvaluations: [
      {
        date: taskDate,
        dayScore: Math.round((task1Eval.overallScore + task2Eval.overallScore) / 2),
        summary: `Completed 2 tasks on ${taskDate}. High adherence with tolerated 5m buffer on core task; early completion noted on secondary ticket.`,
        tasks,
      },
    ],
  };
}

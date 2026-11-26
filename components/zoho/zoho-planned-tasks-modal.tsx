'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { createClient } from '@/lib/supabase/client';
import { formatMinutesToClock } from '@/lib/zoho/client';
import {
  X,
  RefreshCw,
  Send,
  CheckCircle2,
  AlertCircle,
  Clock,
  Briefcase,
  User,
  ExternalLink,
  Calendar,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

export interface PlannedTaskItem {
  id: string;
  user_id: string;
  user_name?: string;
  user_email?: string;
  project_name: string;
  task_name: string;
  task_description: string;
  planned_hours: number;
  planned_minutes?: number;
  task_date: string;
  sync_status?: 'queued' | 'synced' | 'failed';
  zoho_status?: string;
  zoho_task_id?: string;
  zoho_link?: string;
  created_time?: string;
  queue_reason?: string;
}

interface UserTaskGroup {
  userId: string;
  userName: string;
  userEmail: string;
  totalHours: number;
  tasks: PlannedTaskItem[];
}

interface DateTaskGroup {
  date: string;
  formattedDate: string;
  totalTasks: number;
  totalHours: number;
  queuedCount: number;
  userGroups: UserTaskGroup[];
}

function formatDateHeading(dateStr: string): string {
  if (!dateStr) return 'Unscheduled';
  try {
    const parts = dateStr.split('-');
    if (parts.length === 3) {
      const d = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      return d.toLocaleDateString('en-US', {
        weekday: 'long',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    }
    return dateStr;
  } catch {
    return dateStr;
  }
}

interface ZohoPlannedTasksModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSyncComplete?: () => void;
  targetDate?: string;
}

export function ZohoPlannedTasksModal({
  isOpen,
  onClose,
  onSyncComplete,
  targetDate,
}: ZohoPlannedTasksModalProps) {
  const [tasks, setTasks] = useState<PlannedTaskItem[]>([]);
  const [queuedCount, setQueuedCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [expandedTaskIds, setExpandedTaskIds] = useState<Set<string>>(new Set());
  const [syncFeedback, setSyncFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);

  const effectiveDate = useMemo(() => {
    return targetDate || new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  }, [targetDate]);

  const toggleTaskExpand = (taskId: string) => {
    setExpandedTaskIds((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) {
        next.delete(taskId);
      } else {
        next.add(taskId);
      }
      return next;
    });
  };

  const fetchTasks = useCallback(async () => {
    setLoading(true);
    try {
      const url = targetDate
        ? `/api/admin/zoho/sync-tasks?includeTasks=true&date=${encodeURIComponent(targetDate)}`
        : `/api/admin/zoho/sync-tasks?includeTasks=true`;
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setTasks(data.tasks || []);
        setQueuedCount(typeof data.queuedCount === 'number' ? data.queuedCount : 0);
      }
    } catch (err) {
      console.error('[ZohoPlannedTasksModal] Fetch error:', err);
    } finally {
      setLoading(false);
    }
  }, [targetDate]);

  useEffect(() => {
    if (!isOpen) return;
    let isMounted = true;
    void fetchTasks();

    let channel: any = null;
    try {
      const supabase = createClient();
      channel = supabase
        .channel('admin-planned-tasks-modal-live')
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'zoho_tasks' },
          () => {
            if (isMounted) void fetchTasks();
          }
        )
        .subscribe();
    } catch {
      // Realtime subscription fallback
    }

    const pollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && !document.hidden && isMounted) {
        void fetchTasks();
      }
    }, 4000);

    const handleFocus = () => {
      if (isMounted) void fetchTasks();
    };
    window.addEventListener('focus', handleFocus);

    return () => {
      isMounted = false;
      clearInterval(pollTimer);
      window.removeEventListener('focus', handleFocus);
      if (channel) {
        try {
          const supabase = createClient();
          void supabase.removeChannel(channel);
        } catch {
          // Ignore
        }
      }
    };
  }, [isOpen, fetchTasks]);

  const isTaskSynced = (t: PlannedTaskItem) => Boolean(t.zoho_task_id && !t.zoho_task_id.startsWith('temp_'));

  const syncedCount = tasks.filter(isTaskSynced).length;
  const pendingCount = tasks.length - syncedCount;
  const todayPendingCount = tasks.filter((t) => !isTaskSynced(t) && t.task_date === effectiveDate).length;
  const upcomingPendingCount = tasks.filter((t) => !isTaskSynced(t) && t.task_date && t.task_date > effectiveDate).length;

  const handleExecuteSync = async (specificDate?: string) => {
    setIsSyncing(true);
    setSyncFeedback(null);
    try {
      const queuedDates = Array.from(
        new Set(
          tasks
            .filter((t) => !isTaskSynced(t))
            .map((t) => t.task_date)
            .filter(Boolean)
        )
      );

      // Option 1: Prioritize explicit specific date, or today (effectiveDate) if in queue, or first queued date
      const dateToSync = specificDate || (queuedDates.includes(effectiveDate) ? effectiveDate : queuedDates[0] || effectiveDate);

      const res = await fetch('/api/admin/zoho/sync-tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetDates: [dateToSync],
        }),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Failed to sync tasks');
      }

      setSyncFeedback({
        type: data.syncedCount > 0 ? 'success' : data.skippedCount > 0 ? 'error' : 'success',
        message: data.message || `Task synchronization for ${dateToSync} finished.`,
      });

      await fetchTasks();

      if (onSyncComplete) {
        onSyncComplete();
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setSyncFeedback({
        type: 'error',
        message: msg,
      });
    } finally {
      setIsSyncing(false);
    }
  };

  // Admin screen only shows queued tasks (tasks waiting to be added to Zoho)
  const displayedTasks = tasks.filter((task) => !isTaskSynced(task));

  const groupedByDateAndUser = useMemo<DateTaskGroup[]>(() => {
    const dateMap = new Map<string, PlannedTaskItem[]>();
    for (const task of displayedTasks) {
      const d = task.task_date || 'Unscheduled';
      const list = dateMap.get(d) || [];
      list.push(task);
      dateMap.set(d, list);
    }

    // Sort ascending (chronological order) so today's date (25th) is on top, and tomorrow (26th) is below
    const sortedDates = Array.from(dateMap.keys()).sort((a, b) => a.localeCompare(b));

    return sortedDates.map((date) => {
      const tasksOnDate = dateMap.get(date) || [];

      const userMap = new Map<string, PlannedTaskItem[]>();
      for (const t of tasksOnDate) {
        const uKey = t.user_id || t.user_email || 'unknown';
        const uList = userMap.get(uKey) || [];
        uList.push(t);
        userMap.set(uKey, uList);
      }

      const userGroups: UserTaskGroup[] = Array.from(userMap.entries()).map(([uKey, uTasks]) => {
        const first = uTasks[0];
        const userName = first?.user_name || (first?.user_email ? first.user_email.split('@')[0] : 'Developer');
        const userEmail = first?.user_email || '';
        const totalMinutes = uTasks.reduce((acc, curr) => acc + (curr.planned_minutes || Math.round((Number(curr.planned_hours) || 0) * 60)), 0);
        const totalHours = totalMinutes / 60;
        return {
          userId: uKey,
          userName,
          userEmail,
          totalHours,
          tasks: uTasks,
        };
      });

      userGroups.sort((a, b) => a.userName.localeCompare(b.userName));

      const totalTasks = tasksOnDate.length;
      const totalMinutes = tasksOnDate.reduce((acc, curr) => acc + (curr.planned_minutes || Math.round((Number(curr.planned_hours) || 0) * 60)), 0);
      const totalHours = totalMinutes / 60;

      const queuedCount = tasksOnDate.filter((t) => !isTaskSynced(t)).length;

      return {
        date,
        formattedDate: formatDateHeading(date),
        totalTasks,
        totalHours,
        queuedCount,
        userGroups,
      };
    });
  }, [displayedTasks]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs">
      <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-3xl w-full max-w-5xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200">
        
        {/* Header */}
        <div className="p-6 border-b border-zinc-100 dark:border-zinc-800 flex items-center justify-between gap-4 shrink-0">
          <div>
            <div className="flex items-center gap-2.5">
              <h2 className="text-lg font-black text-zinc-900 dark:text-white tracking-tight">
                Review Planned Tasks
              </h2>
              <span className="text-xs px-2.5 py-0.5 rounded-full font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                {pendingCount} Queued
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              Inspect developer planned deliverables currently in queue waiting to be added to Zoho Projects
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={fetchTasks}
              disabled={loading}
              className="p-2 rounded-xl text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
              title="Refresh task list"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-[#34c4f2]' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-zinc-400 hover:text-zinc-600 dark:hover:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Feedback Banner */}
        {syncFeedback && (
          <div
            className={`mx-6 mt-4 p-4 rounded-2xl border text-xs font-semibold flex items-center gap-2.5 transition-all shadow-xs shrink-0 ${
              syncFeedback.type === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-300'
            }`}
          >
            {syncFeedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
            )}
            <span>{syncFeedback.message}</span>
          </div>
        )}

        {/* Task List Content */}
        <div className="p-6 overflow-y-auto flex-1 space-y-3">
          {loading && tasks.length === 0 ? (
            <div className="py-20 text-center space-y-3">
              <RefreshCw className="w-8 h-8 text-[#34c4f2] animate-spin mx-auto" />
              <p className="text-xs text-zinc-400">Loading planned tasks...</p>
            </div>
          ) : displayedTasks.length === 0 ? (
            <div className="py-20 text-center space-y-2 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-2xl">
              <p className="text-xs font-bold text-zinc-500">
                No queued tasks waiting to sync
              </p>
              <p className="text-[11px] text-zinc-400">
                All planned deliverables have already been synchronized to Zoho Projects.
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {groupedByDateAndUser.map((dateGroup) => (
                <div key={dateGroup.date} className="space-y-3">
                  {/* Target Date Section Header */}
                  <div className="flex items-center justify-between pb-2 pt-1 border-b border-zinc-200/80 dark:border-zinc-800">
                    <div className="flex items-center gap-2">
                      <div className="p-1 rounded-md bg-[#34c4f2]/10 text-[#34c4f2]">
                        <Calendar className="w-3.5 h-3.5" />
                      </div>
                      <h3 className="text-xs font-black text-zinc-900 dark:text-white uppercase tracking-wider">
                        Target Date: {dateGroup.formattedDate}
                      </h3>
                      <span className="text-[11px] font-semibold text-zinc-400">
                        ({dateGroup.date})
                      </span>
                      {dateGroup.date === effectiveDate ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                          Today
                        </span>
                      ) : dateGroup.date > effectiveDate ? (
                        <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20">
                          Tomorrow / Upcoming
                        </span>
                      ) : null}
                    </div>

                    {dateGroup.queuedCount > 0 && (
                      <button
                        type="button"
                        onClick={() => handleExecuteSync(dateGroup.date)}
                        disabled={isSyncing}
                        className="px-2.5 py-1 rounded-lg bg-[#34c4f2]/10 hover:bg-[#34c4f2]/20 text-[#34c4f2] text-xs font-bold flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                        title={`Sync ${dateGroup.formattedDate} tasks to Zoho`}
                      >
                        <Send className="w-3 h-3" />
                        <span>Sync {dateGroup.date === effectiveDate ? "Today's" : dateGroup.formattedDate} ({dateGroup.queuedCount})</span>
                      </button>
                    )}
                  </div>

                  {/* Users under this Target Date */}
                  <div className="space-y-3">
                    {dateGroup.userGroups.map((userGroup) => (
                      <div
                        key={userGroup.userId}
                        className="rounded-2xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-900/90 overflow-hidden shadow-xs"
                      >
                        {/* User Header: Name on top, email under that */}
                        <div className="px-5 py-3 bg-zinc-50/80 dark:bg-zinc-950/60 border-b border-zinc-200/80 dark:border-zinc-800/80 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-[#34c4f2]/20 to-[#34c4f2]/5 text-[#34c4f2] flex items-center justify-center shrink-0 border border-[#34c4f2]/20 shadow-2xs font-black text-xs">
                              {userGroup.userName.charAt(0).toUpperCase()}
                            </div>
                            <div className="flex flex-col">
                              <span className="text-sm font-black text-zinc-900 dark:text-white leading-tight">
                                {userGroup.userName}
                              </span>
                              {userGroup.userEmail && (
                                <span className="text-xs text-zinc-400 font-normal">
                                  {userGroup.userEmail}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-md bg-zinc-200/60 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                              {userGroup.tasks.length} {userGroup.tasks.length === 1 ? 'task' : 'tasks'}
                            </span>
                            <span className="text-xs font-bold px-2.5 py-0.5 rounded-md bg-[#34c4f2]/10 text-[#34c4f2] border border-[#34c4f2]/20 tabular-nums">
                              {formatMinutesToClock(Math.round(userGroup.totalHours * 60))} hrs
                            </span>
                          </div>
                        </div>

                        {/* Tasks List for this user */}
                        <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80">
                          {userGroup.tasks.map((task) => {
                            const isExpanded = expandedTaskIds.has(task.id);
                            const isSynced = isTaskSynced(task);

                            return (
                              <div key={task.id} className="transition-colors hover:bg-zinc-50/40 dark:hover:bg-zinc-800/20">
                                {/* 1-Line Compact Summary Row: Project, Task Title, Description Preview, Time, Status */}
                                <div
                                  onClick={() => toggleTaskExpand(task.id)}
                                  className="px-5 py-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3 cursor-pointer group select-none"
                                >
                                  {/* Left: Project Pill + Clickable Task Title + 1-line Description Preview */}
                                  <div className="flex items-center gap-3 min-w-0 flex-1">
                                    <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold bg-[#34c4f2]/10 text-[#34c4f2] border border-[#34c4f2]/20">
                                      <Briefcase className="w-3 h-3" />
                                      <span className="truncate max-w-[140px]">{task.project_name || 'Creole Knowledge Portal'}</span>
                                    </span>

                                    <div className="min-w-0 flex-1">
                                      <div className="flex items-center gap-2">
                                        <span className="text-sm font-bold text-zinc-900 dark:text-white group-hover:text-[#34c4f2] transition-colors truncate">
                                          {task.task_name}
                                        </span>
                                      </div>
                                      {task.task_description && (
                                        <p className="text-xs text-zinc-400 truncate mt-0.5 max-w-2xl">
                                          {task.task_description}
                                        </p>
                                      )}
                                      {!isSynced && (
                                        <div className="mt-1 flex items-center gap-1.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
                                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                          <span className="truncate max-w-2xl">
                                            {task.queue_reason || (task.task_date && task.task_date > effectiveDate
                                              ? `Scheduled for ${task.task_date} — waiting for 08:45 AM morning cron`
                                              : `Missing active weekly parent task in Zoho Projects for "${task.project_name}"`)}
                                          </span>
                                        </div>
                                      )}
                                    </div>
                                  </div>

                                  {/* Right: Time Badge + Status Badge + Chevron */}
                                  <div className="flex items-center gap-2.5 shrink-0 self-end md:self-auto">
                                    <span className="text-xs font-bold px-2.5 py-1 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700 tabular-nums">
                                      {formatMinutesToClock(task.planned_minutes != null && task.planned_minutes > 0 ? task.planned_minutes : Math.round((Number(task.planned_hours) || 0) * 60))} hrs
                                    </span>

                                    {isSynced ? (
                                      <span className="text-xs font-bold px-2.5 py-1 rounded-md bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 flex items-center gap-1">
                                        <CheckCircle2 className="w-3 h-3" />
                                        <span>Added to Zoho</span>
                                      </span>
                                    ) : (
                                      <span className="text-xs font-bold px-2.5 py-1 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/20 flex items-center gap-1">
                                        <Clock className="w-3 h-3" />
                                        <span>Queued (Not Added)</span>
                                      </span>
                                    )}

                                    <div
                                      className="p-1 rounded-md text-zinc-400 group-hover:text-zinc-700 dark:group-hover:text-zinc-200 transition-colors"
                                      title={isExpanded ? 'Collapse info' : 'Click to view full info'}
                                    >
                                      {isExpanded ? <ChevronUp className="w-4 h-4 text-[#34c4f2]" /> : <ChevronDown className="w-4 h-4" />}
                                    </div>
                                  </div>
                                </div>

                                {/* Expanded Full Info Card Drawer on Click */}
                                {isExpanded && (
                                  <div className="px-5 pb-5 pt-2 bg-zinc-50/60 dark:bg-zinc-950/40 border-t border-zinc-100 dark:border-zinc-800/80 space-y-3 animate-in fade-in duration-150">
                                    {task.task_description && (
                                      <div className="space-y-1.5">
                                        <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
                                          Technical Scope & Acceptance Criteria
                                        </span>
                                        <div className="text-xs sm:text-sm text-zinc-700 dark:text-zinc-300 leading-relaxed bg-white dark:bg-zinc-900 p-4 rounded-xl border border-zinc-200/80 dark:border-zinc-800/80 whitespace-pre-wrap">
                                          {task.task_description}
                                        </div>
                                      </div>
                                    )}

                                    {/* Queue Reason Banner if Not Synced */}
                                    {!isSynced && (
                                      <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                                        <div className="font-bold flex items-center gap-1.5 text-amber-700 dark:text-amber-300">
                                          <AlertCircle className="w-4 h-4 shrink-0 text-amber-500" />
                                          <span>Why is this task in queue?</span>
                                        </div>
                                        <p className="text-[11px] leading-relaxed">
                                          {task.queue_reason || (task.task_date && task.task_date > effectiveDate
                                            ? `This task is scheduled for ${task.task_date}. It is queued to be automatically added to Zoho Projects during tomorrow morning's 08:45 AM cron, or when you click "Sync".`
                                            : `This task was not added because no active weekly sprint parent task (W{X}) was found in project "${task.project_name}". To resolve, create the weekly parent task in Zoho Projects or verify the project assignment, then click "Sync".`)}
                                        </p>
                                      </div>
                                    )}

                                    {/* Zoho Details if Synced */}
                                    {isSynced && task.zoho_task_id && (
                                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-zinc-500 p-3 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800">
                                        <div className="flex items-center gap-2">
                                          <span className="font-semibold text-zinc-500">Zoho Task ID:</span>
                                          <code className="px-2 py-0.5 rounded-md bg-zinc-100 dark:bg-zinc-800 font-mono text-zinc-800 dark:text-zinc-200 font-bold">
                                            {task.zoho_task_id}
                                          </code>
                                        </div>
                                        {task.zoho_link && (
                                          <a
                                            href={task.zoho_link}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#34c4f2]/10 hover:bg-[#34c4f2]/20 text-[#34c4f2] font-bold transition-colors cursor-pointer self-start sm:self-auto"
                                          >
                                            <span>Open in Zoho Projects</span>
                                            <ExternalLink className="w-3.5 h-3.5" />
                                          </a>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer with Sync Action */}
        <div className="p-6 border-t border-zinc-100 dark:border-zinc-800 bg-zinc-50/50 dark:bg-zinc-950/50 flex flex-col sm:flex-row items-center justify-between gap-4 shrink-0">
          <div className="text-xs text-zinc-500 dark:text-zinc-400 text-center sm:text-left">
            {todayPendingCount > 0 ? (
              <span><strong>{todayPendingCount}</strong> queued task(s) for Today ready to be added under current sprint week.</span>
            ) : upcomingPendingCount > 0 ? (
              <span>Today&apos;s queue is clear. <strong>{upcomingPendingCount}</strong> task(s) queued for upcoming date(s).</span>
            ) : (
              <span>All planned tasks are already synchronized to Zoho Projects.</span>
            )}
          </div>

          <div className="flex items-center gap-3 w-full sm:w-auto">
            <button
              type="button"
              onClick={onClose}
              className="w-full sm:w-auto px-4 py-2.5 rounded-xl border border-zinc-200 dark:border-zinc-700 text-xs font-bold text-zinc-700 dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors cursor-pointer"
            >
              Close
            </button>

            <button
              type="button"
              onClick={() => handleExecuteSync()}
              disabled={isSyncing || pendingCount === 0}
              className="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-[#34c4f2] hover:bg-[#2cb2dc] text-zinc-950 text-xs font-black flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer active:scale-95 disabled:opacity-50 disabled:pointer-events-none"
            >
              <Send className={`w-3.5 h-3.5 ${isSyncing ? 'animate-pulse' : ''}`} />
              <span>{isSyncing ? 'Syncing to Zoho...' : `Sync ${pendingCount > 0 ? pendingCount : ''} Queued to Zoho`}</span>
            </button>
          </div>
        </div>

      </div>
    </div>
  );
}

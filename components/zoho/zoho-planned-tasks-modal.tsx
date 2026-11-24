'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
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
  task_date: string;
  sync_status?: 'queued' | 'synced' | 'failed';
  zoho_status?: string;
  zoho_task_id?: string;
  zoho_link?: string;
  created_time?: string;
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
  const [activeTab, setActiveTab] = useState<'all' | 'queued' | 'synced'>('all');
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
      const res = await fetch(`/api/admin/zoho/sync-tasks?includeTasks=true&date=${effectiveDate}`);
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
  }, [effectiveDate]);

  useEffect(() => {
    if (isOpen) {
      setSyncFeedback(null);
      void fetchTasks();
    }
  }, [isOpen, fetchTasks]);

  const handleExecuteSync = async () => {
    setIsSyncing(true);
    setSyncFeedback(null);
    try {
      const res = await fetch('/api/admin/zoho/sync-tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ targetDate: effectiveDate }),
      });
      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || 'Failed to sync tasks');
      }

      setSyncFeedback({
        type: data.syncedCount > 0 ? 'success' : data.skippedCount > 0 ? 'error' : 'success',
        message: data.message || 'Task synchronization finished.',
      });

      await fetchTasks();
      // After sync, automatically switch to Synced tab to see the newly synced task for that day
      if (data.syncedCount > 0) {
        setActiveTab('synced');
      }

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

  if (!isOpen) return null;

  const isTaskSynced = (t: PlannedTaskItem) => Boolean(t.zoho_task_id && !t.zoho_task_id.startsWith('temp_'));

  const syncedCount = tasks.filter(isTaskSynced).length;
  const pendingCount = tasks.length - syncedCount;

  const displayedTasks = tasks.filter((task) => {
    const isSynced = isTaskSynced(task);
    if (activeTab === 'queued') return !isSynced;
    if (activeTab === 'synced') return isSynced;
    return true;
  });

  const groupedByDateAndUser = useMemo<DateTaskGroup[]>(() => {
    const dateMap = new Map<string, PlannedTaskItem[]>();
    for (const task of displayedTasks) {
      const d = task.task_date || 'Unscheduled';
      const list = dateMap.get(d) || [];
      list.push(task);
      dateMap.set(d, list);
    }

    const sortedDates = Array.from(dateMap.keys()).sort((a, b) => b.localeCompare(a));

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
        const totalHours = uTasks.reduce((acc, curr) => acc + (Number(curr.planned_hours) || 0), 0);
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
      const totalHours = tasksOnDate.reduce((acc, curr) => acc + (Number(curr.planned_hours) || 0), 0);

      return {
        date,
        formattedDate: formatDateHeading(date),
        totalTasks,
        totalHours,
        userGroups,
      };
    });
  }, [displayedTasks]);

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
              <span className="text-xs px-2.5 py-0.5 rounded-full font-bold bg-[#34c4f2]/10 text-[#34c4f2] border border-[#34c4f2]/20">
                {tasks.length} Total
              </span>
            </div>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1">
              Inspect developer planned deliverables and verify which tasks are added vs queued before syncing to Zoho Projects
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

        {/* Status Metric Filter Tabs */}
        <div className="px-6 py-2.5 bg-zinc-50/70 dark:bg-zinc-950/40 border-b border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center gap-2 text-xs font-semibold">
          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'all'
                ? 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900 shadow-xs font-bold'
                : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-200/60 dark:hover:bg-zinc-800'
            }`}
          >
            <span>All Tasks</span>
            <span className="text-[11px] opacity-80">({tasks.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('queued')}
            className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'queued'
                ? 'bg-amber-500 text-zinc-950 font-bold shadow-xs'
                : 'text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-amber-500" />
            <span>Queued (Waiting to Add)</span>
            <span className="text-[11px] font-bold">({pendingCount})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('synced')}
            className={`px-3 py-1.5 rounded-xl transition-all cursor-pointer flex items-center gap-1.5 ${
              activeTab === 'synced'
                ? 'bg-emerald-500 text-white font-bold shadow-xs'
                : 'text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span>Synced (Added to Zoho)</span>
            <span className="text-[11px] font-bold">({syncedCount})</span>
          </button>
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
                {activeTab === 'queued'
                  ? 'No queued tasks waiting to sync'
                  : activeTab === 'synced'
                  ? 'No synced tasks found'
                  : 'No planned tasks found'}
              </p>
              <p className="text-[11px] text-zinc-400">
                {activeTab === 'queued'
                  ? 'All submitted deliverables have already been synced to Zoho Projects.'
                  : activeTab === 'synced'
                  ? 'No deliverables have been synced to Zoho Projects yet for this period.'
                  : 'Developers have not submitted any planned deliverables yet.'}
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
                    </div>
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
                            <span className="text-xs font-bold px-2.5 py-0.5 rounded-md bg-[#34c4f2]/10 text-[#34c4f2] border border-[#34c4f2]/20">
                              {userGroup.totalHours.toFixed(1)} hrs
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
                                    </div>
                                  </div>

                                  {/* Right: Time Badge + Status Badge + Chevron */}
                                  <div className="flex items-center gap-2.5 shrink-0 self-end md:self-auto">
                                    <span className="text-xs font-bold px-2.5 py-1 rounded-md bg-zinc-100 dark:bg-zinc-800 text-zinc-800 dark:text-zinc-200 border border-zinc-200 dark:border-zinc-700">
                                      {Number(task.planned_hours).toFixed(1)} hrs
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
            {pendingCount > 0 ? (
              <span><strong>{pendingCount}</strong> queued task(s) waiting to be added under current sprint week.</span>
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
              onClick={handleExecuteSync}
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

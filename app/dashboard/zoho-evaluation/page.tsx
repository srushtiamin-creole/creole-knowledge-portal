'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import {
  Calendar,
  ExternalLink,
  Sparkles,
  ArrowLeft,
  CalendarPlus,
  Clock,
} from 'lucide-react';
import { createClient } from '@/lib/supabase/client';
import DashboardShell from '@/components/dashboard/DashboardShell';
import LogoutButton from '@/components/logout-button';
import ZohoDateFilterPicker, { DateRangeSelection } from '@/components/zoho/zoho-date-filter-picker';
import ZohoTillDateSummary from '@/components/zoho/zoho-till-date-summary';
import ZohoNextDayPlanner from '@/components/zoho/zoho-next-day-planner';
import ZohoTaskModal from '@/components/zoho/zoho-task-modal';
import ZohoDailyEvaluationModal from '@/components/zoho/zoho-daily-evaluation-modal';
import ZohoWeeklyEvaluationModal from '@/components/zoho/zoho-weekly-evaluation-modal';
import {
  ZohoUserSummary,
  ZohoTaskItem,
  getDefaultWeekSelection,
} from '@/lib/zoho/service';
import { formatZohoTaskWebUrl } from '@/lib/zoho/client';
import type { User as SupabaseUser } from '@supabase/supabase-js';
import type { UserProfileSchema } from '@/types/contracts';

const ZOHO_ACTIVE_VIEW_STORAGE_KEY = 'ckp_zoho_active_view';

export default function MyZohoEvaluationPage() {
  return (
    <React.Suspense
      fallback={
        <div className="min-h-screen bg-zinc-50 dark:bg-zinc-950 flex items-center justify-center">
          <div className="w-8 h-8 border-2 border-[#34c4f2] border-t-transparent rounded-full animate-spin" />
        </div>
      }
    >
      <MyZohoEvaluationContent />
    </React.Suspense>
  );
}

function MyZohoEvaluationContent() {
  const searchParams = useSearchParams();
  const initialView = searchParams?.get('view') === 'evaluation' ? 'evaluation' : 'planner';
  const [activeView, setActiveView] = useState<'planner' | 'evaluation'>(initialView);
  const [user, setUser] = useState<Pick<SupabaseUser, 'id' | 'email'> | null>(null);
  const [profile, setProfile] = useState<UserProfileSchema | null>(null);
  const [data, setData] = useState<ZohoUserSummary | null>(null);
  const [activeTask, setActiveTask] = useState<ZohoTaskItem | null>(null);
  const [activeDailyEval, setActiveDailyEval] = useState<any | null>(null);
  const [showWeeklyReport, setShowWeeklyReport] = useState(false);
  const [loading, setLoading] = useState(true);

  // Switch tabs and persist selection both in URL searchParams and localStorage for page refresh
  const handleViewChange = useCallback((view: 'planner' | 'evaluation') => {
    setActiveView(view);
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem(ZOHO_ACTIVE_VIEW_STORAGE_KEY, view);
        const url = new URL(window.location.href);
        url.searchParams.set('view', view);
        window.history.replaceState(null, '', url.pathname + url.search);
      }
    } catch (e) {
      console.warn('[MyZohoEvaluationPage] Failed to persist active view:', e);
    }
  }, []);

  // Restore active view on initial mount if saved in localStorage and not explicitly in URL
  useEffect(() => {
    try {
      if (typeof window !== 'undefined') {
        const urlView = searchParams?.get('view');
        if (urlView === 'evaluation' || urlView === 'planner') {
          localStorage.setItem(ZOHO_ACTIVE_VIEW_STORAGE_KEY, urlView);
        } else {
          const savedView = localStorage.getItem(ZOHO_ACTIVE_VIEW_STORAGE_KEY);
          if (savedView === 'evaluation' || savedView === 'planner') {
            setActiveView(savedView);
            const url = new URL(window.location.href);
            url.searchParams.set('view', savedView);
            window.history.replaceState(null, '', url.pathname + url.search);
          }
        }
      }
    } catch (e) {
      console.warn('[MyZohoEvaluationPage] Failed to restore active view:', e);
    }
  }, [searchParams]);

  // Default week filter matching admin dashboard
  const [dateSelection, setDateSelection] = useState<DateRangeSelection>(getDefaultWeekSelection);

  const supabase = createClient();

  useEffect(() => {
    async function getInitialAuth() {
      try {
        const {
          data: { user: authUser },
        } = await supabase.auth.getUser();
        if (authUser) {
          setUser(authUser);
          const { data: userProfile } = await supabase
            .from('user_profiles')
            .select('*')
            .eq('user_id', authUser.id)
            .single();
          setProfile(userProfile as UserProfileSchema | null);
        }
      } catch (err) {
        console.warn('[MyZohoEvaluationPage] Auth fetch fallback:', err);
      }
    }
    void getInitialAuth();
  }, [supabase]);

  const fetchMyEvaluations = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      params.set('type', dateSelection.type);
      params.set('startDate', dateSelection.startDate);
      params.set('endDate', dateSelection.endDate);
      if (dateSelection.weekNumber) {
        params.set('weekNumber', String(dateSelection.weekNumber));
      }

      const res = await fetch(`/api/user/zoho/my-evaluations?${params.toString()}`);
      if (!res.ok) throw new Error('Failed to load evaluations');
      const json = await res.json();
      setData(json.evaluation || null);
    } catch (err) {
      console.error('[MyZohoEvaluationPage] Error loading data:', err);
    } finally {
      setLoading(false);
    }
  }, [dateSelection]);

  useEffect(() => {
    fetchMyEvaluations();
  }, [fetchMyEvaluations]);

  const totalTasksCount = data?.dailyEvaluations?.flatMap((d) => d.tasks).length || 0;

  return (
    <DashboardShell
      displayName={profile?.current_role || user?.email?.split('@')[0] || data?.name || 'there'}
      displayDomain={user?.email?.split('@')[1] || 'creolestudios.com'}
      user={user || (data ? { id: data.userId, email: data.email } : null)}
      profile={profile}
      footer={<LogoutButton variant="sidebar" />}
    >
      <div className="space-y-6">
        {/* Navigation & Header with Sub-Tabs */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="p-2 rounded-xl bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white transition-colors"
            >
              <ArrowLeft className="w-5 h-5" />
            </Link>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl font-bold text-zinc-900 dark:text-white">
                  Zoho
                </h1>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400">
                Plan next-day deliverables and inspect daily AI performance evaluations
              </p>
            </div>
          </div>

          {/* Sub-Tabs: Add Tomorrow Task vs See Evaluation */}
          <div className="inline-flex items-center p-1 rounded-xl bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200 dark:border-zinc-700/60 shadow-xs">
            <button
              type="button"
              onClick={() => handleViewChange('planner')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeView === 'planner'
                  ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <CalendarPlus className="w-4 h-4 text-[#34c4f2]" />
              <span>Add Tomorrow Task</span>
            </button>
            <button
              type="button"
              onClick={() => handleViewChange('evaluation')}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                activeView === 'evaluation'
                  ? 'bg-white dark:bg-zinc-900 text-zinc-900 dark:text-white shadow-xs'
                  : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              <Sparkles className="w-4 h-4 text-purple-500" />
              <span>See Evaluation</span>
            </button>
          </div>
        </div>

        {/* Tab 1: Next-Day Task Planner (Image 2) */}
        {activeView === 'planner' && (
          <ZohoNextDayPlanner
            userName={data?.name || profile?.current_role || user?.email?.split('@')[0] || 'Developer'}
            userEmail={data?.email || user?.email || ''}
          />
        )}

        {/* Tab 2: See Evaluation (Image 3) */}
        {activeView === 'evaluation' && (
          <>

        {loading && !data ? (
          <div className="p-16 text-center text-xs text-zinc-400 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-3xl animate-pulse space-y-3">
            <div className="w-8 h-8 rounded-full border-2 border-[#34c4f2] border-t-transparent animate-spin mx-auto" />
            <p>Loading your task evaluations...</p>
          </div>
        ) : data ? (
          <div className="space-y-6">
            {/* Till-Date Summary Card (Prominently above tasks) */}
            <ZohoTillDateSummary
              userName={data.name}
              userEmail={data.email}
              role={data.role}
              yearsOfExperience={data.yearsOfExperience}
              seniorityLevel={data.seniorityLevel}
              aiSubscriptions={data.aiSubscriptions}
              filterSummary={data.filterSummary}
              summary={data.tillDateSummary}
              onOpenWeeklyReport={() => setShowWeeklyReport(true)}
              weekLabel="TILL DATE (UP TO TODAY)"
            />

            {/* Date Picker Filter Bar above user tasks - Matches image screenshot */}
            <div className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-4 shadow-xs">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-zinc-500">Period:</span>
                  <ZohoDateFilterPicker
                    value={dateSelection}
                    onChange={(newSel) => setDateSelection(newSel)}
                  />
                </div>
                <span className="text-xs text-zinc-400">
                  {totalTasksCount} task{totalTasksCount === 1 ? '' : 's'} in selected period
                </span>
              </div>
            </div>

            {/* Date-Wise Task Breakdown */}
            {data.dailyEvaluations.length === 0 ? (
              <div className="p-16 text-center text-xs text-zinc-400 bg-white dark:bg-zinc-900 border border-dashed border-zinc-200 dark:border-zinc-800 rounded-3xl space-y-3">
                <Calendar className="w-8 h-8 text-zinc-300 dark:text-zinc-600 mx-auto" />
                <p className="font-semibold text-zinc-700 dark:text-zinc-300 text-sm">
                  No tasks recorded for {dateSelection.label}
                </p>
                <p className="max-w-md mx-auto text-zinc-500">
                  {data.tillDateSummary.doneTasks > 0
                    ? `You have ${data.tillDateSummary.doneTasks} completed tasks and ${data.tillDateSummary.totalHoursLogged} logged hours in Zoho Projects. Adjust the date filter above to inspect earlier activities.`
                    : 'No task activity recorded for this period in Zoho Projects.'}
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {data.dailyEvaluations.map((day, dIdx) => (
                  <div
                    key={`${day.date}-${dIdx}`}
                    className="bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl p-5 shadow-xs space-y-4"
                  >
                    {/* Day Header - Task Date & Daily Evaluation Button */}
                    <div className="flex items-center justify-between pb-2.5 border-b border-zinc-100 dark:border-zinc-800">
                      <div className="flex items-center gap-2">
                        <div className="w-6 h-6 rounded-lg bg-purple-100 dark:bg-purple-950/60 text-purple-600 dark:text-purple-400 flex items-center justify-center font-bold text-xs">
                          <Calendar className="w-3.5 h-3.5" />
                        </div>
                        <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
                          {day.date}
                        </h3>
                      </div>

                      {day.dayScore > 0 ? (
                        <button
                          type="button"
                          onClick={() => setActiveDailyEval(day)}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-bold bg-purple-50 dark:bg-purple-950/40 text-purple-700 dark:text-purple-300 border border-purple-200 dark:border-purple-800/60 hover:bg-purple-100 dark:hover:bg-purple-900/50 transition-all cursor-pointer shadow-2xs hover:shadow-xs group"
                          title={`View complete daily evaluation audit for ${day.date}`}
                        >
                          <Sparkles className="w-3.5 h-3.5 text-purple-500 group-hover:scale-110 transition-transform" />
                          <span>Daily Evaluation</span>
                          <span className="font-black px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-900/60 text-purple-800 dark:text-purple-200">
                            {(day.dayScore > 10 ? day.dayScore / 10 : day.dayScore).toFixed(1)}/10
                          </span>
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/60">
                          <Clock className="w-3.5 h-3.5 text-amber-500" />
                          <span>Evaluation Pending</span>
                        </span>
                      )}
                    </div>

                    {/* Tasks for this day - Only Project Name and Task Title */}
                    <div className="space-y-2">
                      {day.tasks.map((task, tIdx) => (
                        <div
                          key={`${task.id || task.zohoTaskId || task.taskName}-${tIdx}`}
                          className="p-3 rounded-xl bg-zinc-50/70 dark:bg-zinc-800/30 border border-zinc-100 dark:border-zinc-800/80 hover:border-zinc-300 dark:hover:border-zinc-700 transition-all flex items-center justify-between gap-3"
                        >
                          <div className="flex-1 min-w-0 flex items-center gap-2.5">
                            <span className="text-xs font-semibold px-2.5 py-0.5 rounded-md bg-zinc-200/60 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 shrink-0">
                              {task.projectName}
                            </span>
                            <button
                              type="button"
                              onClick={() => setActiveTask(task)}
                              className="text-xs font-bold text-zinc-900 dark:text-white hover:text-[#34c4f2] text-left truncate cursor-pointer transition-colors"
                              title={task.taskName}
                            >
                              {task.taskName}
                            </button>
                          </div>

                          {task.zohoLink && (
                            <a
                              href={formatZohoTaskWebUrl(task.zohoLink, task.zohoTaskId, task.projectId)}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="p-1 rounded-lg text-zinc-400 hover:text-[#34c4f2] hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors shrink-0"
                              title="Open in Zoho Projects"
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </a>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div className="p-16 text-center text-xs text-zinc-400 bg-white dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 rounded-2xl">
            Could not find your Zoho integration profile.
          </div>
        )}
          </>
        )}

        {/* Daily Evaluation Modal */}
        {activeDailyEval && (
          <ZohoDailyEvaluationModal
            day={activeDailyEval}
            userName={data?.name || user?.email?.split('@')[0] || 'My Evaluations'}
            userRole={data?.role || profile?.current_role || 'Developer'}
            userSummary={data || undefined}
            onClose={() => setActiveDailyEval(null)}
            hideZohoLink={true}
            onSelectTask={(task) => {
              setActiveDailyEval(null);
              setActiveTask(task);
            }}
          />
        )}

        {/* Weekly Evaluation Modal */}
        {showWeeklyReport && data && (
          <ZohoWeeklyEvaluationModal
            user={data}
            hideZohoLink={true}
            onClose={() => setShowWeeklyReport(false)}
          />
        )}

        {/* Task Detail Modal - With hideZohoLink={true} to remove Zoho task link for regular user */}
        {activeTask && (
          <ZohoTaskModal
            task={activeTask}
            onClose={() => setActiveTask(null)}
            hideZohoLink={true}
          />
        )}
      </div>
    </DashboardShell>
  );
}

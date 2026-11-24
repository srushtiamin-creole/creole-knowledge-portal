'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter, usePathname, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { motion } from 'motion/react';
import { User, Newspaper, History, BarChart3, Menu, X, Flame, Sparkles, Trophy, CheckSquare } from 'lucide-react';
import type { WeeklyStats, ISODate } from '@/types/contracts';
import { computeWeeklyStats } from '@/lib/data/activity';
import DailyBlogTab from './DailyBlogTab';
import PastBlogsTab from './PastBlogsTab';
import ActivityTab from './ActivityTab';
import LeaderboardTab from './LeaderboardTab';
import SidebarActivityWidget from './SidebarActivityWidget';

type TabKey = 'daily' | 'past' | 'activity' | 'leaderboard' | 'roulette' | 'zoho';

const TAB_HREFS: Record<TabKey, string> = {
  daily: '/dashboard',
  past: '/dashboard?tab=past',
  activity: '/dashboard?tab=activity',
  leaderboard: '/dashboard?tab=leaderboard',
  roulette: '/blog-roulette',
  zoho: '/dashboard/zoho-evaluation',
};

function tabFromLocation(
  pathname: string | null | undefined,
  tabParam: string | null,
  showAllTabs = false,
): TabKey {
  if (pathname?.startsWith('/dashboard/zoho-evaluation')) return 'zoho';
  if (tabParam === 'zoho') return 'zoho';
  if (showAllTabs) {
    if (pathname?.startsWith('/blog-roulette')) return 'roulette';
    if (tabParam === 'past') return 'past';
    if (tabParam === 'activity') return 'activity';
    if (tabParam === 'leaderboard') return 'leaderboard';
    return 'daily';
  }
  return 'zoho';
}

const ALL_TABS: { key: TabKey; label: string; icon: React.ReactNode }[] = [
  { key: 'daily', label: 'Daily Blog', icon: <Newspaper size={18} /> },
  { key: 'past', label: 'Past Blogs', icon: <History size={18} /> },
  { key: 'activity', label: 'Activity Tracker', icon: <BarChart3 size={18} /> },
  { key: 'leaderboard', label: 'Leaderboard', icon: <Trophy size={18} /> },
  { key: 'roulette', label: 'Blog Roulette', icon: <Sparkles size={18} /> },
  { key: 'zoho', label: 'Zoho', icon: <CheckSquare size={18} /> },
];

// User dashboard displays only the Zoho tab; all other tabs are hidden from the user.
const ZOHO_ONLY_TABS: { key: TabKey; label: string; icon: React.ReactNode }[] = [
  { key: 'zoho', label: 'Zoho', icon: <CheckSquare size={18} /> },
];

/**
 * Full user-dashboard layout: a dark sidebar holding the brand, navigation tab(s),
 * the reading streak, and the weekly activity widget; and a main area that renders
 * the active tab. On mobile the sidebar becomes a slide-in drawer.
 */
export default function DashboardShell({
  displayName,
  displayDomain,
  footer,
  user,
  profile,
  children,
  showAllTabs = false,
  showWidgets = showAllTabs,
}: {
  displayName: string;
  displayDomain: string;
  footer: ReactNode;
  user?: any;
  profile?: any;
  children?: ReactNode;
  showAllTabs?: boolean;
  showWidgets?: boolean;
}) {
  const activeUser = user;
  const activeProfile = profile;
  const isAdmin = activeProfile?.role === 'admin';
  const [previewTab, setPreviewTab] = useState<TabKey>(showAllTabs ? 'daily' : 'zoho');
  const [stats, setStats] = useState<WeeklyStats | null>(null);
  const [streak, setStreak] = useState(0);
  const [pastDate, setPastDate] = useState<ISODate | null>(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [progress, setProgress] = useState(0);
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const isPreview = Boolean(pathname?.startsWith('/preview'));
  const active: TabKey = isPreview
    ? previewTab
    : tabFromLocation(pathname, searchParams.get('tab'), showAllTabs);

  const tabs = showAllTabs ? ALL_TABS : ZOHO_ONLY_TABS;

  // Seamless redirect from /dashboard to /dashboard/zoho-evaluation
  const tabParam = searchParams.get('tab');
  useEffect(() => {
    if (tabParam === 'zoho' && pathname === '/dashboard') {
      router.replace?.('/dashboard/zoho-evaluation');
    } else if (!showAllTabs && pathname === '/dashboard') {
      router.replace?.('/dashboard/zoho-evaluation');
    }
  }, [tabParam, pathname, showAllTabs, router]);

  // Refresh stats + streak on tab change so the sidebar reflects reading time /
  // quiz results logged while on the Daily tab.
  useEffect(() => {
    if (!showWidgets) return;
    async function fetchActivityData() {
      try {
        const res = await fetch('/api/activity');
        if (res.ok) {
          const data = await res.json();
          const records = (data.records || []).map((r: any) => ({
            date: r.date,
            readSeconds: r.read_seconds || 0,
            quizTaken: !!r.quiz_taken,
            quizScore: r.quiz_score || 0,
            quizTotal: r.quiz_total || 0,
          }));
          setStats(computeWeeklyStats(records));
          // The streak is computed server-side (lib/data/streak.ts) so every
          // surface shows the same number.
          setStreak(data.streak || 0);
        }
      } catch (e) {
        console.error('Failed to fetch activity data', e);
      }
    }
    void fetchActivityData();
  }, [active, showWidgets]);

  // Restore a past-blog date from the query string after a cross-page jump.
  const dateFromQuery = searchParams.get('date') as ISODate;
  if (dateFromQuery && dateFromQuery !== pastDate) {
    setPastDate(dateFromQuery);
  }


  const onContentScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget;
    const max = el.scrollHeight - el.clientHeight;
    setProgress(max > 0 ? (el.scrollTop / max) * 100 : 0);
  };

  return (
    <div className="h-screen overflow-hidden bg-[#f8f9fa] dark:bg-zinc-950 flex">
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 bg-black/50 z-30 md:hidden"
          onClick={() => setMobileOpen(false)}
          aria-hidden
        />
      )}

      {/* Sidebar — static on desktop, slide-in drawer on mobile. Fixed full
          height so its footer (sign out / preview badge) is always visible. */}
      <aside
        className={`w-72 h-screen bg-white dark:bg-[#0a0a0a] text-zinc-900 dark:text-white flex flex-col p-7 border-r border-zinc-200 dark:border-zinc-800 overflow-hidden shrink-0 z-40 transition-transform fixed inset-y-0 left-0 md:relative md:inset-auto md:translate-x-0 ${mobileOpen ? 'translate-x-0' : '-translate-x-full'
          }`}
      >
        <div className="absolute top-0 left-0 w-full h-32 bg-brand/5 blur-[60px] pointer-events-none" />

        <div className="flex items-center justify-between mb-10 relative z-10">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 bg-brand rounded-lg flex items-center justify-center shadow-brand">
              <span className="text-black font-black text-xl">C</span>
            </div>
            <div>
              <span className="font-bold text-lg block leading-none">Creole</span>
              <span className="text-[10px] text-brand uppercase tracking-widest font-bold">
                Portal
              </span>
            </div>
          </div>
          <button
            type="button"
            id="sidebar-close"
            onClick={() => setMobileOpen(false)}
            className="md:hidden text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer"
            aria-label="Close menu"
          >
            <X size={22} />
          </button>
        </div>

        {/* Vertical tab navigation */}
        <nav aria-label="Dashboard sections" className="space-y-1.5 relative z-10">
          {tabs.map((tab) => {
            const isActive = active === tab.key;
            return (
              <Link
                href={TAB_HREFS[tab.key]}
                key={tab.key}
                id={`dashboard-tab-${tab.key}`}
                aria-current={isActive ? 'page' : undefined}
                onClick={(e) => {
                  setMobileOpen(false);
                  if (isPreview && tab.key !== 'roulette') {
                    e.preventDefault();
                    setPreviewTab(tab.key);
                  }
                }}
                className="relative w-full flex items-center gap-3 px-4 py-3.5 rounded-xl transition-colors text-left cursor-pointer"
              >
                {isActive && (
                  <motion.span
                    layoutId="sidebar-active-tab"
                    className="absolute inset-0 bg-zinc-100 dark:bg-zinc-900/60 border border-brand/20 rounded-xl shadow-sm"
                    transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                  />
                )}
                <span
                  className={`relative z-10 flex items-center gap-3 ${isActive ? 'text-brand' : 'text-zinc-500 dark:text-zinc-400'
                    }`}
                >
                  {tab.icon}
                  <span className="font-semibold text-sm">{tab.label}</span>
                </span>
              </Link>
            );
          })}
        </nav>

        {/* Reading streak & Activity tracker widgets (hidden when only Zoho tab is active) */}
        {showWidgets && (
          <>
            <div className="mt-6 relative z-10 flex items-center gap-3 px-4 py-3 rounded-xl bg-zinc-100 dark:bg-zinc-900/40 border border-zinc-200 dark:border-zinc-800">
              <Flame size={18} className="text-brand shrink-0" />
              <div>
                <p className="text-sm font-black text-zinc-900 dark:text-white leading-none tabular-nums">
                  {streak} day{streak === 1 ? '' : 's'}
                </p>
                <p className="text-[10px] text-zinc-500 dark:text-zinc-500 font-bold uppercase tracking-widest mt-0.5">
                  Reading streak
                </p>
              </div>
            </div>

            <div className="mt-4 relative z-10">
              <SidebarActivityWidget stats={stats} />
            </div>
          </>
        )}

        {/* Footer (logout / preview badge) */}
        <div className="mt-auto pt-6 border-t border-zinc-200 dark:border-zinc-800 relative z-10">{footer}</div>
      </aside>

      {/* Main */}
      <main className="flex-1 flex flex-col overflow-hidden min-h-0">
        <header className="h-20 bg-white dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 px-5 md:px-10 flex items-center justify-between gap-3 relative z-20">
          <button
            type="button"
            id="sidebar-open"
            onClick={() => setMobileOpen(true)}
            className="md:hidden text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white cursor-pointer shrink-0"
            aria-label="Open menu"
          >
            <Menu size={24} />
          </button>

          <div className="flex items-center gap-4 flex-1">
          </div>

          <div className="flex items-center gap-6">
            <div className="flex items-center gap-4">
              <div className="text-right hidden sm:block">
                <p className="text-sm font-bold text-zinc-900 dark:text-white leading-tight lowercase">
                  {user?.email || displayName}
                </p>
                <p className="text-[10px] text-zinc-500 dark:text-zinc-400 font-medium uppercase tracking-wider">
                  {profile?.current_role || 'Author'}
                </p>
              </div>
              <div className="w-11 h-11 rounded-xl flex items-center justify-center border bg-zinc-50 dark:bg-zinc-800 border-zinc-200 dark:border-zinc-700 text-zinc-600 dark:text-zinc-300">
                <User size={20} />
              </div>
            </div>
          </div>

          {/* Reading progress bar */}
          <div className="absolute bottom-0 left-0 h-0.5 w-full bg-transparent">
            <div
              className="h-full bg-brand transition-[width] duration-150"
              style={{ width: `${progress}%` }}
            />
          </div>
        </header>

        <div className="p-5 md:p-10 flex-1 overflow-y-auto min-h-0" onScroll={onContentScroll}>
          <div className="max-w-6xl mx-auto">

            {/* Keep Daily Blog mounted (hidden) on every dashboard tab so
                reading activity tracking continues while browsing other tabs. */}
            <div hidden={active !== 'daily'}>
              <DailyBlogTab user={activeUser} profile={activeProfile} />
            </div>
            {active === 'past' && (
              <PastBlogsTab
                selected={pastDate}
                onSelect={setPastDate}
                user={activeUser}
                profile={activeProfile}
              />
            )}
            {active === 'activity' && <ActivityTab user={activeUser} />}
            {active === 'leaderboard' && <LeaderboardTab />}
            {(active === 'roulette' || active === 'zoho') && children}
          </div>
        </div>
      </main>
    </div>
  );
}

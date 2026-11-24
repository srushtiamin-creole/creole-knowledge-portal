// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import DashboardShell from '@/components/dashboard/DashboardShell';

const nav = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  pathname: '/dashboard/zoho-evaluation',
  tab: null as string | null,
  date: null as string | null,
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: nav.replace }),
  usePathname: () => nav.pathname,
  useSearchParams: () => {
    const params: Record<string, string> = {};
    if (nav.tab) params.tab = nav.tab;
    if (nav.date) params.date = nav.date;
    return new URLSearchParams(params);
  },
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    onClick,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
    onClick?: React.MouseEventHandler<HTMLAnchorElement>;
  }) => (
    <a href={href} onClick={onClick} {...rest}>
      {children}
    </a>
  ),
}));

vi.mock('@/lib/data/activity', () => ({
  getActivity: vi.fn().mockResolvedValue([]),
  computeWeeklyStats: vi.fn().mockReturnValue({
    daysRead: 0,
    briefingDays: 5,
    quizzesSubmitted: 0,
    correctPct: 0,
    wrongPct: 0,
  }),
}));

vi.mock('@/components/dashboard/DailyBlogTab', () => ({
  default: () => <div data-testid="daily-tab" />,
}));
vi.mock('@/components/dashboard/PastBlogsTab', () => ({
  default: () => <div data-testid="past-tab" />,
}));
vi.mock('@/components/dashboard/ActivityTab', () => ({
  default: () => <div data-testid="activity-tab" />,
}));
vi.mock('@/components/dashboard/SidebarActivityWidget', () => ({
  default: () => <div data-testid="sidebar-widget" />,
}));

describe('User Dashboard Tab Menu - Zoho Only (Screenshot Verification)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nav.pathname = '/dashboard/zoho-evaluation';
    nav.tab = null;
    nav.date = null;
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, records: [], streak: 0 }),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('verifies ONLY the Zoho tab is visible in the user dashboard navigation menu', () => {
    render(
      <DashboardShell
        displayName="dev"
        displayDomain="creolestudios.com"
        footer={<button type="button">Sign Out</button>}
      >
        <div data-testid="zoho-content">Zoho User Evaluation View</div>
      </DashboardShell>,
    );

    // 1. Zoho tab is rendered and links to /dashboard/zoho-evaluation
    const zohoTab = screen.getByRole('link', { name: /zoho/i });
    expect(zohoTab).toBeInTheDocument();
    expect(zohoTab).toHaveAttribute('href', '/dashboard/zoho-evaluation');
    expect(zohoTab).toHaveAttribute('id', 'dashboard-tab-zoho');

    // 2. All other tabs are strictly hidden from the user navigation menu
    expect(screen.queryByRole('link', { name: /daily blog/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /past blogs/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /activity tracker/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /leaderboard/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /blog roulette/i })).not.toBeInTheDocument();

    // 3. Reading streak card and weekly activity widget (Screenshot 16-28-06) are hidden
    expect(screen.queryByText(/reading streak/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-widget')).not.toBeInTheDocument();

    // 4. User content is properly rendered
    expect(screen.getByTestId('zoho-content')).toBeInTheDocument();
    expect(screen.getByText('Sign Out')).toBeInTheDocument();
  });

  it('redirects to /dashboard/zoho-evaluation when a user hits /dashboard', () => {
    nav.pathname = '/dashboard';
    render(
      <DashboardShell
        displayName="dev"
        displayDomain="creolestudios.com"
        footer={<button type="button">Sign Out</button>}
      />,
    );

    expect(nav.replace).toHaveBeenCalledWith('/dashboard/zoho-evaluation');
  });

  it('preserves all tabs only if showAllTabs prop is explicitly set to true', () => {
    render(
      <DashboardShell
        displayName="dev"
        displayDomain="creolestudios.com"
        footer={null}
        showAllTabs={true}
      />,
    );

    expect(screen.getByRole('link', { name: /zoho/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /daily blog/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /past blogs/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /activity tracker/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /leaderboard/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /blog roulette/i })).toBeInTheDocument();
    expect(screen.getByText(/reading streak/i)).toBeInTheDocument();
    expect(screen.getByTestId('sidebar-widget')).toBeInTheDocument();
  });
});

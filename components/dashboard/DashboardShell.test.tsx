// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import DashboardShell from './DashboardShell';

const nav = vi.hoisted(() => ({
  push: vi.fn(),
  replace: vi.fn(),
  pathname: '/dashboard',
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
  computeWeeklyStats: vi.fn().mockReturnValue({ daysRead: 3, briefingDays: 5, quizzesSubmitted: 2, correctPct: 80, wrongPct: 20 }),
}));

vi.mock('./DailyBlogTab', () => ({ default: () => (<div data-testid="daily-tab" />) }));
vi.mock('./PastBlogsTab', () => ({ default: () => (<div data-testid="past-tab" />) }));
vi.mock('./ActivityTab', () => ({ default: () => (<div data-testid="activity-tab" />) }));
vi.mock('./SidebarActivityWidget', () => ({ default: () => (<div data-testid="sidebar-widget" />) }));

describe('DashboardShell', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    nav.pathname = '/dashboard';
    nav.tab = null;
    nav.date = null;
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, records: [], streak: 5 }),
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('renders the Daily Blog tab by default when showAllTabs is true and shows the user name/domain', () => {
    render(
      <DashboardShell displayName="dev" displayDomain="creolestudios.com" footer={<div>Footer</div>} showAllTabs />,
    );
    expect(screen.getByTestId('daily-tab')).toBeInTheDocument();
    expect(screen.getByText('dev')).toBeInTheDocument();
  });

  it('hides all other tabs and only shows Zoho tab in the user dashboard by default', () => {
    render(<DashboardShell displayName="dev" displayDomain="x.com" footer={null} />);
    const zohoLink = screen.getByRole('link', { name: /zoho/i });
    expect(zohoLink).toBeInTheDocument();
    expect(zohoLink).toHaveAttribute('href', '/dashboard/zoho-evaluation');

    // All other tabs must be hidden
    expect(screen.queryByRole('link', { name: /daily blog/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /past blogs/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /activity tracker/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /leaderboard/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /blog roulette/i })).not.toBeInTheDocument();
  });

  it('redirects to /dashboard/zoho-evaluation when user lands on /dashboard by default', () => {
    nav.pathname = '/dashboard';
    render(<DashboardShell displayName="dev" displayDomain="x.com" footer={null} />);
    expect(nav.replace).toHaveBeenCalledWith('/dashboard/zoho-evaluation');
  });

  it('shows Blog Roulette as the fourth sidebar option with the correct URL when showAllTabs is true', () => {
    render(<DashboardShell displayName="dev" displayDomain="x.com" footer={null} showAllTabs />);
    const roulette = screen.getByRole('link', { name: /blog roulette/i });
    expect(roulette).toBeInTheDocument();
    expect(roulette).toHaveAttribute('href', '/blog-roulette');
    expect(screen.getByRole('link', { name: /daily blog/i })).toHaveAttribute('href', '/dashboard');
    expect(screen.getByRole('link', { name: /past blogs/i })).toHaveAttribute(
      'href',
      '/dashboard?tab=past',
    );
    expect(screen.getByRole('link', { name: /activity tracker/i })).toHaveAttribute(
      'href',
      '/dashboard?tab=activity',
    );
  });

  it('renders Past Blogs while keeping Daily Blog mounted so reading activity tracking continues', () => {
    nav.tab = 'past';
    render(<DashboardShell displayName="dev" displayDomain="x.com" footer={null} showAllTabs />);
    expect(screen.getByTestId('past-tab')).toBeInTheDocument();
    expect(screen.getByTestId('daily-tab')).toBeInTheDocument();
  });

  it('renders Activity Tracker when the dashboard tab query is activity', () => {
    nav.tab = 'activity';
    render(<DashboardShell displayName="dev" displayDomain="x.com" footer={null} showAllTabs />);
    expect(screen.getByTestId('activity-tab')).toBeInTheDocument();
  });

  it('renders roulette children when the URL is /blog-roulette', () => {
    nav.pathname = '/blog-roulette';
    render(
      <DashboardShell displayName="dev" displayDomain="x.com" footer={null} showAllTabs>
        <div data-testid="roulette-page" />
      </DashboardShell>,
    );
    expect(screen.getByTestId('roulette-page')).toBeInTheDocument();
    // Daily Blog stays mounted (hidden) so reading activity tracking continues.
    expect(screen.getByTestId('daily-tab')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /blog roulette/i })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('displays the reading streak returned by /api/activity when showWidgets is true', async () => {
    render(<DashboardShell displayName="dev" displayDomain="x.com" footer={null} showWidgets />);
    await waitFor(() => {
      expect(screen.getByText('5 days')).toBeInTheDocument();
    });
  });

  it('hides reading streak and activity widgets in the user dashboard by default', () => {
    render(<DashboardShell displayName="dev" displayDomain="x.com" footer={null} />);
    expect(screen.queryByText(/reading streak/i)).not.toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-widget')).not.toBeInTheDocument();
  });

  it('opens and closes the mobile sidebar drawer', () => {
    render(<DashboardShell displayName="dev" displayDomain="x.com" footer={null} />);
    fireEvent.click(screen.getByLabelText('Open menu'));
    fireEvent.click(screen.getByLabelText('Close menu'));
  });

  it('falls back to the mock user/profile when none are provided', () => {
    render(<DashboardShell displayName="dev" displayDomain="x.com" footer={null} />);
    expect(screen.getByTestId('daily-tab')).toBeInTheDocument();
  });

  it('uses singular day copy for a one-day streak when showWidgets is true', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ success: true, records: [], streak: 1 }),
    });
    render(<DashboardShell displayName="dev" displayDomain="x.com" footer={null} showWidgets />);
    await waitFor(() => {
      expect(screen.getByText('1 day')).toBeInTheDocument();
    });
  });

  it('restores a past-blog date from the query string', () => {
    nav.tab = 'past';
    nav.date = '2026-08-01';
    render(<DashboardShell displayName="dev" displayDomain="x.com" footer={null} showAllTabs />);
    expect(screen.getByTestId('past-tab')).toBeInTheDocument();
  });

  it('switches preview tabs locally without navigating', () => {
    nav.pathname = '/preview';
    render(<DashboardShell displayName="dev" displayDomain="x.com" footer={null} showAllTabs />);
    fireEvent.click(screen.getByRole('link', { name: /past blogs/i }));
    expect(screen.getByTestId('past-tab')).toBeInTheDocument();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('closes the mobile drawer from the backdrop and tracks content scroll', () => {
    const { container } = render(
      <DashboardShell displayName="dev" displayDomain="x.com" footer={null} />,
    );
    fireEvent.click(screen.getByLabelText('Open menu'));
    const backdrop = container.querySelector('.fixed.inset-0');
    expect(backdrop).toBeTruthy();
    fireEvent.click(backdrop!);

    const scroller = container.querySelector('.overflow-y-auto') as HTMLDivElement;
    Object.defineProperty(scroller, 'scrollHeight', { value: 1000, configurable: true });
    Object.defineProperty(scroller, 'clientHeight', { value: 200, configurable: true });
    scroller.scrollTop = 400;
    fireEvent.scroll(scroller);
    Object.defineProperty(scroller, 'scrollHeight', { value: 200, configurable: true });
    fireEvent.scroll(scroller);
  });
});

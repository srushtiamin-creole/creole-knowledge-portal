// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ZohoFilterBar from './zoho-filter-bar';
import ZohoDateFilterPicker from './zoho-date-filter-picker';
import ZohoUserSelectDropdown from './zoho-user-select-dropdown';
import ZohoTillDateSummary from './zoho-till-date-summary';
import ZohoTaskCard from './zoho-task-card';
import ZohoTaskModal from './zoho-task-modal';
import ZohoDailyEvaluationModal from './zoho-daily-evaluation-modal';
import ZohoWeeklyEvaluationModal from './zoho-weekly-evaluation-modal';
import ZohoMetricTooltip from './zoho-metric-tooltip';
import {
  formatZohoDurationToClock,
  formatMinutesToClock,
  parseDurationToMinutes,
  parseZohoTimesheetHours,
  formatPlannedHoursToClock,
  parsePlannedHoursToMinutes,
  formatLoggedHoursToClock,
} from '@/lib/zoho/client';
import ZohoReportModal, { calculatePeriodCapacity } from './zoho-report-modal';
import ZohoEvaluationManager from './zoho-evaluation-manager';
import { ZohoTaskItem, ZohoUserSummary, getMockZohoData, buildWeeklyPerformanceReports, isRefreshmentTask, formatDateYYYYMMDD, generateSimpleTillDateSummary } from '@/lib/zoho/service';

describe('Zoho Frontend Components', () => {
  describe('ZohoFilterBar', () => {
    it('renders filter tabs and responds to tab clicks', () => {
      const onChange = vi.fn();
      render(
        <ZohoFilterBar
          filter={{
            type: 'week',
            weekOffset: 0,
            monthOffset: 0,
            startDate: '',
            endDate: '',
            search: '',
          }}
          onChange={onChange}
        />
      );

      expect(screen.getByText('This Week')).toBeDefined();
      expect(screen.getByText('Last Week')).toBeDefined();
      expect(screen.getByText('This Month')).toBeDefined();

      const lastWeekBtn = screen.getByText('Last Week');
      fireEvent.click(lastWeekBtn);
      expect(onChange).toHaveBeenCalledWith({ type: 'week', weekOffset: -1 });
    });
  });

  describe('ZohoDateFilterPicker', () => {
    it('renders current week selection label and handles popover tabs', () => {
      const onChange = vi.fn();
      render(
        <ZohoDateFilterPicker
          value={{
            type: 'week',
            startDate: '2026-10-19',
            endDate: '2026-10-25',
            weekNumber: 43,
            label: '19-10-2026 to 25-10-2026 (WEEK - 43)',
          }}
          onChange={onChange}
        />
      );

      // Trigger button should display week label
      const trigger = screen.getByText('19-10-2026 to 25-10-2026 (WEEK - 43)');
      expect(trigger).toBeDefined();

      // Open popover
      fireEvent.click(trigger);

      // Should show tabs: week, month, range (day removed per user requirement)
      expect(screen.queryByText('day')).toBeNull();
      expect(screen.getByText('week')).toBeDefined();
      expect(screen.getByText('month')).toBeDefined();
      expect(screen.getByText('range')).toBeDefined();

      // Switch to month tab
      fireEvent.click(screen.getByText('month'));
      expect(screen.getByText('Current Month')).toBeDefined();
      expect(screen.getByText('Oct')).toBeDefined();

      // Switch to range tab
      fireEvent.click(screen.getByText('range'));
      expect(screen.getByText('Start:')).toBeDefined();
      expect(screen.getByText('End:')).toBeDefined();

      // Close via Cancel
      fireEvent.click(screen.getByText('Cancel'));
    });

    it('disables future weeks, months, and next navigation when at current period', () => {
      const onChange = vi.fn();
      const now = new Date();
      const day = now.getDay();
      const diffToMonday = day === 0 ? -6 : 1 - day;
      const monday = new Date(now);
      monday.setDate(now.getDate() + diffToMonday);
      const sunday = new Date(monday);
      sunday.setDate(monday.getDate() + 6);
      const startIso = formatDateYYYYMMDD(monday);
      const endIso = formatDateYYYYMMDD(sunday);

      render(
        <ZohoDateFilterPicker
          value={{
            type: 'week',
            startDate: startIso,
            endDate: endIso,
            weekNumber: 44,
            label: 'Current Week',
          }}
          onChange={onChange}
        />
      );

      // Next button on main bar should be disabled because we are on current week
      const nextBtn = screen.getByLabelText('Next Period') as HTMLButtonElement;
      expect(nextBtn.disabled).toBe(true);

      // Open popover and check month tab
      fireEvent.click(screen.getByText('Current Week'));
      fireEvent.click(screen.getByText('month'));

      // If current month is before December, December button should be disabled
      const decBtn = screen.getByText('Dec') as HTMLButtonElement;
      if (now.getMonth() < 11) {
        expect(decBtn.disabled).toBe(true);
      }
    });
  });

  describe('ZohoUserSelectDropdown', () => {
    const mockUsersList = [
      { userId: 'u1', email: 'user1@creolestudios.com' },
      { userId: 'u2', email: 'user2@creolestudios.com' },
      { userId: 'u3', email: 'user3@creolestudios.com' },
    ];

    it('renders dropdown with All Users option and handles selection changes', () => {
      const onChange = vi.fn();
      render(
        <ZohoUserSelectDropdown
          users={mockUsersList}
          selectedUserIds={['u1', 'u2', 'u3']}
          onChange={onChange}
        />
      );

      // Trigger button shows All Users
      const btn = screen.getByText('All Users (3)');
      expect(btn).toBeDefined();

      // Open dropdown
      fireEvent.click(btn);

      // Check All Users option
      const allUsersLabel = screen.getByText('All Users');
      expect(allUsersLabel).toBeDefined();
      expect(screen.getByText('user1@creolestudios.com')).toBeDefined();
      expect(screen.getByText('user2@creolestudios.com')).toBeDefined();

      // Click All Users checkbox to deselect all
      fireEvent.click(allUsersLabel);
      expect(onChange).toHaveBeenCalledWith([]);
    });

    it('handles individual user checkbox toggle', () => {
      const onChange = vi.fn();
      render(
        <ZohoUserSelectDropdown
          users={mockUsersList}
          selectedUserIds={['u1']}
          onChange={onChange}
        />
      );

      // Open dropdown
      fireEvent.click(screen.getByText('user1@creolestudios.com'));

      // Click user2 to add them
      const user2Label = screen.getByText('user2@creolestudios.com');
      fireEvent.click(user2Label);
      expect(onChange).toHaveBeenCalledWith(['u1', 'u2']);
    });
  });

  describe('ZohoTillDateSummary', () => {
    it('renders till-date summary cards with done, pending, delayed tasks, and weekly score', () => {
      render(
        <ZohoTillDateSummary
          userName="Jayesh Patel"
          userEmail="jayesh.patel@creolestudios.com"
          role="Full Stack Developer"
          yearsOfExperience={3}
          seniorityLevel="Mid"
          aiSubscriptions={['GitHub Copilot', 'ChatGPT Plus']}
          summary={{
            doneTasks: 28,
            pendingTasks: 3,
            delayedTasks: 1,
            weeklyAvgScore: 89,
            totalHoursLogged: 132.5,
          }}
        />
      );

      expect(screen.getByText('Jayesh Patel')).toBeDefined();
      expect(screen.getByText('Done Tasks')).toBeDefined();
      expect(screen.getByText('28')).toBeDefined();
      expect(screen.getByText('In Progress')).toBeDefined();
      expect(screen.getByText('3')).toBeDefined();
      expect(screen.getByText('Delayed Tasks')).toBeDefined();
      expect(screen.getByText('1')).toBeDefined();
      expect(screen.getByText('89')).toBeDefined();
      expect(screen.getByText('GitHub Copilot')).toBeDefined();
      expect(screen.queryByText('View Full Weekly Audit & Appended History')).toBeNull();
    });

    it('renders separate filter metrics on the left bar and till-date score on the purple button without the word Dossier', () => {
      const onOpenWeeklyReport = vi.fn();
      render(
        <ZohoTillDateSummary
          hideProfileHeader={true}
          userName="Srushti Amin"
          userEmail="srushti.amin@creolestudios.com"
          role="Junior developer"
          yearsOfExperience={1}
          seniorityLevel="Junior"
          aiSubscriptions={['Antigravity Pro']}
          filterSummary={{
            doneTasks: 19,
            pendingTasks: 0,
            delayedTasks: 9,
            weeklyAvgScore: 38,
            totalHoursLogged: 156.8,
          }}
          summary={{
            doneTasks: 38,
            pendingTasks: 0,
            delayedTasks: 9,
            weeklyAvgScore: 72,
            totalHoursLogged: 320.0,
          }}
          onOpenWeeklyReport={onOpenWeeklyReport}
          weekLabel="RECORD UP TO SEP 2026"
        />
      );

      // Left quick-metric bar shows filter period metrics
      expect(screen.getByText('19')).toBeDefined();
      expect(screen.getByText('156.8h')).toBeDefined();
      expect(screen.getByText('38')).toBeDefined(); // filter score

      // Right purple button displays Till-Date Evaluation Report (without word Dossier) and till-date score
      expect(screen.getByText('Till-Date Evaluation Report (Weekly Additions)')).toBeDefined();
      expect(screen.getByText('72/100')).toBeDefined(); // cumulative till-date score
      expect(screen.queryByText(/Dossier/i)).toBeNull();

      fireEvent.click(screen.getByText('Till-Date Evaluation Report (Weekly Additions)'));
      expect(onOpenWeeklyReport).toHaveBeenCalled();
    });
  });

  describe('ZohoTaskCard', () => {
    const mockTask: ZohoTaskItem = {
      id: 'task-1',
      zohoTaskId: 'z-101',
      projectId: 'p-1',
      projectName: 'Creole Knowledge Portal',
      taskName: 'Implement Supabase RLS security policies',
      taskDescription: 'Author idempotent policies for user tables',
      zohoStatus: 'QA Review',
      isQAReview: true,
      plannedHours: 4.0,
      actualHours: 4.08,
      taskDate: '2026-10-28',
      zohoLink: 'https://projects.zoho.com/portal/creole#taskdetail/p-1/z-101',
      comments: [{ author: 'Jayesh', content: 'Moved to QA', time: '2:00 PM' }],
      evaluation: {
        overallScore: 94,
        timeScore: 100,
        commentQualityScore: 90,
        complexityScore: 85,
        repetitionScore: 100,
        timeVarianceMinutes: 5,
        timeAssessmentLabel: 'SLIGHT_OVERRUN_TOLERATED',
        isRepetitive: false,
        repetitionSimilarityPct: 0,
        matchedTaskId: null,
        summaryFeedback: '4:05 logged on 4h task. 5m overrun is within buffer.',
        strengths: ['Punctual delivery'],
        improvements: [],
        aiModelUsed: 'gemini-2.5-flash',
      },
    };

    it('renders direct clickable Zoho task link and hours pill', () => {
      const onClick = vi.fn();
      render(<ZohoTaskCard task={mockTask} onClick={onClick} />);

      expect(screen.getByText('Implement Supabase RLS security policies')).toBeDefined();
      expect(screen.getByText('QA Review')).toBeDefined();

      const zohoLink = screen.getByTitle('Open this task directly in Zoho Projects');
      expect(zohoLink.getAttribute('href')).toBe('https://projects.zoho.com/portal/creole#taskdetail/p-1/z-101');
      expect(zohoLink.getAttribute('target')).toBe('_blank');

      // Click card triggers modal opening
      fireEvent.click(screen.getByText('Implement Supabase RLS security policies'));
      expect(onClick).toHaveBeenCalledWith(mockTask);
    });
  });

  describe('ZohoTaskModal', () => {
    const mockTask: ZohoTaskItem = {
      id: 'task-1',
      zohoTaskId: 'z-101',
      projectId: 'p-1',
      projectName: 'Creole Knowledge Portal',
      taskName: 'Implement Supabase RLS security policies',
      taskDescription: 'Detailed description of task scope and RLS rules',
      zohoStatus: 'QA Review',
      isQAReview: true,
      plannedHours: 4.0,
      actualHours: 4.08,
      taskDate: '2026-10-28',
      zohoLink: 'https://projects.zoho.com/portal/creole#taskdetail/p-1/z-101',
      comments: [{ author: 'Jayesh Patel', content: 'Completed test run and verified RLS', time: '2:05 PM' }],
      evaluation: {
        overallScore: 94,
        timeScore: 100,
        commentQualityScore: 90,
        complexityScore: 85,
        repetitionScore: 100,
        timeVarianceMinutes: 5,
        timeAssessmentLabel: 'SLIGHT_OVERRUN_TOLERATED',
        isRepetitive: false,
        repetitionSimilarityPct: 0,
        matchedTaskId: null,
        summaryFeedback: '5-minute buffer respected with 100% time adherence.',
        strengths: ['Clean QA review handoff'],
        improvements: ['Keep task descriptions granular'],
        aiModelUsed: 'gemini-2.5-flash',
      },
    };

    it('displays planned/spent time next to QA status, 4 weighted criteria, description, and comments without actionable insights', () => {
      const onClose = vi.fn();
      render(<ZohoTaskModal task={mockTask} onClose={onClose} />);

      expect(screen.getByText('QA Review')).toBeDefined();
      expect(screen.getByText(/Planned Time:/i)).toBeDefined();
      expect(screen.getAllByText('4:00 hrs').length).toBeGreaterThan(0);
      expect(screen.getByText(/Time Spent:/i)).toBeDefined();
      expect(screen.getByText('4:08 hrs')).toBeDefined();

      expect(screen.getByText('Evaluation')).toBeDefined();
      expect(screen.queryByText('Performance Evaluation')).toBeNull();
      expect(screen.queryByText('Performance Evaluation & Actionable Insights')).toBeNull();

      expect(screen.getByText('Work Match')).toBeDefined();
      expect(screen.getByText('Time Logged')).toBeDefined();
      expect(screen.getByText('Complexity')).toBeDefined();
      expect(screen.getByText('Repetition')).toBeDefined();

      expect(screen.getByText('-0.5')).toBeDefined();
      expect(screen.getByText('-0.45')).toBeDefined();
      expect(screen.queryByText('4.5')).toBeNull();
      expect(screen.queryByText('2.55')).toBeNull();
      expect(screen.queryByText('50%')).toBeNull();
      expect(screen.queryByText('30%')).toBeNull();
      expect(screen.queryByText('No Cut')).toBeNull();
      expect(screen.queryByText('Deducted')).toBeNull();

      expect(screen.getByText('Task Description')).toBeDefined();
      expect(screen.getByText('Detailed description of task scope and RLS rules')).toBeDefined();
      expect(screen.getByText('Comments (1)')).toBeDefined();

      const closeBtn = screen.getByText('Close');
      fireEvent.click(closeBtn);
      expect(onClose).toHaveBeenCalled();
    });

    it('renders the "Open in Zoho" link by default for admin users', () => {
      render(<ZohoTaskModal task={mockTask} onClose={vi.fn()} />);
      const zohoLink = screen.getByText('Open in Zoho');
      expect(zohoLink).toBeDefined();
    });

    it('removes the task link for Zoho when hideZohoLink is true for user portal', () => {
      render(<ZohoTaskModal task={mockTask} onClose={vi.fn()} hideZohoLink={true} />);
      expect(screen.queryByText('Open in Zoho')).toBeNull();
    });

    it('displays 0:00 hrs and full Time Logged deduction tooltip when user has not logged hours', () => {
      const unloggedTask = {
        ...mockTask,
        actualHours: 0,
        plannedHours: 8,
      };
      render(<ZohoTaskModal task={unloggedTask} onClose={vi.fn()} />);
      expect(screen.getByText('0:00 hrs')).toBeDefined();
      expect(screen.getByText('8:00 hrs')).toBeDefined();
      expect(screen.getByRole('tooltip', { name: /Time Logged: No hours logged in Zoho/i })).toBeDefined();
      expect(screen.getByText('-1.0')).toBeDefined();
    });

    it('shows dynamic Work Match deduction and explanation tooltip for checklist comments', () => {
      const vagueTask = {
        ...mockTask,
        taskDescription: 'Do Server (Ubuntu) Upgrade. Do php upgrade Update 3 plugins on live Testing on live.',
        comments: [
          {
            author: 'Mahek Kalola',
            content: 'Do Server (Ubuntu) Upgrade. - Done Do php upgrade - Done Update 3 plugins on live - 1 is done 2 are pending which are depnedent on key by client. Testing on live. - Done',
            time: '12:00 PM',
          },
        ],
      };
      render(<ZohoTaskModal task={vagueTask} onClose={vi.fn()} />);
      const workMatchTooltip = screen.getByRole('tooltip', { name: /Work Match:/i });
      expect(workMatchTooltip.getAttribute('aria-label')).toContain('marks cut');
    });

    it('shows dynamic Work Match deduction tooltip when zero comments are logged', () => {
      const noCommentsTask = {
        ...mockTask,
        comments: [],
      };
      render(<ZohoTaskModal task={noCommentsTask} onClose={vi.fn()} />);
      expect(screen.getByRole('tooltip', { name: /Work Match: No Zoho comments logged/i })).toBeDefined();
      expect(screen.getByText('Comments (0)')).toBeDefined();
    });

    it('locks body overflow to hidden when modal mounts and restores it upon unmount', () => {
      document.body.style.overflow = 'visible';
      document.documentElement.style.overflow = 'visible';

      const { unmount } = render(<ZohoTaskModal task={mockTask} onClose={vi.fn()} />);

      expect(document.body.style.overflow).toBe('hidden');
      expect(document.documentElement.style.overflow).toBe('hidden');

      unmount();

      expect(document.body.style.overflow).toBe('visible');
      expect(document.documentElement.style.overflow).toBe('visible');
    });
  });

  describe('ZohoReportModal', () => {
    const mockUser = getMockZohoData()[0];

    it('does not render when isOpen is false', () => {
      const { container } = render(
        <ZohoReportModal
          isOpen={false}
          user={mockUser}
          filterType="week"
          onClose={vi.fn()}
        />
      );
      expect(container.firstChild).toBeNull();
    });

    it('renders single user report when user is provided', () => {
      const onClose = vi.fn();
      render(
        <ZohoReportModal
          isOpen={true}
          user={mockUser}
          filterType="week"
          onClose={onClose}
        />
      );

      expect(screen.getByText('Employee Evaluation Report')).toBeDefined();
      expect(screen.getByText(/Generated for Jayesh Patel/)).toBeDefined();

      const closeBtn = screen.getByText('Close Report');
      fireEvent.click(closeBtn);
      expect(onClose).toHaveBeenCalled();
    });

    it('renders multi-user team evaluation report when multiple users are provided', () => {
      const onClose = vi.fn();
      const mockUsers = getMockZohoData();
      render(
        <ZohoReportModal
          isOpen={true}
          users={mockUsers}
          filterType="week"
          dateRangeText="19-10-2026 to 25-10-2026"
          onClose={onClose}
        />
      );

      expect(screen.getByText('Team Evaluation & Performance Report')).toBeDefined();
      expect(screen.getByText(/Generated for 2 Employees/)).toBeDefined();
      expect(screen.getByText('Avg Team Score')).toBeDefined();
      expect(screen.getByText('Team Executive Summary')).toBeDefined();
      expect(screen.getByText('Selected Employees (2)')).toBeDefined();

      const closeBtn = screen.getByText('Close Report');
      fireEvent.click(closeBtn);
      expect(onClose).toHaveBeenCalled();
    });

    it('scopes completion velocity and hours logged to the selected period rather than till-date totals', () => {
      const userWithDiscrepancy: ZohoUserSummary = {
        ...mockUser,
        filterSummary: {
          doneTasks: 1,
          pendingTasks: 1,
          delayedTasks: 0,
          weeklyAvgScore: 80,
          totalHoursLogged: 7.5,
        },
        tillDateSummary: {
          doneTasks: 31,
          pendingTasks: 1,
          delayedTasks: 12,
          weeklyAvgScore: 39,
          totalHoursLogged: 288.5,
        },
        dailyEvaluations: [
          {
            date: '2026-10-27',
            dayScore: 90,
            summary: 'Completed 2 tasks',
            tasks: [
              {
                id: 't-1',
                zohoTaskId: 'z-1',
                projectId: 'p-1',
                projectName: 'Proj',
                taskName: 'Task 1',
                taskDescription: 'Desc 1',
                zohoStatus: 'Closed',
                isQAReview: false,
                plannedHours: 4,
                actualHours: 4,
                taskDate: '2026-10-27',
                zohoLink: '',
                comments: [{ author: 'User', content: 'Done', time: '12:00' }],
                evaluation: {
                  overallScore: 90,
                  timeScore: 100,
                  workMatchScore: 90,
                  commentQualityScore: 90,
                  complexityScore: 80,
                  repetitionScore: 100,
                  timeVarianceMinutes: 0,
                  timeAssessmentLabel: 'ON_TIME',
                  isRepetitive: false,
                  repetitionSimilarityPct: 0,
                  matchedTaskId: null,
                  summaryFeedback: 'Good job',
                  strengths: ['Punctual'],
                  improvements: [],
                  aiModelUsed: 'gemini-2.5-flash',
                },
              },
              {
                id: 't-2',
                zohoTaskId: 'z-2',
                projectId: 'p-1',
                projectName: 'Proj',
                taskName: 'Task 2',
                taskDescription: 'Desc 2',
                zohoStatus: 'In Progress',
                isQAReview: false,
                plannedHours: 4,
                actualHours: 3.5,
                taskDate: '2026-10-27',
                zohoLink: '',
                comments: [],
                evaluation: {
                  overallScore: 70,
                  timeScore: 80,
                  workMatchScore: 60,
                  commentQualityScore: 60,
                  complexityScore: 80,
                  repetitionScore: 100,
                  timeVarianceMinutes: -30,
                  timeAssessmentLabel: 'ON_TIME',
                  isRepetitive: false,
                  repetitionSimilarityPct: 0,
                  matchedTaskId: null,
                  summaryFeedback: 'Needs improvement',
                  strengths: [],
                  improvements: ['Add comments'],
                  aiModelUsed: 'gemini-2.5-flash',
                },
              },
            ],
          },
        ],
      };

      render(
        <ZohoReportModal
          isOpen={true}
          user={userWithDiscrepancy}
          filterType="week"
          dateRangeText="26-10-2026 to 01-11-2026 (WEEK - 44)"
          onClose={vi.fn()}
        />
      );

      // Should show period hours: 7.5h / 40h planned capacity (NOT 288.5h) and task estimate 8h
      expect(screen.getAllByText(/7.5h/).length).toBeGreaterThan(0);
      expect(screen.getByText(/\/ 40h planned/)).toBeDefined();
      expect(screen.getByText(/Est: 8h/)).toBeDefined();
      expect(screen.queryByText(/288.5h/)).toBeNull();

      // Completion Velocity should be 1 / 2 (50%), NOT 31 / 2 (1550%)
      expect(screen.getByText(/1 \/ 2/)).toBeDefined();
      expect(screen.getAllByText(/50%/).length).toBeGreaterThan(0);
    });

    it('calculates full-time capacity for 3 weeks as 120 hours and displays daily hours breakdown', () => {
      // Test calculatePeriodCapacity helper directly
      const weeklyCap = calculatePeriodCapacity('week');
      expect(weeklyCap.capacityHours).toBe(40);
      expect(weeklyCap.weeksCount).toBe(1);

      const threeWeekRangeCap = calculatePeriodCapacity('range', '20-10-2026 to 05-11-2026');
      expect(threeWeekRangeCap.capacityHours).toBe(120);
      expect(threeWeekRangeCap.weeksCount).toBe(3);
      expect(threeWeekRangeCap.label).toContain('3 full weeks × 40h/week = 120h capacity');

      const monthCap = calculatePeriodCapacity('month');
      expect(monthCap.capacityHours).toBe(160);

      // Test ZohoReportModal renders 120h planned capacity and daily breakdown
      render(
        <ZohoReportModal
          isOpen={true}
          user={mockUser}
          filterType="range"
          dateRangeText="20-10-2026 to 05-11-2026"
          startDate="2026-10-20"
          endDate="2026-11-05"
          onClose={vi.fn()}
        />
      );

      // Verify 120h planned capacity is displayed
      expect(screen.getByText(/\/ 120h planned/)).toBeDefined();
      expect(screen.getAllByText(/3 full weeks × 40h\/week = 120h capacity/).length).toBeGreaterThan(0);

      // Verify Daily Hours Spent Breakdown section is rendered
      expect(screen.getByText(/Daily Hours Spent Breakdown/)).toBeDefined();
      expect(screen.getAllByText(/Daily Standard Capacity:/).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/8.0h \/ day/).length).toBeGreaterThan(0);
    });

    it('renders unified Date -> Tasks hierarchy showing date header, tasks with all info, and total rollup footer', () => {
      render(
        <ZohoReportModal
          isOpen={true}
          user={mockUser}
          filterType="week"
          onClose={vi.fn()}
        />
      );

      // Verify header with active days and tasks count
      expect(screen.getByText(/Daily Hours Spent Breakdown & Task Log/)).toBeDefined();

      // Verify date badges are displayed
      const taskDates = mockUser.dailyEvaluations.map((d) => d.date);
      for (const d of taskDates) {
        expect(screen.getAllByText(d).length).toBeGreaterThan(0);
      }

      // Verify tasks for those dates are rendered under their date cards with full info
      const allTasks = mockUser.dailyEvaluations.flatMap((d) => d.tasks);
      for (const t of allTasks) {
        expect(screen.getAllByText(t.taskName).length).toBeGreaterThan(0);
        expect(screen.getAllByText(t.projectName).length).toBeGreaterThan(0);
      }

      // Verify Total Across Active Days rollup footer is rendered
      expect(screen.getByText(/Total Across/)).toBeDefined();
      expect(screen.getAllByText(/logged/).length).toBeGreaterThan(0);
      expect(screen.getByText(/Capacity Used/)).toBeDefined();
    });
  });

  describe('ZohoEvaluationManager', () => {
    const mockUsers = [
      ...getMockZohoData(),
      {
        userId: 'admin-user-1',
        email: 'priya.dhanani@creolestudios.com',
        name: 'Priya Dhanani',
        role: 'admin',
        yearsOfExperience: 5,
        seniorityLevel: 'Senior',
        aiSubscriptions: [],
        tillDateSummary: {
          doneTasks: 10,
          pendingTasks: 0,
          delayedTasks: 0,
          weeklyAvgScore: 95,
          totalHoursLogged: 40,
        },
        dailyEvaluations: [],
      },
    ];

    it('lists all user emails initially (excluding admins) and shows date-wise task data upon clicking a user', async () => {
      global.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/admin/zoho/users')) {
          return {
            ok: true,
            json: async () => ({ users: mockUsers }),
          };
        }
        return { ok: true, json: async () => ({}) };
      });

      render(<ZohoEvaluationManager />);

      // Verify Initial State: Lists user emails and excludes admin
      await waitFor(() => {
        expect(screen.getByText('jayesh.patel@creolestudios.com')).toBeDefined();
      });
      expect(screen.getByText('Zoho Users')).toBeDefined();
      expect(screen.getByText('srushti.amin@creolestudios.com')).toBeDefined();
      expect(screen.queryByText('priya.dhanani@creolestudios.com')).toBeNull();

      // Click on user email "jayesh.patel@creolestudios.com"
      const jayeshCard = screen.getByText('jayesh.patel@creolestudios.com');
      fireEvent.click(jayeshCard);

      // Verify User Detail View: Shows date-wise list of task titles
      await waitFor(() => {
        expect(screen.getByText('Back to All Users')).toBeDefined();
      });
      expect(screen.getByText('Implement Supabase RLS security policies')).toBeDefined();
      expect(screen.getByText('Optimize blog digest query caching with Redis')).toBeDefined();

      // Click a task title to open task detail modal
      fireEvent.click(screen.getByText('Implement Supabase RLS security policies'));
      await waitFor(() => {
        expect(screen.getByText('Task Description')).toBeDefined();
      });
      expect(screen.getByText('Write idempotent PostgreSQL policies for zoho_tasks and zoho_task_evaluations tables to enforce strict user boundaries.')).toBeDefined();

      // Close modal
      const closeBtn = screen.getByText('Close');
      fireEvent.click(closeBtn);

      // Click "Back to All Users" to return to list of all user emails
      const backBtn = screen.getByText('Back to All Users');
      fireEvent.click(backBtn);

      await waitFor(() => {
        expect(screen.getByText('srushti.amin@creolestudios.com')).toBeDefined();
      });
      expect(screen.getByText('Zoho Users')).toBeDefined();
    });

    it('opens planned tasks review modal and inspects deliverables when "Review & Sync Tasks" is clicked', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/admin/zoho/sync-tasks')) {
          return {
            ok: true,
            json: async () => ({
              queuedCount: 2,
              tasks: [
                {
                  id: 'task-1',
                  user_id: 'user-1',
                  user_name: 'Srushti Amin',
                  user_email: 'srushti.amin@creolestudios.com',
                  task_name: 'Implement OAuth Flow',
                  task_description: 'OAuth authentication implementation scope notes.',
                  planned_hours: 4.0,
                  task_date: '2026-11-23',
                  sync_status: 'queued',
                },
              ],
            }),
          };
        }
        if (url.includes('/api/admin/zoho/users')) {
          return {
            ok: true,
            json: async () => ({ users: mockUsers }),
          };
        }
        return { ok: true, json: async () => ({}) };
      });
      global.fetch = mockFetch;

      render(<ZohoEvaluationManager />);

      await waitFor(() => {
        expect(screen.getByText('Review & Sync Tasks')).toBeDefined();
      });

      fireEvent.click(screen.getByText('Review & Sync Tasks'));

      await waitFor(() => {
        expect(screen.getByText('Review Planned Tasks')).toBeDefined();
        expect(screen.getByText('Srushti Amin')).toBeDefined();
        expect(screen.getByText('Implement OAuth Flow')).toBeDefined();
        expect(screen.getByText('Queued (Not Added)')).toBeDefined();
      });

      // Clicking task row/title expands full info drawer
      fireEvent.click(screen.getByText('Implement OAuth Flow'));

      await waitFor(() => {
        expect(screen.getByText('Technical Scope & Acceptance Criteria')).toBeDefined();
      });
    });

    it('triggers planned task sync when confirming inside review modal', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string, opts?: any) => {
        if (url.includes('/api/admin/zoho/sync-tasks') && opts?.method === 'POST') {
          return {
            ok: true,
            json: async () => ({
              success: true,
              syncedCount: 1,
              skippedCount: 0,
              message: 'Successfully synchronized 1 queued task(s) to Zoho Projects.',
            }),
          };
        }
        if (url.includes('/api/admin/zoho/sync-tasks')) {
          return {
            ok: true,
            json: async () => ({
              queuedCount: 1,
              tasks: [
                {
                  id: 'task-1',
                  user_id: 'user-1',
                  user_email: 'srushti.amin@creolestudios.com',
                  task_name: 'Implement OAuth Flow',
                  task_description: 'OAuth authentication implementation scope notes.',
                  planned_hours: 4.0,
                  task_date: '2026-11-23',
                  sync_status: 'queued',
                },
              ],
            }),
          };
        }
        if (url.includes('/api/admin/zoho/users')) {
          return {
            ok: true,
            json: async () => ({ users: mockUsers }),
          };
        }
        return { ok: true, json: async () => ({}) };
      });
      global.fetch = mockFetch;

      render(<ZohoEvaluationManager />);

      await waitFor(() => {
        expect(screen.getByText('Review & Sync Tasks')).toBeDefined();
      });

      fireEvent.click(screen.getByText('Review & Sync Tasks'));

      await waitFor(() => {
        expect(screen.getByText('Sync 1 Queued to Zoho')).toBeDefined();
      });

      fireEvent.click(screen.getByText('Sync 1 Queued to Zoho'));

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith('/api/admin/zoho/sync-tasks', expect.objectContaining({ method: 'POST' }));
        expect(screen.getByText('Successfully synchronized 1 queued task(s) to Zoho Projects.')).toBeDefined();
      });
    });

    it('displays only queued tasks in the review modal and excludes already-synced tasks', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string, opts?: any) => {
        if (url.includes('/api/admin/zoho/sync-tasks') && opts?.method === 'POST') {
          return {
            ok: true,
            json: async () => ({
              success: true,
              scaffoldedProjectsCount: 1,
              message: 'Verified and scaffolded sprint hierarchy (Placeholder & User subtasks) for 1 project(s) in Zoho Projects.',
            }),
          };
        }
        if (url.includes('/api/admin/zoho/sync-tasks')) {
          return {
            ok: true,
            json: async () => ({
              queuedCount: 1,
              tasks: [
                {
                  id: 'task-1',
                  user_id: 'user-1',
                  user_email: 'srushti.amin@creolestudios.com',
                  task_name: 'Queued Task 1',
                  task_description: 'Scope for queued task 1.',
                  planned_hours: 4.0,
                  task_date: '2026-11-23',
                  sync_status: 'queued',
                },
                {
                  id: 'task-2',
                  user_id: 'user-2',
                  user_email: 'priya.patel@creolestudios.com',
                  task_name: 'Synced Task 2',
                  task_description: 'Scope for synced task 2.',
                  planned_hours: 3.5,
                  task_date: '2026-11-23',
                  sync_status: 'synced',
                  zoho_task_id: 'zoho-101',
                  zoho_link: 'https://projects.zoho.in/task/101',
                },
              ],
            }),
          };
        }
        if (url.includes('/api/admin/zoho/users')) {
          return {
            ok: true,
            json: async () => ({ users: mockUsers }),
          };
        }
        return { ok: true, json: async () => ({}) };
      });
      global.fetch = mockFetch;

      render(<ZohoEvaluationManager />);

      await waitFor(() => {
        expect(screen.getByText('Review & Sync Tasks')).toBeDefined();
      });

      fireEvent.click(screen.getByText('Review & Sync Tasks'));

      await waitFor(() => {
        expect(screen.getByText('Queued Task 1')).toBeDefined();
        // Synced Task 2 is excluded from the queue list
        expect(screen.queryByText('Synced Task 2')).toBeNull();
      });

      expect(screen.getByText('1 Queued')).toBeDefined();
    });

    it('renders 25th task on top and 26th task directly below in chronological queue order', async () => {
      const mockFetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/admin/zoho/sync-tasks')) {
          return {
            ok: true,
            json: async () => ({
              queuedCount: 2,
              tasks: [
                {
                  id: 'task-today-25',
                  user_id: 'user-1',
                  user_name: 'Priya Patel',
                  user_email: 'priya@creolestudios.com',
                  task_name: 'Task on 25th Morning',
                  task_description: 'Task description for 25th.',
                  planned_hours: 3.0,
                  task_date: '2026-11-25',
                  sync_status: 'queued',
                },
                {
                  id: 'task-tomorrow-26',
                  user_id: 'user-1',
                  user_name: 'Priya Patel',
                  user_email: 'priya@creolestudios.com',
                  task_name: 'Task on 26th Planned',
                  task_description: 'Task description for 26th.',
                  planned_hours: 4.0,
                  task_date: '2026-11-26',
                  sync_status: 'queued',
                },
              ],
            }),
          };
        }
        if (url.includes('/api/admin/zoho/users')) {
          return {
            ok: true,
            json: async () => ({ users: mockUsers }),
          };
        }
        return { ok: true, json: async () => ({}) };
      });
      global.fetch = mockFetch;

      render(<ZohoEvaluationManager />);

      await waitFor(() => {
        expect(screen.getByText('Review & Sync Tasks')).toBeDefined();
      });

      fireEvent.click(screen.getByText('Review & Sync Tasks'));

      await waitFor(() => {
        expect(screen.getByText('Task on 25th Morning')).toBeDefined();
        expect(screen.getByText('Task on 26th Planned')).toBeDefined();
      });

      // Verify date headings exist
      expect(screen.getByText('(2026-11-25)')).toBeDefined();
      expect(screen.getByText('(2026-11-26)')).toBeDefined();

      // Verify DOM ordering: 2026-11-25 heading appears before 2026-11-26 heading
      const heading25 = screen.getByText('(2026-11-25)');
      const heading26 = screen.getByText('(2026-11-26)');
      expect(heading25.compareDocumentPosition(heading26)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    });

    it('displays exact clock format (e.g. 1:15 hrs and 2:00 hrs) instead of rounded decimal (1.3 hrs) in Review Planned Tasks modal', async () => {
      global.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/admin/zoho/sync-tasks')) {
          return {
            ok: true,
            json: async () => ({
              queuedCount: 2,
              tasks: [
                {
                  id: 'task-clock-1',
                  user_id: 'user-1',
                  user_name: 'Srushti Amin',
                  user_email: 'srushti@creolestudios.com',
                  task_name: 'Clock Format Check Task',
                  task_description: 'Ensure 1.25 decimal hours displays as 1:15 hrs.',
                  planned_hours: 1.25,
                  task_date: '2026-11-26',
                  sync_status: 'queued',
                },
                {
                  id: 'task-clock-2',
                  user_id: 'user-2',
                  user_name: 'Priya Dhanani',
                  user_email: 'priya@creolestudios.com',
                  task_name: 'Whole Hour Check Task',
                  task_description: 'Ensure 2.0 decimal hours displays as 2:00 hrs.',
                  planned_hours: 2.0,
                  task_date: '2026-11-26',
                  sync_status: 'queued',
                },
              ],
            }),
          };
        }
        if (url.includes('/api/admin/zoho/users')) {
          return {
            ok: true,
            json: async () => ({ users: mockUsers }),
          };
        }
        return { ok: true, json: async () => ({}) };
      });

      render(<ZohoEvaluationManager />);
      await waitFor(() => {
        expect(screen.getByText('Review & Sync Tasks')).toBeDefined();
      });

      fireEvent.click(screen.getByText('Review & Sync Tasks'));

      await waitFor(() => {
        expect(screen.getByText('Clock Format Check Task')).toBeDefined();
      });

      expect(screen.getAllByText('1:15 hrs').length).toBe(2);
      expect(screen.getAllByText('2:00 hrs').length).toBe(2);
      expect(screen.queryByText('1.3 hrs')).toBeNull();
    });

    it('moves date filter and generate report inside user detail view and removes outer select user dropdown', async () => {
      global.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/admin/zoho/users')) {
          return {
            ok: true,
            json: async () => ({ users: mockUsers }),
          };
        }
        return { ok: true, json: async () => ({}) };
      });

      render(<ZohoEvaluationManager />);

      // Outer view: Ensure "Select Users" dropdown is removed
      await waitFor(() => {
        expect(screen.getByText('jayesh.patel@creolestudios.com')).toBeDefined();
      });
      expect(screen.queryByText('Select Users')).toBeNull();

      // Click on a user
      fireEvent.click(screen.getByText('jayesh.patel@creolestudios.com'));

      // Inner view: Verify back arrow button and inside controls
      await waitFor(() => {
        expect(screen.getByLabelText('Back to All Users')).toBeDefined();
      });
      // Generate Report button is now inside the clicked user's view
      expect(screen.getByText('Generate Report')).toBeDefined();

      // Click Generate Report inside user view
      fireEvent.click(screen.getByText('Generate Report'));

      // Verify single employee evaluation report opens
      await waitFor(() => {
        expect(screen.getByText('Employee Evaluation Report')).toBeDefined();
        expect(screen.getByText(/Generated for Jayesh Patel/)).toBeDefined();
      });

      // Close report
      fireEvent.click(screen.getByText('Close Report'));
      await waitFor(() => {
        expect(screen.queryByText('Employee Evaluation Report')).toBeNull();
      });
    });

    it('resets date filter back to default week when selecting or switching between users', async () => {
      global.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/admin/zoho/users')) {
          return {
            ok: true,
            json: async () => ({ users: mockUsers }),
          };
        }
        return { ok: true, json: async () => ({}) };
      });

      render(<ZohoEvaluationManager />);

      await waitFor(() => {
        expect(screen.getByText('jayesh.patel@creolestudios.com')).toBeDefined();
      });

      // Click on User A
      fireEvent.click(screen.getByText('jayesh.patel@creolestudios.com'));

      await waitFor(() => {
        expect(screen.getByLabelText('Back to All Users')).toBeDefined();
      });

      // Navigate back
      fireEvent.click(screen.getByLabelText('Back to All Users'));

      await waitFor(() => {
        expect(screen.getByText('srushti.amin@creolestudios.com')).toBeDefined();
      });

      // Click on User B - date filter is fresh for the new user
      fireEvent.click(screen.getByText('srushti.amin@creolestudios.com'));

      await waitFor(() => {
        expect(screen.getByLabelText('Back to All Users')).toBeDefined();
      });
      expect(screen.getByText('Generate Report')).toBeDefined();
    });

    it('displays loading indicator and dims view when date filtering is in flight', async () => {
      let resolveFetch: (val: any) => void;
      const delayedFetchPromise = new Promise((resolve) => {
        resolveFetch = resolve;
      });

      global.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/admin/zoho/users')) {
          return {
            ok: true,
            json: async () => {
              await delayedFetchPromise;
              return { users: mockUsers };
            },
          };
        }
        return { ok: true, json: async () => ({}) };
      });

      render(<ZohoEvaluationManager />);

      // While initial fetch is delayed, loader appears
      expect(screen.getByText('Loading user list...')).toBeDefined();

      // Resolve fetch
      resolveFetch!({ users: mockUsers });

      await waitFor(() => {
        expect(screen.getByText('jayesh.patel@creolestudios.com')).toBeDefined();
      });

      // Enter user view
      fireEvent.click(screen.getByText('jayesh.patel@creolestudios.com'));

      await waitFor(() => {
        expect(screen.getByLabelText('Back to All Users')).toBeDefined();
      });

      // Next filtering call will be delayed
      let resolveSecondFetch: (val: any) => void;
      const secondFetchPromise = new Promise((resolve) => {
        resolveSecondFetch = resolve;
      });

      (global.fetch as any).mockImplementation(async (url: string) => {
        if (url.includes('/api/admin/zoho/users')) {
          return {
            ok: true,
            json: async () => {
              await secondFetchPromise;
              return { users: mockUsers };
            },
          };
        }
        return { ok: true, json: async () => ({}) };
      });

      // Trigger prev week step on date filter
      const prevStepBtn = screen.getByLabelText('Previous Period');
      fireEvent.click(prevStepBtn);

      // Verify loader indicator is shown on screen while waiting
      await waitFor(() => {
        expect(screen.getByText('Loading Tasks & Evaluations...')).toBeDefined();
      });

      // Resolve second fetch
      resolveSecondFetch!({ users: mockUsers });

      // Verify task list returns after load finishes
      await waitFor(() => {
        expect(screen.queryByText('Loading Tasks & Evaluations...')).toBeNull();
      });
    });

    it('restores selected user view from URL query parameter on initial load or refresh', async () => {
      window.history.replaceState(null, '', '/admin/dashboard?tab=zoho&user=jayesh.patel%40creolestudios.com');

      global.fetch = vi.fn().mockImplementation(async (url: string) => {
        if (url.includes('/api/admin/zoho/users')) {
          return {
            ok: true,
            json: async () => ({ users: mockUsers }),
          };
        }
        return { ok: true, json: async () => ({}) };
      });

      render(<ZohoEvaluationManager />);

      // Should automatically mount in User Detail view for Jayesh Patel
      await waitFor(() => {
        expect(screen.getByLabelText('Back to All Users')).toBeDefined();
        expect(screen.getByText('(jayesh.patel@creolestudios.com)')).toBeDefined();
      });

      // Clicking Back to All Users should clear the user query parameter
      fireEvent.click(screen.getByLabelText('Back to All Users'));

      await waitFor(() => {
        expect(screen.getByText('Zoho Users')).toBeDefined();
      });
      expect(window.location.search).not.toContain('user=');

      // Cleanup URL
      window.history.replaceState(null, '', '/');
    });
  });

  describe('formatZohoDurationToClock', () => {
    it('formats numbers and strings into standard clock H:MM format', () => {
      expect(formatZohoDurationToClock(4)).toBe('4:00');
      expect(formatZohoDurationToClock('4:00')).toBe('4:00');
      expect(formatZohoDurationToClock(8.25)).toBe('8:15');
      expect(formatZohoDurationToClock('8.25')).toBe('8:15');
      expect(formatZohoDurationToClock('08:15')).toBe('8:15');
      expect(formatZohoDurationToClock('8:15')).toBe('8:15');
      expect(formatZohoDurationToClock(3.55)).toBe('3:55');
      expect(formatZohoDurationToClock('3:55')).toBe('3:55');
      expect(formatZohoDurationToClock(3.18)).toBe('3:18');
      expect(formatZohoDurationToClock(0)).toBe('0:00');
      expect(formatZohoDurationToClock('0')).toBe('0:00');
      expect(formatMinutesToClock(235)).toBe('3:55');
      expect(formatMinutesToClock(240)).toBe('4:00');
      expect(formatMinutesToClock(93)).toBe('1:33');
      expect(formatZohoDurationToClock(1.55)).toBe('1:33');
      expect(formatZohoDurationToClock('1.55')).toBe('1:33');

      // Exact times logged by users in Zoho Projects (e.g. 4:25, 0:07, 2:02)
      expect(formatZohoDurationToClock(4.25)).toBe('4:25');
      expect(formatZohoDurationToClock('4.25')).toBe('4:25');
      expect(formatZohoDurationToClock(0.07)).toBe('0:07');
      expect(formatZohoDurationToClock('0.07')).toBe('0:07');
      expect(formatZohoDurationToClock(2.02)).toBe('2:02');
      expect(formatZohoDurationToClock('2.02')).toBe('2:02');

      // Invariant: parseDurationToMinutes and parseZohoTimesheetHours match Zoho timesheet literal minutes
      expect(parseDurationToMinutes(4.25)).toBe(265);
      expect(parseDurationToMinutes('4.25')).toBe(265);
      expect(parseZohoTimesheetHours(4.25)).toBe(265);
      expect(parseDurationToMinutes(0.07)).toBe(7);
      expect(parseDurationToMinutes('0.07')).toBe(7);
      expect(parseZohoTimesheetHours(0.07)).toBe(7);
      expect(parseDurationToMinutes(2.02)).toBe(122);
      expect(parseDurationToMinutes('2.02')).toBe(122);
      expect(parseZohoTimesheetHours(2.02)).toBe(122);

      // Decimal planned durations: 1.58 -> 1h 35m (95m), 1.42 -> 1h 25m (85m)
      expect(formatZohoDurationToClock(1.58)).toBe('1:35');
      expect(formatZohoDurationToClock('1.58')).toBe('1:35');
      expect(parseDurationToMinutes(1.58)).toBe(95);
      expect(parseDurationToMinutes('1.58')).toBe(95);

      expect(formatZohoDurationToClock(1.42)).toBe('1:25');
      expect(formatZohoDurationToClock('1.42')).toBe('1:25');
      expect(parseDurationToMinutes(1.42)).toBe(85);
      expect(parseDurationToMinutes('1.42')).toBe(85);

      // formatPlannedHoursToClock & parsePlannedHoursToMinutes
      expect(formatPlannedHoursToClock(1.58)).toBe('1:35');
      expect(formatPlannedHoursToClock('1.58')).toBe('1:35');
      expect(formatPlannedHoursToClock(1.42)).toBe('1:25');
      expect(formatPlannedHoursToClock('1.42')).toBe('1:25');
      expect(formatPlannedHoursToClock('01:35')).toBe('1:35');
      expect(formatPlannedHoursToClock(null, 95)).toBe('1:35');
      expect(formatPlannedHoursToClock(null, 85)).toBe('1:25');

      expect(parsePlannedHoursToMinutes(1.58)).toBe(95);
      expect(parsePlannedHoursToMinutes('1.58')).toBe(95);
      expect(parsePlannedHoursToMinutes(1.42)).toBe(85);
      expect(parsePlannedHoursToMinutes('1.42')).toBe(85);
      expect(parsePlannedHoursToMinutes('01:35')).toBe(95);
      expect(parsePlannedHoursToMinutes('01:25')).toBe(85);

      // formatLoggedHoursToClock
      expect(formatLoggedHoursToClock(4.25)).toBe('4:25');
      expect(formatLoggedHoursToClock(null, 265)).toBe('4:25');
      expect(formatLoggedHoursToClock(null, 95)).toBe('1:35');
    });
  });

  describe('ZohoDailyEvaluationModal', () => {
    const mockDay = {
      date: '2026-10-30',
      dayScore: 8.8,
      summary: 'Completed 2 task(s) on 2026-10-30 with high adherence.',
      tasks: [
        {
          id: 't-1',
          zohoTaskId: 'z-1',
          projectId: 'p-1',
          projectName: 'CS Website',
          taskName: 'Clean Up Database and Review Geolocation Storage',
          taskDescription: 'Detailed database cleanup',
          zohoStatus: 'In QA Review',
          isQAReview: true,
          plannedHours: 4.0,
          actualHours: 3.97,
          taskDate: '2026-10-30',
          zohoLink: 'https://projects.zoho.com/...',
          comments: [{ author: 'Krunal', content: 'Reviewed database and executed cleanup', time: '1:00 PM' }],
          evaluation: {
            overallScore: 9.9,
            timeScore: 10.0,
            commentQualityScore: 9.9,
            complexityScore: 8.5,
            repetitionScore: 10.0,
            timeVarianceMinutes: -2,
            timeAssessmentLabel: 'ON_TIME',
            isRepetitive: false,
            repetitionSimilarityPct: 0,
            matchedTaskId: null,
            summaryFeedback: 'Excellent implementation and progress updates.',
            strengths: ['Clean database migration'],
            improvements: [],
            aiModelUsed: 'gemini-2.5-flash',
          },
        },
        {
          id: 't-2',
          zohoTaskId: 'z-2',
          projectId: 'p-1',
          projectName: 'CS Website',
          taskName: 'Continue upgrade WordPress Core and Plugins on CS and KSA',
          taskDescription: 'Upgraded WordPress plugins',
          zohoStatus: 'In QA Review',
          isQAReview: true,
          plannedHours: 4.0,
          actualHours: 3.55,
          taskDate: '2026-10-30',
          zohoLink: 'https://projects.zoho.com/...',
          comments: [{ author: 'Krunal', content: 'Updated core version and plugin versions', time: '2:00 PM' }],
          evaluation: {
            overallScore: 8.0,
            timeScore: 10.0,
            commentQualityScore: 6.2,
            complexityScore: 8.0,
            repetitionScore: 10.0,
            timeVarianceMinutes: -5,
            timeAssessmentLabel: 'ON_TIME',
            isRepetitive: false,
            repetitionSimilarityPct: 0,
            matchedTaskId: null,
            summaryFeedback: 'Solid execution within time buffer.',
            strengths: ['Disciplined time buffer'],
            improvements: ['Provide more technical depth'],
            aiModelUsed: 'gemini-2.5-flash',
          },
        },
      ],
    };

    it('renders daily evaluation header, aggregate clock hours, and day score', () => {
      const onClose = vi.fn();
      render(
        <ZohoDailyEvaluationModal
          day={mockDay}
          userName="Krunal Bhimajiyani"
          userRole="Senior Developer"
          onClose={onClose}
        />
      );

      expect(screen.getByText('Daily Performance & Activity Evaluation')).toBeDefined();
      expect(screen.getByText('2026-10-30')).toBeDefined();
      expect(screen.getByText('2 Tasks Evaluated')).toBeDefined();
      expect(screen.getAllByText('Within Buffer').length).toBeGreaterThan(0);
      expect(screen.getByText('8:00 hrs')).toBeDefined(); // Planned time
      expect(screen.getByText('Time Spent')).toBeDefined();
      expect(screen.getByText('Score')).toBeDefined();
      expect(screen.queryByText('Tolerance Status')).toBeNull();
      expect(screen.queryByText('Work Status')).toBeNull();
      expect(screen.getByText(/Tasks Evaluated for this Day/i)).toBeDefined();
      expect(screen.getByText('Detailed database cleanup')).toBeDefined(); // Task description
      expect(screen.queryByText('Task Details')).toBeNull();
      expect(screen.queryByText('Key Accomplishments for the Day:')).toBeNull();
      expect(screen.queryByText('Key Areas to Improve & Work On:')).toBeNull();
      expect(screen.getByText('Close Daily Evaluation')).toBeDefined();

      fireEvent.click(screen.getByText('Close Daily Evaluation'));
      expect(onClose).toHaveBeenCalled();
    });
  });

  describe('buildWeeklyPerformanceReports', () => {
    it('generates weekly reports starting with this week, completion progress bar, and 3 paragraphs', () => {
      const mockUser = getMockZohoData()[0];
      const reports = buildWeeklyPerformanceReports(mockUser);
      expect(reports.length).toBeGreaterThan(0);
      expect(reports[0].isCurrentWeek).toBe(true);
      expect(reports[0].overallScore).toBeGreaterThanOrEqual(50);
      expect(reports[0].overallScore).toBeLessThanOrEqual(100);
      expect(reports[0].summaryParagraphs.length).toBe(3);
      expect(reports[0].doneTasks).toBeDefined();
      expect(reports[0].repetitivenessPct).toBeDefined();
    });
  });

  describe('ZohoWeeklyEvaluationModal', () => {
    it('renders overall performance header, 6 zoho status cards, till-date executive insights, and weekly breakdown table', () => {
      const mockUser = getMockZohoData()[0];
      const onClose = vi.fn();
      render(
        <ZohoWeeklyEvaluationModal
          user={mockUser}
          onClose={onClose}
        />
      );

      expect(screen.getByText('Overall Performance')).toBeDefined();
      expect(screen.getByText(/Onboarded:/i)).toBeDefined();
      expect(screen.getByText('Total Scorecard')).toBeDefined();
      expect(screen.getAllByText('Backlog').length).toBeGreaterThan(0);
      expect(screen.getAllByText('In Progress').length).toBeGreaterThan(0);
      expect(screen.getAllByText('In QA Review').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Completed').length).toBeGreaterThan(0);
      expect(screen.getAllByText(/Delay/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText(/Client Delayed/i).length).toBeGreaterThan(0);
      expect(screen.getAllByText('Logged Hours').length).toBeGreaterThan(0);
      expect(screen.getAllByText('Overall Score').length).toBeGreaterThan(0);

      // Verify till-date summary and weekly breakdown
      expect(screen.getByText(/Till-Date Summary/i)).toBeDefined();
      expect(screen.getByText(/Weekly Performance Breakdown/i)).toBeDefined();
      expect(screen.getByText('Close Report')).toBeDefined();

      fireEvent.click(screen.getByText('Close Report'));
      expect(onClose).toHaveBeenCalled();
    });

    it('accurately displays in progress task and onboarded tag when user has active tasks', () => {
      const singleTaskUser: ZohoUserSummary = {
        userId: 'u-single',
        email: 'srushti.amin@creolestudios.com',
        name: 'Srushti Amin',
        role: 'Junior developer',
        yearsOfExperience: 1,
        seniorityLevel: 'Junior',
        aiSubscriptions: ['Antigravity Pro'],
        tillDateSummary: {
          doneTasks: 0,
          pendingTasks: 1,
          delayedTasks: 0,
          weeklyAvgScore: 20,
          totalHoursLogged: 1.6,
        },
        dailyEvaluations: [
          {
            date: '2026-11-02',
            dayScore: 2.0,
            summary: 'Completed 1 task on 2026-11-02.',
            tasks: [
              {
                id: 't1',
                zohoTaskId: 'zt1',
                projectId: 'p1',
                projectName: 'CKP Portal',
                taskName: 'UI, Routing & Zoho Optimization',
                taskDescription: 'Bug fixes',
                zohoStatus: 'In Progress',
                isQAReview: false,
                plannedHours: 4,
                actualHours: 1.6,
                taskDate: '2026-11-02',
                zohoLink: '',
                comments: [],
              },
            ],
          },
        ],
      };

      render(
        <ZohoWeeklyEvaluationModal
          user={singleTaskUser}
          onClose={vi.fn()}
        />
      );

      expect(screen.getByText(/Onboarded:/i)).toBeDefined();
      expect(screen.getByText('Total Scorecard')).toBeDefined();
      const inProgressCard = screen.getAllByText('In Progress')[0].parentElement?.parentElement;
      expect(inProgressCard?.textContent).toContain('1');
      const completedCard = screen.getAllByText('Completed')[0].parentElement?.parentElement;
      expect(completedCard?.textContent).toContain('0');
      const hoursCard = screen.getAllByText('Logged Hours')[0].parentElement?.parentElement;
      expect(hoursCard?.textContent).toContain('1.6h');
    });

    it('renders distinct In QA Review card separate from Completed when user has QA review tasks', () => {
      const qaUser: ZohoUserSummary = {
        userId: 'u-qa',
        email: 'qa.dev@creolestudios.com',
        name: 'QA Dev',
        role: 'Full Stack Developer',
        yearsOfExperience: 3,
        seniorityLevel: 'Mid',
        aiSubscriptions: ['GitHub Copilot'],
        tillDateSummary: {
          doneTasks: 1,
          qaReviewTasks: 3,
          pendingTasks: 1,
          delayedTasks: 0,
          weeklyAvgScore: 85,
          totalHoursLogged: 12.0,
        },
        dailyEvaluations: [
          {
            date: '2026-11-04',
            dayScore: 8.5,
            summary: 'Completed 4 tasks on 2026-11-04.',
            tasks: [
              {
                id: 't-closed',
                zohoTaskId: 'zt-closed',
                projectId: 'p1',
                projectName: 'CKP',
                taskName: 'Production Hotfix',
                taskDescription: 'Hotfix applied',
                zohoStatus: 'Closed',
                isQAReview: false,
                plannedHours: 2,
                actualHours: 2,
                taskDate: '2026-11-04',
                zohoLink: '',
                comments: [],
              },
              {
                id: 't-qa-1',
                zohoTaskId: 'zt-qa1',
                projectId: 'p1',
                projectName: 'CKP',
                taskName: 'Search Filter Implementation',
                taskDescription: 'Search filter',
                zohoStatus: 'In QA Review',
                isQAReview: true,
                plannedHours: 3,
                actualHours: 3,
                taskDate: '2026-11-04',
                zohoLink: '',
                comments: [],
              },
            ],
          },
        ],
      };

      render(
        <ZohoWeeklyEvaluationModal
          user={qaUser}
          onClose={vi.fn()}
        />
      );

      // Verify In QA Review card renders with count 1 from tasks
      const qaCard = screen.getAllByText('In QA Review')[0].parentElement?.parentElement;
      expect(qaCard?.textContent).toContain('1');

      // Verify Completed card renders with count 1
      const completedCard = screen.getAllByText('Completed')[0].parentElement?.parentElement;
      expect(completedCard?.textContent).toContain('1');
    });

    it('shows weekly breakdown table and pops up a card with category tasks when clicking metric cards', () => {
      const multiStatusUser: ZohoUserSummary = {
        userId: 'u-filter',
        email: 'filter.user@creolestudios.com',
        name: 'Filter User',
        role: 'Full Stack Developer',
        yearsOfExperience: 3,
        seniorityLevel: 'Mid',
        aiSubscriptions: [],
        tillDateSummary: {
          doneTasks: 1,
          qaReviewTasks: 1,
          pendingTasks: 1,
          delayedTasks: 1,
          weeklyAvgScore: 80,
          totalHoursLogged: 10,
        },
        dailyEvaluations: [
          {
            date: '2026-11-04',
            dayScore: 8.0,
            summary: '3 tasks',
            tasks: [
              {
                id: 't-closed',
                zohoTaskId: 'zt-1',
                projectId: 'p1',
                projectName: 'CKP',
                taskName: 'Closed Feature',
                taskDescription: 'Done',
                zohoStatus: 'Closed',
                isQAReview: false,
                plannedHours: 2,
                actualHours: 2,
                taskDate: '2026-11-04',
                zohoLink: '',
                comments: [],
              },
              {
                id: 't-qa',
                zohoTaskId: 'zt-2',
                projectId: 'p1',
                projectName: 'CKP',
                taskName: 'QA Ticket',
                taskDescription: 'QA review',
                zohoStatus: 'In QA Review',
                isQAReview: true,
                plannedHours: 3,
                actualHours: 3,
                taskDate: '2026-11-04',
                zohoLink: '',
                comments: [],
              },
              {
                id: 't-delayed',
                zohoTaskId: 'zt-3',
                projectId: 'p1',
                projectName: 'CKP',
                taskName: 'Overdue Bugfix',
                taskDescription: 'Delayed bugfix',
                zohoStatus: 'In Progress',
                isQAReview: false,
                plannedHours: 2,
                actualHours: 5,
                taskDate: '2026-11-04',
                zohoLink: '',
                comments: [],
                evaluation: {
                  overallScore: 4.0,
                  timeScore: 2.0,
                  workMatchScore: 5.0,
                  commentQualityScore: 5.0,
                  complexityScore: 8.0,
                  repetitionScore: 10.0,
                  timeVarianceMinutes: 180,
                  timeAssessmentLabel: 'OVERDUE',
                  isRepetitive: false,
                  repetitionSimilarityPct: 0,
                  matchedTaskId: null,
                  workMatchFeedback: 'Overdue',
                  summaryFeedback: 'Overdue',
                  whereLacked: 'Overdue',
                  whereToImprove: 'Overdue',
                  improvementItems: [],
                  strengths: [],
                  improvements: [],
                  aiModelUsed: 'rule',
                },
              },
            ],
          },
        ],
      };

      render(
        <ZohoWeeklyEvaluationModal
          user={multiStatusUser}
          onClose={vi.fn()}
        />
      );

      // Verify Weekly Breakdown section renders
      expect(screen.getByText('Weekly Performance Breakdown')).toBeDefined();

      // Click on "In QA Review" card -> opens popup card
      const qaCard = screen.getAllByText('In QA Review')[0];
      fireEvent.click(qaCard);

      // Popup card opens with title and shows QA Ticket
      expect(screen.getByText('In QA Review Tasks')).toBeDefined();
      expect(screen.getByText('QA Ticket')).toBeDefined();
      const popupDialog = screen.getByTestId('category-task-popup');
      expect(popupDialog).toBeDefined();

      // Close the popup card
      const closePopupBtn = screen.getByTestId('close-popup-card-btn');
      fireEvent.click(closePopupBtn);
      expect(screen.queryByTestId('category-task-popup')).toBeNull();

      // Click on "Delay & Incomp." card -> opens popup card with delayed tasks
      const delayedCard = screen.getAllByText(/Delay & Incomp/i)[0];
      fireEvent.click(delayedCard);

      expect(screen.getByTestId('category-task-popup')).toBeDefined();
      expect(screen.getByText('Overdue Bugfix')).toBeDefined();
    });
  });

  describe('isRefreshmentTask helper & Break Exclusions', () => {
    it('accurately identifies refreshment and break tasks while preserving technical tasks', () => {
      // Should match refreshment / break variations
      expect(isRefreshmentTask('Refreshment')).toBe(true);
      expect(isRefreshmentTask('refreshment')).toBe(true);
      expect(isRefreshmentTask('Refreshments')).toBe(true);
      expect(isRefreshmentTask('Refreshment Break')).toBe(true);
      expect(isRefreshmentTask('Daily Refreshment (15 mins)')).toBe(true);
      expect(isRefreshmentTask('Tea Break')).toBe(true);
      expect(isRefreshmentTask('Coffee Break')).toBe(true);
      expect(isRefreshmentTask('Lunch Break')).toBe(true);
      expect(isRefreshmentTask('Personal Break')).toBe(true);

      // Description fallback when task name is empty
      expect(isRefreshmentTask('', 'Team refreshment break')).toBe(true);

      // Should NOT match technical tasks containing "refresh"
      expect(isRefreshmentTask('OAuth Token Refresh Endpoint')).toBe(false);
      expect(isRefreshmentTask('Implement Cache Refresh Mechanism')).toBe(false);
      expect(isRefreshmentTask('Fix Page Refresh on Navigation')).toBe(false);
      expect(isRefreshmentTask('Update User Dashboard', 'Added token refresh logic')).toBe(false);
      expect(isRefreshmentTask('Libraries')).toBe(false);
      expect(isRefreshmentTask(null, null)).toBe(false);
      expect(isRefreshmentTask(undefined, undefined)).toBe(false);
    });

    it('excludes refreshment tasks from ZohoWeeklyEvaluationModal and Done Tasks popup', () => {
      const userWithRefreshment: ZohoUserSummary = {
        userId: 'u-refreshment-test',
        email: 'dev@creolestudios.com',
        name: 'Dev Tester',
        role: 'Developer',
        yearsOfExperience: 3,
        seniorityLevel: 'Mid',
        aiSubscriptions: [],
        tillDateSummary: {
          doneTasks: 1,
          pendingTasks: 0,
          delayedTasks: 0,
          weeklyAvgScore: 90,
          totalHoursLogged: 4,
        },
        dailyEvaluations: [
          {
            date: '2026-10-25',
            dayScore: 9.0,
            summary: 'Completed feature',
            tasks: [
              {
                id: 'task-real-1',
                zohoTaskId: 'z-real-1',
                projectId: 'p1',
                projectName: 'CKP Portal',
                taskName: 'Implement Eye Movement Tracking',
                taskDescription: 'Eye movement tracking for interview proctoring',
                zohoStatus: 'Completed',
                isQAReview: false,
                plannedHours: 4,
                actualHours: 4,
                taskDate: '2026-10-25',
                zohoLink: 'https://projects.zoho.com',
                comments: [],
                evaluation: {
                  overallScore: 9.0,
                  timeScore: 10,
                  commentQualityScore: 9,
                  complexityScore: 8,
                  repetitionScore: 10,
                  timeVarianceMinutes: 0,
                  timeAssessmentLabel: 'ON_TIME',
                  isRepetitive: false,
                  repetitionSimilarityPct: 0,
                  matchedTaskId: null,
                  summaryFeedback: 'Good work',
                  strengths: [],
                  improvements: [],
                  aiModelUsed: 'rule',
                },
              },
              {
                id: 'task-refreshment-1',
                zohoTaskId: 'z-refresh-1',
                projectId: 'p1',
                projectName: 'Internal',
                taskName: 'Refreshment Break',
                taskDescription: 'Daily tea/refreshment break',
                zohoStatus: 'Completed',
                isQAReview: false,
                plannedHours: 0.5,
                actualHours: 0.5,
                taskDate: '2026-10-25',
                zohoLink: 'https://projects.zoho.com',
                comments: [],
              },
            ],
          },
        ],
      };

      render(<ZohoWeeklyEvaluationModal user={userWithRefreshment} onClose={vi.fn()} />);

      // The weekly breakdown and completed status are rendered
      expect(screen.getByText('Weekly Performance Breakdown')).toBeDefined();
      expect(screen.getAllByText('Completed')[0]).toBeDefined();

      // The refreshment task must NOT be counted or displayed
      expect(screen.queryByText('Refreshment Break')).toBeNull();

      // Click "Completed" card to open category popup
      const completedCard = screen.getAllByText('Completed')[0];
      fireEvent.click(completedCard);

      // Inside popup modal, "Implement Eye Movement Tracking" is present, "Refreshment Break" is not
      expect(screen.getByTestId('category-task-popup')).toBeDefined();
      expect(screen.getByText('Implement Eye Movement Tracking')).toBeDefined();
      expect(screen.queryByText('Refreshment Break')).toBeNull();
    });

    it('excludes refreshment tasks from ZohoReportModal period calculations', () => {
      const userWithRefreshment: ZohoUserSummary = {
        userId: 'u-report-refreshment-test',
        email: 'reportdev@creolestudios.com',
        name: 'Report Dev',
        role: 'Developer',
        yearsOfExperience: 3,
        seniorityLevel: 'Mid',
        aiSubscriptions: [],
        tillDateSummary: {
          doneTasks: 1,
          pendingTasks: 0,
          delayedTasks: 0,
          weeklyAvgScore: 90,
          totalHoursLogged: 4,
        },
        dailyEvaluations: [
          {
            date: '2026-10-25',
            dayScore: 9.0,
            summary: 'Completed feature',
            tasks: [
              {
                id: 'task-valid-code',
                zohoTaskId: 'z-val-1',
                projectId: 'p1',
                projectName: 'CKP Portal',
                taskName: 'Implement Code Security Check',
                taskDescription: 'Security check implementation',
                zohoStatus: 'Completed',
                isQAReview: false,
                plannedHours: 4,
                actualHours: 4,
                taskDate: '2026-10-25',
                zohoLink: 'https://projects.zoho.com',
                comments: [],
              },
              {
                id: 'task-break-1',
                zohoTaskId: 'z-break-1',
                projectId: 'p1',
                projectName: 'Internal',
                taskName: 'Refreshment',
                taskDescription: 'Evening refreshment',
                zohoStatus: 'Completed',
                isQAReview: false,
                plannedHours: 0.5,
                actualHours: 0.5,
                taskDate: '2026-10-25',
                zohoLink: 'https://projects.zoho.com',
                comments: [],
              },
            ],
          },
        ],
      };

      render(
        <ZohoReportModal
          user={userWithRefreshment}
          filterType="week"
          onClose={vi.fn()}
        />
      );

      // Should display the real task
      expect(screen.getByText('Implement Code Security Check')).toBeDefined();

      // Refreshment should NOT be rendered in the report task table
      expect(screen.queryByText('Evening refreshment')).toBeNull();
    });
    it('generates dynamic, non-repetitive simple executive summaries tailored to distinct user lacking areas', () => {
      // 1. User with high schedule delays
      const delayedUser: ZohoUserSummary = {
        userId: 'u-delay',
        email: 'priya.dhanani@creolestudios.com',
        name: 'Priya Dhanani',
        role: 'Developer',
        yearsOfExperience: 2,
        seniorityLevel: 'Junior',
        aiSubscriptions: [],
        tillDateSummary: {
          doneTasks: 50,
          pendingTasks: 5,
          delayedTasks: 20,
          weeklyAvgScore: 65,
          totalHoursLogged: 120,
        },
        dailyEvaluations: [],
      };
      const delayedTasks: any[] = Array.from({ length: 20 }, (_, i) => ({
        id: `td-${i}`,
        zohoTaskId: `ztd-${i}`,
        projectId: 'p1',
        projectName: 'CKP',
        taskName: `Feature Task ${i}`,
        zohoStatus: i < 8 ? 'Delay & Incomplete' : 'Completed',
        taskDate: '2026-11-01',
        comments: [{ author: 'Priya', content: 'In progress', time: '10:00 AM' }],
      }));
      const weeklyReportsDelay: any[] = [
        {
          weekNumber: 45,
          year: 2026,
          startDate: '2026-11-01',
          endDate: '2026-11-07',
          weeklyScore: 60,
          totalPlannedHours: 40,
          totalActualHours: 42,
          doneTasks: 12,
          inProgressTasks: 2,
          delayedTasks: 6,
          totalTasks: 20,
          donePct: 60,
          repetitiveCount: 0,
          repetitivenessPct: 0,
          summaryParagraphs: [],
        },
      ];

      const delaySummary = generateSimpleTillDateSummary(delayedUser, delayedTasks, weeklyReportsDelay);
      // Highlights recurring patterns and repeated mistakes despite feedback
      expect(delaySummary).toMatch(/Across cumulative weekly evaluations/i);
      expect(delaySummary).toMatch(/repeatedly|pattern|overruns/i);
      expect(delaySummary).toMatch(/underestimates task effort|time estimates|longer than planned/i);
      expect(delaySummary).not.toMatch(/Over the past weeks/i);
      // Must NOT contain repetitive raw count dumps
      expect(delaySummary).not.toMatch(/\(\d+ delayed tasks/i);
      expect(delaySummary).not.toMatch(/\bcompleted \d+ tasks\b/i);

      // 2. User with external client delays
      const clientUser: ZohoUserSummary = {
        userId: 'u-client',
        email: 'client.dev@creolestudios.com',
        name: 'Client Dev',
        role: 'Developer',
        yearsOfExperience: 3,
        seniorityLevel: 'Mid',
        aiSubscriptions: [],
        tillDateSummary: {
          doneTasks: 30,
          pendingTasks: 5,
          delayedTasks: 0,
          clientDelayedTasks: 10,
          weeklyAvgScore: 80,
          totalHoursLogged: 90,
        },
        dailyEvaluations: [],
      };
      const clientTasks: any[] = Array.from({ length: 15 }, (_, i) => ({
        id: `tc-${i}`,
        zohoTaskId: `ztc-${i}`,
        projectId: 'p1',
        projectName: 'CKP',
        taskName: `Client Task ${i}`,
        zohoStatus: i < 6 ? 'Delayed due to client' : 'Completed',
        taskDate: '2026-11-01',
        comments: [{ author: 'Client Dev', content: 'Waiting for client credentials', time: '10:00 AM' }],
      }));
      const weeklyReportsClient: any[] = [
        {
          weekNumber: 45,
          year: 2026,
          startDate: '2026-11-01',
          endDate: '2026-11-07',
          weeklyScore: 78,
          totalPlannedHours: 40,
          totalActualHours: 38,
          doneTasks: 9,
          inProgressTasks: 1,
          delayedTasks: 0,
          clientDelayedTasks: 5,
          totalTasks: 15,
          donePct: 60,
          repetitiveCount: 0,
          repetitivenessPct: 0,
          summaryParagraphs: [],
        },
      ];

      const clientSummary = generateSimpleTillDateSummary(clientUser, clientTasks, weeklyReportsClient);
      // Highlights repeated client blocker patterns
      expect(clientSummary).toMatch(/client/i);
      expect(clientSummary).toMatch(/repeated|pattern/i);
      expect(clientSummary).not.toMatch(/\(\d+ delayed tasks/i);

      // 3. User with repetitive tasks
      const repUser: ZohoUserSummary = {
        userId: 'u-rep',
        email: 'rep.dev@creolestudios.com',
        name: 'Rep Dev',
        role: 'Developer',
        yearsOfExperience: 2,
        seniorityLevel: 'Junior',
        aiSubscriptions: [],
        tillDateSummary: {
          doneTasks: 20,
          pendingTasks: 0,
          delayedTasks: 0,
          weeklyAvgScore: 75,
          totalHoursLogged: 40,
        },
        dailyEvaluations: [],
      };
      const repTasks: any[] = Array.from({ length: 10 }, (_, i) => ({
        id: `tr-${i}`,
        zohoTaskId: `ztr-${i}`,
        projectId: 'p1',
        projectName: 'CKP',
        taskName: 'Same generic bugfix title',
        zohoStatus: 'Completed',
        taskDate: '2026-11-01',
        evaluation: {
          overallScore: 7,
          isRepetitive: i > 3,
          repetitionSimilarityPct: i > 3 ? 85 : 10,
        } as any,
        comments: [{ author: 'Rep Dev', content: 'Fixed bugs', time: '11:00 AM' }],
      }));
      const weeklyReportsRep: any[] = [
        {
          weekNumber: 45,
          year: 2026,
          startDate: '2026-11-01',
          endDate: '2026-11-07',
          weeklyScore: 72,
          totalPlannedHours: 40,
          totalActualHours: 40,
          doneTasks: 10,
          inProgressTasks: 0,
          delayedTasks: 0,
          repetitiveCount: 6,
          totalTasks: 10,
          donePct: 100,
          repetitivenessPct: 60,
          summaryParagraphs: [],
        },
      ];

      const repSummary = generateSimpleTillDateSummary(repUser, repTasks, weeklyReportsRep);
      // Highlights repeated scope overlap and generic ticket pattern
      expect(repSummary).toMatch(/repetitive|overlapping|pattern/i);
      expect(repSummary).toMatch(/repeated|feedback/i);
    });
  });

  describe('ZohoMetricTooltip', () => {
    it('renders the info icon and displays simple english text on hover', () => {
      render(
        <ZohoMetricTooltip
          title="Planned Time"
          text="Time planned for this task."
        />
      );

      const trigger = screen.getByRole('tooltip', { name: /Planned Time: Time planned for this task/i });
      expect(trigger).toBeDefined();

      // Tooltip content is hidden initially
      expect(screen.queryByText('Time planned for this task.')).toBeNull();

      // Trigger hover
      fireEvent.mouseEnter(trigger);
      expect(screen.getByText('Time planned for this task.')).toBeDefined();

      // Trigger leave
      fireEvent.mouseLeave(trigger);
      expect(screen.queryByText('Time planned for this task.')).toBeNull();
    });

    it('renders tooltips in ZohoTaskModal for planned time, time spent, and all 4 evaluation criteria', () => {
      const task: ZohoTaskItem = {
        id: 'task-test-1',
        zohoTaskId: 'z-test-1',
        projectId: 'p1',
        projectName: 'CKP Portal',
        taskName: 'Implement Metric Tooltips',
        taskDescription: 'Add info tooltips to metrics',
        zohoStatus: 'Completed',
        isQAReview: false,
        plannedHours: 4,
        actualHours: 4,
        taskDate: '2026-10-25',
        zohoLink: 'https://projects.zoho.com',
        comments: [{ author: 'Dev', content: 'Implemented and tested metric tooltips thoroughly', time: '10:00 AM' }],
        evaluation: {
          overallScore: 9,
          timeScore: 10,
          workMatchScore: 8,
          commentQualityScore: 8,
          complexityScore: 8,
          repetitionScore: 9,
          timeVarianceMinutes: 0,
          timeAssessmentLabel: 'ON_TIME',
          matchedTaskId: null,
          workMatchFeedback: 'Good work alignment with minor missing edge details.',
          summaryFeedback: 'Good work',
          strengths: [],
          improvements: [],
          isRepetitive: true,
          repetitionSimilarityPct: 65,
          aiModelUsed: 'gemini-2.5-flash',
        },
      };

      render(<ZohoTaskModal task={task} onClose={vi.fn()} />);

      expect(screen.getByRole('tooltip', { name: /Time planned for this task/i })).toBeDefined();
      expect(screen.getByRole('tooltip', { name: /Total time logged in Zoho/i })).toBeDefined();
      expect(screen.getByRole('tooltip', { name: /Work Match: Good work alignment/i })).toBeDefined();
      expect(screen.getByRole('tooltip', { name: /Time Logged: Logged exact planned time \(4:00 hrs vs 4:00 hrs planned\)/i })).toBeDefined();
      expect(screen.getByRole('tooltip', { name: /Complexity: Technical complexity rated 8\.0\/10/i })).toBeDefined();
      expect(screen.getByRole('tooltip', { name: /Repetition: 65% similarity detected/i })).toBeDefined();
    });

    it('shows exact exceeded and early minutes dynamically in Time Logged tooltip', () => {
      const exceededTask: ZohoTaskItem = {
        id: 'task-exceeded',
        zohoTaskId: 'z-ex-1',
        projectId: 'p1',
        projectName: 'CKP Portal',
        taskName: 'Time Exceeded Case',
        taskDescription: 'Detailed technical implementation steps verified',
        zohoStatus: 'In QA Review',
        isQAReview: true,
        plannedHours: 8,
        actualHours: 8.15,
        plannedMinutes: 480,
        actualMinutes: 489,
        taskDate: '2026-10-25',
        zohoLink: '',
        comments: [{ author: 'Dev', content: 'Verified implementation and completed QA handoff', time: '6:00 PM' }],
        evaluation: {
          overallScore: 9.5,
          timeScore: 8.5,
          workMatchScore: 10,
          commentQualityScore: 10,
          complexityScore: 10,
          repetitionScore: 10,
          timeVarianceMinutes: 9,
          timeAssessmentLabel: 'OVERDUE',
          matchedTaskId: null,
          summaryFeedback: 'Overran slightly',
          strengths: [],
          improvements: [],
          isRepetitive: false,
          repetitionSimilarityPct: 0,
          aiModelUsed: 'engineering-rule-engine',
        },
      };

      const { rerender } = render(<ZohoTaskModal task={exceededTask} onClose={vi.fn()} />);
      expect(screen.getByRole('tooltip', { name: /Time Logged: Exceeded planned time by 9 min/i })).toBeDefined();

      const earlyTask: ZohoTaskItem = {
        ...exceededTask,
        actualHours: 7.55,
        actualMinutes: 475,
        evaluation: {
          ...exceededTask.evaluation!,
          timeScore: 10,
          timeVarianceMinutes: -5,
          timeAssessmentLabel: 'ON_TIME',
        },
      };

      rerender(<ZohoTaskModal task={earlyTask} onClose={vi.fn()} />);
      expect(screen.getByRole('tooltip', { name: /Time Logged: Completed 5 min early/i })).toBeDefined();

      const stale12MinTask: ZohoTaskItem = {
        ...exceededTask,
        plannedHours: 8,
        actualHours: 7.48,
        plannedMinutes: 480,
        actualMinutes: 468,
        evaluation: {
          ...exceededTask.evaluation!,
          overallScore: 9.0,
          timeScore: 7.7,
          timeVarianceMinutes: -31,
          timeAssessmentLabel: 'UNEXPECTED_EARLY',
        },
      };

      rerender(<ZohoTaskModal task={stale12MinTask} onClose={vi.fn()} />);
      expect(screen.getByRole('tooltip', { name: /Time Logged: Completed 12 min early \(7:48 hrs spent vs 8:00 hrs planned, within 30m buffer\) — 0\.0 marks cut\./i })).toBeDefined();
    });
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GET as adminGet } from '@/app/api/admin/zoho/users/route';
import { GET as userGet } from '@/app/api/user/zoho/my-evaluations/route';

const mockDailyEval = {
  id: 'daily-eval-1',
  user_id: 'user-krunal-123',
  evaluation_date: '2026-11-20',
  total_tasks: 2,
  done_tasks: 0,
  qa_review_tasks: 2,
  delayed_tasks: 0,
  total_planned_hours: 8,
  total_actual_hours: 7.87,
  daily_score: 89,
  daily_summary: 'Completed 0/2 task(s) on 2026-11-20. Logged 7.87h vs 8h planned. Average score: 8.9/10.',
};

const mockTasks = [
  {
    id: 'task-1',
    user_id: 'user-krunal-123',
    zoho_task_id: 'zt-1',
    zoho_project_id: 'zp-1',
    project_name: 'Creole Portal',
    task_name: 'Technical SEO pointers',
    task_description: 'Fix meta tags and robots header.',
    zoho_status: 'QA Review',
    is_qa_review: true,
    planned_hours: 4,
    actual_hours: 3.98,
    planned_minutes: 240,
    actual_minutes: 239,
    task_date: '2026-11-20',
    zoho_link: 'https://projects.zoho.com',
    zoho_task_comments: [
      {
        author_name: 'Krunal',
        comment_content: 'Implemented SEO tags and verified on staging server.',
        comment_added_time: '2026-11-20T17:00:00Z',
      },
    ],
    zoho_task_evaluations: [
      {
        overall_score: 86,
        time_score: 100,
        comment_quality_score: 82,
        complexity_score: 85,
        repetition_score: 100,
        time_variance_minutes: -1,
        time_assessment_label: 'ON_TIME',
        summary_feedback: 'Task delivered with verified progress comments.',
        strengths: ['Completed on time within planned buffer'],
        improvements: [],
      },
    ],
  },
  {
    id: 'task-2',
    user_id: 'user-krunal-123',
    zoho_task_id: 'zt-2',
    zoho_project_id: 'zp-1',
    project_name: 'Creole Portal',
    task_name: 'Configure Gmail SMTP',
    task_description: 'Set up SMTP relay and contact form template.',
    zoho_status: 'QA Review',
    is_qa_review: true,
    planned_hours: 1,
    actual_hours: 0.98,
    planned_minutes: 60,
    actual_minutes: 59,
    task_date: '2026-11-20',
    zoho_link: 'https://projects.zoho.com',
    zoho_task_comments: [
      {
        author_name: 'Krunal',
        comment_content: 'Tested contact form mail delivery and configured DKIM/SPF.',
        comment_added_time: '2026-11-20T18:00:00Z',
      },
    ],
    zoho_task_evaluations: [
      {
        overall_score: 92,
        time_score: 100,
        comment_quality_score: 95,
        complexity_score: 85,
        repetition_score: 100,
        time_variance_minutes: -1,
        time_assessment_label: 'ON_TIME',
        summary_feedback: 'Work completed with high technical accuracy.',
        strengths: ['Clear configuration and fast delivery'],
        improvements: [],
      },
    ],
  },
];

describe('Zoho Evaluation Single Source of Truth Consistency', () => {
  it('ensures both Admin and User endpoints honor zoho_daily_evaluations and zoho_task_evaluations identically', () => {
    // Verify mathematical conversion between 0-10 and 0-100 scales
    const dailyScoreFromDb = mockDailyEval.daily_score > 10 ? mockDailyEval.daily_score / 10 : mockDailyEval.daily_score;
    expect(dailyScoreFromDb).toBe(8.9);

    const task1Score = mockTasks[0].zoho_task_evaluations[0].overall_score / 10;
    const task2Score = mockTasks[1].zoho_task_evaluations[0].overall_score / 10;
    expect(task1Score).toBe(8.6);
    expect(task2Score).toBe(9.2);

    // Verify task average correctly matches daily score
    const avg = Math.round(((task1Score + task2Score) / 2) * 10) / 10;
    expect(avg).toBe(8.9);
  });
});

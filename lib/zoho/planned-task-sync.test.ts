import { describe, it, expect, vi, beforeEach } from 'vitest';

process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-service-key';
process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:54321';

vi.mock('../supabase/admin', () => ({
  supabaseAdmin: {
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
      then: (resolve: any) => resolve({ data: [], error: null }),
    })),
  },
}));

import {
  getISOWeekNumber,
  getCreoleSprintWeekNumber,
  resolveUserSubtaskBucket,
  formatDateForZoho,
  isPlaceholderTaskName,
  findLatestActiveWeeklyTask,
  resolveAllocatedHoursFromTitle,
  parseAllUserBucketsFromTitle,
  isUserMentionedInTitle,
  scaffoldProjectWeeklySprintHierarchy,
  syncQueuedPlannedTasks,
  purgeStaleQueuedTasks,
} from './planned-task-sync';
import * as client from './client';

describe('Planned Task Sync Engine (Option B: Single Table & 4-Tier Hierarchy)', () => {
  describe('Helper Functions', () => {
    it('calculates ISO week number correctly', () => {
      // 2026-11-16 is Monday of week 47
      const week = getISOWeekNumber('2026-11-16');
      expect(week).toBe(47);
    });

    it('calculates Creole Studios sprint week number (1 week offset behind ISO calendar)', () => {
      // 2026-11-16 corresponds to Company Sprint Week 46
      expect(getCreoleSprintWeekNumber('2026-11-16')).toBe(46);
      // 2026-11-23 corresponds to Company Sprint Week 47
      expect(getCreoleSprintWeekNumber('2026-11-23')).toBe(47);
    });

    it('formats date from YYYY-MM-DD to MM-DD-YYYY for Zoho API', () => {
      const formatted = formatDateForZoho('2026-11-17');
      expect(formatted).toBe('11-17-2026');
    });

    it('identifies placeholder container task names accurately', () => {
      expect(isPlaceholderTaskName('Week 47 - Placeholder Task')).toBe(true);
      expect(isPlaceholderTaskName('Placeholder Task - W47')).toBe(true);
      expect(isPlaceholderTaskName('Planned Tasks - W47')).toBe(true);
      expect(isPlaceholderTaskName('Planned Tasks Container - W47')).toBe(true);
      expect(isPlaceholderTaskName('Admin Tasks Container')).toBe(true);
      expect(isPlaceholderTaskName('Placeholder Task')).toBe(true);
      expect(isPlaceholderTaskName('Srushti: 14 hours')).toBe(false);
      expect(isPlaceholderTaskName('Zoho Automatic Task Creation [8.0 hrs]')).toBe(false);
    });

    it('resolves direct named user subtask bucket with colon or space format', () => {
      const subtasks = [
        { id: 'sub-1', id_string: 'sub-1', name: 'Srushti: 14 hours' },
        { id: 'sub-2', id_string: 'sub-2', name: 'krunal 10' },
        { id: 'sub-3', id_string: 'sub-3', name: 'others 20' },
      ];

      const bucket = resolveUserSubtaskBucket(subtasks, 'srushti');
      expect(bucket).toBeDefined();
      expect(bucket?.id).toBe('sub-1');
      expect(bucket?.isFallback).toBe(false);
    });

    it('falls back to others bucket when developer is not explicitly named', () => {
      const subtasks = [
        { id: 'sub-1', id_string: 'sub-1', name: 'priya 10' },
        { id: 'sub-2', id_string: 'sub-2', name: 'krunal 10' },
        { id: 'sub-3', id_string: 'sub-3', name: 'others 20' },
      ];

      // Aman is not in subtasks list
      const bucket = resolveUserSubtaskBucket(subtasks, 'aman');
      expect(bucket).toBeDefined();
      expect(bucket?.id).toBe('sub-3');
      expect(bucket?.name).toBe('others 20');
      expect(bucket?.isFallback).toBe(true);
    });

    it('prioritizes shadow bucket over others when developer is not explicitly named', () => {
      const subtasks = [
        { id: 'sub-1', id_string: 'sub-1', name: 'Week 47 - Placeholder Task' },
        { id: 'sub-2', id_string: 'sub-2', name: 'Harman 40' },
        { id: 'sub-3', id_string: 'sub-3', name: 'Shadow 40' },
        { id: 'sub-4', id_string: 'sub-4', name: 'Others 20' },
      ];

      // Yash is not named, but subtasks has Shadow 40 container
      const bucket = resolveUserSubtaskBucket(subtasks, 'yash');
      expect(bucket).toBeDefined();
      expect(bucket?.id).toBe('sub-3');
      expect(bucket?.name).toBe('Shadow 40');
      expect(bucket?.bucketType).toBe('shadow');
      expect(bucket?.isFallback).toBe(true);

      // Harman is named, routes directly to Harman 40
      const harmanBucket = resolveUserSubtaskBucket(subtasks, 'harman');
      expect(harmanBucket).toBeDefined();
      expect(harmanBucket?.id).toBe('sub-2');
      expect(harmanBucket?.name).toBe('Harman 40');
      expect(harmanBucket?.bucketType).toBe('user');
      expect(harmanBucket?.isFallback).toBe(false);
    });

    it('matches developer name followed by slash in composite bucket name', () => {
      const subtasks = [
        { id: 'sub-1', id_string: 'sub-1', name: 'Harman/shadow resource 40' },
      ];

      const bucket = resolveUserSubtaskBucket(subtasks, 'harman');
      expect(bucket).toBeDefined();
      expect(bucket?.id).toBe('sub-1');
      expect(bucket?.name).toBe('Harman/shadow resource 40');
      expect(bucket?.isFallback).toBe(false);
      expect(bucket?.bucketType).toBe('user');
    });

    it('routes shadow resource to shadow bucket even if accidental user-named bucket exists when user is not in parent title', () => {
      const subtasks = [
        { id: 'sub-1', id_string: 'sub-1', name: 'Week 47 - Placeholder Task' },
        { id: 'sub-2', id_string: 'sub-2', name: 'Yash 40' },
        { id: 'sub-3', id_string: 'sub-3', name: 'Harman/shadow resource 40' },
        { id: 'sub-4', id_string: 'sub-4', name: 'Harman 40' },
      ];

      const parentTitle = 'W47 - Working on the tickets - 40 hours (Harman/shadow resource 40)';

      // Yash is NOT named in parent title, so Yash is a shadow developer and routes to Harman/shadow resource 40
      const yashBucket = resolveUserSubtaskBucket(subtasks, 'yash', parentTitle);
      expect(yashBucket).toBeDefined();
      expect(yashBucket?.id).toBe('sub-3');
      expect(yashBucket?.name).toBe('Harman/shadow resource 40');
      expect(yashBucket?.bucketType).toBe('shadow');
      expect(yashBucket?.isFallback).toBe(true);

      // Harman IS named in parent title, so Harman routes to Harman 40
      const harmanBucket = resolveUserSubtaskBucket(subtasks, 'harman', parentTitle);
      expect(harmanBucket).toBeDefined();
      expect(harmanBucket?.id).toBe('sub-4');
      expect(harmanBucket?.name).toBe('Harman 40');
      expect(harmanBucket?.bucketType).toBe('user');
      expect(harmanBucket?.isFallback).toBe(false);
    });


    it('parses composite bucket names with slash into a single combined container', () => {
      const title = 'W47 - Working on the tickets - 40 hours (Harman/shadow resource 40)';
      const buckets = parseAllUserBucketsFromTitle(title);
      expect(buckets).toEqual([
        { name: 'Harman/shadow resource', hours: 40 },
      ]);
    });

    it('parses composite Srushti/other with slash and routes unlisted developer to it', () => {
      const title = 'W47 - Frontend Updates - 40 hours (Srushti/other 40)';
      const buckets = parseAllUserBucketsFromTitle(title);
      expect(buckets).toEqual([
        { name: 'Srushti/Other', hours: 40 },
      ]);

      const subtasks = [
        { id: 'sub-place', id_string: 'sub-place', name: 'Week 47 - Placeholder Task' },
        { id: 'sub-srushti-other', id_string: 'sub-srushti-other', name: 'Srushti/Other 40' },
      ];

      // Srushti routes to Srushti/Other 40 as user container
      const srushtiBucket = resolveUserSubtaskBucket(subtasks, 'srushti', title);
      expect(srushtiBucket?.id).toBe('sub-srushti-other');
      expect(srushtiBucket?.bucketType).toBe('user');

      // Unlisted dev (Aman) routes to Srushti/Other 40 as others fallback container
      const amanBucket = resolveUserSubtaskBucket(subtasks, 'aman', title);
      expect(amanBucket?.id).toBe('sub-srushti-other');
      expect(amanBucket?.bucketType).toBe('others');
    });

    it('parses comma-separated allocations into distinct separate containers', () => {
      const title = 'W47 - Working on the tickets - 80 hours (Harman 40, shadow 40)';
      const buckets = parseAllUserBucketsFromTitle(title);
      expect(buckets).toEqual([
        { name: 'Harman', hours: 40 },
        { name: 'Shadow', hours: 40 },
      ]);
    });

    it('verifies developer name presence in parent task title accurately', () => {
      const title = 'W47 - Working on the tickets - 40 hours (Harman/shadow resource 40)';
      expect(isUserMentionedInTitle(title, 'harman')).toBe(true);
      expect(isUserMentionedInTitle(title, 'yash')).toBe(false);

      const title2 = 'W46 - Zoho automation - 50 hours (srushti 40, priya 16)';
      expect(isUserMentionedInTitle(title2, 'srushti')).toBe(true);
      expect(isUserMentionedInTitle(title2, 'priya')).toBe(true);
      expect(isUserMentionedInTitle(title2, 'aman')).toBe(false);
    });

    it('picks latest 2026 weekly task over past years (2024/2025) and excludes closed tasks', () => {
      const projectTasks = [
        {
          id: 'old-2024-task',
          name: 'W47 - 2024 Sprint Development',
          created_time: '11-15-2024 10:00:00 AM',
          status: { name: 'Open' },
        },
        {
          id: 'closed-2026-task',
          name: 'W47 - Closed 2026 Sprint',
          created_time: '11-16-2026 09:00:00 AM',
          status: { name: 'Closed' },
        },
        {
          id: 'active-2026-task',
          name: 'W47 - Active 2026 Sprint Tasks',
          created_time: '11-16-2026 10:00:00 AM',
          status: { name: 'In Progress' },
        },
      ];

      const found = findLatestActiveWeeklyTask(projectTasks, 47);
      expect(found).toBeDefined();
      expect(found.id).toBe('active-2026-task');
    });

    it('strictly requires active target week (W47) and does NOT fall back to older W46 when Monday parent task is missing', () => {
      const projectTasks = [
        {
          id: 'w46-task',
          name: 'W46 - Zoho task analyzing automation - 50 hours',
          created_time: '11-10-2026 10:00:00 AM',
          status: { name: 'Backlog' },
        },
      ];

      // Target week is 47, but project only has active W46.
      // As requested by user, we remove the fallback so tasks are NOT attached to last week.
      const foundTargetWeek = findLatestActiveWeeklyTask(projectTasks, 47);
      expect(foundTargetWeek).toBeNull();

      // Without targetWeekNumber, general fallback still finds latest open weekly task
      const foundGeneral = findLatestActiveWeeklyTask(projectTasks);
      expect(foundGeneral).toBeDefined();
      expect(foundGeneral?.id).toBe('w46-task');
    });

    it('picks highest open week number (e.g. W47 over W46, W51 over closed W50)', () => {
      const projectTasks = [
        {
          id: 'w46-task',
          name: 'W46 - Older Sprint',
          status: { name: 'Closed' },
        },
        {
          id: 'w47-task',
          name: 'W47 - Active Sprint',
          status: { name: 'Open' },
        },
      ];
      const found = findLatestActiveWeeklyTask(projectTasks);
      expect(found).toBeDefined();
      expect(found.id).toBe('w47-task');
    });

    it('returns null when highest week (e.g. W46) is closed and new week (W47) is not yet created', () => {
      const projectTasks = [
        {
          id: 'w45-task',
          name: 'W45 - Sprint 45',
          status: { name: 'Closed' },
        },
        {
          id: 'w46-task',
          name: 'W46 - Sprint 46',
          status: { name: 'Closed' },
        },
      ];
      const found = findLatestActiveWeeklyTask(projectTasks);
      expect(found).toBeNull();
    });

    it('returns null and refuses to fall back to an accidentally open old week (W45) when latest week (W46) is closed', () => {
      const projectTasks = [
        {
          id: 'w45-task',
          name: 'W45 - Sprint 45',
          status: { name: 'Open' }, // forgot to close
        },
        {
          id: 'w46-task',
          name: 'W46 - Sprint 46',
          status: { name: 'Closed' },
        },
      ];
      const found = findLatestActiveWeeklyTask(projectTasks);
      expect(found).toBeNull();
    });

    it('parses both "W47" and "Week 47" variations seamlessly', () => {
      const projectTasks = [
        {
          id: 'week47-task',
          name: 'Week 47 - Full Sprint Tasks',
          status: { name: 'In Progress' },
        },
      ];
      const found = findLatestActiveWeeklyTask(projectTasks);
      expect(found).toBeDefined();
      expect(found.id).toBe('week47-task');
    });

    it('strictly rejects older week (W46) when minExpectedWeekNumber is 47, EVEN IF W46 is still in Backlog or Open', () => {
      const projectTasks = [
        {
          id: 'w46-task',
          name: 'W46 - Zoho task analyzing automation - 50 hours',
          status: { name: 'Backlog' }, // Active / Open in Backlog!
        },
      ];
      // Target sprint is 47, but project only has W46 in Backlog. Must return null!
      const found = findLatestActiveWeeklyTask(projectTasks, undefined, 47);
      expect(found).toBeNull();
    });

    it('accepts W47 when minExpectedWeekNumber is 47 and W47 is Open, ignoring older active W46 in Backlog', () => {
      const projectTasks = [
        {
          id: 'w46-task',
          name: 'W46 - Older Sprint',
          status: { name: 'Backlog' },
        },
        {
          id: 'w47-task',
          name: 'W47 - Active Sprint',
          status: { name: 'Open' },
        },
      ];
      const found = findLatestActiveWeeklyTask(projectTasks, undefined, 47);
      expect(found).toBeDefined();
      expect(found.id).toBe('w47-task');
    });

    it('picks higher open week when both W46 and W47 are open simultaneously', () => {
      const projectTasks = [
        {
          id: 'w46-task',
          name: 'W46 - Sprint 46',
          status: { name: 'In Progress' },
        },
        {
          id: 'w47-task',
          name: 'W47 - Sprint 47',
          status: { name: 'In Progress' },
        },
      ];
      const found = findLatestActiveWeeklyTask(projectTasks);
      expect(found).toBeDefined();
      expect(found.id).toBe('w47-task');
    });

    it('resolves allocated hours from parent title with explicit user breakdown (e.g. srushti 40, priya 16)', () => {
      const title = 'W46 - Zoho task analyzing automation - 50 hours (srushti 40, priya 16)';
      expect(resolveAllocatedHoursFromTitle(title, 'srushti')).toBe(40);
      expect(resolveAllocatedHoursFromTitle(title, 'priya')).toBe(16);
      // Other unlisted developer falls back to standard 40
      expect(resolveAllocatedHoursFromTitle(title, 'drashti')).toBe(40);
    });

    it('resolves allocated hours from parent title with single general duration or fallback', () => {
      expect(resolveAllocatedHoursFromTitle('W47 - Solar CRM - 32 hours', 'srushti')).toBe(32);
      expect(resolveAllocatedHoursFromTitle('W47 - Solar CRM', 'srushti')).toBe(40);
    });

    it('parses all user buckets and hours from parent title breakdown', () => {
      const parsed = parseAllUserBucketsFromTitle(
        'W47 - Sample tasks added by CKP by individual users - 20 hours (Srushti 14, Priya 6)'
      );
      expect(parsed).toEqual([
        { name: 'Srushti', hours: 14 },
        { name: 'Priya', hours: 6 },
      ]);
    });
  });

  describe('4-Tier Hierarchy Ingestion Workflow', () => {
    beforeEach(() => {
      vi.clearAllMocks();
    });

    it('creates Level 2 Placeholder (Admin, Backlog), Level 3 User Bucket (Unassigned), and Level 4 Work Task (User)', async () => {
      // Mock Supabase to return 1 queued task for Srushti
      const mockQueuedTasks = [
        {
          id: 'task-uuid-1',
          user_id: 'user-srushti-id',
          zoho_project_id: 'proj-123',
          project_name: 'Research & Training',
          task_name: 'Implement OAuth Flow',
          task_description: 'Detailed scope notes for OAuth implementation exceeding required length',
          planned_hours: 4.0,
          task_date: '2026-11-17',
          sync_status: 'queued',
        },
      ];

      const supabaseMock = await import('../supabase/admin');
      (supabaseMock.supabaseAdmin.from as any).mockImplementation((table: string) => {
        if (table === 'zoho_tasks') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            update: vi.fn().mockReturnThis(),
            then: (resolve: any) => resolve({ data: mockQueuedTasks, error: null }),
          };
        }
        if (table === 'zoho_user_mappings') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({
              data: { zoho_user_id: 'zoho-srushti-99', zoho_user_email: 'srushti.amin@creolestudios.com' },
              error: null,
            }),
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: null, error: null }),
          then: (resolve: any) => resolve({ data: [], error: null }),
        };
      });

      // Spy on client methods
      vi.spyOn(client, 'getZohoAccessToken').mockResolvedValue('mock-token');

      // Mock Level 1 Task returned from Zoho
      vi.spyOn(client, 'fetchZohoProjectTasks').mockResolvedValue([
        {
          id: 'main-task-1',
          id_string: 'main-task-1',
          name: 'W47 - Weekly Sprint Tasks - 56 hours (srushti 40, priya 16)',
          details: { owners: [{ id: 'admin-senil-100', name: 'Senil Shah' }] },
        },
      ]);

      // Initially no Level 2 or Level 3 subtasks
      vi.spyOn(client, 'fetchZohoTaskSubtasks').mockResolvedValue([]);

      const createdTasks: client.CreateZohoTaskPayload[] = [];
      vi.spyOn(client, 'createZohoTask').mockImplementation(async (_token, _portal, _proj, payload) => {
        createdTasks.push(payload);
        return {
          success: true,
          taskId: `created-task-${createdTasks.length}`,
          link: `https://projects.zoho.in/task/${createdTasks.length}`,
        };
      });

      const syncResult = await syncQueuedPlannedTasks('2026-11-17', { dryRun: false });

      expect(syncResult.totalQueued).toBe(1);
      expect(syncResult.syncedCount).toBe(1);

      // Verify created task tiers:
      // 1. Level 2: Placeholder task under Level 1 Main Task, assigned to Admin
      // 2. Level 2: User subtasks created for EVERY user mentioned in title (Srushti 40, Priya 16) directly under Main Task
      // 3. Level 3: Work task created directly under Srushti's subtask bucket
      expect(createdTasks.length).toBe(4);

      const placeholderTask = createdTasks[0];
      expect(placeholderTask.name).toBe('Week 47 - Placeholder Task');
      expect(placeholderTask.parent_id).toBe('main-task-1');
      expect(placeholderTask.person_responsible).toBeUndefined(); // Strictly UNASSIGNED!

      // Srushti bucket created directly under Main Task (alongside Placeholder)
      const srushtiSubtask = createdTasks[1];
      expect(srushtiSubtask.name).toBe('Srushti 40');
      expect(srushtiSubtask.parent_id).toBe('main-task-1'); // Direct subtask of Level 1 parent!
      expect(srushtiSubtask.person_responsible).toBeUndefined(); // Strictly UNASSIGNED!

      // Priya bucket created directly under Main Task (alongside Placeholder)
      const priyaSubtask = createdTasks[2];
      expect(priyaSubtask.name).toBe('Priya 16');
      expect(priyaSubtask.parent_id).toBe('main-task-1'); // Direct subtask of Level 1 parent!
      expect(priyaSubtask.person_responsible).toBeUndefined(); // Strictly UNASSIGNED!

      // Work Task under Srushti Subtask, assigned to Developer
      const workTask = createdTasks[3];
      expect(workTask.name).toBe('Implement OAuth Flow [4.0 hrs]');
      expect(workTask.parent_id).toBe('created-task-2'); // Nested under Srushti Subtask!
      expect(workTask.person_responsible).toBe('zoho-srushti-99'); // Assigned to Developer!
      expect(workTask.duration).toBe('04:00');
      expect(workTask.duration_type).toBe('hrs');
      expect(workTask.work).toBe('04:00');
      expect(workTask.work_type).toBe('work_hours');
      expect(workTask.owner_work).toBe(JSON.stringify([{ user_id: 'zoho-srushti-99', working_hours: '4:00' }]));
      expect(workTask.start_date).toBeUndefined(); // Start Date intentionally omitted ("-")
      expect(workTask.end_date).toBeUndefined(); // End Date intentionally omitted ("-")
    });
  });

  describe('syncQueuedPlannedTasks - Empty or dryRun', () => {
    beforeEach(async () => {
      vi.clearAllMocks();
      const supabaseMock = await import('../supabase/admin');
      (supabaseMock.supabaseAdmin.from as any).mockImplementation(() => ({
        select: vi.fn().mockReturnThis(),
        insert: vi.fn().mockReturnThis(),
        update: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
        then: (resolve: any) => resolve({ data: [], error: null }),
      }));
    });

    it('returns empty result when no queued tasks exist in zoho_tasks', async () => {
      const result = await syncQueuedPlannedTasks('2026-11-17', { dryRun: true });
      expect(result.totalQueued).toBe(0);
      expect(result.syncedCount).toBe(0);
    });

    it('proactively scaffolds sprint hierarchy (placeholder and user buckets) even when 0 user tasks exist', async () => {
      // Mock Level 1 Task in Zoho Projects
      vi.spyOn(client, 'getZohoAccessToken').mockResolvedValue('mock-token');
      vi.spyOn(client, 'fetchZohoProjectTasks').mockResolvedValue([
        {
          id: 'main-task-w47',
          id_string: 'main-task-w47',
          name: 'W47 - Solar CRM System - 56 hours (Srushti 40, Priya 16)',
          details: { owners: [{ id: 'admin-senil-100', name: 'Senil Shah' }] },
        },
      ]);
      vi.spyOn(client, 'fetchZohoTaskSubtasks').mockResolvedValue([]);

      const createdTasks: client.CreateZohoTaskPayload[] = [];
      vi.spyOn(client, 'createZohoTask').mockImplementation(async (_token, _portal, _proj, payload) => {
        createdTasks.push(payload);
        return {
          success: true,
          taskId: `created-sub-${createdTasks.length}`,
          link: `https://projects.zoho.in/task/${createdTasks.length}`,
        };
      });

      // Execute sync with 0 queued user tasks
      const result = await syncQueuedPlannedTasks('2026-11-23', { projectIds: ['proj-solar-1'] });

      expect(result.totalQueued).toBe(0);
      expect(result.syncedCount).toBe(0);
      expect(result.scaffoldedProjectsCount).toBe(1);

      // Verify that Placeholder and User Buckets were created directly under main-task-w47
      expect(createdTasks.length).toBe(3);

      const placeholderTask = createdTasks[0];
      expect(placeholderTask.name).toBe('Week 47 - Placeholder Task');
      expect(placeholderTask.parent_id).toBe('main-task-w47');
      expect(placeholderTask.person_responsible).toBeUndefined();

      const srushtiBucket = createdTasks[1];
      expect(srushtiBucket.name).toBe('Srushti 40');
      expect(srushtiBucket.parent_id).toBe('main-task-w47');
      expect(srushtiBucket.person_responsible).toBeUndefined();

      const priyaBucket = createdTasks[2];
      expect(priyaBucket.name).toBe('Priya 16');
      expect(priyaBucket.parent_id).toBe('main-task-w47');
      expect(priyaBucket.person_responsible).toBeUndefined();
    });

    it('scaffoldProjectWeeklySprintHierarchy reuses existing placeholder and user subtasks without duplicating', async () => {
      vi.spyOn(client, 'fetchZohoProjectTasks').mockResolvedValue([
        {
          id: 'main-task-w47',
          id_string: 'main-task-w47',
          name: 'W47 - Solar CRM - 56 hours (Srushti 40, Priya 16)',
        },
      ]);
      // Already has placeholder and Srushti bucket
      vi.spyOn(client, 'fetchZohoTaskSubtasks').mockResolvedValue([
        { id: 'sub-place', id_string: 'sub-place', name: 'Week 47 - Placeholder Task' },
        { id: 'sub-srushti', id_string: 'sub-srushti', name: 'Srushti 40' },
      ]);

      const createdTasks: client.CreateZohoTaskPayload[] = [];
      vi.spyOn(client, 'createZohoTask').mockImplementation(async (_token, _portal, _proj, payload) => {
        createdTasks.push(payload);
        return {
          success: true,
          taskId: `created-sub-${createdTasks.length}`,
        };
      });

      const hierarchy = await scaffoldProjectWeeklySprintHierarchy(
        'mock-token',
        'creolestudios',
        'proj-1',
        '2026-11-23'
      );

      expect(hierarchy.mainTaskId).toBe('main-task-w47');
      expect(hierarchy.placeholderTaskId).toBe('sub-place');
      // Only Priya 16 needed to be created
      expect(createdTasks.length).toBe(1);
      expect(createdTasks[0].name).toBe('Priya 16');
      expect(createdTasks[0].parent_id).toBe('main-task-w47');
    });

    it('scaffoldProjectWeeklySprintHierarchy scaffolds placeholder and subtasks for ALL open weekly parent tasks in the same project', async () => {
      // Two open W47 parent tasks in the same project (like BTIS-T2394 and BTIS-T2395)
      vi.spyOn(client, 'fetchZohoProjectTasks').mockResolvedValue([
        {
          id: 'task-2395',
          id_string: 'task-2395',
          name: 'W47 - sample others zoho automation - 6 hours (Others 6)',
          created_time: '2026-11-24 11:00:00',
        },
        {
          id: 'task-2394',
          id_string: 'task-2394',
          name: 'W47 - Zoho test automation - 8 hours (Srushti/Priya 6)',
          created_time: '2026-11-24 10:00:00',
        },
      ]);

      vi.spyOn(client, 'fetchZohoTaskSubtasks').mockImplementation(async () => []);

      const createdTasks: client.CreateZohoTaskPayload[] = [];
      vi.spyOn(client, 'createZohoTask').mockImplementation(async (_token, _portal, _proj, payload) => {
        createdTasks.push(payload);
        return {
          success: true,
          taskId: `created-sub-${createdTasks.length}`,
        };
      });

      const hierarchy = await scaffoldProjectWeeklySprintHierarchy(
        'mock-token',
        'creolestudios',
        'proj-btis',
        '2026-11-23'
      );

      // Verify that both parent tasks were scaffolded:
      // Under task-2395: Placeholder + Others 6
      // Under task-2394: Placeholder + Srushti/Priya 6
      expect(createdTasks.length).toBe(4);
      expect(createdTasks).toContainEqual(expect.objectContaining({ name: 'Week 47 - Placeholder Task', parent_id: 'task-2395' }));
      expect(createdTasks).toContainEqual(expect.objectContaining({ name: 'Others 6', parent_id: 'task-2395' }));
      expect(createdTasks).toContainEqual(expect.objectContaining({ name: 'Week 47 - Placeholder Task', parent_id: 'task-2394' }));
      expect(createdTasks).toContainEqual(expect.objectContaining({ name: 'Srushti/Priya 6', parent_id: 'task-2394' }));

      // User buckets from both parents are available in hierarchy
      expect(hierarchy.userBuckets.some((b) => b.name === 'Others 6')).toBe(true);
      expect(hierarchy.userBuckets.some((b) => b.name === 'Srushti/Priya 6')).toBe(true);
    });

    it('automatically discovers active projects from Zoho portal and scaffolds them during daily cron even when 0 user tasks exist', async () => {
      vi.spyOn(client, 'getZohoAccessToken').mockResolvedValue('mock-token');
      vi.spyOn(client, 'fetchZohoPortalProjects').mockResolvedValue([
        { id: 'proj-auto-1', id_string: 'proj-auto-1', name: 'Auto Discovered Project' },
      ]);
      vi.spyOn(client, 'fetchZohoProjectTasks').mockResolvedValue([
        {
          id: 'main-task-w47',
          id_string: 'main-task-w47',
          name: 'W47 - Auto Project Sprint - 40 hours (Srushti 40)',
        },
      ]);
      vi.spyOn(client, 'fetchZohoTaskSubtasks').mockResolvedValue([]);

      const createdTasks: client.CreateZohoTaskPayload[] = [];
      vi.spyOn(client, 'createZohoTask').mockImplementation(async (_token, _portal, _proj, payload) => {
        createdTasks.push(payload);
        return {
          success: true,
          taskId: `created-sub-${createdTasks.length}`,
        };
      });

      // Standard cron execution: no projectIds specified and 0 user tasks submitted
      const result = await syncQueuedPlannedTasks('2026-11-23', { dryRun: false });

      expect(result.totalQueued).toBe(0);
      expect(result.syncedCount).toBe(0);
      expect(result.scaffoldedProjectsCount).toBe(1);

      // Verify that Placeholder and Srushti subtask were created in Zoho for the discovered project
      expect(createdTasks.length).toBe(2);
      expect(createdTasks[0].name).toBe('Week 47 - Placeholder Task');
      expect(createdTasks[0].parent_id).toBe('main-task-w47');
      expect(createdTasks[1].name).toBe('Srushti 40');
      expect(createdTasks[1].parent_id).toBe('main-task-w47');
    });

    it('Scenario A: suppresses admin summary email when parent task is missing in Zoho Projects (0 tasks synced)', async () => {
      const mockQueuedTasks = [
        {
          id: 'task-uuid-scenario-a',
          user_id: 'user-srushti-id',
          zoho_project_id: 'proj-123',
          project_name: 'Research & Training',
          task_name: 'Implement OAuth Flow',
          task_description: 'Detailed scope notes for OAuth implementation',
          planned_hours: 4.0,
          task_date: '2026-11-23',
          sync_status: 'queued',
        },
      ];

      const supabaseMock = await import('../supabase/admin');
      (supabaseMock.supabaseAdmin.from as any).mockImplementation((table: string) => {
        if (table === 'zoho_tasks') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            update: vi.fn().mockReturnThis(),
            then: (resolve: any) => resolve({ data: mockQueuedTasks, error: null }),
          };
        }
        if (table === 'zoho_user_mappings') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({
              data: { zoho_user_id: 'zoho-srushti-99', zoho_user_email: 'srushti.amin@creolestudios.com' },
              error: null,
            }),
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: null, error: null }),
          then: (resolve: any) => resolve({ data: [], error: null }),
        };
      });

      vi.spyOn(client, 'getZohoAccessToken').mockResolvedValue('mock-token');
      // No parent task in Zoho!
      vi.spyOn(client, 'fetchZohoProjectTasks').mockResolvedValue([]);
      vi.spyOn(client, 'fetchZohoTaskSubtasks').mockResolvedValue([]);

      const result = await syncQueuedPlannedTasks('2026-11-23', { dryRun: false });

      expect(result.totalQueued).toBe(1);
      expect(result.syncedCount).toBe(0);
      expect(result.skippedCount).toBe(1);
      // Under Scenario A: email is suppressed because 0 tasks were synced to Zoho
      expect(result.adminEmailSent).toBeUndefined();
    });

    it('keeps task queued and skips sync when no matching subtask container (User, Shadow, or Others) can be found or created', async () => {
      const mockQueuedTasks = [
        {
          id: 'task-uuid-unplanned-dev',
          user_id: 'user-aman-id',
          zoho_project_id: 'proj-no-bucket',
          project_name: 'Solar CRM',
          task_name: 'Optimize Query',
          task_description: 'Fix DB indexes',
          planned_hours: 4.0,
          task_date: '2026-11-23',
          sync_status: 'queued',
        },
      ];

      const supabaseMock = await import('../supabase/admin');
      (supabaseMock.supabaseAdmin.from as any).mockImplementation((table: string) => {
        if (table === 'zoho_tasks') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            update: vi.fn().mockReturnThis(),
            then: (resolve: any) => resolve({ data: mockQueuedTasks, error: null }),
          };
        }
        if (table === 'zoho_user_mappings') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({
              data: { zoho_user_id: 'zoho-aman-55', zoho_user_email: 'aman.shah@creolestudios.com' },
              error: null,
            }),
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: null, error: null }),
          then: (resolve: any) => resolve({ data: [], error: null }),
        };
      });

      vi.spyOn(client, 'getZohoAccessToken').mockResolvedValue('mock-token');
      // Parent task exists, but only mentions Srushti (no Aman, no Shadow, no Others)
      vi.spyOn(client, 'fetchZohoProjectTasks').mockResolvedValue([
        {
          id: 'main-task-w47',
          id_string: 'main-task-w47',
          name: 'W47 - Solar CRM - 40 hours (Srushti 40)',
        },
      ]);
      // Only placeholder and Srushti subtasks exist
      vi.spyOn(client, 'fetchZohoTaskSubtasks').mockResolvedValue([
        { id: 'sub-place', id_string: 'sub-place', name: 'Week 47 - Placeholder Task' },
        { id: 'sub-srushti', id_string: 'sub-srushti', name: 'Srushti 40' },
      ]);

      const createSpy = vi.spyOn(client, 'createZohoTask');

      const result = await syncQueuedPlannedTasks('2026-11-23', { dryRun: false });

      expect(result.totalQueued).toBe(1);
      expect(result.syncedCount).toBe(0);
      expect(result.skippedCount).toBe(1);
      expect(result.details[0].status).toBe('skipped');
      expect(result.details[0].error).toContain('No matching subtask container (User, Shadow, or Others) found');
      // Verify no task was created loosely under main-task-w47
      expect(createSpy).not.toHaveBeenCalled();
    });

    it('converts decimal planned_hours like 1.25 (1:15) to 01:15 duration/work and 1:15 owner_work in Zoho', async () => {
      const mockQueuedTasks = [
        {
          id: 'task-uuid-115',
          user_id: 'user-srushti-id',
          zoho_project_id: 'proj-101',
          project_name: 'CKP',
          task_name: 'Audit Duration Sync',
          task_description: 'Ensure 1:15 planned duration syncs accurately to Zoho.',
          planned_hours: 1.25,
          task_date: '2026-11-26',
          sync_status: 'queued',
        },
      ];

      const supabaseMock = await import('../supabase/admin');
      (supabaseMock.supabaseAdmin.from as any).mockImplementation((table: string) => {
        if (table === 'zoho_tasks') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            update: vi.fn().mockReturnThis(),
            then: (resolve: any) => resolve({ data: mockQueuedTasks, error: null }),
          };
        }
        if (table === 'zoho_user_mappings') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({
              data: { zoho_user_id: 'zoho-srushti-99', zoho_user_email: 'srushti.amin@creolestudios.com' },
              error: null,
            }),
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: null, error: null }),
          then: (resolve: any) => resolve({ data: [], error: null }),
        };
      });

      vi.spyOn(client, 'getZohoAccessToken').mockResolvedValue('mock-token');
      vi.spyOn(client, 'fetchZohoProjectTasks').mockResolvedValue([
        {
          id: 'main-task-w47',
          id_string: 'main-task-w47',
          name: 'W47 - CKP - 40 hours (Srushti 40)',
        },
      ]);
      vi.spyOn(client, 'fetchZohoTaskSubtasks').mockResolvedValue([
        { id: 'sub-place', id_string: 'sub-place', name: 'Week 47 - Placeholder Task' },
        { id: 'sub-srushti', id_string: 'sub-srushti', name: 'Srushti 40' },
      ]);

      const createSpy = vi.spyOn(client, 'createZohoTask').mockResolvedValue({
        success: true,
        taskId: 'zoho-task-115',
        link: 'https://projects.zoho.in/task/115',
      });

      const result = await syncQueuedPlannedTasks('2026-11-26', { dryRun: false });

      expect(result.syncedCount).toBe(1);
      const workTaskCall = createSpy.mock.calls.find((c) => c[3].name.includes('Audit Duration Sync'));
      expect(workTaskCall).toBeDefined();
      expect(workTaskCall![3].name).toBe('Audit Duration Sync [1:15 hrs]');
      expect(workTaskCall![3].duration).toBe('01:15');
      expect(workTaskCall![3].work).toBe('01:15');
      expect(workTaskCall![3].owner_work).toBe(JSON.stringify([{ user_id: 'zoho-srushti-99', working_hours: '1:15' }]));
    });

    it('correctly maps 1.58 planned_hours to 01:35 and 1.42 planned_hours to 01:25 in Zoho without distortion', async () => {
      const mockQueuedTasks = [
        {
          id: 'task-uuid-135',
          user_id: 'user-srushti-id',
          zoho_project_id: 'proj-101',
          project_name: 'CKP',
          task_name: 'Review of Zoho Module Prompt Files',
          task_description: 'Prompt File Review: Review prompts.',
          planned_hours: 1.58,
          planned_minutes: 95,
          task_date: '2026-11-26',
          sync_status: 'queued',
        },
        {
          id: 'task-uuid-125',
          user_id: 'user-srushti-id',
          zoho_project_id: 'proj-101',
          project_name: 'CKP',
          task_name: 'Test Case Preparation & Validation',
          task_description: 'Test Case Preparation: Write tests.',
          planned_hours: 1.42,
          task_date: '2026-11-26',
          sync_status: 'queued',
        },
      ];

      const supabaseMock = await import('../supabase/admin');
      (supabaseMock.supabaseAdmin.from as any).mockImplementation((table: string) => {
        if (table === 'zoho_tasks') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            update: vi.fn().mockReturnThis(),
            then: (resolve: any) => resolve({ data: mockQueuedTasks, error: null }),
          };
        }
        if (table === 'zoho_user_mappings') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({
              data: { zoho_user_id: 'zoho-srushti-99', zoho_user_email: 'srushti.amin@creolestudios.com' },
              error: null,
            }),
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: null, error: null }),
          then: (resolve: any) => resolve({ data: [], error: null }),
        };
      });

      vi.spyOn(client, 'getZohoAccessToken').mockResolvedValue('mock-token');
      vi.spyOn(client, 'fetchZohoProjectTasks').mockResolvedValue([
        {
          id: 'main-task-w47',
          id_string: 'main-task-w47',
          name: 'W47 - CKP - 40 hours (Srushti 40)',
        },
      ]);
      vi.spyOn(client, 'fetchZohoTaskSubtasks').mockResolvedValue([
        { id: 'sub-place', id_string: 'sub-place', name: 'Week 47 - Placeholder Task' },
        { id: 'sub-srushti', id_string: 'sub-srushti', name: 'Srushti 40' },
      ]);

      const createSpy = vi.spyOn(client, 'createZohoTask').mockResolvedValue({
        success: true,
        taskId: 'zoho-task-ok',
        link: 'https://projects.zoho.in/task/ok',
      });

      const result = await syncQueuedPlannedTasks('2026-11-26', { dryRun: false });

      expect(result.syncedCount).toBe(2);

      const task1Call = createSpy.mock.calls.find((c) => c[3].name.includes('Review of Zoho Module Prompt Files'));
      expect(task1Call).toBeDefined();
      expect(task1Call![3].name).toBe('Review of Zoho Module Prompt Files [1:35 hrs]');
      expect(task1Call![3].duration).toBe('01:35');
      expect(task1Call![3].work).toBe('01:35');
      expect(task1Call![3].owner_work).toBe(JSON.stringify([{ user_id: 'zoho-srushti-99', working_hours: '1:35' }]));

      const task2Call = createSpy.mock.calls.find((c) => c[3].name.includes('Test Case Preparation & Validation'));
      expect(task2Call).toBeDefined();
      expect(task2Call![3].name).toBe('Test Case Preparation & Validation [1:25 hrs]');
      expect(task2Call![3].duration).toBe('01:25');
      expect(task2Call![3].work).toBe('01:25');
      expect(task2Call![3].owner_work).toBe(JSON.stringify([{ user_id: 'zoho-srushti-99', working_hours: '1:25' }]));
    });
  });

  describe('purgeStaleQueuedTasks & Queue Cleanup', () => {
    it('purges un-synced/queued tasks from dates prior to targetDate', async () => {
      const supabaseMock = await import('../supabase/admin');
      const deleteMock = vi.fn().mockReturnThis();
      const ltMock = vi.fn().mockReturnThis();
      const orMock = vi.fn().mockReturnThis();
      const neqMock = vi.fn().mockReturnThis();
      const selectMock = vi.fn().mockResolvedValue({
        data: [{ id: 'task-old-24' }, { id: 'task-old-25' }],
        error: null,
      });

      (supabaseMock.supabaseAdmin.from as any).mockImplementation((table: string) => {
        if (table === 'zoho_tasks') {
          return {
            delete: deleteMock,
            lt: ltMock,
            or: orMock,
            neq: neqMock,
            select: selectMock,
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          then: (resolve: any) => resolve({ data: [], error: null }),
        };
      });

      const res = await purgeStaleQueuedTasks('2026-11-26');

      expect(res.deletedCount).toBe(2);
      expect(deleteMock).toHaveBeenCalled();
      expect(ltMock).toHaveBeenCalledWith('task_date', '2026-11-26');
      expect(neqMock).toHaveBeenCalledWith('sync_status', 'synced');
      expect(orMock).toHaveBeenCalledWith(
        'sync_status.eq.queued,sync_status.eq.failed,zoho_status.eq.Planned,zoho_task_id.is.null,zoho_task_id.eq.,zoho_task_id.like.temp_%'
      );
    });

    it('falls back safely when sync_status column is missing', async () => {
      const supabaseMock = await import('../supabase/admin');
      let callCount = 0;
      const deleteMock = vi.fn().mockReturnThis();
      const ltMock = vi.fn().mockReturnThis();
      const orMock = vi.fn().mockReturnThis();
      const neqMock = vi.fn().mockReturnThis();
      const selectMock = vi.fn().mockImplementation(() => {
        callCount++;
        if (callCount === 1) {
          return Promise.resolve({
            data: null,
            error: { code: '42703', message: 'column "sync_status" does not exist' },
          });
        }
        return Promise.resolve({
          data: [{ id: 'fallback-task-1' }],
          error: null,
        });
      });

      (supabaseMock.supabaseAdmin.from as any).mockImplementation((table: string) => {
        if (table === 'zoho_tasks') {
          return {
            delete: deleteMock,
            lt: ltMock,
            or: orMock,
            neq: neqMock,
            select: selectMock,
          };
        }
        return {
          select: vi.fn().mockReturnThis(),
          then: (resolve: any) => resolve({ data: [], error: null }),
        };
      });

      const res = await purgeStaleQueuedTasks('2026-11-26');

      expect(res.deletedCount).toBe(1);
      expect(orMock).toHaveBeenCalledWith('zoho_status.eq.Planned,zoho_task_id.is.null,zoho_task_id.eq.,zoho_task_id.like.temp_%');
    });

    it('returns 0 when targetDate is empty or table delete is unsupported', async () => {
      const res1 = await purgeStaleQueuedTasks('');
      expect(res1.deletedCount).toBe(0);

      const supabaseMock = await import('../supabase/admin');
      (supabaseMock.supabaseAdmin.from as any).mockImplementation(() => ({
        select: vi.fn().mockReturnThis(),
      }));

      const res2 = await purgeStaleQueuedTasks('2026-11-26');
      expect(res2.deletedCount).toBe(0);
    });
  });
});

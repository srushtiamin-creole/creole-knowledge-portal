import { describe, it, expect, vi, beforeEach } from 'vitest';
import { GET, POST } from './route';

// Mocks
const mockGetUser = vi.fn();
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({
    auth: {
      getUser: mockGetUser,
    },
  }),
}));

const mockFrom = vi.fn();
vi.mock('@/lib/supabase/admin', () => ({
  supabaseAdmin: {
    from: (...args: any[]) => mockFrom(...args),
    auth: {
      admin: {
        listUsers: vi.fn().mockResolvedValue({ data: { users: [] } }),
      },
    },
  },
}));

function createMockQuery(data: any = []) {
  const query: any = {
    data,
    select: vi.fn().mockImplementation(() => query),
    eq: vi.fn().mockImplementation(() => query),
    gte: vi.fn().mockImplementation(() => query),
    in: vi.fn().mockImplementation(() => query),
    or: vi.fn().mockImplementation(() => query),
    order: vi.fn().mockImplementation(() => query),
    limit: vi.fn().mockImplementation(() => Promise.resolve({ data, error: null })),
    single: vi.fn().mockResolvedValue({ data, error: null }),
    then: (resolve: any) => resolve({ data, error: null }),
  };
  return query;
}

const mockSyncQueuedPlannedTasks = vi.fn();
vi.mock('@/lib/zoho/planned-task-sync', () => ({
  syncQueuedPlannedTasks: (...args: any[]) => mockSyncQueuedPlannedTasks(...args),
}));

describe('Admin Zoho Sync-Tasks API (/api/admin/zoho/sync-tasks)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('rejects unauthorized requests with 401', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: null } });

    const res = await GET();
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error).toBe('Unauthorized');
  });

  it('rejects non-admin users with 403', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: 'dev-1' } } });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'user_profiles') {
        return createMockQuery({ role: 'developer' });
      }
      return createMockQuery([]);
    });

    const res = await GET();
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error).toContain('Forbidden');
  });

  it('returns queued task count on GET', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: 'admin-1' } } });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'user_profiles') {
        return createMockQuery({ role: 'admin' });
      }
      if (table === 'zoho_tasks') {
        return createMockQuery([
          { id: '1', zoho_task_id: null },
          { id: '2', zoho_task_id: 'temp_1' },
          { id: '3', zoho_task_id: null },
          { id: '4', zoho_task_id: 'temp_2' },
          { id: '5', zoho_task_id: null },
        ]);
      }
      return createMockQuery([]);
    });

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.queuedCount).toBe(5);
  });

  it('filters queued task count by date when date query param is provided', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: 'admin-1' } } });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'user_profiles') {
        return createMockQuery({ role: 'admin' });
      }
      if (table === 'zoho_tasks') {
        return createMockQuery([
          { id: '1', zoho_task_id: null },
          { id: '2', zoho_task_id: 'temp_1' },
          { id: '3', zoho_task_id: null },
        ]);
      }
      return createMockQuery([]);
    });

    const req = new Request('http://localhost/api/admin/zoho/sync-tasks?date=2026-11-24');
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.queuedCount).toBe(3);
  });

  it('filters queued tasks by todayIST and upcoming dates (gte todayIST) when no date param is provided', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: 'admin-1' } } });
    let capturedGteColumn = '';
    let capturedGteValue = '';
    mockFrom.mockImplementation((table: string) => {
      if (table === 'user_profiles') {
        return createMockQuery({ role: 'admin' });
      }
      if (table === 'zoho_tasks') {
        const query = createMockQuery([]);
        query.gte = vi.fn().mockImplementation((col: string, val: string) => {
          capturedGteColumn = col;
          capturedGteValue = val;
          return query;
        });
        return query;
      }
      return createMockQuery([]);
    });

    const res = await GET(new Request('http://localhost/api/admin/zoho/sync-tasks'));
    expect(res.status).toBe(200);
    expect(capturedGteColumn).toBe('task_date');
    expect(capturedGteValue).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('falls back to zoho_status = Planned excluding synced tasks when sync_status column is missing', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: 'admin-1' } } });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'user_profiles') {
        return createMockQuery({ role: 'admin' });
      }
      if (table === 'zoho_tasks') {
        return createMockQuery([
          { id: 't-1', zoho_task_id: 'temp_123' },
          { id: 't-2', zoho_task_id: null },
          { id: 't-3', zoho_task_id: '568690000123' }, // Already synced with real Zoho ID, excluded!
        ]);
      }
      return createMockQuery([]);
    });

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.queuedCount).toBe(2);
  });

  it('triggers sync on POST and returns result', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: 'admin-1' } } });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'user_profiles') {
        return createMockQuery({ role: 'admin' });
      }
      return createMockQuery([]);
    });

    mockSyncQueuedPlannedTasks.mockResolvedValueOnce({
      totalQueued: 4,
      syncedCount: 4,
      failedCount: 0,
      skippedCount: 0,
      adminEmailSent: true,
      details: [],
    });

    const req = new Request('http://localhost/api/admin/zoho/sync-tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ taskDate: '2026-11-23' }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.syncedCount).toBe(4);
    expect(body.message).toContain('Successfully synchronized 4 queued task(s)');
  });

  it('handles missing parent task gracefully without error on POST', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: 'admin-1' } } });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'user_profiles') {
        return createMockQuery({ role: 'admin' });
      }
      return createMockQuery([]);
    });

    mockSyncQueuedPlannedTasks.mockResolvedValueOnce({
      totalQueued: 3,
      syncedCount: 0,
      failedCount: 0,
      skippedCount: 3,
      details: [],
    });

    const req = new Request('http://localhost/api/admin/zoho/sync-tasks', {
      method: 'POST',
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.skippedCount).toBe(3);
    expect(body.message).toContain('Parent task not found in Zoho Projects');
  });

  it('supports multi-date sync across multiple target dates on POST', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: 'admin-1' } } });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'user_profiles') {
        return createMockQuery({ role: 'admin' });
      }
      return createMockQuery([]);
    });

    mockSyncQueuedPlannedTasks
      .mockResolvedValueOnce({
        totalQueued: 2,
        syncedCount: 2,
        failedCount: 0,
        skippedCount: 0,
        adminEmailSent: true,
        details: [],
      })
      .mockResolvedValueOnce({
        totalQueued: 3,
        syncedCount: 3,
        failedCount: 0,
        skippedCount: 0,
        adminEmailSent: false,
        details: [],
      });

    const req = new Request('http://localhost/api/admin/zoho/sync-tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ targetDates: ['2026-11-25', '2026-11-26'] }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.syncedCount).toBe(5);
    expect(body.totalQueued).toBe(5);
    expect(mockSyncQueuedPlannedTasks).toHaveBeenCalledWith('2026-11-25', expect.any(Object));
    expect(mockSyncQueuedPlannedTasks).toHaveBeenCalledWith('2026-11-26', expect.any(Object));
  });

  it('returns both today and tomorrow tasks with date ordering on GET when includeTasks is true', async () => {
    mockGetUser.mockResolvedValueOnce({ data: { user: { id: 'admin-1' } } });
    mockFrom.mockImplementation((table: string) => {
      if (table === 'user_profiles') {
        const query = createMockQuery([{ user_id: 'user-1', name: 'John Doe', email: 'john@example.com' }]);
        query.single = vi.fn().mockResolvedValue({ data: { role: 'admin' }, error: null });
        return query;
      }
      if (table === 'zoho_tasks') {
        return createMockQuery([
          {
            id: 'task-today',
            user_id: 'user-1',
            task_name: 'Fix 25th task',
            task_date: '2026-11-25',
            planned_hours: 2,
            zoho_task_id: null,
            sync_status: 'queued',
          },
          {
            id: 'task-tomorrow',
            user_id: 'user-1',
            task_name: 'Implement 26th feature',
            task_date: '2026-11-26',
            planned_hours: 4,
            zoho_task_id: 'temp_456',
            sync_status: 'queued',
          },
        ]);
      }
      return createMockQuery([]);
    });

    const req = new Request('http://localhost/api/admin/zoho/sync-tasks?includeTasks=true');
    const res = await GET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.queuedCount).toBe(2);
    expect(body.tasks).toHaveLength(2);
    expect(body.tasks[0].task_name).toBe('Fix 25th task');
    expect(body.tasks[1].task_name).toBe('Implement 26th feature');
  });
});

import { supabaseAdmin } from '../supabase/admin';
import {
  getZohoAccessToken,
  fetchZohoProjectTasks,
  fetchZohoTaskSubtasks,
  fetchZohoPortalUsers,
  fetchZohoPortalProjects,
  createZohoTask,
  formatMinutesToClock,
  formatMinutesToHHMM,
  parsePlannedHoursToMinutes,
} from './client';

export interface PlannedTaskSyncResult {
  totalQueued: number;
  syncedCount: number;
  failedCount: number;
  skippedCount: number;
  purgedCount?: number;
  scaffoldedProjectsCount?: number;
  adminEmailSent?: boolean;
  adminEmailRecipients?: number;
  details: Array<{
    taskId: string;
    taskName: string;
    userName: string;
    zohoTaskId?: string;
    status: 'synced' | 'failed' | 'skipped';
    error?: string;
  }>;
}

export interface ProjectHierarchyContext {
  mainTaskId?: string;
  mainTaskName?: string;
  adminId?: string;
  placeholderTaskId?: string;
  userBuckets: Array<{ id: string; id_string: string; name: string }>;
}

/**
 * Checks if a task/subtask name matches the Level 2 Admin Placeholder container pattern
 */
export function isPlaceholderTaskName(name: string): boolean {
  if (!name) return false;
  const clean = name.trim().toLowerCase();
  return (
    clean.startsWith('placeholder task') ||
    clean.startsWith('planned tasks') ||
    clean.includes('placeholder') ||
    clean.includes('tasks container') ||
    clean.includes('planned container')
  );
}

/**
 * Computes ISO week number for a given date string (YYYY-MM-DD)
 */
export function getISOWeekNumber(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  const target = new Date(Date.UTC(y, m - 1, d));
  const dayNr = (target.getUTCDay() + 6) % 7;
  target.setUTCDate(target.getUTCDate() - dayNr + 3);
  const firstThursday = target.getTime();
  target.setUTCMonth(0, 1);
  if (target.getUTCDay() !== 4) {
    target.setUTCMonth(0, 1 + ((4 - target.getUTCDay() + 7) % 7));
  }
  return 1 + Math.ceil((firstThursday - target.getTime()) / 604800000);
}

/**
 * Computes the Creole Studios sprint week number for a given date.
 * Creole Studios starts its sprint calendar 1 week offset from ISO 8601
 * (e.g. ISO Week 48 on 2026-11-23 corresponds to Company Sprint Week 47).
 */
export function getCreoleSprintWeekNumber(dateStr: string): number {
  const isoWeek = getISOWeekNumber(dateStr);
  return isoWeek > 1 ? isoWeek - 1 : 1;
}

/**
 * Finds the active weekly parent task (Level 1) for a project:
 * - If targetWeekNumber is provided:
 *   STRICTLY finds the parent task matching W{targetWeekNumber}.
 * - If minExpectedWeekNumber is provided (e.g. Sprint Week 47 for Nov 23):
 *   Ensures the highest week in the project is at least minExpectedWeekNumber.
 *   Rejects past weeks (e.g. W46 < 47) even if they were left open in Backlog.
 * - Never falls back to older weeks.
 */
export function findAllActiveWeeklyTasks(
  projectTasks: any[],
  targetWeekNumber?: number,
  minExpectedWeekNumber?: number
): any[] {
  if (!projectTasks || projectTasks.length === 0) return [];

  const parseTime = (t: any): number => {
    if (!t) return 0;
    const timeVal = t.created_time || t.created_date || t.created_time_long || t.created_time_format;
    if (typeof timeVal === 'number') return timeVal;
    if (typeof timeVal === 'string') {
      const parsed = Date.parse(timeVal);
      if (!Number.isNaN(parsed)) return parsed;
    }
    return 0;
  };

  const isClosed = (task: any): boolean => {
    const statusName = String(task.status?.name || task.status || '').toLowerCase().trim();
    return statusName === 'closed' || statusName === 'completed';
  };

  const parseWeekNumber = (name: string): number => {
    const match = String(name || '').match(/\bW(?:eek)?\s*-?\s*(\d+)\b/i);
    return match ? parseInt(match[1], 10) : 0;
  };

  // 1. Strict Target Week Matching (when targetWeekNumber is explicitly provided):
  if (targetWeekNumber) {
    const targetWeekTasks = projectTasks.filter((pt: any) => {
      const weekNum = parseWeekNumber(pt.name);
      return weekNum === targetWeekNumber && !isClosed(pt);
    });
    targetWeekTasks.sort((a: any, b: any) => parseTime(b) - parseTime(a));
    return targetWeekTasks;
  }

  // 2. Dynamic Highest Week Detection (when NO targetWeekNumber is passed):
  const weeklyTasks = projectTasks.filter((pt: any) => parseWeekNumber(pt.name) > 0);
  if (weeklyTasks.length === 0) return [];

  const getTaskYear = (t: any): number => {
    const time = parseTime(t);
    if (time <= 0) return 0;
    const d = new Date(time);
    const y = d.getFullYear();
    return Number.isNaN(y) ? 0 : y;
  };

  let candidateTasks = weeklyTasks;
  const maxYear = weeklyTasks.reduce((max: number, pt: any) => {
    const y = getTaskYear(pt);
    return y > max ? y : max;
  }, 0);

  if (maxYear > 0) {
    candidateTasks = weeklyTasks.filter((pt: any) => {
      const y = getTaskYear(pt);
      return y === 0 || y === maxYear;
    });
  }

  const maxWeekNum = candidateTasks.reduce((max: number, pt: any) => {
    const w = parseWeekNumber(pt.name);
    return w > max ? w : max;
  }, 0);

  if (maxWeekNum === 0) return [];
  if (minExpectedWeekNumber && maxWeekNum < minExpectedWeekNumber) return [];

  const openMaxWeekTasks = candidateTasks.filter(
    (pt: any) => parseWeekNumber(pt.name) === maxWeekNum && !isClosed(pt)
  );
  openMaxWeekTasks.sort((a: any, b: any) => parseTime(b) - parseTime(a));
  return openMaxWeekTasks;
}

/**
 * Finds the latest active weekly parent task (Level 1) for a project:
 * - If targetWeekNumber is provided: STRICTLY finds parent tasks matching W{targetWeekNumber}.
 * - If minExpectedWeekNumber is provided: Ensures highest week is at least minExpectedWeekNumber.
 * - Never falls back to older weeks.
 */
export function findLatestActiveWeeklyTask(
  projectTasks: any[],
  targetWeekNumber?: number,
  minExpectedWeekNumber?: number
): any | null {
  const all = findAllActiveWeeklyTasks(projectTasks, targetWeekNumber, minExpectedWeekNumber);
  return all.length > 0 ? all[0] : null;
}

/**
 * Parses all user names and hours specified in the parent task title.
 * Examples:
 * - "W47 - Sample tasks added by CKP by individual users - 20 hours (Srushti 14, Priya 6)"
 *   -> [{ name: 'Srushti', hours: 14 }, { name: 'Priya', hours: 6 }]
 * - "W46 - Zoho task analyzing automation - 50 hours (srushti 40, priya 16)"
 *   -> [{ name: 'Srushti', hours: 40 }, { name: 'Priya', hours: 16 }]
 */
export function parseAllUserBucketsFromTitle(parentTitle: string): Array<{ name: string; hours: number }> {
  if (!parentTitle) return [];
  const results: Array<{ name: string; hours: number }> = [];

  const parenMatch = parentTitle.match(/\(([^)]+)\)/);
  if (parenMatch && parenMatch[1]) {
    const pairs = parenMatch[1].split(',');
    for (const pair of pairs) {
      // Matches:
      // "Srushti 40" -> name: "Srushti", hours: 40
      // "srushti: 14" -> name: "Srushti", hours: 14
      // "Harman/shadow resource 40" -> name: "Harman/shadow resource", hours: 40
      // "shadow 40" -> name: "Shadow", hours: 40
      // "shadow resource: 20" -> name: "Shadow resource", hours: 20
      // "Others 20" -> name: "Others", hours: 20
      const match = pair.trim().match(/^([A-Za-z0-9_/\s-]+?)[:\s-]+(\d+(?:\.\d+)?)$/);
      if (match) {
        const rawName = match[1].trim();
        const hours = Math.round(parseFloat(match[2]));
        if (!Number.isNaN(hours) && hours > 0) {
          // If rawName contains a slash (e.g. "Harman/shadow resource" or "Harman/shadow"),
          // keep as a single combined container: "Harman/shadow resource 40"
          if (rawName.includes('/')) {
            const parts = rawName.split('/').map((p) => p.trim());
            const formatted = parts
              .map((p) => (p.toLowerCase().includes('shadow') ? p : p.charAt(0).toUpperCase() + p.slice(1)))
              .join('/');
            results.push({ name: formatted, hours });
          } else {
            const capitalName = rawName.charAt(0).toUpperCase() + rawName.slice(1);
            results.push({ name: capitalName, hours });
          }
        }
      }
    }
  }

  return results;
}

/**
 * Checks if a specific developer first name is explicitly mentioned in the Level 1 parent task title.
 * Examples:
 * - "W47 - Solar CRM - 40 hours (Srushti 40, Priya 16)" with "srushti" -> true
 * - "W47 - Working on the tickets - 40 hours (Harman/shadow resource 40)" with "yash" -> false
 * - "W47 - Working on the tickets - 40 hours (Harman/shadow resource 40)" with "harman" -> true
 */
export function isUserMentionedInTitle(parentTitle: string, userFirstName: string): boolean {
  if (!parentTitle || !userFirstName) return false;
  const cleanTitle = parentTitle.toLowerCase();
  const cleanUser = userFirstName.trim().toLowerCase();
  const escapedUser = cleanUser.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`(?:^|[\\s(/,;:-])${escapedUser}(?:[\\s)/,;:-]|$)`, 'i');
  return pattern.test(cleanTitle);
}

/**
 * Resolves allocated weekly hours for a specific developer from the Level 1 parent task title.
 * Examples:
 * - "W46 - Zoho task analyzing automation - 50 hours (srushti 40, priya 16)" -> srushti: 40, priya: 16
 * - "W47 - Solar CRM - 32 hours" -> 32
 * - "W47 - Solar CRM" -> defaults to 40
 */
export function resolveAllocatedHoursFromTitle(parentTitle: string, userFirstName: string): number {
  if (!parentTitle || !userFirstName) return 40;

  const cleanTitle = parentTitle.toLowerCase();
  const cleanUser = userFirstName.trim().toLowerCase();

  // Escape special regex characters in username
  const escapedUser = cleanUser.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  // 1. Check for specific user mention with hours:
  // e.g. "(srushti 40, priya 16)" or "srushti: 40" or "srushti - 40"
  const userPattern = new RegExp(`\\b${escapedUser}[:\\s-]+(\\d+(?:\\.\\d+)?)\\b`, 'i');
  const userMatch = cleanTitle.match(userPattern);
  if (userMatch && userMatch[1]) {
    const val = parseFloat(userMatch[1]);
    if (!Number.isNaN(val) && val > 0) {
      return Math.round(val);
    }
  }

  // 2. Check for general hours: e.g. "40 hours", "32 hrs"
  const generalMatch = cleanTitle.match(/\b(\d+(?:\.\d+)?)\s*(?:hrs?|hours?)\b/i);
  if (generalMatch && generalMatch[1]) {
    const val = parseFloat(generalMatch[1]);
    if (!Number.isNaN(val) && val > 0) {
      // If team total is <= 40, use it. If > 40 (team total like 50 hours), cap individual dev at 40
      return Math.round(val <= 40 ? val : 40);
    }
  }

  // 3. Fallback standard allocation
  return 40;
}

/**
 * Resolves the matching Level 2 subtask bucket under the Level 1 Weekly Main Task:
 * 1. Direct user match: matches "srushti" to "srushti 40" or "Srushti: 14 hours".
 * 2. Shadow match: if user is not directly matched, but a subtask contains "shadow" (e.g. "Harman/shadow resource 40", "shadow 40"),
 *    routes under the shadow bucket!
 * 3. Others match: if no shadow bucket exists, matches "others" bucket (e.g. "others 20" or "others 40").
 */
export function resolveUserSubtaskBucket(
  subtasks: Array<{ id: string; id_string: string; name: string }>,
  userFirstName: string,
  parentTitle?: string
): { id: string; name: string; isFallback: boolean; bucketType?: 'user' | 'shadow' | 'others' } | null {
  if (!subtasks || subtasks.length === 0) return null;

  const cleanUser = userFirstName.trim().toLowerCase();

  // If parent title is provided and user is NOT explicitly named in the parent title,
  // but a shadow bucket exists (e.g. "Harman/shadow resource 40", "shadow 40", "shadow resource"),
  // the developer is acting as a shadow resource on this project!
  // Route them directly to the shadow bucket instead of creating or picking a standalone user container.
  if (parentTitle && !isUserMentionedInTitle(parentTitle, userFirstName)) {
    const shadowSubtask = subtasks.find((sub) => {
      const cleanName = sub.name.trim().toLowerCase();
      return cleanName.includes('shadow');
    });

    if (shadowSubtask) {
      return {
        id: shadowSubtask.id_string || shadowSubtask.id,
        name: shadowSubtask.name,
        isFallback: true,
        bucketType: 'shadow',
      };
    }
  }

  // 1. Direct user match: prefer dedicated bucket (e.g., "harman 40") over composite/shadow (e.g., "Harman/shadow resource 40")
  const dedicatedSubtask = subtasks.find((sub) => {
    const cleanName = sub.name.trim().toLowerCase();
    return (
      !cleanName.includes('shadow') &&
      (cleanName.startsWith(cleanUser + ' ') ||
        cleanName.startsWith(cleanUser + ':') ||
        cleanName === cleanUser)
    );
  });

  const namedSubtask =
    dedicatedSubtask ||
    subtasks.find((sub) => {
      const cleanName = sub.name.trim().toLowerCase();
      return (
        cleanName.startsWith(cleanUser + ' ') ||
        cleanName.startsWith(cleanUser + '/') ||
        cleanName.startsWith(cleanUser + ':') ||
        cleanName === cleanUser
      );
    });

  if (namedSubtask) {
    return {
      id: namedSubtask.id_string || namedSubtask.id,
      name: namedSubtask.name,
      isFallback: false,
      bucketType: 'user',
    };
  }

  // 2. Shadow bucket match: if subtask contains "shadow" (e.g., "Harman/shadow resource 40", "shadow 40", "shadow resource")
  const shadowSubtask = subtasks.find((sub) => {
    const cleanName = sub.name.trim().toLowerCase();
    return cleanName.includes('shadow');
  });

  if (shadowSubtask) {
    return {
      id: shadowSubtask.id_string || shadowSubtask.id,
      name: shadowSubtask.name,
      isFallback: true,
      bucketType: 'shadow',
    };
  }

  // 3. Others bucket match: "others" bucket (e.g., "others 20", "others 40", "Srushti/other 40")
  const othersSubtask = subtasks.find((sub) => {
    const cleanName = sub.name.trim().toLowerCase();
    return cleanName.includes('other');
  });

  if (othersSubtask) {
    return {
      id: othersSubtask.id_string || othersSubtask.id,
      name: othersSubtask.name,
      isFallback: true,
      bucketType: 'others',
    };
  }

  return null;
}

/**
 * Formats YYYY-MM-DD into MM-DD-YYYY for Zoho REST API
 */
export function formatDateForZoho(dateStr: string): string {
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    return `${parts[1]}-${parts[2]}-${parts[0]}`;
  }
  return dateStr;
}

/**
 * Scaffolds the weekly sprint hierarchy under Level 1 Weekly Main Task in Zoho Projects:
 * - Finds or creates Level 2 Placeholder Task ("Week {N} - Placeholder Task")
 * - Parses user names and hours from parent title and finds or creates Level 2 User Subtask Buckets ("{Name} {Hours}")
 * - Does NOT require any user tasks to be submitted!
 */
export async function scaffoldProjectWeeklySprintHierarchy(
  token: string,
  portalId: string,
  projectId: string,
  targetDate: string,
  options?: { dryRun?: boolean; parentTaskIds?: string[] }
): Promise<ProjectHierarchyContext> {
  const dryRun = options?.dryRun ?? false;
  const projectTasks = await fetchZohoProjectTasks(token, portalId, projectId);
  const minExpectedWeek = getCreoleSprintWeekNumber(targetDate);
  let allWeeklyMains = findAllActiveWeeklyTasks(projectTasks, undefined, minExpectedWeek);

  if (options?.parentTaskIds && options.parentTaskIds.length > 0) {
    const allowed = new Set(options.parentTaskIds.map(String));
    allWeeklyMains = allWeeklyMains.filter((t) => allowed.has(String(t.id_string || t.id)));
  }

  if (!allWeeklyMains || allWeeklyMains.length === 0) {
    return { userBuckets: [] };
  }

  const primaryWeeklyMain = allWeeklyMains[0];
  const mainTaskId = String(primaryWeeklyMain.id_string || primaryWeeklyMain.id);
  const adminId = String(
    primaryWeeklyMain.details?.owners?.[0]?.id ||
    primaryWeeklyMain.created_person?.id ||
    primaryWeeklyMain.owner_id ||
    primaryWeeklyMain.created_by ||
    primaryWeeklyMain.person_responsible ||
    process.env.ZOHO_DEFAULT_ADMIN_USER_ID ||
    ''
  );

  let primaryPlaceholderTaskId: string | undefined = undefined;
  const allUserBuckets: Array<{ id: string; id_string: string; name: string }> = [];

  // Scaffolds ALL active weekly parent tasks for the current week in this project
  for (const weeklyMain of allWeeklyMains) {
    const currentMainTaskId = String(weeklyMain.id_string || weeklyMain.id);
    const parentWeekMatch = String(weeklyMain.name || '').match(/\bW(?:eek)?\s*-?\s*(\d+)\b/i);
    const activeWeekNumber = parentWeekMatch ? parseInt(parentWeekMatch[1], 10) : getISOWeekNumber(targetDate);
    const placeholderTaskName = `Week ${activeWeekNumber} - Placeholder Task`;

    // Level 2: Fetch subtasks under this Level 1 Weekly Main Task to find or create Placeholder Task
    const l1Subtasks = await fetchZohoTaskSubtasks(token, portalId, projectId, currentMainTaskId);

    // Safety net: Also cross-reference projectTasks to capture any subtask whose parent is currentMainTaskId
    if (projectTasks && projectTasks.length > 0) {
      const existingIds = new Set(l1Subtasks.map((st) => String(st.id_string || st.id)));
      for (const pt of projectTasks) {
        const parentId = String(pt.parent_id || pt.parent_task_id || pt.parent_task?.id || '');
        const ptId = String(pt.id_string || pt.id || '');
        if (parentId === currentMainTaskId && ptId && !existingIds.has(ptId)) {
          l1Subtasks.push({
            id: ptId,
            id_string: ptId,
            name: String(pt.name || '').trim(),
          });
          existingIds.add(ptId);
        }
      }
    }

    let placeholder = l1Subtasks.find((st: any) => isPlaceholderTaskName(st.name));
    let placeholderTaskId = placeholder ? String(placeholder.id_string || placeholder.id) : undefined;

    if (!placeholderTaskId && !dryRun) {
      // Create Level 2 Placeholder Task directly under Level 1 Main Task (same tier/priority as developer subtask buckets, strictly Unassigned)
      const placeholderRes = await createZohoTask(token, portalId, projectId, {
        name: placeholderTaskName,
        parent_id: currentMainTaskId,
        unassigned: true,
      });
      if (placeholderRes.success && placeholderRes.taskId) {
        placeholderTaskId = placeholderRes.taskId;
        l1Subtasks.push({
          id: placeholderRes.taskId,
          id_string: placeholderRes.taskId,
          name: placeholderTaskName,
        });
      }
    }

    if (currentMainTaskId === mainTaskId) {
      primaryPlaceholderTaskId = placeholderTaskId;
    }

    // Pre-create subtasks for ALL users mentioned in this parent title directly under currentMainTaskId (along with Placeholder)
    const parsedUsers = parseAllUserBucketsFromTitle(String(weeklyMain.name || ''));
    for (const u of parsedUsers) {
      const exists = l1Subtasks.some((st: any) => {
        const clean = st.name.trim().toLowerCase();
        const uName = u.name.trim().toLowerCase();
        return (
          clean.startsWith(uName + ' ') ||
          clean.startsWith(uName + ':') ||
          clean === uName ||
          (uName.includes('shadow') && clean.includes('shadow')) ||
          (uName.includes('other') && clean.includes('other'))
        );
      });

      if (!exists && !dryRun) {
        const userBucketRes = await createZohoTask(token, portalId, projectId, {
          name: `${u.name} ${u.hours}`,
          parent_id: currentMainTaskId, // Direct subtask of Level 1 parent, sibling to placeholder!
          unassigned: true,
        });
        if (userBucketRes.success && userBucketRes.taskId) {
          l1Subtasks.push({
            id: userBucketRes.taskId,
            id_string: userBucketRes.taskId,
            name: `${u.name} ${u.hours}`,
          });
        }
      }
    }

    // User buckets are the developer subtasks directly under currentMainTaskId (excluding placeholder)
    const currentBuckets = l1Subtasks.filter((st: any) => !isPlaceholderTaskName(st.name));
    for (const b of currentBuckets) {
      if (!allUserBuckets.some((existing) => (existing.id_string || existing.id) === (b.id_string || b.id))) {
        allUserBuckets.push(b);
      }
    }
  }

  return {
    mainTaskId,
    mainTaskName: String(primaryWeeklyMain.name || ''),
    adminId,
    placeholderTaskId: primaryPlaceholderTaskId,
    userBuckets: allUserBuckets,
  };
}

export interface PlannedTaskSyncOptions {
  dryRun?: boolean;
  projectIds?: string[];
  parentTaskIds?: string[];
  scaffoldOnly?: boolean;
  purgeStaleQueue?: boolean;
}

/**
 * Purges (deletes) all un-synced / temporary queued tasks from previous dates (task_date < targetDate).
 * Strictly preserves all already-synced tasks (those with real permanent Zoho task IDs and sync_status = 'synced').
 */
export async function purgeStaleQueuedTasks(
  targetDate: string
): Promise<{ deletedCount: number; error?: string }> {
  if (!targetDate) return { deletedCount: 0 };

  try {
    const tableRef = supabaseAdmin.from('zoho_tasks') as any;
    if (typeof tableRef.delete !== 'function') {
      return { deletedCount: 0 };
    }

    const { data, error } = await tableRef
      .delete()
      .lt('task_date', targetDate)
      .or('sync_status.eq.queued,sync_status.eq.failed,zoho_status.eq.Planned,zoho_task_id.is.null,zoho_task_id.eq.,zoho_task_id.like.temp_%')
      .neq('sync_status', 'synced')
      .select('id');

    if (error) {
      if (error.code === '42703' || error.message?.includes('sync_status')) {
        const { data: fallbackData, error: fallbackErr } = await tableRef
          .delete()
          .lt('task_date', targetDate)
          .or('zoho_status.eq.Planned,zoho_task_id.is.null,zoho_task_id.eq.,zoho_task_id.like.temp_%')
          .select('id');

        if (fallbackErr) {
          console.error('[planned-task-sync] Error in fallback purgeStaleQueuedTasks:', fallbackErr);
          return { deletedCount: 0, error: fallbackErr.message };
        }
        const count = fallbackData?.length || 0;
        if (count > 0) {
          console.log(`[planned-task-sync] Purged ${count} stale queued task(s) from past dates before ${targetDate}`);
        }
        return { deletedCount: count };
      }

      console.error('[planned-task-sync] Error in purgeStaleQueuedTasks:', error);
      return { deletedCount: 0, error: error.message };
    }

    const count = data?.length || 0;
    if (count > 0) {
      console.log(`[planned-task-sync] Purged ${count} stale queued task(s) from past dates before ${targetDate}`);
    }
    return { deletedCount: count };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error('[planned-task-sync] Exception in purgeStaleQueuedTasks:', msg);
    return { deletedCount: 0, error: msg };
  }
}

/**
 * Ingests queued planned tasks for a target date into Zoho Projects under Option B:
 * - Automatically scaffolds sprint hierarchy (Placeholder & User subtasks) for all target projects
 *   even if 0 tasks have been queued yet!
 * - Ingests queued tasks into their respective user buckets
 * - Updates the SAME ROW in public.zoho_tasks with zoho_task_id, link, and sync_status = 'synced'
 */
export async function syncQueuedPlannedTasks(
  targetDate: string = '2026-11-17',
  options?: PlannedTaskSyncOptions
): Promise<PlannedTaskSyncResult> {
  const dryRun = options?.dryRun ?? false;
  const result: PlannedTaskSyncResult = {
    totalQueued: 0,
    syncedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    scaffoldedProjectsCount: 0,
    details: [],
  };

  // 0. Automatically purge stale un-synced queued tasks from past dates before targetDate
  if (!dryRun && !options?.scaffoldOnly) {
    const purgeRes = await purgeStaleQueuedTasks(targetDate);
    result.purgedCount = purgeRes.deletedCount;
  }

  // 1. Fetch queued planned tasks for the target date
  let queuedTasks: any[] | null = null;
  const { data: primaryData, error: dbErr } = await supabaseAdmin
    .from('zoho_tasks')
    .select('id, user_id, zoho_project_id, project_name, task_name, task_description, planned_hours, planned_minutes, task_date, sync_status, zoho_task_id')
    .eq('task_date', targetDate);

  if (!dbErr && primaryData) {
    // Include tasks that are un-synced (zoho_task_id is missing or temp_, or sync_status is queued)
    queuedTasks = primaryData.filter((t: any) =>
      !t.zoho_task_id ||
      String(t.zoho_task_id).startsWith('temp_') ||
      t.sync_status === 'queued'
    );
  } else if (dbErr) {
    if (dbErr.code === '42703' || dbErr.message?.includes('sync_status')) {
      console.warn('[planned-task-sync] sync_status column not yet migrated, falling back to zoho_status = Planned');
      const { data: fallbackData, error: fallbackErr } = await supabaseAdmin
        .from('zoho_tasks')
        .select('id, user_id, zoho_project_id, project_name, task_name, task_description, planned_hours, planned_minutes, task_date, zoho_task_id')
        .eq('task_date', targetDate)
        .eq('zoho_status', 'Planned');

      if (fallbackErr) {
        console.error('[planned-task-sync] Fallback DB fetch error:', fallbackErr);
        return result;
      }
      // Filter out tasks that have already been synced with real Zoho task IDs
      queuedTasks = (fallbackData || []).filter((t: any) =>
        !t.zoho_task_id || t.zoho_task_id.startsWith('temp_')
      );
    } else {
      console.error('[planned-task-sync] DB fetch error:', dbErr);
      return result;
    }
  } else {
    queuedTasks = [];
  }

  result.totalQueued = queuedTasks?.length || 0;

  // 2. Acquire Zoho API access token
  const portalId = process.env.ZOHO_PORTAL_ID || 'creolestudios';
  const token = await getZohoAccessToken();

  if (!token && !dryRun) {
    console.warn('[planned-task-sync] No Zoho token available. Skipping Zoho task creation.');
    return result;
  }

  // 3. Collect target projects for sprint hierarchy scaffolding
  const projectHierarchyCache: Record<string, ProjectHierarchyContext> = {};
  const targetProjectIds = new Set<string>(options?.projectIds || []);

  if (queuedTasks && queuedTasks.length > 0) {
    for (const t of queuedTasks) {
      if (t.zoho_project_id) {
        targetProjectIds.add(t.zoho_project_id);
      }
    }
  }

  // If no project IDs provided and not dryRun, discover active projects from Zoho Projects portal and recent DB records
  if (targetProjectIds.size === 0 && token && !dryRun) {
    try {
      const portalProjects = await fetchZohoPortalProjects(token, portalId, 'active');
      for (const p of portalProjects) {
        const pId = String((p as any).id_string || (p as any).id || '');
        if (pId) {
          targetProjectIds.add(pId);
        }
      }
    } catch (err) {
      console.warn('[planned-task-sync] Failed to fetch portal projects for scaffolding:', err);
    }

    try {
      const { data: recentTasks } = await supabaseAdmin
        .from('zoho_tasks')
        .select('zoho_project_id')
        .not('zoho_project_id', 'is', null)
        .limit(20);
      if (recentTasks) {
        for (const rt of recentTasks) {
          if (rt.zoho_project_id) {
            targetProjectIds.add(rt.zoho_project_id);
          }
        }
      }
    } catch {
      // Ignore
    }
  }

  // 3.1 Proactively scaffold sprint hierarchy for all target projects (Placeholder & User subtasks)
  // Even if 0 tasks were queued by users!
  if (token && targetProjectIds.size > 0) {
    for (const pId of Array.from(targetProjectIds)) {
      try {
        const hierarchy = await scaffoldProjectWeeklySprintHierarchy(
          token,
          portalId,
          pId,
          targetDate,
          { dryRun, parentTaskIds: options?.parentTaskIds }
        );
        projectHierarchyCache[pId] = hierarchy;
        if (hierarchy.mainTaskId) {
          result.scaffoldedProjectsCount = (result.scaffoldedProjectsCount || 0) + 1;
        }
      } catch (err) {
        console.error(`[planned-task-sync] Error scaffolding hierarchy for project ${pId}:`, err);
      }
    }
  }

  if (options?.scaffoldOnly) {
    console.log(
      `[planned-task-sync] Scaffold-only requested. Verified/scaffolded hierarchy for ${result.scaffoldedProjectsCount || 0} project(s).`
    );
    return result;
  }

  if (!queuedTasks || queuedTasks.length === 0) {
    console.log(
      `[planned-task-sync] No queued planned tasks found for date ${targetDate}. Verified/scaffolded hierarchy for ${result.scaffoldedProjectsCount || 0} project(s).`
    );
    return result;
  }

  console.log(`[planned-task-sync] Found ${queuedTasks.length} queued task(s) to sync for ${targetDate}`);

  for (const task of queuedTasks) {
    try {
      // 3.2 Fetch user Zoho mapping
      const { data: mapping } = await supabaseAdmin
        .from('zoho_user_mappings')
        .select('zoho_user_id, zoho_user_email')
        .eq('user_id', task.user_id)
        .single();

      let userEmail = mapping?.zoho_user_email || '';
      let zohoUserId = mapping?.zoho_user_id;

      // Auto-fallback: if mapping not yet populated, resolve via Zoho portal users list by email
      if (!zohoUserId && token) {
        try {
          const { data: authUser } = await supabaseAdmin.auth.admin.getUserById(task.user_id);
          const email = authUser?.user?.email;
          if (email) {
            userEmail = email;
            const portalUsers = await fetchZohoPortalUsers(token, portalId);
            const matched = portalUsers.find(
              (u: any) => u.email && u.email.toLowerCase().trim() === email.toLowerCase().trim()
            );
            if (matched) {
              zohoUserId = String((matched as any).id_string || matched.id);
            }
          }
        } catch {
          // Continue with best-effort
        }
      }

      const userFirstName = userEmail ? (userEmail.split('@')[0].split('.')[0] || 'developer') : 'developer';
      const projectId = task.zoho_project_id || 'default_proj';

      if (!projectHierarchyCache[projectId] && token) {
        projectHierarchyCache[projectId] = await scaffoldProjectWeeklySprintHierarchy(
          token,
          portalId,
          projectId,
          targetDate,
          { dryRun }
        );
      }

      const hierarchy = projectHierarchyCache[projectId] || { userBuckets: [] };
      const mainTaskId = hierarchy.mainTaskId;
      const placeholderTaskId = hierarchy.placeholderTaskId;

      // If Level 1 weekly parent task was not found for the target week, do NOT create orphaned tasks
      // or attach to older weeks as fallback. Keep tasks queued in CKP.
      if (!mainTaskId && !dryRun) {
        console.warn(`[planned-task-sync] No active weekly parent task found in project ${projectId}. Keeping task queued without fallback.`);
        result.skippedCount++;
        result.details.push({
          taskId: task.id,
          taskName: task.task_name,
          userName: userFirstName,
          status: 'skipped',
          error: `Active weekly parent task not found in project ${projectId}. Kept queued without fallback.`,
        });
        continue;
      }

      // Find or create User Subtask directly under Level 1 Main Task (along with Placeholder)
      let bucket = resolveUserSubtaskBucket(hierarchy.userBuckets, userFirstName, hierarchy.mainTaskName);

      if (!bucket && mainTaskId && !dryRun) {
        const isUserInParentTitle = isUserMentionedInTitle(hierarchy.mainTaskName || '', userFirstName);
        const hasShadowInParentTitle = (hierarchy.mainTaskName || '').toLowerCase().includes('shadow');
        const hasOthersInParentTitle = (hierarchy.mainTaskName || '').toLowerCase().includes('other');

        let targetBucketName = '';
        let targetBucketType: 'user' | 'shadow' | 'others' | null = null;

        if (isUserInParentTitle) {
          // Developer explicitly named in parent title
          const capitalUser = userFirstName.charAt(0).toUpperCase() + userFirstName.slice(1);
          const allocatedHours = resolveAllocatedHoursFromTitle(
            hierarchy.mainTaskName || '',
            userFirstName
          );
          targetBucketName = `${capitalUser} ${allocatedHours}`;
          targetBucketType = 'user';
        } else if (hasShadowInParentTitle) {
          // Developer NOT named in parent title, but parent title has shadow (e.g. "Harman/shadow resource 40")
          // Subtask container is strictly named "Shadow {hours}" (e.g. "Shadow 40")
          const allocatedHours = resolveAllocatedHoursFromTitle(hierarchy.mainTaskName || '', 'shadow');
          targetBucketName = `Shadow ${allocatedHours}`;
          targetBucketType = 'shadow';
        } else if (hasOthersInParentTitle) {
          // Developer NOT named in parent title, but parent title specifies others (e.g. "Others 20")
          const allocatedHours = resolveAllocatedHoursFromTitle(hierarchy.mainTaskName || '', 'others');
          targetBucketName = `Others ${allocatedHours}`;
          targetBucketType = 'others';
        }

        if (targetBucketName && targetBucketType) {
          // Create User Subtask directly under Level 1 Main Task (along with Placeholder)
          // Note: person_responsible is strictly omitted so it remains UNASSIGNED
          const bucketRes = await createZohoTask(token!, portalId, projectId, {
            name: targetBucketName,
            parent_id: mainTaskId,
            unassigned: true,
          });

          if (bucketRes.success && bucketRes.taskId) {
            bucket = {
              id: bucketRes.taskId,
              name: targetBucketName,
              isFallback: targetBucketType !== 'user',
              bucketType: targetBucketType,
            };
            hierarchy.userBuckets.push({
              id: bucketRes.taskId,
              id_string: bucketRes.taskId,
              name: targetBucketName,
            });
          }
        }
      }

      // If no subtask container (User, Shadow, or Others) exists or could be created,
      // do NOT create orphaned tasks directly under Level 1 Main Task. Keep task queued in CKP.
      if (!bucket && !dryRun) {
        console.warn(`[planned-task-sync] No matching subtask container (User, Shadow, or Others) found in project ${projectId}. Keeping task queued without fallback.`);
        result.skippedCount++;
        result.details.push({
          taskId: task.id,
          taskName: task.task_name,
          userName: userFirstName,
          status: 'skipped',
          error: `No matching subtask container (User, Shadow, or Others) found in project ${projectId}. Kept queued without fallback.`,
        });
        continue;
      }

      // Determine parent for the Work Task: directly under user bucket!
      const workTaskParentId = bucket?.id || hierarchy.mainTaskId;

      if (dryRun) {
        result.syncedCount++;
        result.details.push({
          taskId: task.id,
          taskName: task.task_name,
          userName: userFirstName,
          zohoTaskId: `mock_zoho_${Date.now()}`,
          status: 'synced',
        });
        continue;
      }

      // 3.3 Create Level 4 Work Task in Zoho Projects under the Level 3 User Subtask
      // Note: start_date and end_date are intentionally omitted so they remain unset ("-") in Zoho Projects
      const totalMinutes =
        task.planned_minutes && Number.isFinite(task.planned_minutes) && task.planned_minutes > 0
          ? Number(task.planned_minutes)
          : parsePlannedHoursToMinutes(task.planned_hours) || Math.round((Number(task.planned_hours) || 4) * 60);
      const formattedClock = formatMinutesToClock(totalMinutes);
      const formattedHHMM = formatMinutesToHHMM(totalMinutes);
      const hoursNum = totalMinutes / 60;
      const durationLabel =
        totalMinutes % 60 === 0 || (totalMinutes % 60) === 30
          ? `${hoursNum.toFixed(1)} hrs`
          : `${formattedClock} hrs`;
      const taskNameWithHours = `${task.task_name} [${durationLabel}]`;

      const ownerWorkPayload = zohoUserId
        ? JSON.stringify([{ user_id: String(zohoUserId), working_hours: formattedClock }])
        : undefined;

      const createRes = await createZohoTask(token!, portalId, projectId, {
        name: taskNameWithHours,
        description: task.task_description || undefined,
        person_responsible: zohoUserId || undefined,
        duration: formattedHHMM,
        duration_type: 'hrs',
        work: formattedHHMM,
        work_type: 'work_hours',
        owner_work: ownerWorkPayload,
        parent_id: workTaskParentId,
      });

      if (createRes.success && createRes.taskId) {
        // 3.4 Update the SAME ROW in public.zoho_tasks (Option B: Single Table)
        // Note: planned_minutes is generated from planned_hours in Postgres and must NOT be in update payload
        const updatePayload: Record<string, any> = {
          zoho_task_id: createRes.taskId,
          zoho_link: createRes.link,
          zoho_status: 'Open',
        };
        const { error: updErr } = await supabaseAdmin
          .from('zoho_tasks')
          .update({
            ...updatePayload,
            planned_bucket_subtask_id: bucket?.id,
            planned_placeholder_task_id: placeholderTaskId,
            sync_status: 'synced',
          })
          .eq('id', task.id);

        if (
          updErr &&
          (updErr.code === '42703' ||
            updErr.message?.includes('sync_status') ||
            updErr.message?.includes('planned_placeholder_task_id'))
        ) {
          // Fallback update without new schema columns if migration not yet applied
          await supabaseAdmin
            .from('zoho_tasks')
            .update(updatePayload)
            .eq('id', task.id);
        }

        result.syncedCount++;
        result.details.push({
          taskId: task.id,
          taskName: task.task_name,
          userName: userFirstName,
          zohoTaskId: createRes.taskId,
          status: 'synced',
        });
      } else {
        // Mark failed
        const { error: failErr } = await supabaseAdmin
          .from('zoho_tasks')
          .update({
            sync_status: 'failed',
          })
          .eq('id', task.id);

        if (failErr && (failErr.code === '42703' || failErr.message?.includes('sync_status'))) {
          // No-op if column doesn't exist
        }

        result.failedCount++;
        result.details.push({
          taskId: task.id,
          taskName: task.task_name,
          userName: userFirstName,
          status: 'failed',
          error: createRes.error || 'Zoho task creation failed',
        });
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[planned-task-sync] Error syncing task ${task.id}:`, message);
      result.failedCount++;
      result.details.push({
        taskId: task.id,
        taskName: task.task_name,
        userName: 'unknown',
        status: 'failed',
        error: message,
      });
    }
  }

  // 4. Dispatch Morning 8:45 AM Planned Tasks Summary Email to Admins
  // Scenario A: Only dispatch ingestion email if at least one task was successfully synced/ingested into Zoho Projects.
  // If parent task is missing in Zoho (or all tasks were skipped/queued), suppress email until admin creates parent task and syncs.
  if (result.syncedCount > 0) {
    try {
      const adminEmailRes = await dispatchPlannedTasksAdminEmail(targetDate, { dryRun });
      result.adminEmailSent = adminEmailRes.success;
      result.adminEmailRecipients = adminEmailRes.recipientCount;
    } catch (emailErr) {
      console.warn('[planned-task-sync] Admin email dispatch warning:', emailErr);
    }
  } else {
    console.log(
      `[planned-task-sync] 0 tasks were synced to Zoho Projects (skipped/queued: ${result.skippedCount}). Suppressing admin email until tasks are ingested.`
    );
  }

  return result;
}

/**
 * Compiles and dispatches the Morning 8:45 AM Planned Tasks Summary Email to Administrators.
 * Displays strictly 2 columns: User Name and Task Count (includes active users with 0 tasks).
 */
export async function dispatchPlannedTasksAdminEmail(
  targetDate: string,
  options?: { dryRun?: boolean }
): Promise<{ success: boolean; recipientCount: number; error?: string }> {
  try {
    // 1. Fetch admin digest recipients
    const { getDigestRecipientEmails } = await import('./digest-recipients-store');
    const adminEmails = await getDigestRecipientEmails();
    if (!adminEmails || adminEmails.length === 0) {
      console.log('[planned-task-sync] No admin digest recipients found. Skipping email.');
      return { success: false, recipientCount: 0, error: 'No admin recipients configured' };
    }

    // 2. Fetch all active non-admin developers
    const { data: profiles } = await supabaseAdmin
      .from('user_profiles')
      .select('user_id, name, email, role');

    const nonAdminProfiles = (profiles || []).filter(
      (p: any) => p && p.role !== 'admin' && (p.name || p.email)
    );

    let activeUsers: Array<{ userId: string; name: string }> = [];

    if (nonAdminProfiles.length > 0) {
      activeUsers = nonAdminProfiles.map((p: any) => ({
        userId: String(p.user_id || p.email),
        name: String(p.name || p.email?.split('@')[0] || 'Developer'),
      }));
    } else {
      const { data: mappings } = await supabaseAdmin
        .from('zoho_user_mappings')
        .select('user_id, zoho_user_email, first_name');
      if (mappings && mappings.length > 0) {
        activeUsers = mappings.map((m: any) => ({
          userId: String(m.user_id),
          name: String(m.first_name || m.zoho_user_email?.split('@')[0] || 'Developer'),
        }));
      }
    }

    // 3. Query all planned tasks for this targetDate
    let tasksForDate: any[] = [];
    const { data: plannedData, error: plannedErr } = await supabaseAdmin
      .from('zoho_planned_tasks')
      .select('id, user_id, task_name')
      .eq('task_date', targetDate);

    if (!plannedErr && Array.isArray(plannedData)) {
      tasksForDate = plannedData;
    } else {
      const { data: fallbackTasks } = await supabaseAdmin
        .from('zoho_tasks')
        .select('id, user_id, task_name')
        .eq('task_date', targetDate);
      tasksForDate = fallbackTasks || [];
    }

    // 4. Map task counts per user (guaranteeing 0 if user has no tasks)
    const taskCountMap: Record<string, number> = {};
    for (const t of tasksForDate) {
      const uid = String(t.user_id || '');
      taskCountMap[uid] = (taskCountMap[uid] || 0) + 1;
    }

    // If activeUsers is still empty (e.g. test environment with only tasks), derive from tasks
    if (activeUsers.length === 0 && tasksForDate.length > 0) {
      const uniqueUids = Array.from(new Set(tasksForDate.map(t => String(t.user_id))));
      activeUsers = uniqueUids.map(uid => ({
        userId: uid,
        name: `Developer (${uid.slice(0, 6)})`,
      }));
    }

    const userRows = activeUsers.map(user => {
      const count = taskCountMap[user.userId] || 0;
      return {
        userId: user.userId,
        userName: user.name,
        taskCount: count,
      };
    });

    // Sort: users with tasks first, descending by count, then alphabetically
    userRows.sort((a, b) => {
      if (b.taskCount !== a.taskCount) return b.taskCount - a.taskCount;
      return a.userName.localeCompare(b.userName);
    });

    const totalTasks = tasksForDate.length;
    const totalUsers = userRows.length;
    const zeroCountUsers = userRows.filter(u => u.taskCount === 0).length;

    const payload = {
      date: targetDate,
      totalTasks,
      totalUsers,
      zeroCountUsers,
      users: userRows,
      portalUrl: process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000',
    };

    const { sendPlannedTasksAdminEmail } = await import('../email/service');
    const emailResult = await sendPlannedTasksAdminEmail({
      to: adminEmails,
      payload,
      dryRun: options?.dryRun,
    });

    return emailResult;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.error('[planned-task-sync] Error dispatching planned tasks admin email:', message);
    return { success: false, recipientCount: 0, error: message };
  }
}


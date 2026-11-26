# Zoho Projects Next-Day Task Planning & 3-Tier Hierarchy Workflow Guide

*A complete technical and operational guide for next-day developer task planning (8:30 AM cutoff), morning 8:45 AM cron synchronization, morning 8:30 AM weekday evaluation, Friday 10:00 PM evaluation, and Zoho Projects 3-tier task hierarchy.*

---

## 📌 1. Executive Summary

This document specifies the end-to-end architecture and workflow for the **Next-Day Task Planning & Ingestion Engine** within the Creole Knowledge Portal (CKP). It bridges developer task planning on the CKP User Dashboard with **Zoho Projects** and the existing daily evaluation engine through scheduled cron jobs and a structured 3-tier task hierarchy.

### Core Objectives:
1. **Next-Day Task Planning**: Developers submit their planned tasks for the next working day via the CKP User Dashboard with a strict **8:30 AM cutoff**.
2. **Daily Morning 8:45 AM Task Addition Cron**: Discovers or creates Weekly Main Tasks and user budget subtasks, sets up checklist tasks, and creates today's planned tasks in Zoho Projects.
3. **Daily Morning 8:30 AM Evaluation Cron**: Evaluates previous workday's completed tasks, timelogs, comments, and sends daily reports.
4. **Friday Night 10:00 PM Evaluation Cron**: Explicitly evaluates Friday's work on Friday night and sends weekly wrap-up digest before the weekend.
5. **Accurate User & Project Attribution**: Ensures every task is placed under the correct Level 2 container (`parent_id`) and assigned to the correct user account (`person_responsible`).

---

## 🏗️ 2. End-to-End System Architecture

```mermaid
flowchart TD
    subgraph "CKP User Dashboard (/dashboard)"
        UI["Developer Task Planner Widget<br/>- Project Selector<br/>- Task Title & Description<br/>- Estimated Hours (hr)<br/>- Target Date (Next Working Day)"]
        LOCK["8:30 AM Cutoff Gatekeeper<br/>(Locks inputs at 08:30 IST)"]
        UI --> LOCK
    end

    subgraph "Supabase PostgreSQL Database"
        DB_PLAN["public.zoho_planned_tasks<br/>(Status: draft | queued | synced | failed)"]
        DB_MAP["public.zoho_user_mappings<br/>(CKP user_id <-> zoho_user_id)"]
        DB_CONTAINER["public.zoho_weekly_containers<br/>(Cache for W{Week} Task & Subtask IDs)"]
        LOCK -->|Saves Plan| DB_PLAN
    end

    subgraph "Cron Automation Engine"
        CRON_EVAL["Daily 8:30 AM Cron<br/>(/api/cron/zoho-evaluation)<br/>- Evaluates Completed Work<br/>- Sends Daily Evaluation Emails"]
        CRON_ADD["Daily 8:45 AM Cron<br/>(/api/cron/monday-task-dispatch)<br/>- Ingests & Syncs Planned Deliverables"]
    end

    subgraph "Zoho Projects REST API"
        ZP_L1["Level 1: Admin Weekly Main Task<br/>'W47-site development ( priya 10, krunal 10, others 20 )'"]
        ZP_L2["Level 2: User Allocation Subtasks<br/>'priya 10', 'krunal 10', 'others 20'"]
        ZP_L3["Level 3: Actual Work Tasks<br/>- 'Fix bug [3.0 hrs]' (parent_id: priya 10)<br/>- 'Checklist Task' (Assigned to Priya)"]
    end

    DB_PLAN --> CRON_MON
    DB_PLAN --> CRON_DAILY
    DB_MAP --> CRON_MON
    DB_MAP --> CRON_DAILY

    CRON_MON -->|1. Searches 'W{Week}'| ZP_L1
    CRON_MON -->|2. Creates Subtasks & Checklist| ZP_L2
    CRON_MON -->|3. Adds Monday Tasks| ZP_L3
    CRON_MON -->|Caches IDs| DB_CONTAINER

    CRON_DAILY -->|Pushes Tue-Fri Tasks| ZP_L3
    DB_CONTAINER -->|Provides parent_id| CRON_DAILY
```

---

## 🌳 3. The 4-Tier Zoho Task Hierarchy

In Creole Studios' active Zoho Projects, tasks follow a structured 4-tier hierarchy representing project milestones, admin containers, unassigned developer hour budgets, and daily work items.

```mermaid
graph TD
    Main["📁 Level 1: Weekly Main Task (Admin Created)<br/>Name: W47 - Sample tasks added by CKP... (Srushti 14, Priya 6)<br/>Owner: Admin (e.g. Senil Shah)"]

    subgraph "Level 2 (Same Tier): Sibling Containers"
        Placeholder["📦 Week 47 - Placeholder Task<br/>parent_id: Level 1 Main Task<br/>Owner: UNASSIGNED<br/>Status: Backlog"]
        Sub_Srushti["👤 Srushti 40<br/>parent_id: Level 1 Main Task<br/>Owner: UNASSIGNED<br/>Status: Backlog"]
        Sub_Priya["👤 Priya 16<br/>parent_id: Level 1 Main Task<br/>Owner: UNASSIGNED<br/>Status: Backlog"]
        Sub_Others["👥 others 20<br/>parent_id: Level 1 Main Task<br/>Owner: UNASSIGNED<br/>Status: Backlog"]
    end

    subgraph "Level 3: Developer Work Tasks (Portal Ingested)"
        Task_Srushti["📝 Zoho Automatic Task Creation... [8.0 hrs]<br/>parent_id: Srushti 40<br/>Owner: Srushti Amin (Zoho User ID)<br/>Timesheet Trackable"]
        Task_Priya["📝 Priya's Task: Fix profile upload bug [3.0 hrs]<br/>parent_id: Priya 16<br/>Owner: Priya (Zoho User ID)"]
        Task_Others["📝 Aman's Task: Setup test runner [2.5 hrs]<br/>parent_id: others 20<br/>Owner: Aman (Zoho User ID)"]
    end

    Main --> Placeholder
    Main --> Sub_Srushti
    Main --> Sub_Priya
    Main --> Sub_Others

    Sub_Srushti --> Task_Srushti
    Sub_Priya --> Task_Priya
    Sub_Others --> Task_Others

    classDef main fill:#0f766e,stroke:#2dd4bf,stroke-width:2px,color:#fff;
    classDef placeholder fill:#0284c7,stroke:#38bdf8,stroke-width:2px,color:#fff;
    classDef sub fill:#4338ca,stroke:#818cf8,stroke-width:2px,color:#fff;
    classDef task fill:#854d0e,stroke:#facc15,stroke-width:2px,color:#fff;

    class Main main;
    class Placeholder placeholder;
    class Sub_Srushti,Sub_Priya,Sub_Others sub;
    class Task_Srushti,Task_Priya,Task_Others task;
```

### Hierarchy Breakdown:

| Level | Name / Format | Creator | `parent_id` | Assignee (`person_responsible`) | Role / Function |
|---|---|---|---|---|---|
| **Level 1** | `W{WeekNumber}-{Description}` | Admin / PM | `null` | **Admin** (e.g. Senil Shah) | Weekly container representing sprint/milestone. |
| **Level 2 (Sibling)** | `Week {WeekNumber} - Placeholder Task` | CKP Cron / Sync Task | Level 1 Task ID | **UNASSIGNED** (`null`) | Admin placeholder container at same level as developer buckets. Strictly unassigned. |
| **Level 2 (Sibling)** | User bucket (e.g., `Srushti 40`, `Priya 16`, `others 20`) | CKP Cron / Sync Task | Level 1 Task ID | **UNASSIGNED** (`null`) | Hour-budget container grouping developer work, sibling to Placeholder. Parsed from parent title breakdown. Strictly unassigned. |
| **Level 3** | `[Task Title] [X.X hrs]` | CKP Cron / Sync Task | Level 2 User Subtask ID | **Respective Developer** | Actual daily work items with duration, assigned to developer. |

### Active Weekly Parent Task Detection & Zero-Fallback Policy:
The sync engine automatically detects the active sprint weekly parent task directly from Zoho Projects:
1. **Dynamic Highest Week Detection**: Scans all weekly tasks matching `\bW(?:eek)?\s*-?\s*(\d+)\b` for the current calendar year. It finds the highest week number present ($W_{\max}$).
2. **Open Status Verification**:
   * **If $W_{\max}$ is OPEN** (e.g., `W47` is open): ALL open parent tasks matching $W_{\max}$ in the project (e.g. multiple W47 work streams) are scaffolded with their own Level 2 Placeholder task and title-defined subtask containers, guaranteeing zero parent tasks are left incomplete.
   * **If $W_{\max}$ is CLOSED** (e.g., `W46` is closed and `W47` is not created yet): The engine returns `null`.
3. **Strict Zero-Fallback Policy**:
   * If the latest week in the project is closed, the system **never falls back** to older or previous weeks (e.g., it will never attach new tasks into `W46` or an older open `W45`).
   * **Zero Loose-Task Rule**: If no matching subtask container (`User`, `Shadow`, or `Others`) exists or can be parsed from the parent task title, the task is **never attached loose directly under the Level 1 parent task**. It strictly remains in CKP with `sync_status = 'queued'` until the PM/Admin allocates the developer or creates a `Shadow` / `Others` container in Zoho.
   * All un-synced planned tasks safely remain in CKP Supabase with `sync_status = 'queued'`.

---

## 🔑 4. User Entity & Parameter Resolution (How Tasks Link to Correct Users)

To ensure tasks are placed in the right folder and attributed to the right developer, CKP uses **three distinct entities**:

### 1. CKP User Profile & Zoho Mapping (`zoho_user_mappings`)
Every logged-in developer in CKP is linked to their Zoho account:
```
CKP Auth User (juzar@creolestudios.com)
   └── zoho_user_mappings:
         ├── zoho_user_id: "1892000000054321"
         ├── zoho_user_email: "juzar@creolestudios.com"
         └── first_name: "Juzar"
```

### 2. `parent_id` (Folder Placement in Zoho)
The system checks the developer's name against existing Level 2 subtasks under the Weekly Main Task:
* If the user is **Priya** &rarr; Matches Level 2 subtask `Priya 16` &rarr; `parent_id = 1892000000099002`.
* If the user is not in parent title, but `Shadow 40` exists &rarr; Routes to `Shadow 40` container &rarr; `parent_id = 1892000000099003`.
* If no user bucket and no `Shadow` exists, but `Others 20` exists &rarr; Routes to `Others 20` container &rarr; `parent_id = 1892000000099004`.
* If **none** of user bucket, `Shadow`, or `Others` exists &rarr; **Task is NOT added to Zoho and stays in CKP queue** (`sync_status = 'queued'`) to preserve 4-tier sprint structure integrity.

### 3. `person_responsible` (Task Ownership in Zoho)
Even if Aman's task is nested under `others 20`, the Zoho task creation payload sets:
```json
{
  "name": "Setup automated CI runner [2.5 hrs]",
  "parent_id": "1892000000099004",
  "person_responsible": "aman_zoho_user_id",
  "duration": "02:30",
  "duration_type": "hrs",
  "work": "02:30",
  "work_type": "work_hours"
}
```
**Why this matters**:
* Setting `person_responsible` ensures the task appears on Aman's personal timesheet in Zoho, and only Aman receives the native Zoho task assignment email.
* Start and End dates are intentionally omitted so they display as `-` (unrestricted date window) in Zoho Projects and in email notifications.
* It enables CKP to evaluate Aman's individual performance during the 10:00 PM evaluation cron.
* It keeps the project's overall budget organized in Zoho without sending unwanted notification emails to other team members.

### 4. Planned Task Persistence & Refresh Durability
* **Multi-Tier Persistence**: Tasks added via the User Dashboard are saved both to `public.zoho_tasks` via `POST /api/user/zoho/planned-tasks` and locally in browser `localStorage`.
* **Schema Resilience**: Database inserts support backward compatibility for unmigrated database environments by gracefully attempting with `sync_status = 'queued'`, and falling back to base columns upon PostgreSQL schema cache errors (PGRST204).
* **Zero-Flash Hydration**: On browser refresh (F5), tasks are instantly loaded synchronously via `getLocalTasksForDate()`, avoiding zero-task blinks while authentication session cookies settle.
* **Non-Destructive Sync Merge**: The component merges server-confirmed tasks with any pending local tasks (`task_...`), preventing empty server responses from deleting locally queued entries.

---

## ⏰ 5. The Cron Architecture & Schedules

```mermaid
flowchart TD
    subgraph Monday_To_Friday_Daily_Cycle["Monday - Friday Daily Cycle"]
        Cutoff["08:30 AM IST: Submission Cutoff (Planner Locked)"]
        Eval["08:30 AM IST: Daily Evaluation Cron (Evaluates Previous Workday)"]
        Sync["08:45 AM IST: Task Addition Cron (Syncs Today's Tasks to Zoho)"]
        Cutoff --> Eval
        Eval --> Sync
    end

    subgraph Friday_Night_Cycle["Friday Night Explicit Evaluation"]
        FriEval["Friday 10:00 PM IST: Friday Evaluation Cron (Evaluates Friday's Work)"]
        FriReports["Sends Friday Individual & Admin Digest Reports"]
        FriEval --> FriReports
    end
```

### Cron 1: Daily 8:45 AM Task Addition Cron (`/api/cron/monday-task-dispatch`)
* **Schedule**: Monday to Friday at **08:45 AM IST** (`03:15 UTC` &rarr; `15 3 * * 1-5`).
* **Trigger Responsibility**:
  1. **Weekly Container Setup (Monday Morning)**:
     * Discovers Weekly Main Task (`W{WeekNumber}`).
     * **Strict Zero-Fallback Policy**: If the PM has not yet created the target week's parent task in Zoho Projects by 8:45 AM, the cron **skips Zoho creation completely** and leaves all tasks safely queued in CKP (`sync_status = 'queued'`). It **never** attaches tasks to older weeks (e.g. `W46`).
     * Creates `Week {WeekNumber} - Placeholder Task` and developer subtask containers (`srushti 40`, `priya 16`, `others 20`) as equal siblings under the parent task (strictly unassigned).
  2. **Push Today's Tasks to Zoho & Stale Queue Cleanup**:
     * **Automatic Stale Queue Purge**: Before task ingestion, the cron automatically deletes all unsynced/queued tasks from previous dates (`task_date < targetDate`). This ensures past dates' un-synced entries do not accumulate or linger indefinitely. Already-synced tasks (`sync_status = 'synced'` with permanent Zoho IDs) are strictly preserved and never deleted.
     * Queries queued planned tasks for the target date.
     * Creates each task under the developer's subtask bucket in Zoho with duration label `[4.0 hrs]`.
     * Updates database record status to `'Open'` with the generated `zoho_task_id` and deep link.
     * Dispatches the **Morning 8:45 AM Admin Summary Digest Email** with developer names and task counts.
  3. **Admin Current-Date Queue & Real-Time Sync**:
     * **Current-Date Focused Queue**: By default, the Admin Queue (`GET /api/admin/zoho/sync-tasks`) strictly filters by the current date (`todayIST`), displaying only today's actionable queued tasks and preventing past date tasks from cluttering the queue. Specific dates can still be inspected via `?date=YYYY-MM-DD`.
     * **Real-Time Dynamic Synchronization**: The Admin Console connects to Supabase Realtime (`zoho_tasks`) and runs active window-focus and 4-5s background polling:
       - **Task Creation**: When a developer adds a task, it appears instantly in the queue.
       - **Task Updates**: When a developer updates task title, description, or hours, changes reflect in real time.
       - **Task Deletions**: When a developer deletes a planned task, it is removed instantly from the Admin Queue and the badge count decrements immediately.
     * **On-Demand Ingestion**: Clicking **"Sync Queued to Zoho"** pushes pending deliverables for the target date to Zoho Projects under the active sprint hierarchy.
  4. **Admin Manual "Sync Task" Trigger**:
     * In Admin Console, if parent task was missing at 8:45 AM, clicking **"Sync Task"** runs this exact sync workflow on demand once the PM adds the parent task in Zoho.

### Cron 2: Weekday 8:30 AM Morning Evaluation Cron (`/api/cron/zoho-evaluation`)
* **Schedule**: Tuesday to Friday at **08:30 AM IST** (`03:00 UTC` &rarr; `0 3 * * 2-5`).
* **Trigger Responsibility**:
  * Evaluates completed tasks, timelogs, comments, and QA review statuses from the previous workday (e.g. Tuesday evaluates Monday).
  * Dispatches daily evaluation emails and Team Performance Digest to developers and managers.
  * **Monday Morning**: Evaluation is intentionally skipped because Friday work was already evaluated on Friday night. Monday morning focuses strictly on Task Addition at 8:45 AM.

### Cron 3: Friday 10:00 PM Night Evaluation Cron (`/api/cron/zoho-evaluation?trigger=friday_10pm`)
* **Schedule**: Every Friday at **10:00 PM IST onwards** (`16:30 UTC` &rarr; `30 16 * * 5`).
* **Trigger Responsibility**:
  * Explicit end-of-week evaluation: evaluates Friday's tasks and timelogs on Friday night.
  * Dispatches Friday evaluation reports and weekly wrap-up digest before the weekend.

---

## 💻 6. Database Schema (Supabase)

To support next-day task planning, queuing, and hierarchical caching, the following tables are integrated:

```sql
-- 1. Table: zoho_planned_tasks
-- Stores developer-submitted next-day tasks before they are pushed to Zoho
CREATE TABLE IF NOT EXISTS public.zoho_planned_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
    zoho_project_id TEXT NOT NULL,
    project_name TEXT NOT NULL,
    target_date DATE NOT NULL,
    task_name TEXT NOT NULL,
    task_description TEXT,
    planned_hours NUMERIC(4, 2) NOT NULL DEFAULT 1.00,
    status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('draft', 'queued', 'synced', 'failed')),
    zoho_task_id TEXT,
    zoho_parent_subtask_id TEXT,
    sync_error TEXT,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    synced_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_zoho_planned_tasks_target 
ON public.zoho_planned_tasks(target_date, status);

-- 2. Table: zoho_weekly_containers
-- Caches the weekly Level 1 Main Task ID and Level 2 User Subtask IDs per project
CREATE TABLE IF NOT EXISTS public.zoho_weekly_containers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    week_number INT NOT NULL,
    year INT NOT NULL,
    zoho_project_id TEXT NOT NULL,
    admin_parent_task_id TEXT NOT NULL,
    admin_parent_task_name TEXT NOT NULL,
    user_subtask_mappings JSONB NOT NULL DEFAULT '{}'::jsonb, 
    -- e.g. { "priya": { "subtask_id": "1892000000099002", "checklist_id": "..." }, "others": { ... } }
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    UNIQUE(week_number, year, zoho_project_id)
);
```

---

## 🖥️ 7. CKP User Dashboard Interface (UI/UX)

### User Flow on `/dashboard/zoho-evaluation`:
1. **Next-Day Planner Card**:
   * Shows a clean card titled **"Plan Next Day's Task"**.
   * Description indicates: *"Tasks submitted here are automatically queued and created in Zoho Projects by 8:30AM."*
2. **Form Structure (4-Row Layout)**:
   * **Row 1 — Projects & Hours**:
     * **Projects**: Dropdown of active Zoho projects with live search filter inside dropdown menu (search icon removed from trigger button).
     * **Hours**: Planned duration in `00:00` format (up to 4 hours max) with side stepper up/down buttons (+1h / -1h).
   * **Row 2 — Task Title**:
     * Specific title input with placeholder *"Describe your task title in 6-8 words"*.
   * **Row 3 — Task Description**:
     * Detailed technical scope and acceptance criteria (40 words min).
     * Live word counter displaying `0/40 words minimum` updating dynamically to `{count}/40 words minimum`.
     * Smart bullet point insertion (`• `) with automatic continuation on Enter key.
   * **Row 4 — Submission & Mandatory Legend**:
     * Right-aligned **Add Task** button (or **Update Task** in edit mode).
     * Directly below the button, above the divider line: `* Fields marked with an asterisk are mandatory`.
3. **Cutoff Behavior**:
   * Before 8:30 AM: Users can add, edit, or delete items for the target workday.
   * At 8:30 AM: Form locks automatically; shows badge: `"8:30 AM Cutoff Passed — Submissions Locked"`.
   * At 8:45 AM: Morning Task Addition cron synchronizes all queued tasks into Zoho Projects.

---

## ⚙️ 8. Matching Algorithm & Code Logic

Here is the exact algorithmic logic used by the backend service to match users to their subtask bucket:

```typescript
export interface SubtaskBucket {
  id_string: string;
  name: string;
}

/**
 * Resolves the correct parent_id for a developer under the Weekly Main Task
 */
export function resolveTargetSubtaskId(
  userFirstName: string,
  subtasks: SubtaskBucket[]
): string {
  const cleanUser = userFirstName.trim().toLowerCase();

  // 1. Direct user match: subtask starts with user's first name (e.g., "priya 10")
  const namedSubtask = subtasks.find(sub => {
    const cleanName = sub.name.trim().toLowerCase();
    return cleanName.startsWith(cleanUser + ' ') || cleanName === cleanUser;
  });

  if (namedSubtask) {
    return namedSubtask.id_string;
  }

  // 2. Fallback match: "others" bucket (e.g., "others 20")
  const othersSubtask = subtasks.find(sub =>
    sub.name.trim().toLowerCase().startsWith('others')
  );

  if (othersSubtask) {
    return othersSubtask.id_string;
  }

  // 3. Fallback to first available subtask if neither exists
  if (subtasks.length > 0) {
    return subtasks[0].id_string;
  }

  throw new Error(`No subtask or 'others' bucket found for user: ${userFirstName}`);
}
```

---

## 🛡️ 9. Edge Cases & Safeguards

| Scenario | Risk | System Safeguard |
|---|---|---|
| **Admin has not created `W{Week}` task by Monday 9:00 AM** | Cron cannot find parent task | Cron sends an alert notification/email to the project manager and schedules an automatic retry every 30 minutes up to 11:30 AM. |
| **Developer submits tasks for multiple projects** | Tasks routed to wrong project | The planner form requires explicit project selection per task item; the cron groups tasks by `zoho_project_id` and queries the corresponding project container. |
| **Developer name not listed in Level 2** | Task orphaned without bucket | Automatic fallback logic routes the task under the `others [hrs]` subtask while keeping `person_responsible` assigned to that specific developer. |
| **Checklist status changed by non-assignee** | Unauthorized status progression | Level 3A checklist tasks are explicitly assigned to the developer's Zoho User ID, preventing unauthorized updates in Zoho Projects. |
| **User tries to submit after 8:30 AM** | Inconsistent cron dispatch | Frontend UI disables submission, and backend API enforces server-side time validation against 8:30 AM IST. |

---

## 📋 10. Summary Table of Operations

| Operation | Time / Frequency | Actor / Service | Outcome |
|---|---|---|---|
| **Create Weekly Main Task** | Before Monday 8:30 AM | Admin (Zoho UI) | Task named `W{Week}-...` created in Zoho. |
| **Add Daily Planned Tasks** | Daily until 8:30 AM | Developer (CKP UI) | Tasks stored as `'queued'` in Supabase. |
| **Daily Evaluation & Digest** | Mon-Fri 08:30 AM IST | Evaluation Cron | Evaluates completed work, sends daily evaluation & digest emails. |
| **Daily Ingestion & Task Addition** | Mon-Fri 08:45 AM IST | Task Dispatch Cron | Syncs queued tasks into Zoho Projects under developer containers. |

---

## 🔄 11. User Project Allocation & Live Refresh Mechanism

### Strict Zoho Authority
To maintain data integrity and prevent orphaned tasks:
1. **No Manual Project Creation**: Developers cannot manually enter or invent arbitrary project names in the portal. All selectable projects originate 100% authentically from Zoho Projects.
2. **User-Specific Project Ingestion**: When the planner loads, `/api/user/zoho/projects` retrieves only projects actively allocated to that developer's mapped Zoho User ID or email.
3. **Instant Live Refresh**:
   * Assigned projects are normally cached for 30 minutes in memory for high-speed planner rendering.
   * If a Project Manager assigns a developer to a new project in Zoho Projects during the day, the developer clicks the **Refresh** button (`↻`) beside the Target Project dropdown.
   * This immediately triggers `/api/user/zoho/projects?refresh=true`, which bypasses the cache, queries Zoho Projects REST API live, and instantly populates the newly allocated project into the dropdown.

---

## 📋 12. Admin Task Queue & Sync Pipeline Verification

### Queue-Only Admin Review Modal
The Admin Review Modal (`ZohoPlannedTasksModal`) strictly presents the **Queue List** of tasks waiting to be synchronized into Zoho Projects:
* Synced tasks are omitted from the modal view to keep the administrative queue focused on actionable, pending items.
* Developers' planned tasks for today (25th) and upcoming workdays (26th) are grouped chronologically.
* Real-time Supabase subscriptions keep the modal in sync whenever a developer adds, edits, or deletes an item before the 8:30 AM cutoff.

### Zoho Task Creation & Queue Removal Guarantee
When the morning 8:45 AM cron or an admin triggers synchronization:
1. **Zoho Task Payload Construction**:
   * **Title**: Formatted as `${task.task_name} [${durationLabel}]` (e.g., `Implement OAuth Flow [4.0 hrs]`).
   * **Description**: Complete multi-line scope notes and acceptance criteria (`task.task_description`).
   * **Duration & Work Hours**: Passed in `HH:MM` standard (`duration: '04:00'`, `work: '04:00'`, and `owner_work`).
   * **Assignee**: Developer mapped Zoho user ID (`person_responsible: zohoUserId`).
   * **Container**: Level 3 user subtask bucket (`parent_id: workTaskParentId`).
2. **Atomic Database State Update**:
   * The Zoho Projects API is called.
   * Only upon verified success (`createRes.success && createRes.taskId`), the database row in `public.zoho_tasks` is updated:
     - `zoho_task_id = createRes.taskId` (permanent Zoho ID replaces temporary `temp_*` ID)
     - `zoho_link = createRes.link`
     - `zoho_status = 'Open'`
     - `sync_status = 'synced'`
3. **Queue Removal**:
   * Because the modal and queue queries filter strictly for un-synced items (`sync_status = 'queued'` or `zoho_task_id.like.temp_%` or `zoho_status = 'Planned'`), the database update atomically removes the task from the queue list.
   * If task creation fails, the task remains flagged in the queue (`sync_status = 'failed'`) without data loss, ready for retry.

---

## ⏱️ 13. Duration & Clock Hour Representation Architecture

### Problem Context & Root Cause Resolution
Planned durations submitted by developers in the Next-Day Planner are often entered in clock format (e.g. `1 hour 35 minutes` = 95 minutes, or `1 hour 25 minutes` = 85 minutes).
* Previously, dividing minutes by 60 produced decimal fractions like `95 / 60 = 1.5833...` stored as `1.58` and `85 / 60 = 1.4166...` stored as `1.42` in `zoho_tasks.planned_hours` without recording `planned_minutes`.
* When duration formatters designed for Zoho timesheets (`H.MM` format where `.MM` represents literal logged minutes 00–59) parsed `.58` and `.42`, they mistook the decimal fraction for literal minutes (because `58 <= 59` and `42 <= 59`), resulting in distorted representations `01:58` and `01:42` in Zoho Projects and UI dashboards.

### Unified Fix & End-to-End Consistency
1. **Database Schema & Storage (`planned_minutes` Generated Column)**:
   * In Supabase PostgreSQL, `planned_minutes INT GENERATED ALWAYS AS (ROUND(planned_hours * 60)) STORED` and `actual_minutes INT GENERATED ALWAYS AS (ROUND(actual_hours * 60)) STORED` are generated columns.
   * `app/api/user/zoho/planned-tasks/route.ts` records `planned_hours: Number((parsedMinutes / 60).toFixed(2))` (e.g. `1.58`, `1.42`), which Postgres automatically evaluates into `planned_minutes: 95` and `planned_minutes: 85`.
   * Generated columns must NEVER be provided in `INSERT`, `UPDATE`, or `UPSERT` payloads (which causes PostgreSQL error `428C9`).
   * `SELECT` queries across all routes (`GET /api/user/zoho/planned-tasks`, `/api/admin/zoho/sync-tasks`) retrieve `planned_minutes`.
2. **Admin Queue Filter Strategy (`GET /api/admin/zoho/sync-tasks`)**:
   * Queue queries without a specific date parameter use `task_date >= todayIST` to include today's tasks and upcoming / tomorrow's planned tasks while excluding and purging past dates.
   * `ZohoPlannedTasksModal` groups queued tasks by target date with separate headings (`Today` and `Tomorrow / Upcoming`).
3. **Optimistic Local Storage Auto-Recovery (`ZohoNextDayPlanner`)**:
   * If a network or server issue occurs during task creation, optimistic tasks with temporary IDs (`task_...`) preserved in `localStorage` are automatically re-persisted to `/api/user/zoho/planned-tasks` upon subsequent mount.
4. **Zoho Task Creation & Ingestion (`lib/zoho/planned-task-sync.ts`)**:
   * Computes `totalMinutes = task.planned_minutes || parsePlannedHoursToMinutes(task.planned_hours) || Math.round(Number(task.planned_hours) * 60)`.
   * Passes exact `01:35` and `01:25` into Zoho task creation fields: `duration: '01:35'`, `work: '01:35'`, and `owner_work: [{ working_hours: '1:35' }]`.
   * Appends title duration label: `${task.task_name} [1:35 hrs]`.
5. **User & Admin Evaluation APIs**:
   * `app/api/user/zoho/my-evaluations/route.ts` and `app/api/admin/zoho/users/route.ts` prioritize `planned_minutes` first; if null, computes `Math.round(planned_hours * 60)`.
   * Eliminates timesheet-dot collision on planned hours and returns both `plannedMinutes` and `actualMinutes`.
6. **Evaluation Emails (`lib/email/templates/daily-evaluation-email.ts`)**:
   * Uses `formatPlannedHoursToClock(task.plannedHours, task.plannedMinutes)` and `formatLoggedHoursToClock(task.actualHours, task.actualMinutes)` across HTML cards and plain text reports.
7. **UI Modals**:
   * `ZohoPlannedTasksModal`, `ZohoNextDayPlanner`, `ZohoReportModal`, and `ZohoTaskModal` display durations formatted directly from exact minutes using `formatMinutesToClock(...)`.

---

## 🔄 14. Daily Morning Task Addition & Queue Lifecycle Architecture

```
[Day N-1 (e.g. 25 Nov)]
  Developers submit planned tasks for Day N (26 Nov) via Next-Day Planner
  ⬇️
[Day N 08:45 AM Morning Cron (/api/cron/monday-task-dispatch)]
  1. Purge Phase: Deletes all stale, un-synced queued tasks with task_date < 26 Nov (e.g. 14, 24, 25 Nov)
  2. Sync Phase: Attempts to sync all 26 Nov tasks into Zoho Projects sprint hierarchy
  3. Status Split:
     * Successfully added -> Assigned real Zoho ID, sync_status = 'synced' (leaves queue)
     * Not added / failed -> sync_status = 'queued' (remains in queue)
  ⬇️
[Day N 09:00 AM Onwards: Portal Opens & Developers Plan for Day N+1 (27 Nov)]
  * Developers add planned deliverables for 27 Nov
  * Tasks saved in zoho_tasks with task_date = '2026-11-27', sync_status = 'queued'
  * Admin Review Modal shows:
    - TARGET DATE: 2026-11-26 [Today] -> Un-added tasks from morning sync (ready to retry)
    - TARGET DATE: 2026-11-27 [Tomorrow / Upcoming] -> Newly planned tasks with date
  ⬇️
[Day N+1 08:45 AM Morning Cron]
  1. Purge Phase: Deletes all stale, un-synced queued tasks with task_date < 27 Nov (including un-added 26 Nov tasks)
  2. Sync Phase: Attempts to sync all 27 Nov tasks into Zoho Projects
  3. Only Day N+1 (27 Nov) un-added tasks remain in queue
```

### Key Lifecycle Rules:
1. **Morning Cron Stale Purge**: `purgeStaleQueuedTasks(todayIST)` executes prior to task sync on every weekday morning. It strictly purges un-synced records (`task_date < todayIST` AND `sync_status != 'synced'`).
2. **Current-Day Un-added Retention**: Any task scheduled for today that encounters an API error or missing parent task remains queued during the day for administrative inspection and manual retry (`Sync Today's`).
3. **Multi-Date Queue Visibility**: The Admin Review Modal queries `task_date >= todayIST`, allowing administrators to concurrently monitor today's pending deliverables and tomorrow's upcoming submissions grouped by date.
4. **Next-Day Automatic Transition**: When the next morning cron executes, all past un-synced tasks from prior days are cleanly wiped, and the new day's planned deliverables take over the active sync queue.




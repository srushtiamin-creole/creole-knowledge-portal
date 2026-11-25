# Zoho Task Planning & Creation — Developer User Guide

A comprehensive, step-by-step operational guide for developers on how to plan, add, edit, and track next-day planned tasks in the Creole Knowledge Portal for automated creation in Zoho Projects, along with all input constraints and evaluation rules.

---

## 🧭 1. Navigation & Tab Layout

In the Creole Knowledge Portal, all Zoho planning and performance tracking is consolidated under the **Zoho** section:

1. **Main Navigation**: Click **Zoho** in the left sidebar.
2. **Dedicated View Tabs**: At the top right of the Zoho header, switch seamlessly between two dedicated tabs:
   * **`Add Tomorrow Task`** *(Default / Planner View)*: Direct access to the next-day task planning form, live cutoff status, and queued tasks. **No scrolling required.**
   * **`See Evaluation`** *(Audit & Review View)*: Comprehensive view of your Till-Date performance summary, date-range filters, daily task audit cards, and weekly evaluation reports.


---

## 🚀 2. How to Add a Planned Task

Follow these steps during your workday before the daily cutoff:

1. **Navigate to Zoho**: Click **Zoho** in the sidebar.
2. **Open the Planner Tab**: Ensure the **Add Tomorrow's Task** tab is active (indicated by the teal `CalendarPlus` icon).
3. **Check the Planner**:
   * The top banner shows the title **"Plan Next Day's Task"**.
   * Note description: *"Tasks submitted here are automatically queued and created in Zoho Projects by 8:30AM."*
4. **Row 1 — Projects & Hours**:
   * **Projects**: Select your assigned project from the dropdown. Clean trigger button with searchable list inside the dropdown menu.
   * **Hours**: Enter planned duration in `00:00` format (up to max 4 hours). Use the side up/down stepper icons to easily add or decrease by 1 hour (+1h / -1h, capped at 4h).
5. **Row 2 — Task Title**:
   * Enter a specific title with placeholder *"Describe your task title in 6-8 words"*.
6. **Row 3 — Task Description**:
   * Detail acceptance criteria and technical scope (minimum 40 words required).
   * **Live Word Counter**: Displays `0/40 words minimum` initially and dynamically updates the word count as you type (turning emerald when $\ge$ 40 words).
   * **Smart Bullets**: Click the `Bullet List (•)` button. Pressing `Enter` automatically continues with a new bullet point `• `.
7. **Row 4 — Add Task & Mandatory Legend**:
   * Click the **Add Task** button on the right (or **Update Task** when editing).
   * Directly below the button (above the section divider line), note the clear indicator: `* Fields marked with an asterisk are mandatory`.
   * Once saved, your task appears in the read-only planned task list below.

---

## ⚠️ 3. Validation Constraints & Business Rules

The portal enforces automated validation on every planned task. Tasks cannot be saved if any rule is violated:

### A. Daily Timing & 8:30 AM Cutoff / 8:45 AM Sync
* **Strict Submission Cutoff**: All tasks must be submitted before **8:30 AM IST**.
* **Automatic Lockout**: At 8:30 AM IST, the form automatically locks with a lock badge. No tasks can be added, updated, or removed after 8:30 AM for the target day.
* **Automated Sync at 8:45 AM**: The backend cron job ingests all queued planned tasks at 8:45 AM IST and synchronizes them directly into Zoho Projects under the 4-tier hierarchy.
* **Multi-Date Admin Queue Visibility**: When developers submit next-day planned tasks (e.g. for the 26th), they appear immediately in the Admin Review Queue below today's tasks (e.g. 25th). Any remaining queued tasks for today (25th) remain visible above tomorrow's tasks.
* **Real-Time Admin Reflection**: When a developer adds, updates (changes title/hours/description), or deletes a planned task before the cutoff, the Admin Queue updates immediately via live database events.
* **Weekend Policy**: Tasks created on Friday or over the weekend target **Monday** and sync to Zoho Projects on Monday morning at 09:00 AM IST.

### B. Target Project Constraints
* **Assigned Projects Only**: The project selector only displays projects where you are an active member in Zoho Projects.
* **No Unassigned / Custom Names**: You cannot type freeform or unassigned project names. If a project is missing, contact your project manager or Zoho administrator to assign you in Zoho Projects.

### C. Task Title Constraints
* **Mandatory**: Cannot be left blank.
* **Length**: Minimum of **8 characters**.
* **Deliverable-Focused**: Must describe concrete deliverables rather than vague status phrases (e.g. titles like *"Bug fix"*, *"Testing"*, *"Meeting"*, or *"Updates"* are blocked).
* **Keywords**: Must contain clear technical domain words matching the work to be done.

### D. Planned Time Constraints (00:00 Clock Format)
* **Range**: Minimum **00:01 (1 min)**, maximum **04:00 (4 hrs)** per single task.
* **Zoho Native Clock Alignment**: Formatted in `00:00` (`HH:MM`) clock standard, matching Zoho Projects native task duration requirements.
* **Flexible Input**: Accepts clock format (`00:15`, `01:30`, `04:00`), plain numbers (`4`, `1.5`, `.5`), or shorthand text (`15m`, `30 min`, `1h`, `4h`). Values > 4 hours are rejected.
* **Database Accuracy**: Stored in `zoho_tasks.planned_hours` as `NUMERIC(6, 2)` (2-decimal precision), preventing truncation. Generated column `planned_minutes` automatically stores accurate total minutes.

### E. Task Description Constraints
* **Mandatory**: Cannot be empty.
* **Word Count**: Must contain **at least 40 words** (standalone punctuation, numbers, and bullet symbols are excluded from the count).
* **Anti-Gibberish & Keyboard-Mash Filter**: Blocks strings with no vowels, unnatural consonant clusters ($\ge$ 5 consecutive consonants), or excessive repeated characters.
* **Technical Scope**: Must clearly outline:
  1. What feature, module, or fix is being built.
  2. Components, database tables, or APIs affected.
  3. Acceptance criteria and verification/testing steps.
* **No Spam / Filler Content**: Word uniqueness must be at least 35% to prevent keyboard mashing or repeating the same words.
* **Domain Keyword Alignment**: Description must share core non-generic technical domain keywords with the task title (generic action words like "task" or "test" are ignored for relevance matching).

---

## ✏️ 4. How to Edit or Delete a Planned Task

You can update or delete planned tasks at any time **before the 8:30 AM IST cutoff**:

### To Edit an Existing Task:
1. Ensure you are on the **Add Tomorrow Task** tab before 8:30 AM.
2. **Select the Task to Edit**:
   * Click the **Edit (Pencil)** icon directly on the task row in the queued list below, OR
   * Open the task detail card by clicking on the task row and click **"Edit Task"** in the modal footer, OR
   * Use the **"Select a task to edit..."** dropdown at the top of the form.
3. The form fields will populate with the task's project, title, hours, and description.
4. An amber editing banner will appear indicating *"Editing Planned Task"*.
5. Make your modifications while maintaining all validation rules ($\ge$ 40 words, valid hours).
6. Click **"Update Planned Task"** to save changes.
7. To abort editing without saving, click **"Cancel Edit"**.

### To Delete a Planned Task:
1. Locate the task in the **Queued Planned Tasks** list below the form.
2. Click the red **Trash / Delete** icon.
3. Confirm deletion. The hours will be freed from your daily planned total immediately.

> [!NOTE]
> Once the 8:30 AM IST cutoff passes and tasks are synchronized to Zoho Projects at 8:45 AM, they can no longer be edited or deleted from the portal. Any subsequent adjustments must be performed directly within Zoho Projects.

---

## 🔍 5. Viewing & Inspecting Planned Deliverables

Directly below the planning form on the **Add Tomorrow Task** tab:

* **Queued Tasks Table**: Displays your target date, project tags, planned duration in clock format (e.g. `4:00 hrs`), and task titles.
* **Cumulative Hours Indicator**: Displays total hours planned for the target day (e.g. `8.0 / 8.0 hrs planned`).
* **Task Detail Modal**: Click on any task card or row to open the complete details modal, showing the full multi-line description, word count, project metadata, and target date.

---

## 📊 6. Inspecting Performance in the "See Evaluation" Tab

When you want to inspect past task audits, timelog compliance, and AI evaluations:

1. Click the **See Evaluation** tab at the top right of the Zoho page (with the purple `Sparkles` icon).
2. **Till-Date Summary**: Shows cumulative statistics up to today (Total Hours Logged, Average Score out of 100, QA Review Tasks, Delayed Tasks).
3. **Period Filter**: Filter evaluations by **This Week**, **This Month**, or **Custom Date Range**.
4. **Daily Performance Cards**:
   * Click any day card to view the **Daily Performance & Activity Evaluation** modal.
   * Displays the dynamic daily score roll-up (average of all evaluated tasks), time tolerance badges, key accomplishments, and areas for improvement.
5. **Individual Task Modal**:
   * Click any task title to inspect the full evaluation breakdown.
   * Displays Planned vs Actual Clock Hours, Time Score, Work Justification Score, and authoritative feedback.
   * **Inline Deductions**: Deductions are shown directly alongside actionable guidance under *Key Areas to Improve & Work On* (e.g. `Calibrate Estimation (-1.5 pts): Task was completed early...`).

---

## 💾 7. Data Persistence, Offline Safety & Page Refresh Guarantee

The task planner utilizes a multi-layered persistence strategy to ensure zero data loss during page reloads, browser restarts, or temporary network interruptions:

1. **Dual Storage Architecture**:
   * **Database Persistence (`public.zoho_tasks`)**: Every added or edited task is persisted directly into the database. If optional schema columns (e.g., `sync_status`) are not present in a local environment, the API automatically falls back to base column insertion with zero runtime disruption.
   * **Client-Side Cache (`localStorage`)**: Tasks are mirrored across user-specific and fallback default keys (`ckp_planned_tasks_{dateStr}_{email}` and `ckp_planned_tasks_{dateStr}_default`).
2. **Instant Refresh Hydration**:
   * On initial page load or browser refresh (F5), the component immediately reads from `localStorage` using `getLocalTasksForDate()`, eliminating any empty-state flash before asynchronous auth tokens or server payloads resolve.
3. **Safe Server Merge**:
   * When `/api/user/zoho/planned-tasks` responds with server-persisted records, any locally queued or unsaved tasks (temporary `task_...` IDs) are safely preserved and merged, preventing empty server responses from overwriting pending local entries.

---

## 📋 8. Admin Portal Queue & Real-Time Synchronization

For Administrators and Project Managers reviewing planned tasks prior to morning synchronization:

1. **Strict Queue-Only Review Modal**:
   * The Admin Review Modal (`ZohoPlannedTasksModal`) strictly presents only **queued deliverables** waiting to be added to Zoho Projects.
   * Synced tasks are filtered out of the modal view so administrators can focus exclusively on items pending sync.
2. **Chronological Multi-Day Queue**:
   * Today's tasks (e.g., 25th) are listed at the top.
   * Tomorrow's and future planned tasks (e.g., 26th) added by developers appear directly below grouped by date.
3. **Instant Live Updates**:
   * The Admin Review Modal connects directly to Supabase Realtime (`postgres_changes` on `public.zoho_tasks`).
   * When a developer adds, edits, or deletes a planned task from the User Dashboard, the change is reflected in the Admin modal immediately in real time.
4. **Zoho Task Creation & Database State Transition**:
   * When a task is synchronized (via 8:45 AM cron or admin modal trigger):
     - **Task Title**: `${task.task_name} [${durationLabel}]` (e.g. `Implement OAuth Flow [4.0 hrs]`)
     - **Task Description**: Complete technical scope and acceptance criteria (`task.task_description`)
     - **Task Hours**: Working duration in `HH:MM` format (`duration: '04:00'`, `work: '04:00'`, `owner_work: [{ user_id, working_hours: '04:00' }]`)
     - **Assigned Developer**: Assigned via `person_responsible: zohoUserId`
     - **Parent Container**: Nested under Level 3 user subtask container (`parent_id: workTaskParentId`)
   * **Transactional Database Update**: Only after Zoho Projects API responds with `createRes.success && createRes.taskId` does the engine update `public.zoho_tasks`:
     - `zoho_task_id` is updated from temporary `temp_*` to permanent Zoho ID
     - `zoho_link` is set to direct Zoho Projects task URL
     - `zoho_status` is updated to `'Open'`
     - `sync_status` is updated to `'synced'`
   * **Queue Removal Guarantee**: Tasks are removed from the queue list if and only if the Zoho task creation succeeds and the database is updated. If creation fails, the task remains in the queue with `sync_status = 'failed'` for retry.
5. **Date-Specific Day-by-Day Synchronization (Option 1)**:
   * When the morning 8:45 AM cron runs on Nov 26, it **strictly processes only Nov 26 tasks** (`task_date = '2026-11-26'`).
   * Future planned tasks (e.g., Nov 27) remain safely in the CKP queue so developers can freely edit, re-estimate, or delete tasks until their scheduled day's 8:30 AM cutoff.
   * In the Admin Review Modal, each target date group displays its own date-specific sync button, and the default sync action prioritizes today's pending deliverables.


# Zoho Task Addition — Steps & Constraints Reference

*Extracted directly from the running production codebase (`components/zoho/zoho-next-day-planner.tsx`, `app/api/user/zoho/planned-tasks/route.ts`, and `lib/zoho/task-quality-validator.ts`).*

---

## 1. Timing & Submission Cutoff Constraints

* **Cutoff Time**: **Strictly 08:30 AM IST (Asia/Kolkata)** on the target work date.
* **Server-Side Enforcement (`isPastCutoffIST`)**:
  * **Today's Date**: If current IST time $\ge$ 08:30 AM, submissions and edits are **locked** (HTTP 403: *"8:30 AM Cutoff Passed. Task submissions for this target date are closed."*).
  * **Past Dates**: Permanently **locked**.
  * **Future Dates**: **Open** (developers can plan tasks ahead of time anytime).
* **Next Working Day Auto-Detection**:
  * Monday through Thursday $\rightarrow$ Target date defaults to the next calendar day.
  * Friday through Sunday $\rightarrow$ Target date automatically defaults to next **Monday**.

---

## 2. Project Selection Constraints

* **Compulsory Field**: A project must be selected from the user's active Zoho Projects list.
* **Payload Fields**:
  * `projectName`: Name of the selected Zoho project (string, trimmed, cannot be empty).
  * `zohoProjectId`: Zoho project ID (defaults to `'ckp_main'` if unmapped).

---

## 3. Task Title Constraints

Source: `lib/zoho/task-quality-validator.ts`

* **Compulsory Field**: Cannot be empty.
* **Minimum Length**: Must be at least **8 characters** long.
* **Token Requirement**: Must contain at least **2 meaningful keyword tokens** (excluding common English stop words).
* **Vague / Generic Title Blocklist**: The title **CANNOT** be any of the following (case-insensitive):
  * `work`, `working`, `task`, `tasks`, `testing`, `test`
  * `bug fix`, `bugfix`, `bug fixes`, `fixes`, `fixing bugs`
  * `changes`, `change`, `update`, `updates`, `dev`, `development`
  * `code`, `coding`, `meeting`, `client call`, `call`, `discussion`
  * `misc`, `miscellaneous`, `general`, `general work`, `todo`
  * `review`, `frontend`, `backend`, `working on tickets`, `tickets`, `client tasks`, `pending items`
* **Rule**: Title must describe a specific technical deliverable (e.g., *"Implement user profile picture upload & API tests"*).

---

## 4. Task Duration / Hours Constraints

Source: `components/zoho/zoho-next-day-planner.tsx` & `app/api/user/zoho/planned-tasks/route.ts`

* **Minimum Duration (Single Task)**: **00:01 (1 minute)** / `0.02 hours`.
* **Maximum Duration (Single Task)**: **04:00 (4 hours / 240 minutes)**.
  * Tasks exceeding 4 hours are blocked by both client-side validator and API (HTTP 400: *"Planned duration cannot exceed 4 hours for a single task"*).
  * Larger deliverables must be broken down into separate sub-tasks $\le$ 4 hours each.
* **Recommended Daily Total**: **08:00 hrs (8 hours)** total planned per developer per day.
* **Supported Input Formats**:
  * **Clock Format**: `HH:MM` (e.g., `00:15`, `01:30`, `02:45`, `04:00`). Minutes cannot exceed 59.
  * **Text Shorthand**: `15m`, `30m`, `1h`, `1h 30m`, `2.5h`, `4h`.
  * **Decimal Numbers**: `0.5`, `1.5`, `2`, `4` (converted automatically to decimal hours and clock format).

---

## 5. Task Description Constraints

Source: `lib/zoho/task-quality-validator.ts`

* **Compulsory Field**: Cannot be empty.
* **Minimum Word Count**: **At least 40 words**.
  * Counted by splitting whitespace sequences containing alphanumeric characters (`/[a-zA-Z0-9]/`).
  * Standalone bullet markers (`•`, `-`, `*`) are excluded from the word count.
  * Descriptions with $< 40$ words are rejected (HTTP 400: *"Task description has X words. At least 40 words are required detailing technical deliverables, acceptance criteria, or endpoints."*).
* **Anti-Spam / Repetition Filter**:
  * Unique word ratio must be **at least 35% (`uniqueRatio >= 0.35`)**.
  * Blocks copy-pasting the same word/phrase repeatedly to inflate word count (e.g., *"test test test test..."*).
* **Semantic Relevance Overlap**:
  * The description **must directly relate** to the task title.
  * The system extracts non-generic domain keywords from the title (ignoring generic verbs like `implement`, `build`, `create`, `add`, `fix`, `update`, `test`).
  * At least one domain keyword (or 4-character root stem) must appear in the task description. If there is zero overlap, the submission is rejected.

---

## 6. Step-by-Step Task Addition Workflow

### Step 1: Open Next-Day Planner
1. Log in to the CKP Portal and navigate to the **Dashboard** (`/dashboard`).
2. The planner automatically defaults to the **Next Working Day** (e.g., on Friday/weekend it selects Monday; on Monday it selects Tuesday).

### Step 2: Select Target Project
* Click the project dropdown and select the assigned Zoho project.

### Step 3: Enter Task Title
* Type a descriptive title $\ge 8$ characters specifying the feature, endpoint, or bug.

### Step 4: Enter Planned Duration
* Enter duration between `00:01` and `04:00` (e.g. `02:00` or `2h`).
* Verify that cumulative daily planned hours approach the 8.0-hour goal.

### Step 5: Write Detailed Technical Description
* Write the technical scope, files modified, endpoints, or acceptance criteria until the live counter reaches **40+ words**.
* The live quality pill will turn **Green ("Meets quality standards")** once all 4 criteria (title validity, 40+ words, no repetition, title-description relevance) pass.

### Step 6: Submit Task
* Click **Add Planned Task**.
* The task is saved into `public.zoho_tasks` with:
  * `zoho_status = 'Planned'`
  * `sync_status = 'queued'`
  * `zoho_task_id = 'temp_...'`
* The task appears in your planned list and can be edited or deleted until the **08:30 AM cutoff**.

### Step 7: Automatic Synchronization & Zero-Task Scaffolding (08:45 AM)
* At **08:45 AM IST**, the automated cron (or admin clicking **Sync Queued to Zoho**) discovers active Zoho Projects.
* **Proactive Sprint Scaffolding (Zero User Tasks Needed)**: Even if NO user has planned any tasks yet, as long as the active sprint weekly parent task (`W47 - ... (Srushti 40, Priya 16)`) exists in Zoho Projects, the engine automatically creates:
  1. `Week 47 - Placeholder Task` (Unassigned, Backlog)
  2. All Developer Subtask Buckets: `Srushti 40`, `Priya 16` (Unassigned)
* If developers submitted queued tasks, each task is then ingested directly into the developer's pre-created bucket.
* If the new sprint parent task is not created yet, tasks safely remain in `queued` status until the PM creates the parent task in Zoho.
* **Scenario A (Silent Queue & Email Suppression)**: If the weekly parent task is missing in Zoho Projects on Monday at 08:45 AM, the ingestion summary email to administrators is **strictly suppressed**. It will NOT send a premature or false confirmation email. The email is only dispatched once the parent task is created in Zoho and tasks are successfully ingested into Zoho Projects (`syncedCount > 0`).

---

## 8. Admin Planned Tasks Review Modal & Synchronized Views

Source: `components/zoho/zoho-planned-tasks-modal.tsx` & `app/api/admin/zoho/sync-tasks/route.ts`

* **Developer Identity Resolution**:
  * Tasks display the developer's real name resolved via `user_profiles.name`, `zoho_user_mappings.first_name`, auth metadata `full_name`, or `formatUserName(email)` (e.g. `Juzar Lakdawala`), with their company email address alongside. Generic fallback to "Developer" is strictly prevented whenever profile/mapping data exists.
* **Spacious Card Layout**:
  * Modal width expanded to `max-w-5xl` with spacious cards (`p-5 sm:p-6`) utilizing full horizontal space.
  * Distinct metadata sections: Developer Profile, Project pill, prominent Task Title, formatted Duration badge, and dedicated *"Technical Scope & Acceptance Criteria"* container.
* **Post-Sync Auto-Navigation & Real Zoho ID Validation**:
  * **Strict Single-Day Scoping**: The review modal queries strictly for the target work date (`task_date = effectiveDate`), keeping views clean and focused on today's tasks without past clutter.
  * **Real Zoho ID Gate**: A task is strictly classified as **Synced** if and only if it has a permanent Zoho Task ID (does not start with `temp_`). Any task with a `temp_` ID is placed in **Queued (Waiting to Add)**.
  * When the admin clicks **`Sync Queued to Zoho`**, the modal synchronizes today's queued tasks into Zoho Projects and automatically switches to the **`[🟢 Synced (Added to Zoho)]`** tab with direct deep links.

---

## 9. Developer Assignment & Bucket Hierarchy (Shadow & Others Routing)

Source: `lib/zoho/planned-task-sync.ts`

When synchronizing planned tasks under the Level 1 Weekly Main Task in Zoho Projects, the engine enforces a strict 3-tier container hierarchy to prevent unwanted developer buckets from cluttering sprint views:

1. **Tier 1: Named Developer Bucket**:
   * If the developer's first name is explicitly stated in the parent task title (e.g. `(Srushti 40, Priya 16)`):
   * The task is routed directly into their dedicated subtask bucket (`Srushti 40`).
   * The subtask bucket is unassigned; the work task inside is created by **Senil Shah** and assigned to the developer (`Owner: Srushti Amin`).

2. **Tier 2: Shadow Resource Routing**:
   * If the parent task mentions a dual allocation like `(Harman/shadow resource 40)`:
     * If **Harman** adds the task: It is routed into **`Harman 40`**.
     * If a shadow developer (**Yash**) adds the task: It is routed strictly into **`Shadow 40`** (or `Shadow`).
   * **No separate `{Developer} {Hours}` bucket (like `Yash 40`) is ever created.**
   * The work task inside is created by **Senil Shah** and assigned to the developer who did the work (`Owner: Yash Nayi`).

3. **Tier 3: Others Bucket Fallback**:
   * If the developer is **not** named in the parent task title and the parent task contains **no shadow** reference:
   * The engine routes the work tasks under an **`Others 40`** (or `Others`) bucket.
   * If the `Others` container does not exist yet in Zoho, it is created automatically as an unassigned subtask under the Level 1 weekly task.
   * **No separate developer bucket is created.**
   * The work task inside `Others` is created by **Senil Shah** and assigned to the developer (`Owner: Yash Nayi`).

---

## 10. Evaluation Immutability (Evaluation Freeze Rule)

Source: `app/api/admin/zoho/users/route.ts` & `lib/zoho/cron.ts`

* **One-Time Finalization**: Once a task's daily evaluation is conducted and stored in `zoho_task_evaluations` / `zoho_daily_evaluations` during the 7:00 PM cutoff, it is **frozen permanently**.
* **Zero Retroactive Alterations**: Any subsequent changes made in Zoho Projects after that day (such as logging missing hours the next day, modifying descriptions, or appending comments after the evaluation date) are **completely ignored** by the evaluation engine.
* **Locked Historical Snapshots**: For all past dates (`task_date < today`), the API serves the immutable historical snapshot scores (`overall_score`, `time_score`, `comment_quality_score`, `summary_feedback`), ensuring daily performance records and historical digest rankings remain 100% stable and audit-proof.

---

## 11. User Evaluation Visibility Rule (Evaluated Days Only)

Source: `app/api/user/zoho/my-evaluations/route.ts` & `app/dashboard/zoho-evaluation/page.tsx`

* **Evaluated Days Only**: In the User Evaluation view (`?view=evaluation`), tasks and day cards are **only displayed after** that day's tasks have been evaluated and the evaluation report/email is published.
* **Separation of Concerns (Planner vs. Evaluation)**:
  * Planned tasks for tomorrow (or future dates) belong strictly in the **Next-Day Planner** (`?view=planner`).
  * Un-evaluated days (today and future dates) are suppressed from the Evaluation tab, preventing premature `0.0/10` scores and protecting user weekly averages from being diluted by un-worked tasks.
* **Post-Evaluation Publishing**: Once the daily cron runs at 08:30 AM IST (or evening cutoff) and completes the evaluation, that day automatically becomes visible in the user's Evaluation tab with its finalized score and audit breakdown.

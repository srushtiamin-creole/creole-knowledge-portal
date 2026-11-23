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

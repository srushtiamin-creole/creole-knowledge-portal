# Technical Design Document: Zoho Projects Integration & AI Task Evaluation Module

## 1. Executive Summary & Architecture Overview

### 1.1 Objective
The **Zoho Projects Integration & Evaluation Module** in the Creole Knowledge Portal (CKP) provides an automated, AI-augmented performance analytics and task evaluation pipeline for every employee. The module pulls task details, timelogs, comments, and status transitions directly from Zoho Projects (utilizing the Zoho Free/Standard API), evaluates each task against custom operational heuristics and Gemini AI models, flags repetitive tasks, computes tolerance-buffered time adherence, and generates actionable task-level and day-level evaluation summaries.

Both Admin and Standard User roles are supported:
- **Admin**: Full oversight, user task per-day inspection, weekly/monthly/custom-range filtering, Till-Date summary cards, Zoho direct deep-linking, and automated report generation.
- **User**: Dedicated Read-Only personal evaluation dashboard displaying task metrics, scores, AI feedback summaries, and historical trends.

### 1.2 System Architecture Diagram

```mermaid
flowchart TD
    subgraph "External Zoho Projects (Free API)"
        ZA["Zoho OAuth 2.0 / API"]
        ZT["Tasks & Description"]
        ZL["Timelogs (Actual Hours)"]
        ZC["Comments & QA Review Status"]
    end

    subgraph "CKP Backend (Next.js 15 App Router & Cron)"
        SYNC["Zoho Sync Service /api/cron/zoho-sync"]
        NORM["Task Normalizer & Ingestion Engine"]
        REP["Repetition Detector (Jaccard + Vector Sim)"]
        EVAL["AI Evaluation Engine (Gemini 2.5 Flash)"]
        ROLL["Daily & Weekly Rollup Aggregator"]
    end

    subgraph "Supabase PostgreSQL Database"
        DB_USERS["user_profiles / zoho_user_mappings"]
        DB_TASKS["zoho_tasks & zoho_task_comments"]
        DB_EVALS["zoho_task_evaluations"]
        DB_DAILY["zoho_daily_evaluations & weekly_rollups"]
    end

    subgraph "CKP Frontend (React 19 / Tailwind 4)"
        ADMIN_UI["Admin Portal: /admin/zoho-evaluation\n- Till Date Summary Card\n- Date Range / Week / Month Filter\n- Per-Day Task Accordion\n- Direct Zoho Link & Report Export"]
        USER_UI["User Portal: /dashboard/zoho-evaluation\n- Read-Only Personal Performance View\n- AI Recommendations & Scorecards"]
    end

    ZA -->|OAuth & REST Sync| SYNC
    ZT --> SYNC
    ZL --> SYNC
    ZC --> SYNC

    SYNC --> NORM
    NORM --> DB_TASKS
    NORM --> REP
    REP --> EVAL
    DB_USERS --> EVAL
    EVAL --> DB_EVALS
    DB_EVALS --> ROLL
    ROLL --> DB_DAILY

    DB_DAILY --> ADMIN_UI
    DB_TASKS --> ADMIN_UI
    DB_DAILY --> USER_UI
    DB_TASKS --> USER_UI
```

### 1.3 Single Source of Truth Evaluation Invariant
To ensure 100% data consistency across all views:
1. **Calculate Once, Store in DB**:
   - Scores are computed once during nightly ingestion or evaluation cron and persisted to `zoho_daily_evaluations` (`daily_score`, `daily_summary`) and `zoho_task_evaluations` (`overall_score`, `time_score`, `comment_quality_score`, `complexity_score`, `repetition_score`).
2. **All Consumers Read Stored Scores**:
   - **Admin Screen 1 & 2** (`/api/admin/zoho/users`): Directly reads stored task & daily evaluations.
   - **User Dashboard** (`/api/user/zoho/my-evaluations`): Directly reads stored task & daily evaluations.
   - **Evaluation Email** (`/api/admin/zoho/send-evaluation-email`): Reads stored task & daily evaluations directly.
   - **Digest Email** (`/api/admin/zoho/send-digest-email`): Reads stored daily evaluations directly.
   - **Live Sync** (`lib/zoho/sync.ts`): Reuses stored task & daily evaluations if already present in the database.
3. **No Drift**: No consumer recalculates with differing ad-hoc weights when an authoritative record exists in `zoho_daily_evaluations` or `zoho_task_evaluations`.

---

## 2. Zoho API Integration (Free Tier) & Synchronization

### 2.1 Zoho Projects API Specifications & Free Tier Constraints
Zoho Projects provides REST APIs secured by OAuth 2.0. On the free tier, API limits include a maximum daily request quota (typically 100-250 calls/day on free organization accounts) and rate limiting (burst limit per minute). To adhere strictly to these constraints:
1. **Delta / Incremental Polling**: Synchronization runs on an incremental cursor (`last_modified_time` or scheduled window) instead of full-table dumps.
2. **Direct Deep Links**: Task links are constructed deterministically without hitting the API to navigate admins/users to the Zoho portal.
3. **Local Cache in Supabase**: All fetched tasks, comments, and timelogs are stored in Supabase to eliminate repetitive Zoho API calls for UI rendering.

### 2.2 OAuth 2.0 Flow & Token Management
- **Zoho Accounts URL**: `https://accounts.zoho.com/oauth/v2/`
- **Zoho API Base URL**: `https://projectsapi.zoho.com/restapi/`
- **Scopes**: `ZohoProjects.projects.READ`, `ZohoProjects.tasks.READ`, `ZohoProjects.timesheets.READ`
- **Token Lifecycle**:
  - `access_token` expires every 60 minutes.
  - Refresh tokens are stored encrypted in the `zoho_integrations` table.
  - An internal helper `getValidZohoAccessToken()` checks expiry; if remaining validity < 5 minutes, it calls `POST https://accounts.zoho.com/oauth/v2/token?refresh_token=...&client_id=...&client_secret=...&grant_type=refresh_token`.

### 2.3 Zoho Endpoints Used
1. **Get Portals**: `GET /restapi/portals/` -> Retrieves `portal_id`.
2. **Get Projects**: `GET /restapi/portal/{portal_id}/projects/`
3. **Get User Tasks**: 
   - `GET /restapi/portal/{portal_id}/projects/{project_id}/tasks/?owner_id={zoho_user_id}&last_modified_time={iso_date}`
4. **Get Task Timelogs**:
   - `GET /restapi/portal/{portal_id}/projects/{project_id}/tasks/{task_id}/logs/`
5. **Get Task Comments**:
   - `GET /restapi/portal/{portal_id}/projects/{project_id}/tasks/{task_id}/comments/`
6. **Task Direct Deep-Link Formula**:
   ```
   https://projects.zoho.com/portal/{portal_id}#taskdetail/{project_id}/{task_id}
   ```

---

## 3. Database Schema & Data Models (Supabase)

```sql
-- 1. Integration Settings & OAuth Storage
CREATE TABLE IF NOT EXISTS public.zoho_integrations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    portal_id TEXT NOT NULL,
    portal_name TEXT,
    client_id TEXT NOT NULL,
    client_secret_encrypted TEXT NOT NULL,
    refresh_token_encrypted TEXT NOT NULL,
    access_token TEXT,
    access_token_expires_at TIMESTAMPTZ,
    sync_frequency_minutes INT DEFAULT 30,
    last_synced_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now())
);

-- 2. User Mapping Table (CKP User to Zoho User & AI tool metadata)
CREATE TABLE IF NOT EXISTS public.zoho_user_mappings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
    zoho_user_id TEXT NOT NULL UNIQUE,
    zoho_user_email TEXT NOT NULL,
    ai_subscriptions TEXT[] DEFAULT '{"ChatGPT", "GitHub Copilot"}'::text[],
    seniority_level TEXT DEFAULT 'Mid' CHECK (seniority_level IN ('Junior', 'Mid', 'Senior', 'Lead')),
    is_active BOOLEAN DEFAULT true,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now())
);

-- 3. Zoho Tasks Table
CREATE TABLE IF NOT EXISTS public.zoho_tasks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    zoho_task_id TEXT NOT NULL UNIQUE,
    zoho_project_id TEXT NOT NULL,
    project_name TEXT NOT NULL,
    user_id UUID NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
    task_name TEXT NOT NULL,
    task_description TEXT,
    zoho_status TEXT NOT NULL, -- 'Open', 'In Progress', 'QA Review', 'Closed'
    is_qa_review BOOLEAN DEFAULT false,
    planned_hours NUMERIC(6, 2) NOT NULL DEFAULT 0.00,
    actual_hours NUMERIC(6, 2) NOT NULL DEFAULT 0.00,
    planned_minutes INT GENERATED ALWAYS AS (ROUND(planned_hours * 60)) STORED,
    actual_minutes INT GENERATED ALWAYS AS (ROUND(actual_hours * 60)) STORED,
    task_date DATE NOT NULL,
    zoho_link TEXT NOT NULL,
    created_time TIMESTAMPTZ,
    last_modified_time TIMESTAMPTZ,
    synced_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now())
);

-- 4. Zoho Task Comments
CREATE TABLE IF NOT EXISTS public.zoho_task_comments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    zoho_comment_id TEXT NOT NULL UNIQUE,
    zoho_task_id TEXT NOT NULL REFERENCES public.zoho_tasks(zoho_task_id) ON DELETE CASCADE,
    author_name TEXT,
    comment_content TEXT NOT NULL,
    comment_added_time TIMESTAMPTZ,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now())
);

-- 5. Individual Task Evaluations
CREATE TABLE IF NOT EXISTS public.zoho_task_evaluations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL REFERENCES public.zoho_tasks(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
    evaluation_date DATE NOT NULL,
    overall_score INT NOT NULL CHECK (overall_score BETWEEN 0 AND 100),
    
    -- Sub-scores (0 - 100)
    time_score INT NOT NULL,
    comment_quality_score INT NOT NULL,
    complexity_score INT NOT NULL,
    repetition_score INT NOT NULL,
    
    -- Heuristic Details
    time_variance_minutes INT NOT NULL, -- actual - planned in minutes
    time_assessment_label TEXT NOT NULL, -- 'ON_TIME', 'SLIGHT_OVERRUN_TOLERATED', 'UNEXPECTED_EARLY', 'OVERDUE'
    is_repetitive BOOLEAN DEFAULT false,
    repetition_similarity_pct NUMERIC(5, 2) DEFAULT 0.00,
    matched_repetitive_task_id TEXT,
    
    -- AI Generated Feedback
    summary_feedback TEXT NOT NULL,
    strengths TEXT[],
    improvements TEXT[],
    ai_model_used TEXT DEFAULT 'gemini-2.5-flash',
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now())
);

-- 6. User Daily Evaluation Aggregation
CREATE TABLE IF NOT EXISTS public.zoho_daily_evaluations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
    evaluation_date DATE NOT NULL,
    total_tasks INT DEFAULT 0,
    done_tasks INT DEFAULT 0,
    qa_review_tasks INT DEFAULT 0,
    delayed_tasks INT DEFAULT 0,
    total_planned_hours NUMERIC(6, 2) DEFAULT 0.00,
    total_actual_hours NUMERIC(6, 2) DEFAULT 0.00,
    daily_score INT NOT NULL CHECK (daily_score BETWEEN 0 AND 100),
    daily_summary TEXT NOT NULL,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    UNIQUE(user_id, evaluation_date)
);

-- 7. Till-Date / Weekly Summary Rollup
CREATE TABLE IF NOT EXISTS public.zoho_user_weekly_rollups (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
    week_start_date DATE NOT NULL,
    week_end_date DATE NOT NULL,
    till_date_done_tasks INT DEFAULT 0,
    till_date_not_done_tasks INT DEFAULT 0,
    till_date_delayed_tasks INT DEFAULT 0,
    weekly_avg_score INT DEFAULT 0,
    ai_productivity_index NUMERIC(4, 2) DEFAULT 1.00,
    weekly_remarks TEXT,
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    UNIQUE(user_id, week_start_date)
);

-- Indexes for Fast Querying & Filtering
CREATE INDEX IF NOT EXISTS idx_zoho_tasks_user_date ON public.zoho_tasks(user_id, task_date);
CREATE INDEX IF NOT EXISTS idx_zoho_tasks_project ON public.zoho_tasks(zoho_project_id);
CREATE INDEX IF NOT EXISTS idx_zoho_task_eval_date ON public.zoho_task_evaluations(user_id, evaluation_date);
CREATE INDEX IF NOT EXISTS idx_zoho_daily_eval_date ON public.zoho_daily_evaluations(user_id, evaluation_date);

-- Row Level Security (RLS)
ALTER TABLE public.zoho_tasks ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoho_task_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoho_task_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoho_daily_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zoho_user_weekly_rollups ENABLE ROW LEVEL SECURITY;

-- Admins: Full Access; Authenticated Users: Read-only for their own data
CREATE POLICY "Admins have full access to zoho_tasks" ON public.zoho_tasks
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.user_profiles WHERE user_id = auth.uid() AND role = 'admin'));

CREATE POLICY "Users view own zoho_tasks" ON public.zoho_tasks
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());

CREATE POLICY "Admins have full access to zoho_task_evaluations" ON public.zoho_task_evaluations
    FOR ALL TO authenticated
    USING (EXISTS (SELECT 1 FROM public.user_profiles WHERE user_id = auth.uid() AND role = 'admin'));

CREATE POLICY "Users view own zoho_task_evaluations" ON public.zoho_task_evaluations
    FOR SELECT TO authenticated
    USING (user_id = auth.uid());
```

---

## 4. Evaluation Algorithm & Heuristics Formula

The evaluation combines mathematical constraints (time tolerance buffers, repetition distance) with multi-factor Gemini AI synthesis.

### 4.1 Time Tolerance & Gap Analysis

Let $T_{\text{planned}}$ and $T_{\text{actual}}$ be the durations in minutes:
$$\Delta T = T_{\text{actual}} - T_{\text{planned}}$$

#### 1. Overtime Buffer Rule:
- If $\Delta T \le +5\text{ minutes}$, **Zero Penalty**. (e.g. 4 Hours planned, 4 Hours 5 minutes spent is treated as 100% on-time).
- If $\Delta T > +5\text{ minutes}$, Time Score decreases progressively:
  $$\text{Penalty}_{\text{late}} = \min\left(40, \left(\frac{\Delta T - 5}{T_{\text{planned}}}\right) \times 100 \times 0.6\right)$$

#### 2. Early Completion Gap Rule:
- A buffer of **15 minutes early completion** is permitted with zero penalty:
  $-15 \le \Delta T \le 0 \implies \text{Normal completion (100\% adherence)}$
- **Zoho Timesheet Duration Parsing (`H:MM` and `H.MM` format)**:
  When hours are logged in Zoho Projects in `H:MM` (e.g. `3:55`) or timesheet dot format `H.MM` (e.g. `3.55`), the system parses them as clock hours and minutes ($3\text{ hrs } 55\text{ mins} = 235\text{ mins}$) rather than decimal hours ($3.55 \times 60 = 213\text{ mins}$).
  For a 4-hour planned task ($240\text{ mins}$), logging `3:55` or `3.55` ($235\text{ mins}$) results in a $-5\text{ minute}$ variance, which falls within the permitted $-15\text{ minute}$ early buffer, correctly earning a **10.0 / 10** Time Adherence score and **'Within Buffer'** status.
- If completed **earlier than 15 minutes** (e.g., 4h planned task completed in 3h 30m, $\Delta T = -30\text{ min}$):
  - Why this affects evaluation: In professional engineering, significant early completion flags:
    1. **Task Over-Estimation / Estimation Inaccuracy** (padding estimates).
    2. **Rushed Implementation / Inadequate Testing** (finishing without thorough local tests or QA).
  - Formula for Early Variance:
    $$\Delta T_{\text{early}} = |\Delta T| - 15 \quad (\text{if } \Delta T < -15)$$
    $$\text{Variance Impact} = \min\left(25, \left(\frac{\Delta T_{\text{early}}}{T_{\text{planned}}}\right) \times 50\right)$$
  - The AI Evaluator inspects comments and QA notes. If test proof/PR link exists and code passed QA cleanly, it classifies this as "High Velocity", awarding an Efficiency Bonus rather than a penalty. If no comments or rushed QA handoff, it registers an "Estimation Mismatch / Risk" penalty.

### 4.2 Repetitive Task Detection Engine
To prevent users from repeatedly logging generic or duplicate tasks (e.g. "Bug fixing", "Minor changes") in the same project:
1. When evaluating Task $T_i$ in Project $P$, we query all tasks by the same user in Project $P$ within the last 30 days ($T_1, T_2, \dots, T_{n}$).
2. Compute **Normalized Jaccard Similarity** and **Levenshtein Word N-Gram Distance**:
   $$\text{Sim}(D_i, D_k) = \frac{|W_i \cap W_k|}{|W_i \cup W_k|}$$
3. If $\text{Sim} > 0.70$ (70% text overlap on title/description in the same project):
   - `is_repetitive = true`
   - Repetition score drops from 100 to $\max(20, 100 - (\text{Sim} \times 100))$
   - The AI evaluation explicitly flags: *"Warning: Similar task logged 3 times in project [Project Name] this month without distinct scope details."*

### 4.3 Multi-Parameter Evaluation Matrix

| Parameter | Source | Weight | Evaluation Criteria |
| :--- | :--- | :---: | :--- |
| **Time Adherence** | Zoho Timelogs vs Planned | 30% | +5 min overtime tolerance; 15 min early completion buffer; strictly 0 hrs with "Not Logged" status if no hours logged. |
| **Task Description & Scope** | Zoho Task Details | 20% | Substantive scope benchmark (40–50 words), technical depth, acceptance criteria vs user seniority; penalizes vague descriptions (e.g. "Continue AI chatbot research"). |
| **Comments & QA Handoff** | Zoho Comments | 20% | Substantive execution notes (40–50 words benchmark) reflecting implementation depth; penalizes checklist comments copying description with status tags ("- Done", "pending"). |
| **Repetitive Task Check** | Project Task History | 15% | Semantic similarity check against recent tasks within the same project. |
| **AI Tool Utilization** | User Subscriptions | 15% | Expected velocity & quality lift based on configured tools (e.g. Copilot, Cursor). |

### 4.4 Description & Comment Substance Rules (Anti-Vagueness & Anti-Checklist)
To ensure engineering accountability and genuine audit trails in Zoho Projects:
1. **Unlogged Timelog Enforcement**:
   - If a developer has not logged actual hours in Zoho Projects, actual spent hours strictly displays **`0 hrs`** with a neutral **`Not Logged`** badge and Time Adherence score of **`0.0 / 10`**.
2. **Vague Description & Checklist Comment Penalization**:
   - If the task description is vague, generic, or brief without detailed requirements (e.g. *"Do Server (Ubuntu) Upgrade. Do php upgrade Update 3 plugins on live Testing on live."*), **Work Justification** score is penalized.
   - If task comments merely copy-paste the description and append status flags (e.g. *"- Done"*, *"pending"*, *"1 is done 2 are pending"*) without explaining the actual code changes, packages upgraded, or QA outcomes, **Work Justification** score is penalized and capped between **`4.0 – 5.0 / 10`**.
3. **Substance Benchmark & Privacy Safeguard**:
   - Both description and comments are expected to meet an engineering benchmark of **40–50 words** to substantiate the task scope.
   - **Privacy Rule**: The explicit "40–50 words" requirement is never displayed in public evaluation cards, summaries, or database records; it is exclusively provided as actionable guidance in the **"Key Areas to Improve & Work On"** coaching section for the user.

---

## 5. Gemini AI Service Implementation (`@google/genai`)

File: `lib/zoho/evaluator.ts`

```typescript
import { GoogleGenAI, Type, Schema } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

export interface TaskEvaluationInput {
  taskName: string;
  taskDescription: string;
  projectName: string;
  plannedMinutes: number;
  actualMinutes: number;
  zohoStatus: string;
  isQAReview: boolean;
  comments: string[];
  userExperienceYears: number;
  seniorityLevel: string;
  aiSubscriptions: string[];
  isRepetitive: boolean;
  repetitionSimilarityPct: number;
}

export interface TaskEvaluationResult {
  overallScore: number;
  timeScore: number;
  commentQualityScore: number;
  complexityScore: number;
  repetitionScore: number;
  timeAssessmentLabel: string;
  summaryFeedback: string;
  strengths: string[];
  improvements: string[];
}

const evaluationSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    overallScore: { type: Type.INTEGER, description: 'Composite score 0-100' },
    timeScore: { type: Type.INTEGER, description: 'Time adherence score 0-100' },
    commentQualityScore: { type: Type.INTEGER, description: 'Comment & QA handoff quality 0-100' },
    complexityScore: { type: Type.INTEGER, description: 'Task complexity handled 0-100' },
    repetitionScore: { type: Type.INTEGER, description: 'Score based on originality vs repetition 0-100' },
    timeAssessmentLabel: {
      type: Type.STRING,
      enum: ['ON_TIME', 'SLIGHT_OVERRUN_TOLERATED', 'UNEXPECTED_EARLY', 'OVERDUE']
    },
    summaryFeedback: { type: Type.STRING, description: 'Concise 2-3 sentence performance summary' },
    strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
    improvements: { type: Type.ARRAY, items: { type: Type.STRING } }
  },
  required: [
    'overallScore',
    'timeScore',
    'commentQualityScore',
    'complexityScore',
    'repetitionScore',
    'timeAssessmentLabel',
    'summaryFeedback',
    'strengths',
    'improvements'
  ]
};

export async function evaluateTaskWithGemini(
  input: TaskEvaluationInput
): Promise<TaskEvaluationResult> {
  const prompt = `
You are the Chief Engineering Evaluator for the Creole Knowledge Portal.
Evaluate the following completed software development task based on strict evaluation rules:

RULES:
1. Time Tolerance:
   - Planned: ${input.plannedMinutes} mins. Actual: ${input.actualMinutes} mins.
   - If actual <= planned + 5 mins: No penalty for overtime (allowed buffer).
   - If actual < planned - 15 mins (early completion > 15m gap): Check if task had substantial scope or if it was over-estimated/rushed without QA notes.
2. Repetitive Task Check:
   - Repetition Flag: ${input.isRepetitive} (Similarity: ${input.repetitionSimilarityPct}% in same project).
   - If repetitive, penalize repetitionScore and address it in improvements.
3. User Seniority & AI Tools:
   - Seniority: ${input.seniorityLevel} (${input.userExperienceYears} years exp).
   - Active AI Tools: ${input.aiSubscriptions.join(', ')}.
   - A senior developer with AI tools is expected to provide structured QA notes, concise comments, and realistic estimates.
4. QA Review Status:
   - Status: ${input.zohoStatus} (Moved to QA Review: ${input.isQAReview}).

TASK CONTEXT:
- Project: ${input.projectName}
- Title: ${input.taskName}
- Description: ${input.taskDescription || 'No description provided'}
- Comments Logged:
${input.comments.length > 0 ? input.comments.map((c, i) => `  ${i + 1}. ${c}`).join('\n') : '  None'}

Return your evaluation strictly in the defined JSON schema.
`;

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: evaluationSchema,
      temperature: 0.2
    }
  });

  return JSON.parse(response.text.trim()) as TaskEvaluationResult;
}
```

---

## 6. Frontend Architecture & UI Components

### 6.1 Component Hierarchy
```
app/admin/dashboard/page.tsx (Admin Dashboard with Zoho Tab)
 ├── ZohoEvaluationManager.tsx (Admin Controller & User Explorer)
 │    ├── ZohoDateFilterPicker.tsx (Week, Month, Range Date Picker with boundaries)
 │    ├── ZohoUserSelectDropdown.tsx (Multi-user checkbox selection for reports)
 │    ├── ZohoTillDateSummary.tsx (Done, In Progress, Delayed, Weekly Score, AI Subscriptions)
 │    ├── Date-Wise Task Breakdown Cards (Project badge, Task name, external link)
 │    ├── ZohoTaskModal.tsx (Hours tolerance, comments thread, 3 square score boxes, dynamic summary)
 │    └── ZohoReportModal.tsx (Employee / Team evaluation reports)

app/dashboard/zoho-evaluation/page.tsx (User Read-Only Portal wrapped in DashboardShell)
 ├── DashboardShell.tsx (User portal layout, sidebar navigation, activity tracking)
 ├── ZohoTillDateSummary.tsx (Personal Read-Only metrics: Done, In Progress, Delayed, Hours, Score)
 ├── ZohoDateFilterPicker.tsx (Period filter with Week, Month, Custom Range - matches admin screen)
 ├── Date-Wise Task Breakdown Cards (Date header, Project badge, clickable task name, read-only)
 └── ZohoTaskModal.tsx (Task evaluation details with hideZohoLink={true} removing Zoho deep-link)
```

### 6.2 Key UI Features
1. **Zoho-Style Filter Bar (`ZohoDateFilterPicker`)**:
   - Presets for Week (Monday-Sunday with ISO week number), Month (12-month calendar grid), and Custom Range.
   - Restricts selection of future periods to ensure integrity of evaluated work.
2. **Till-Date vs. Filter Metrics Differentiation**:
   - **Quick-Metric Bar (On-Screen Active Filter)**: Displays the statistics strictly for the selected filter period (`filterSummary`): Done Tasks, In Progress, Delayed Tasks, Logged Hours, and Filter Score for that week or month.
   - **Purple Button ("Till-Date Evaluation Report (Weekly Additions)")**: Displays continuous cumulative velocity metrics (`tillDateSummary`) from day one all the way up to **Today**, preserving the employee's true cumulative standing on record across all evaluated weeks, unaffected by browsing earlier historical months or date filters.
   - **Visual Cleanliness**: Multi-segment progress bar replaced with clean verbal metrics (`Cumulative Task Progress: X / Y Tasks Done [Z% Completed]...`); all references to "Dossier" standardized to "Report".
3. **Date-Grouped Task Cards**:
   - Grouped cleanly by date (e.g. `2026-10-30`).
   - Project name pill (e.g. `CKP Portal (Creole Knowledge Portal)`).
   - Clickable task title opening the task evaluation modal.
4. **Direct Zoho Task Link (Admin Screen)**:
   - An external icon button rendering `https://projects.zoho.com/portal/{portal_id}#taskdetail/{project_id}/{task_id}` opening in a new tab with `target="_blank" rel="noopener noreferrer"`.
5. **Read-Only Enforced User Experience (User Portal)**:
   - Regular users cannot edit evaluation criteria or trigger administrative bulk reports.
   - In `ZohoTaskModal`, the Zoho direct deep-link ("Open in Zoho") is completely removed for users via `hideZohoLink={true}`.
6. **Task Hours Tolerance with Buffer**:
   - Green: `actual <= planned + 5m` and `actual >= planned - 15m` (Within Buffer).
   - Gray: `actual == 0` (Not Logged — zero hours logged in Zoho Projects).
   - Orange: `actual < planned - 15m` (Early completion gap warning).
   - Red: `actual > planned + 5m` (Buffer exceeded / Overdue).
7. **URL Query State Persistence & Zero-Scroll Modal**:
   - In `ZohoEvaluationManager`, navigating into an employee's detailed task view automatically synchronizes `?tab=zoho&user={email}` to browser history. Page reloads and forward/back navigation accurately retain the selected user view.
   - `ZohoTaskModal` utilizes a compact, zero-scroll responsive layout featuring an executive KPI strip, 2-column actionable improvements checklist grid, and dedicated dismiss controls.

---

## 7. API Routes Specification

| Method | Endpoint | Access | Purpose |
| :--- | :--- | :--- | :--- |
| `GET`/`POST` | `/api/cron/zoho-evaluation` | Automated Cron (`CRON_SECRET`) | Monday to Friday 08:30 AM IST (`0 3 * * 1-5` UTC) morning crawl & Friday 10:00 PM IST (`30 16 * * 5` UTC) night crawl: ingests tasks, timelogs & comments, and executes comprehensive AI/heuristic evaluations. |
| `POST` | `/api/admin/zoho/sync` | Admin Session | Triggers on-demand manual mid-day synchronization of tasks, timelogs & comments from Zoho. |
| `POST` | `/api/admin/zoho/evaluate` | Admin / Worker | Runs Gemini AI evaluation on unevaluated tasks and calculates daily rollups. |
| `GET` | `/api/admin/zoho/users` | Admin | Fetches user list with their per-day tasks, evaluation scores, and Zoho deep-links. |
| `PATCH` | `/api/admin/zoho/users/daily-email` | Admin | Toggles automated 10 PM daily evaluation email for an individual user (`daily_email_enabled`). |
| `POST` | `/api/admin/zoho/send-evaluation-email` | Admin | On-demand manual evaluation email dispatch for selected users and their seniors for a given date. |
| `GET` | `/api/admin/zoho/summary` | Admin | Fetches the "Till Date Summary" metrics (done, pending, delayed, avg score). |
| `GET` | `/api/admin/zoho/reports/export` | Admin | Generates full evaluation report for filtered date range in JSON/PDF format. |
| `GET` | `/api/user/zoho/my-evaluations` | Authenticated User | Read-only endpoint returning personal tasks, daily summaries, comments, and till-date stats. |

### 7.1 User Portal Comments & Data Pipeline Architecture

To guarantee zero latency and prevent hitting Zoho Projects API rolling rate limits (`URL_ROLLING_THROTTLES_LIMIT_EXCEEDED: 100 requests per API in 2 minutes`):
1. **Direct DB Lookup**: `/api/user/zoho/my-evaluations` reads directly from Supabase PostgreSQL (`zoho_tasks` joined with `zoho_task_comments` and `zoho_task_evaluations`) filtered by `user_id.eq.${targetUserId}`.
2. **Comment Association**: Comments stored in `zoho_task_comments` (keyed by `zoho_task_id`) are eagerly loaded and mapped with `author_name`, `comment_content`, and `comment_added_time`.
3. **Modal Rendering**: When an employee opens a task modal in `/dashboard/zoho-evaluation`, `ZohoTaskModal` receives the mapped `task.comments` array, formatting timestamps and displaying complete work justification and evidence.
4. **Conditional Live Sync**: Live Zoho API sync is only invoked when `forceSync` (`?sync=true` or `?refresh=true`) is explicitly requested.

### 7.2 Daily Evaluation Email Reports & Reporting Seniors Notification Pipeline

Following each scheduled crawl (Monday-to-Friday 08:30 AM IST for previous workday evaluation, and Friday 10:00 PM IST onwards for Friday work evaluation), comprehensive task performance analysis emails are dispatched to each evaluated employee, their configured reporting seniors, and an executive consolidated team digest is delivered to administrators and managers:

1. **Reporting Senior Configuration**:
   - In Admin Portal (`/admin/dashboard` → Users tab), administrators can configure multiple senior email addresses (`senior_emails`) for any employee.
   - Senior emails are persisted in both `user_profiles.senior_emails` and `auth.users.user_metadata.senior_emails` for schema resilience.
2. **Email Service Integration**:
   - **Primary**: Google Workspace / Gmail SMTP via `nodemailer` (zero DNS configuration, 500-2,000 free emails/day).
   - **Secondary / Fallback**: Resend REST API (`RESEND_API_KEY`).
   - **Strict Day Filtering**: Only tasks scheduled/assigned strictly on that evaluation target date (`task_date === targetDate`) are processed and emailed.
3. **Exact Modal Popup Parity in User & Senior Email Reports**:
   - Directly mirrors the design, color scheme, and layout of `ZohoDailyEvaluationModal` and `ZohoTaskModal`:
   - **Header & Meta**: Calendar date badge, total tasks evaluated badge, employee name, role, and prominent overall day score badge with qualitative rating (`Excellent`, `Good`, `Needs Attention`).
   - **Time Breakdown**: Planned Time vs. Actual Time spent in clock H:MM format.
   - **Daily Executive Performance Summary**: 2-3 sentence AI evaluative summary.
   - **Accomplishments & Recommendations**: Clean side-by-side cards highlighting key strengths and areas for improvement.
   - **Task-Wise Cards**:
     - Project badge, clock hours (actual / planned), status badge, and individual task score pill (/10).
     - Full task title.
     - Tolerance badge (`Within Buffer`, `Early Gap`, `Buffer Exceeded`, `Not Logged`) and time score.
     - Work justification and comment alignment score (/10).
     - Per-task performance evaluation summary and actionable improvement bullets.
   - **Knowledge Portal Direct CTA**: One-click navigation link to review the full interactive evaluation on the Creole Knowledge Portal.

### 7.3 Consolidated Daily Team Performance Digest for Administrators & Managers

In addition to individual reports sent to employees and their reporting seniors, a single consolidated executive digest email is automatically compiled and dispatched daily to all configured Admin and Manager emails:

1. **Consolidated Table Structure**:
   - **Employee**: Full Name, Email, and Seniority badge (`Junior`, `Mid`, `Senior`, `Lead`).
   - **Total Tasks**: Total count of evaluated tasks for the day.
   - **Due / Delayed Tasks**: Count with colored badge highlighting overdue or delayed items.
   - **Completed / QA**: Completed count and QA review status breakdown.
   - **Hours Logged**: Actual logged hours vs planned hours (`e.g. 7.5h / 8.0h`).
   - **Score**: Overall Day Score (/10) with color-coded rating badge (`Excellent`, `Good`, `Needs Attention`).
   - **Reason & Performance Summary**: Evaluative justification explaining the score, key accomplishments, time adherence tolerance, and important notes.
2. **Admin Panel Management Tab (`/admin/dashboard` → Users → Admin & Manager Digest)**:
   - Dedicated sub-tab in User Management for configuring Admin & Manager digest recipients.
   - Streamlined multi-email tag input interface (enter email, press Enter or comma to add tag chip).
   - Removed legacy complex user creation forms and recipient tables per UX requirements.
   - **Explicit Opt-in Rule**: Database site admin accounts (`user_profiles.role = 'admin'`) are system/testing accounts and are **never** included automatically. Daily digest emails are dispatched **strictly** to the email addresses explicitly configured in this field.
   - Backed by `public.admin_digest_recipients` table with RLS security policies, coupled with a resilient dual-tier fallback to Supabase Auth user metadata via `lib/zoho/digest-recipients-store.ts` ensuring immediate zero-downtime operation even before SQL migrations are applied in PostgREST.
   - Instant "Trigger Today's Digest Now" action button calling `POST /api/admin/zoho/send-digest-email` to evaluate and dispatch today's team digest on demand.
3. **Automated 10:00 PM IST Cron Execution**:
   - `runDailyZohoEvaluationCron` automatically compiles all evaluated users into `DailyDigestUserRow[]` and dispatches `sendDailyDigestEmail` to all active digest recipients.

### 7.4 Admin Panel Controls for Daily Evaluation Emails

Administrators have granular, selective control over daily evaluation emails directly within the Admin Panel:
1. **Per-User 10 PM Notification Toggle**:
   - In **User Management** (`/admin/dashboard` → Users), each user card displays a badge indicating their evaluation email status (`Active` or `Disabled`).
   - The user edit drawer contains a dedicated toggle switch: `Enable 10 PM Daily Evaluation Email Report`.
   - In **Zoho Evaluation Manager**, each user row features an inline quick toggle button (`10 PM Mail: Active / Off`) communicating directly with `PATCH /api/admin/zoho/users/daily-email`.
2. **Selective Batch Email Dispatch**:
   - Administrators can select one, multiple, or all users via checkboxes on the Zoho Evaluation user table.
   - A sticky toolbar action button displays `Send Email (X)` when users are selected.
   - Clicking `Send Email (X)` triggers `POST /api/admin/zoho/send-evaluation-email`, instantly evaluating and delivering today's evaluation report directly to the selected employees and their configured reporting seniors.
3. **Cron Automatic Exclusion**:
   - The automated 10 PM IST cron job (`/api/cron/zoho-evaluation` via `runDailyZohoEvaluationCron`) strictly filters users where `dailyEmailEnabled !== false`. Users whose toggle is set to `Off` are automatically skipped during daily email distribution.
4. **Tab State & URL Persistence on Refresh**:
   - In **Admin Dashboard** (`/admin/dashboard`), tab navigation automatically synchronizes with browser URL query parameters (`?tab=zoho`, `?tab=ai-interviews`, `?tab=users`, `?tab=submissions`, `?tab=sources`) and `localStorage`.
   - Refreshing the browser preserves the active tab (e.g. Zoho Evaluation or AI Interview) instead of reverting to Blog Sources.
   - Direct friendly routes (`/admin/zoho`, `/admin/zoho-evaluation`, `/admin/ai-interview`) cleanly redirect to `/admin/dashboard?tab=...` via `next.config.ts`.

---

## 8. Security, Error Handling & SonarQube Compliance

1. **SonarQube Prevention**:
   - All number validations use `Number.isNaN(val)` and `Number.isFinite(val)` (`typescript:S7773`).
   - String normalization avoids nested greedy regular expressions (`typescript:S8786`).
   - Pure React 19 functional state patterns without synchronous state updates in `useEffect`.
2. **Access Control**:
   - Supabase Row Level Security ensures non-admin users cannot query colleague evaluations or trigger syncs.
3. **Zoho Free Tier Rate Limiting**:
   - Internal token bucket with backoff ensures no more than 30 API calls per minute.
   - Sync service persists `last_synced_at` timestamp per user to fetch only modified records.

---

## 9. UI Architecture & Modal Presentation Standards

1. **Wider Modal Architecture (`max-w-5xl xl:max-w-6xl`)**:
   - All evaluation dialogs (`ZohoDailyEvaluationModal`, `ZohoTaskModal`, and `ZohoReportModal`) utilize an expansive `max-w-5xl xl:max-w-6xl` responsive container.
   - On desktop screens, this provides ~540px width per column in two-column split audits, eliminating cramped layouts, badge wrapping, and text squishing.
2. **Horizontal Overflow Prevention (`overflow-x-hidden`)**:
   - The task list scroll area strictly specifies `overflow-x-hidden` alongside `overflow-y-auto` to prevent horizontal scrollbars on desktop browsers.
   - Each task card uses a structured two-row responsive layout:
     - **Row 1**: Project tag, clock hours (`H:MM hrs`), status pill, AI score badge, and Zoho deep link.
     - **Row 2**: Full-width task title (`w-full truncate block text-left`) with clean hover states and drilldown interaction into individual task evaluations.

---

## 10. Dedicated Weekly Performance Hub & Separation from Daily Audits

1. **Daily Evaluation vs Weekly Evaluation Scope Separation**:
   - The **Daily Evaluation Modal** (`ZohoDailyEvaluationModal`) strictly focuses on that single calendar day:
     - Cumulative Planned Time, Actual Spent, and Tolerance Status in clock `H:MM` format.
     - List of tasks evaluated for that day with one-click drilldown into single-task audits.
     - Daily score out of 10, Time Adherence (out of 10), Work Justification (out of 10), and Work Status.
     - **Daily Performance Evaluation & Actionable Insights**: Key accomplishments and targeted improvement areas for that day.
     - **Explicit Design Rule**: Weekly throughput progress bars (`X / Y Tasks Done`) and `% Repetitive` indices are **NEVER shown in Daily Evaluation**; they belong exclusively in the Weekly Evaluation Hub.
2. **Weekly Performance & Evaluation Report (`ZohoWeeklyEvaluationModal`)**:
   - Triggered via the prominent **`✨ Weekly Evaluation Report [XX/100]`** gradient button on the employee profile summary header (redundant secondary text links removed for visual simplicity).
   - Houses the **6 Cumulative Add-On Cards**: Done Tasks (strictly Closed/Completed), In QA Review (submitted for QA testing), In Progress, Delayed Tasks, Logged Hours, and Overall Score (0–100 scale).
   - **Task Status Separation**: `Done Tasks` strictly reflects tickets that have reached `Closed` or `Completed` state. Tasks currently undergoing quality audit are cleanly tracked under `In QA Review` (`qaReviewTasks`), eliminating ambiguity between code completion and final sign-off.
   - Houses the **Weekly Task Completion Bar** (`X / Y Tasks Closed` with segmented distribution including In QA Review and In Progress counts).
   - Houses the **Weekly Repetitive Task Rate** (`% Repetitive`).
   - Houses the **3-Paragraph Executive Performance Summary** for This Week (Current Sprint).
   - Houses the **Continuous Week-Over-Week Append Timeline**: Past completed weeks append chronologically below the active sprint (`Week 44` $\rightarrow$ `Week 43` $\rightarrow$ `Week 42`), dynamically updating cumulative totals without replacing previous history.

3. **Duration & Comment Synchronization Precision**:
   - Timelogs in `08:15` or decimal `8.25` / `8.15` format map strictly to `8:15 hrs` clock time without artificial 10-minute inflation.
   - Comment ingestion inspects all Zoho comment schema keys (`comment`, `comment_content`, `content`, `description`, `notes`) and safely parses international/Indian timestamps (`DD-MM-YYYY hh:mm a`), preventing comment omission or evaluation penalties.

---

## 11. Admin Zoho Evaluation Navigation & User-Scoped Filtering

1. **Outer View (All Users Dashboard)**:
   - Displays a clean list of active Zoho developers, with search-by-email and live Zoho synchronization.
   - Multi-select dropdowns and outer date filters are removed to eliminate ambiguity.
   - Includes individual 12:30 PM automated daily email toggles per developer.
2. **Inner View (Inspecting a Developer)**:
   - Back arrow icon button (`←`) enables instant return to the all-users list.
   - Developer identity (Name, Email, Role, Seniority & Experience badge, AI Subscriptions) sits cleanly in the header with streamlined profile information (redundant manual sync action removed in favor of automated cron sync).
   - Positioned directly below the identity header is the dedicated period filter (`ZohoDateFilterPicker` supporting Week, Month, and Custom Date Range) alongside the **Generate Report** action.
   - Changing the period displays an immediate animated loader (`RefreshCw` spinner and dedicated loading state) across the filter bar, summary metrics, and task activity list, disabling actions until calculations complete for maximum UX responsiveness.
   - Blue Button (**Generate Report**): Generates a dedicated period evaluation report specifically scoped to the selected range/month/week.
   - Purple Button (**Weekly Evaluation Report**): Displays the continuous till-date report up to the present current week with cumulative scorecards and past weeks appended.

---

## 12. Admin & Manager Daily Digest & Enhanced Email Presentation Standards

### 12.1 Daily Evaluation Email Overhaul (Modal UI Mirroring)
1. **Identical Visual Design to Modal Popup**:
   - The daily employee evaluation email (`lib/email/templates/daily-evaluation-email.ts`) strictly mirrors the layout and components of `ZohoDailyEvaluationModal`:
     - **Header Bar**: Branded top accent, Date badge (`📅 YYYY-MM-DD`), Task count, Employee name & role, and hero Day Score badge (`X.X/10`) with rating label (`Excellent`, `Good`, `Needs Attention`).
     - **4-Card Metric Grid**: Planned Time (`8:00 hrs`), Actual Spent (`8:00 hrs`), Completed Tasks (`3 / 3`), and Day Score.
     - **Streamlined Metric Presentation**: Removed redundant text summary banner to eliminate duplication with the 4-card metric grid above.
     - **Key Accomplishments & Areas for Improvement**: Side-by-side green and amber callout cards with clear bullet lists.
     - **Structured Task Cards**: Each task rendered in its own bounded card featuring project badge, clock duration (`⏱ 4:00 hrs / 4:00 hrs`), Zoho status pill, task score (`/10`), adherence tolerance strip, performance evaluation note, and concise actionable improvement bullet list (capped at 4–5 short, direct pointers in user-friendly language).
2. **100% Email Client Compatibility**:
   - Built exclusively with nested HTML tables (`<table role="presentation">`) and inline styles.
   - Eliminates unsupported CSS flexbox and grid, preventing layout breakage and text squishing in Gmail Web, Gmail Mobile, Apple Mail, and Outlook.
3. **8.0 Hours Standard Planned Time Resolution**:
   - Implements `extractPlannedMinutesFromTask` in `lib/zoho/client.ts`:
     - Checks explicit Zoho duration/work fields.
     - Parses bracketed hours in task titles (`[4 hours]`, `[2 hours]`).
     - Parses suffix hours (`4 hrs`, `4hrs`, `2h`).
     - Prevents omissions when duration is 0 or unassigned, ensuring full-time developers' planned hours accurately total 8.0 hours.

### 12.2 Admin & Manager Team Digest
1. **Consolidated Daily Email**:
   - Delivered daily at 10:00 PM IST to authorized administrators and managers configured in the Admin Portal.
   - Removed aggregate KPI metric cards strip (`Members`, `Total Tasks`, `Completed`, `Due / Delayed`, `Hours Logged`) and header subtitle for a clean, scannable layout.
   - **Streamlined 6-Column Member Table**:
     1. **User Email**: Employee email address only.
     2. **Total Tasks**: Count of tasks assigned/added for the day.
     3. **Task Status**: Explicit status for each task (e.g. `In QA Review`, `In Progress`, `Closed`).
     4. **Logged Hours**: Total logged hours for the day (`X.Xh`).
     5. **Total Score**: Clean numerical score badge (`X.X/10`) without subjective text labels ("Excellent", "Good").
     6. **Evaluation Summary**: Clear, to-the-point summary structured into **3-4 concise bullet pointers**:
        - **Done**: What was delivered or worked on (tasks finished / submitted to QA / hours logged).
        - **Pending**: What was not finished, overdue, or awaiting review (e.g. QA verification, delays).
        - **Why this score**: Clear rationale explaining the score breakdown (on-time execution, comment depth, or deductions).
        - **Action**: Direct actionable recommendation / next step (e.g. follow up with QA, log missing timelogs).
   - Rendered using responsive bullet lists (`<ul>` / `<li>`) with bold prefix tags in HTML and indented bullets in plain-text format.

### 12.3 Robust Cron Task & Comment Retrieval Architecture
1. **Open and Historical Task Multi-Querying**:
   - Both `runDailyZohoEvaluationCron` and `syncLiveZohoTasks` query `fetchZohoUserTasks` with `status='open'` alongside general tasks.
   - Prevents Zoho Projects REST API oldest-first default ordering from truncating recent active tasks beyond the 100-item page boundary.
   - Incorporates existing database tasks for the targeted date (`task_date = targetDate`) as a fallback safeguard so no assigned task is omitted from evaluation.
2. **Dual Date-Format Resolution**:
   - Correctly parses both ISO `YYYY-MM-DD` and Zoho standard `MM-DD-YYYY` formats across `start_date`, `end_date`, `created_time`, and task title regex patterns, eliminating off-by-one or swapped month-day comparison failures.
3. **Resilient OAuth Token Caching**:
   - Combines module-level in-memory cache with safe filesystem cache (`/tmp/.zoho_token_cache.json`).
   - Ensures sub-processes, worker restarts, and CLI triggers reuse unexpired tokens without triggering Zoho's 400 rate limit ("too many requests continuously").

### 12.4 Portal URL Resolution & User Dashboard Navigation
1. **Dynamic Host Resolution**:
   - Both `daily-evaluation-email.ts` and `daily-digest-email.ts` resolve the base URL using `payload.portalUrl || process.env.APP_URL || process.env.NEXT_PUBLIC_APP_URL || 'http://localhost:3000'`.
   - Strips trailing slashes cleanly and prevents hardcoded production domain fallbacks from breaking local and staging environments.
2. **User Dashboard Zoho-Only Tab Menu Architecture**:
   - In `DashboardShell.tsx`, the user dashboard navigation menu strictly isolates and displays **only the Zoho tab** (`ZOHO_ONLY_TABS`), hiding all other legacy tabs (Daily Blog, Past Blogs, Activity Tracker, Leaderboard, Blog Roulette) from normal user navigation.
   - The blog-related sidebar widgets (**Reading Streak** card and **This Week** weekly activity widget) are also hidden by default in user dashboard mode.
   - Any access to `/dashboard` automatically redirects to `/dashboard/zoho-evaluation` so employees immediately land on their Zoho evaluation and task planning workspace.
   - For preview/testing environments requiring full tab navigation, optional `showAllTabs` and `showWidgets` props are supported while maintaining default Zoho-only isolation for all user dashboard sessions.
3. **User Dashboard Zoho Screen Minimalist Layout**:
   - In `app/dashboard/zoho-evaluation/page.tsx`, the top navigation header and summary area have been streamlined:
     - **Removed Back Icon**: Eliminated the redundant `<ArrowLeft>` back button.
     - **Removed Title & Subtitle**: Removed `"Zoho"` and `"Plan next-day deliverables and inspect daily AI performance evaluations"`.
     - **Sub-Tabs Positioned on Left with Period Filter on Right in See Evaluation**: Positioned `"Add Tomorrow's Task"` and `"See Evaluation"` sub-tabs on the left, while placing the **Period Filter** (`Period:` + `ZohoDateFilterPicker`) on the right side of the exact same row (`justify-between`), shown exclusively in the `"See Evaluation"` tab (and hidden in `"Add Tomorrow's Task"`), replacing the lower redundant period card.
     - **Retained User Details & Core Metrics, Removed Till-Date Evaluation Report Button**: Preserved the user details (employee name, email, role, experience level, AI tool subscriptions) and task metrics (Done Tasks, In QA Review, In Progress, Delayed Tasks, Logged Hours, Score), but strictly removed the **"Till-Date Evaluation Report (Weekly Additions)"** purple button and modal trigger on the user dashboard by omitting `onOpenWeeklyReport`.
4. **User Dashboard Zoho Tab Linking**:
   - The primary CTA button ("View in Knowledge Portal &rarr;") routes users directly to `/dashboard/zoho-evaluation`, which is the user portal's dedicated Zoho Evaluation tab within `DashboardShell`.
   - Added seamless redirect in `DashboardShell.tsx` from `/dashboard?tab=zoho` to `/dashboard/zoho-evaluation` and in `next.config.ts` from `/dashboard/zoho` to `/dashboard/zoho-evaluation`.
5. **Deep-Link Authentication Preservation**:
   - In `middleware.ts`, unauthenticated requests to `/dashboard/zoho-evaluation` preserve the target path in the login query parameter: `/?next=%2Fdashboard%2Fzoho-evaluation`.
   - `app/page.tsx` forwards `next` through OAuth redirects (`options.redirectTo`), and `app/auth/callback/route.ts` honors `next` so users land directly on their Zoho evaluation after completing authentication.

### 12.5 Metric Card Task Popups & Task Status Separation
1. **Separation of Done vs. In QA Review**:
   - **Done Tasks**: Strictly isolated to closed or completed tickets (`status.includes('closed') || status.includes('completed')`).
   - **In QA Review**: Tasks actively submitted for QA verification (`status.includes('qa') || status.includes('review') || task.isQAReview`).
   - Prevents tickets awaiting quality assurance signoff from inflating the finalized completion count.
2. **Dedicated Task Popups on Scorecard Cards**:
   - The main **Evaluated Task Breakdown** table at the bottom of the modal by default always displays the complete, unfiltered list of all tracked tasks across evaluated weeks.
   - When a user clicks any of the 4 cumulative metric cards (`DONE TASKS`, `IN QA REVIEW`, `IN PROGRESS`, `DELAYED TASKS`), a dedicated **popup card dialog** pops up in focus.
   - The popup card features category-specific iconography, total task counter badges, contextual descriptions, and a scrollable table displaying the matching tasks with their actual/planned hours, Zoho status, and evaluation scores.
   - Closing the popup card (via the `Close` button, top `X`, backdrop click, or `Escape` key) returns the user seamlessly to the report modal without disturbing the full breakdown list below.

### 12.6 Dark Mode Contrast and UI Hover Architecture
1. **Standardized Dark Surface Palette**:
   - Eliminated non-standard / undefined Tailwind color shades (such as `zinc-750` and `zinc-850`) that previously caused fallback regressions where rows or buttons turned blinding white (`hover:bg-zinc-50`) in dark mode.
   - Standardized interactive hover states to `dark:hover:bg-zinc-800/80` for user roster rows and `dark:hover:bg-zinc-700` for secondary utility buttons.
   - Preserved high-contrast accessibility: hover states highlight user emails, action labels, and icons in Creole brand cyan (`#34c4f2`) while maintaining dark charcoal backgrounds and crisp text readability.

### 12.7 Simplified Performance Metrics Naming
1. **Plain-English Task Completion Ratio**:
   - Replaced abstract jargon ("Completion Velocity") with direct, intuitive terminology: **"Tasks Completed"**.
   - Displays clear ratio of genuinely finished tasks vs. total tasks given (`Completed / Given (Pct%)`), explicitly excluding tickets still under QA Review or actively In Progress.
2. **Intuitive Delayed Tasks Metric**:
   - Replaced technical jargon ("Schedule Adherence") with clear label: **"Delayed Tasks"**.
   - Directly displays the count and proportion of tasks that exceeded their planned duration and time tolerance buffer.

### 12.8 Decimal Years of Experience Support & Unified Resolution
1. **Manual Decimal Entry in User Management**:
   - In `components/user-management.tsx`, the "Years of Experience" input supports manual entry of decimal numbers (e.g. `2.5`, `3.5`, `0.5`) using `<input type="number" step="any" min="0">`.
   - Form state handles intermediate string values during typing to prevent React controlled state from truncating decimal points or dropping trailing dots (`3.`).
2. **Database & Auth Metadata Storage**:
   - Migration `20261106000000_alter_years_of_experience_to_numeric.sql` alters `user_profiles.years_of_experience` to `NUMERIC(4, 1)`.
   - `/api/admin/users` parses the experience value using `Number.parseFloat(...)` and synchronizes it into Supabase Auth `user_metadata` (schema-free float storage) with a defensive fallback for Postgres integer columns if migration has not yet executed.
3. **Unified Resolution Across All Zoho Evaluation Endpoints**:
   - All evaluation pipelines (`/api/admin/zoho/users`, `/api/user/zoho/my-evaluations`, `/api/admin/zoho/send-digest-email`, `/api/admin/zoho/send-evaluation-email`, `lib/zoho/cron.ts`, `lib/zoho/sync.ts`) check `authUser.user_metadata.years_of_experience` first before falling back to `user_profiles.years_of_experience`.
   - Eliminates display discrepancies between Admin Console Users tab and Zoho Evaluation tab, ensuring both consistently show the exact decimal experience (e.g. `Mid (3.5 yrs)`).
4. **Refreshment & Break Task Exclusion**:
   - Tasks identified as breaks, tea/coffee time, or company refreshment entries (e.g. "Tea Break", "Snacks", "Lunch") via `isRefreshmentTask(...)` are automatically excluded from performance evaluations and velocity rollups.

### 12.9 Unified Date → Tasks Evaluation Report Hierarchy (`ZohoReportModal`)
1. **Single Cohesive Date-by-Date Structure**:
   - In `components/zoho/zoho-report-modal.tsx`, eliminated the disconnected two-table format (which previously showed a daily hours summary with cramped truncated task names, followed by a flat task table with no dates).
   - Replaced with a unified **Date → Tasks** layout: each evaluated day has an independent card displaying:
     - **Date Header Bar**: Formatted date (`Wed, 07 Oct 2026`), ISO date badge (`[2026-10-07]`), daily task count, hours logged vs. 8h capacity, overtime/undertime variance, miniature progress bar, and authoritative Day Score (`/ 10`).
     - **Nested Task Table**: Renders the complete task details for that date: Task Name with clickable Zoho Projects link icon (`↗`), Project Name pill, Actual vs. Planned hours (`formatMinutesToClock`), live Zoho status badge, and individual task score with color-coding.
2. **Total Rollup Summary Bar**:
   - Renders a clean consolidated rollup at the bottom showing total active days, total actual hours logged, target period capacity hours, capacity utilization percentage, and composite period score.
3. **Print & PDF Optimization**:
   - Structured with `break-inside-avoid` on daily cards to prevent awkward breaks across pages during print and PDF generation.

### 12.10 Zoho Timesheet Logged Hours Parsing & Exact Clock Display Architecture
1. **Zoho Projects Timesheet Log Representation**:
   - In Zoho Projects, timesheet logs are exported and formatted in `H.MM` (e.g., `4.25` representing 4 hours and 25 minutes, `2.02` representing 2 hours and 2 minutes, and `0.07` representing 0 hours and 7 minutes).
   - The digits following the decimal point represent literal clock minutes (`MM`), not decimal hundredths of an hour.
2. **Discrepancy Root Causes**:
   - **Postgres Generated Column**: In the database schema, `zoho_daily_task_items.actual_minutes` was defined as `ROUND(actual_hours * 60)`. When storing `4.25`, Postgres computed `4.25 * 60 = 255` minutes (`4:15`) instead of 265 minutes (`4:25`). Similarly, `0.07` was computed as `0.07 * 60 = 4.2` minutes (`0:04`) instead of 7 minutes (`0:07`).
   - **Sub-Hour Zero Handling**: `parseDurationToMinutes` previously checked `if (hours > 0 && mins <= 59)`, skipping durations less than 1 hour where `hours === 0` (e.g., `0.07`), forcing them down the floating-point fallback path.
   - **Legacy Fractional Minute Overrides**: Hardcoded fraction mappings (such as converting all `.25` endings to 15 minutes) incorrectly mutated valid timesheet logs like `4.25` into `4:15`.
3. **Unified Resolution & Architecture**:
   - **Enhanced Client Parsing (`lib/zoho/client.ts`)**:
     - `parseZohoTimesheetHours`: Correctly handles both string and numeric inputs, supporting `hours >= 0 && mins <= 59`. Accurately translates `4.25` -> 265 mins (`4:25`), `0.07` -> 7 mins (`0:07`), and `2.02` -> 122 mins (`2:02`), while preserving targeted backward compatibility for legacy decimal inputs.
     - `formatZohoDurationToClock`: Converts durations directly into clock strings (`H:MM`) without floating-point distortion.
   - **API Layer Normalization (`app/api/user/zoho/my-evaluations/route.ts`, `app/api/admin/zoho/users/route.ts`)**:
     - `buildTaskItemWithEvaluation`: Recomputes `actualMins` and `plannedMins` via `parseZohoTimesheetHours(item.actualHours)` whenever the Postgres column reflects the decimal calculation (`actual_minutes === Math.round(actual_hours * 60)`).
     - Rollup hours (`tillDateTotalHours`, `activeTotalHours`) accumulate accurate minutes and divide by 60 for exact fractional hour representations.
   - **Sync & Ingestion Pipeline (`lib/zoho/sync.ts`, `lib/zoho/cron.ts`)**:
     - Ingestion preserves exact `H.MM` strings in `actualHours` and `plannedHours` and supplies accurate `actualMinutes` directly to downstream consumers.
   - **Component Rendering**:
     - Modals and task cards (`ZohoDailyEvaluationModal`, `ZohoTaskCard`, `ZohoTaskModal`) aggregate and display exact logged times matching Zoho Projects.
- `ZohoDailyEvaluationModal` displays an interactive **Task Details** panel in place of legacy bulleted accomplishment/improvement lists, allowing administrators and developers to inspect task descriptions, status, clock time, and progress comments directly.




### 12.11 Overall Performance Report Modal Redesign & Multi-Page PDF Printing (`ZohoWeeklyEvaluationModal`)
1. **Header Normalization & CKP Portal Onboarding Date**:
   - Replaced the top weekly period date badge with an authoritative **`CKP Onboarded: [Date]`** tag, pulling the user's actual CKP Portal registration date (`user_profiles.created_at` or `auth.users.created_at`).
   - Modal title renamed from `Weekly Performance & Evaluation Report (Cumulative)` to **`Overall Performance`**.
   - Removed legacy subtitle text.
2. **6-Tier Canonical Zoho Status Scorecard**:
   - Replaced fixed status cards with the 6 canonical Zoho statuses:
     - 🟣 **Backlog**: Tasks queued or pending sprint allocation.
     - 🟡 **In Progress**: Active development tickets.
     - 🔵 **In QA Review**: Tickets undergoing quality assurance or code review.
     - 🟢 **Completed**: Closed/completed deliverables.
     - 🔴 **Delay & Incomplete**: Tickets delayed past allowable buffer limits.
     - 🟠 **Delayed due to client**: Tickets blocked awaiting external client sign-off or feedback.
   - Interactive: Clicking any card opens a dedicated popup dialog filtering tasks strictly by that Zoho status.
   - Removed cumulative progress and repetitive rate subtitle bar.
3. **Dynamic One-Paragraph Till-Date Performance Summary (`generateSimpleTillDateSummary`)**:
   - Synthesizes an executive summary into **one single concise, natural paragraph** in simple, everyday language.
   - **Zero Stat Repetition**: Does not repeat counts or statistics already visible on the status cards above (e.g. no "completed 129 tasks" or "(58 delayed tasks past buffer limits)").
   - **Dynamic Per User**: Analyzes weekly trends across all recorded weeks to pinpoint the specific area where the user is constantly lacking (schedule overruns, external client blockers, scope repetition, or sparse task logging) and couples it with straightforward, actionable advice.
4. **Weekly Performance Breakdown Table with 10-Week Pagination**:
   - Features clean pagination displaying 10 weeks per page with intuitive `Previous`, `Next`, and page numbers.
   - Shows Week Number & ISO date period, Actual vs. Planned hours logged, Status badge breakdown, and Authoritative weekly score (`/ 100`).
5. **Full Multi-Page PDF Printing**:
   - Added global `@media print` rules setting container styles to `position: static`, `overflow: visible`, and `max-height: none`.
   - Action buttons (`Print / PDF`, `X`, `Close Report`) and pagination controls are hidden during print (`print:hidden`, `print-hide`).
   - Automatically renders all weeks during print execution, ensuring browsers paginate the complete report across multiple pages without scroll cropping.

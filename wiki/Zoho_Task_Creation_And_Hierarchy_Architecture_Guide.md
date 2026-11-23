# Zoho Projects Task Hierarchy & Portal Integration Guide
*Real-World Creole Workflow: Week-Wise Allocated Tasks, User Sub-Tasks, "Others" Fallback & Portal Automation*

---

## 📌 1. Real-World Creole Zoho Structure Explained Simply

In Creole Studios' active Zoho Projects, weekly tasks are managed with **budgeted hours per developer** using this exact structure:

### 1.1 The 3-Tier Real-World Hierarchy:

```mermaid
graph TD
    Main["📁 Level 1: Weekly Main Task\nW47-site development and testing ( priya 10, krunal 10, others 20 )\nid: 1892000000099001"]

    subgraph "Level 2: Sub-Tasks (Budget & Buckets)"
        Sub_Priya["👤 priya 10\nid: 1892000000099002"]
        Sub_Krunal["👤 krunal 10\nid: 1892000000099003"]
        Sub_Others["👥 others 20\nid: 1892000000099004"]
        Sub_Placeholder["📌 placeholder task\nid: 1892000000099005"]
    end

    subgraph "Level 3: Actual Work Tasks"
        Task_Priya["📝 Priya's Task: Fix profile upload bug [3.0 hrs]\nparent_id: 1892000000099002\nperson_responsible: Priya Zoho ID"]
        Task_Krunal["📝 Krunal's Task: Optimize SQL queries [4.0 hrs]\nparent_id: 1892000000099003\nperson_responsible: Krunal Zoho ID"]
        Task_Aman["📝 Aman's Task: Setup test runner [2.5 hrs]\nparent_id: 1892000000099004\nperson_responsible: Aman Zoho ID"]
    end

    Main --> Sub_Priya
    Main --> Sub_Krunal
    Main --> Sub_Others
    Main --> Sub_Placeholder

    Sub_Priya --> Task_Priya
    Sub_Krunal --> Task_Krunal
    Sub_Others --> Task_Aman

    classDef main fill:#0f766e,stroke:#2dd4bf,stroke-width:2px,color:#fff;
    classDef sub fill:#4338ca,stroke:#818cf8,stroke-width:2px,color:#fff;
    classDef task fill:#854d0e,stroke:#facc15,stroke-width:2px,color:#fff;

    class Main main;
    class Sub_Priya,Sub_Krunal,Sub_Others,Sub_Placeholder sub;
    class Task_Priya,Task_Krunal,Task_Aman task;
```

---

## 2. Parameter Mapping for Each Level

### Level 1: Weekly Main Task (Parent)
* **Name Format**: `W{WeekNumber}-{Project/Sprint Description} ( {user1} {hrs1}, {user2} {hrs2}, others {hrs3} )`
  * Example: `W47-site development and testing ( priya 10,krunal 10, others 20 )`
* **`parent_id`**: `null` (None, since it's the top parent).
* **Zoho Task ID**: Let's say `1892000000099001`.

---

### Level 2: Sub-Tasks Under the Weekly Main Task
Under `1892000000099001`, the following sub-tasks exist:
1. `priya 10` (`id`: `1892000000099002`) &rarr; Priya's allocated 10 hrs bucket.
2. `krunal 10` (`id`: `1892000000099003`) &rarr; Krunal's allocated 10 hrs bucket.
3. `others 20` (`id`: `1892000000099004`) &rarr; General bucket for any team member not explicitly named.
4. `placeholder task` (`id`: `1892000000099005`) &rarr; Project management placeholder.

All these Level 2 subtasks have:
* **`parent_id`**: `1892000000099001` (Weekly Main Task ID).

---

### Level 3: Adding the Respective User Task via CKP Portal

When a developer submits a task in the portal, which parameters are used?

#### Case A: If Priya enters a task:
* The portal identifies user = `"Priya"` &rarr; Matches subtask **`priya 10`** (`id`: `1892000000099002`).
* **Parameters sent to Zoho API (`POST /tasks/`)**:
  * `name`: `"Fix user profile upload bug [3.0 hrs]"`
  * **`parent_id`**: **`1892000000099002`** *(ID of `priya 10` subtask)*
  * **`person_responsible`**: `priya_zoho_user_id` *(Priya's own Zoho account ID)*
  * `duration`: `"03:00"`
  * `start_date`: `"11-17-2026"`

#### Case B: If Krunal enters a task:
* The portal identifies user = `"Krunal"` &rarr; Matches subtask **`krunal 10`** (`id`: `1892000000099003`).
* **Parameters sent to Zoho API (`POST /tasks/`)**:
  * `name`: `"Optimize database queries [4.0 hrs]"`
  * **`parent_id`**: **`1892000000099003`** *(ID of `krunal 10` subtask)*
  * **`person_responsible`**: `krunal_zoho_user_id` *(Krunal's Zoho account ID)*
  * `duration`: `"04:00"`
  * `start_date`: `"11-17-2026"`

#### Case C: If ANY OTHER USER (e.g. Aman / Srushti / Rahul) enters a task:
* The portal detects user = `"Aman"`.
* Subtasks list has: `priya 10`, `krunal 10`, `others 20`, `placeholder task`.
* Aman is not Priya or Krunal &rarr; **Automatic fallback to `others 20`** (`id`: `1892000000099004`).
* **Parameters sent to Zoho API (`POST /tasks/`)**:
  * `name`: `"Setup automated CI test runner [2.5 hrs]"`
  * **`parent_id`**: **`1892000000099004`** *(ID of `others 20` subtask!)*
  * **`person_responsible`**: **`aman_zoho_user_id`** *(Still assigned to Aman!)*
  * `duration`: `"02:30"`
  * `start_date`: `"11-17-2026"`

> [!NOTE]
> Even though Aman's task is nested under `others 20`, the `person_responsible` is set to **Aman's own Zoho ID**. This ensures the task appears in Aman's personal timesheet, counts towards Aman's evaluation in CKP, and maintains the project's overall `others` budget in Zoho!

---

## 3. The Portal's Matching Algorithm (Logic in Code)

Here is how the portal determines the correct `parent_id` in 4 simple lines of code:

```typescript
// 1. Fetch all Level 2 subtasks under the Weekly Main Task
const subtasks = await getZohoSubtasks(portalId, projectId, weeklyMainTaskId);
// subtasks = [
//   { id_string: '1892000000099002', name: 'priya 10' },
//   { id_string: '1892000000099003', name: 'krunal 10' },
//   { id_string: '1892000000099004', name: 'others 20' },
//   { id_string: '1892000000099005', name: 'placeholder task' }
// ]

// 2. Extract logged-in user's first name (e.g., "priya")
const userFirstName = currentUser.name.trim().split(' ')[0].toLowerCase();

// 3. Find specific user subtask (e.g., name starts with "priya ")
let targetSubtask = subtasks.find(sub => {
  const cleanName = sub.name.trim().toLowerCase();
  return cleanName.startsWith(userFirstName + ' ') || cleanName === userFirstName;
});

// 4. Fallback Rule: If user is not Priya or Krunal, assign to "others"
if (!targetSubtask) {
  targetSubtask = subtasks.find(sub => 
    sub.name.trim().toLowerCase().startsWith('others')
  );
}

// targetSubtask.id_string is the exact parent_id used for Level 3!
const parentIdForNewTask = targetSubtask.id_string;
```

---

## 4. How Do We FIND This Task Later?

When Priya, Krunal, Aman, or an Admin wants to view or evaluate tasks in CKP:

| Method | Zoho Parameter Used | How It Works |
|---|---|---|
| **By User** | `GET /portal/{portal_id}/mytasks/?owner={zoho_user_id}` | Returns all tasks where that user is `person_responsible`. Even if Aman's task is under `others 20`, it returns Aman's task directly! |
| **By Subtask Folder** | `GET /projects/{project_id}/tasks/{subtask_id}/subtasks/` | If you want to see all tasks under `priya 10` or under `others 20`. |
| **In Portal Database** | `SELECT * FROM zoho_tasks WHERE user_id = :userId` | Instant lookup from Supabase database without making extra Zoho API calls. |

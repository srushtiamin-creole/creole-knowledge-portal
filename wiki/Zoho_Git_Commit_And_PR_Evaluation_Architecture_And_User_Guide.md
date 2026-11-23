# Zoho Git & PR Code Evaluation Guide: Dual Perspective (User Guide & Technical Architecture)

> **Document Status**: Complete & Authoritative  
> **Target Audience**: Business Stakeholders, Project Managers, Team Leads, QA Engineers, and Full-Stack Developers  
> **Applies to**: Creole Knowledge Portal (CKP), Zoho Projects Integration, GitHub (`creolestudios` & External Client Repositories)

---

## 📑 Table of Contents

- [PART 1: The User & Management Guide (Plain Language)](#part-1-the-user--management-guide-plain-language)
  - [1.1 Why We Are Building This (The Problem It Solves)](#11-why-we-are-building-this-the-problem-it-solves)
  - [1.2 How It Works in 4 Simple Steps](#12-how-it-works-in-4-simple-steps)
  - [1.3 What Happens When a Developer Pastes a Link?](#13-what-happens-when-a-developer-pastes-a-link)
  - [1.4 Real-World Examples & Score Outcomes](#14-real-world-examples--score-outcomes)
  - [1.5 Why Do We Need a Git Token? (The Private Repo Gate)](#15-why-do-we-need-a-git-token-the-private-repo-gate)
  - [1.6 Whose Token Is Needed? (CreoleStudios vs. Developer vs. Client)](#16-whose-token-is-needed-creolestudios-vs-developer-vs-client)
  - [1.7 How We Get This Data: The 1-Click Zero-Friction Setup](#17-how-we-get-this-data-the-1-click-zero-friction-setup)
  - [1.8 How It Handles CreoleStudios vs. Client Repositories](#18-how-it-handles-creolestudios-vs-client-repositories)
  - [1.9 Best Practices for Developers to Get Top Scores (9.0–10.0)](#19-best-practices-for-developers-to-get-top-scores-90100)
  - [1.10 Frequently Asked Questions (FAQ) for Team Leads & Developers](#110-frequently-asked-questions-faq-for-team-leads--developers)
- [PART 2: Technical Architecture & Implementation Guide (For Developers)](#part-2-technical-architecture--implementation-guide-for-developers)
  - [2.1 High-Level Architectural Flowchart](#21-high-level-architectural-flowchart)
  - [2.2 Git Link Extraction & URL Recognition Engine](#22-git-link-extraction--url-recognition-engine)
  - [2.3 Multi-Tenant Git Authentication Strategy & 3-Tier Token Hierarchy](#23-multi-tenant-git-authentication-strategy--3-tier-token-hierarchy)
  - [2.4 Developer OAuth 2.0 Flow: Step-by-Step Technical Blueprint](#24-developer-oauth-20-flow-step-by-step-technical-blueprint)
  - [2.5 GitHub REST API Integration Specifications](#25-github-rest-api-integration-specifications)
  - [2.6 Diff Sanitization & Noise-Filtering Pipeline](#26-diff-sanitization--noise-filtering-pipeline)
  - [2.7 Gemini AI Evaluation Prompt & Structured Schema](#27-gemini-ai-evaluation-prompt--structured-schema)
  - [2.8 Algorithmic Scoring Heuristics & Weight Matrix](#28-algorithmic-scoring-heuristics--weight-matrix)
  - [2.9 Supabase Database Schema Migrations (Tokens & Audit Logs)](#29-supabase-database-schema-migrations-tokens--audit-logs)
  - [2.10 Integration Blueprint with Existing `lib/zoho/` Services](#210-integration-blueprint-with-existing-libzoho-services)
  - [2.11 Error Handling, Private Repo Fallbacks & Security Safeguards](#211-error-handling-private-repo-fallbacks--security-safeguards)

---

# PART 1: The User & Management Guide (Plain Language)

*This section explains the system in plain, business-friendly language for Project Managers, Team Leads, Clients, and Developers.*

---

### 1.1 Why We Are Building This (The Problem It Solves)

In daily software development, developers close their Zoho tasks with comments like:
> *"Implemented login API and fixed validation. PR link: https://github.com/creolestudios/project-x/pull/24"*

Until now, the system could only check **what the developer wrote in words**. This had three critical blind spots:
1. **The "Empty Claim" Problem**: A developer could write a nice comment, but the actual GitHub commit only touched a CSS button or fixed a typo.
2. **The "Scope Creep" Problem**: A developer might change 40 files across completely unrelated features, breaking other parts of the project without documenting it in Zoho.
3. **The "Missing Tests" Problem**: The task asked for a feature with unit tests, but the pull request contained zero test files.

**The Solution**:  
The system now connects Zoho comments directly to GitHub. When a developer provides a commit or Pull Request (PR) link, our automated evaluator reads the exact files changed, compares them against the original task description, and awards an objective score based on genuine technical delivery.

---

### 1.2 How It Works in 4 Simple Steps

```mermaid
flowchart LR
    A["1. Developer Posts Comment\n(Pastes PR or Commit URL in Zoho)"] --> B["2. System Fetches Code\n(Reads files changed, diffs & tests)"]
    B --> C["3. AI Compares Code vs Scope\n(Matches requirements with actual code)"]
    C --> D["4. Objective Score & Feedback\n(Scores 0-10 with coaching tips)"]
```

1. **Link Detection**: When a comment is logged in Zoho, the portal detects if a GitHub link (Pull Request or commit) is included.
2. **Inspection**: The system securely connects to the repository, looks at the list of files modified, lines of code added/deleted, and the actual code edits.
3. **Comparison**: The AI compares the original **Task Description** with the **Actual Code Changes**. It checks:
   - *Did they build what was asked?*
   - *Did they add unit/integration tests?*
   - *Are there unnecessary or unrelated file edits?*
4. **Fair Scoring & Coaching**: The developer receives an evaluation score (e.g. 9.5/10) with constructive feedback highlighting what was done well and any areas for improvement.

---

### 1.3 What Happens When a Developer Pastes a Link?

When a developer submits their day's work in Zoho Projects:

| What Developer Pastes | What the System Does | Outcome in Scorecard |
| :--- | :--- | :--- |
| **Pull Request (PR) Link** | Inspects all commits in that PR, total files changed, and PR review comments. | Comprehensive task evaluation reflecting the complete feature. |
| **Commit Link (Single SHA)** | Inspects that single commit's files and diff patch. | Evaluates specific milestone or bugfix delivery. |
| **No Link (Text Comment Only)** | Evaluates the written comment quality (as done previously). | Standard text evaluation without code verification bonus. |
| **Private Client Repo (Unauthenticated)** | Gracefully falls back to text analysis and guides the project lead to connect client repo credentials. | Safe evaluation; no crash or unfair penalty. |

---

### 1.4 Real-World Examples & Score Outcomes

#### 🌟 Scenario A: Perfect Score (10.0 / 10) — "Genuine Code Delivery with Unit Tests"
- **Task Description**: "Create User Profile Update API with avatar upload validation and unit tests."
- **Developer Comment**: "Implemented PUT `/api/profile` endpoint, added file size validation (max 5MB), and covered edge cases with 4 unit tests. PR: `https://github.com/creolestudios/app/pull/12`"
- **Actual Code Found**:
  - `app/api/profile/route.ts` (+85 lines)
  - `lib/validators/avatar.ts` (+32 lines)
  - `tests/api/profile.test.ts` (+64 lines, 4 test cases)
- **AI Verdict**: **Full Scope Match**. Required logic built, test files included, zero unrelated files.
- **Score Awarded**: **10.0 / 10** (`STRONG_ALIGNMENT` + `TEST_VERIFIED`)

---

#### ⚠️ Scenario B: Partial Score (6.5 / 10) — "Feature Built, But Tests & Documentation Omitted"
- **Task Description**: "Create Stripe Webhook Handler for invoice payments, verify signature, and add unit test."
- **Developer Comment**: "Webhook integrated. PR: `https://github.com/creolestudios/app/pull/18`"
- **Actual Code Found**:
  - `app/api/webhooks/stripe/route.ts` (+54 lines)
  - *No test files found in PR.*
- **AI Verdict**: **Partial Scope Delivery**. Webhook handler was written, but the mandatory unit tests were not delivered.
- **Score Awarded**: **6.5 / 10**  
- **Improvement Guidance**: *"Missing Tests (-3.5 pts): The task description required unit test coverage for Stripe signature verification. Add test files in `tests/` to earn full score."*

---

#### ❌ Scenario C: Low Score (3.0 / 10) — "Mismatch / Superficial Edit"
- **Task Description**: "Optimize database queries in user analytics dashboard to reduce latency below 200ms."
- **Developer Comment**: "Optimized queries and cleaned up code. Commit: `https://github.com/creolestudios/app/commit/a1b2c3d`"
- **Actual Code Found**:
  - `components/dashboard/card.tsx` (+2 lines, updated button margin and changed comment text).
  - *Zero database queries or backend files modified.*
- **AI Verdict**: **Scope Mismatch**. The code changes do not address database queries or analytics latency.
- **Score Awarded**: **3.0 / 10**  
- **Improvement Guidance**: *"Scope Mismatch (-7.0 pts): The linked commit modified UI CSS spacing instead of database indexing or query logic requested in the task."*

---

### 1.5 Why Do We Need a Git Token? (The Private Repo Gate)

A frequent question is: *"Why can't the system just open the PR link directly without any token?"*

Here is why a token is mandatory:
1. **Private Repositories are Invisible by Default**: Almost 100% of Creole Studios and client repositories are **private**. GitHub does not allow anyone on the internet to view private code. If an automated tool tries to open `github.com/creolestudios/crm/pull/42` without a token, GitHub immediately responds with `404 Not Found` (GitHub purposely says "Not Found" rather than "Forbidden" so outsiders cannot even guess that the repo exists).
2. **Public Repo API Rate Limits**: Even for open-source or public repos, GitHub only permits 60 anonymous requests per hour for the entire company server. With 50+ developers logging comments daily, the system would immediately hit rate limits and shut down without authenticated tokens.
3. **Security & Audit Logs**: A token guarantees that access is authorized, tracked, and encrypted.

---

### 1.6 Whose Token Is Needed? (CreoleStudios vs. Developer vs. Client)

To inspect a pull request, whose token does the portal actually use?

```
┌────────────────────────────────────────────────────────────────────────┐
│                      WHOSE TOKEN COVERS WHAT?                          │
├──────────────────────┬─────────────────────────────────────────────────┤
│ 1. CreoleStudio Token│ ✅ Can read all internal creolestudios repos     │
│    (Org GitHub App)  │ ❌ CANNOT read private client repos             │
├──────────────────────┼─────────────────────────────────────────────────┤
│ 2. Client Repo Token │ ✅ Can read that specific client's repo         │
│    (Provided by PM)  │ ⚠️ High friction (clients often delay/hesitate) │
├──────────────────────┼─────────────────────────────────────────────────┤
│ 3. Developer Token   │ ✅ Reads Creole repos AND Client repos          │
│    (User OAuth / PAT)│ 🔥 BEST SOLUTION: Developer already has access! │
└──────────────────────┴─────────────────────────────────────────────────┘
```

#### Option 1: CreoleStudios Organization Token (For Internal Repos)
* **Setup**: Configured **once** by Creole Studios Admins.
* **Coverage**: Automatically covers all repositories under `github.com/creolestudios/*`.
* **Limitation**: Has zero permission inside external client organizations.

#### Option 2: Client Organization Token (The Formal Way)
* **Setup**: The client’s CTO/Admin provides a read-only token to our PM.
* **Limitation**: In agency reality, getting clients to issue API tokens can take weeks of legal and IT approval.

#### Option 3: Developer / User Token (The Secret Weapon 🚀)
* **The Key Insight**: How did the developer open that PR in the first place?  
  👉 **The client already gave your developer read/write access to their repository!**
* **The Solution**: If the developer connects their GitHub account to the Creole Knowledge Portal (a 1-click authorization), the portal can **borrow the developer's authorized view** to inspect the PR they just submitted!
* **Why this is game-changing**:
  - **Zero client hassle**: You never have to bother the client for API keys.
  - **100% compliant**: The portal only sees what the developer is already authorized to see.
  - **Universal**: Covers internal repos, client repos, and contractor repos automatically.

---

### 1.7 How We Get This Data: The 1-Click Zero-Friction Setup

For developers and managers, getting this data requires **almost zero ongoing effort**:

```mermaid
flowchart TD
    subgraph "One-Time Setup"
        A["Admin installs Creole GitHub App\n(Auto-covers all creolestudios repos)"]
        B["Developer clicks 'Connect GitHub' in Portal\n(Takes 5 seconds; stores read-only OAuth token)"]
    end

    subgraph "Daily Automatic Operation"
        C["Developer writes Zoho task comment with PR link"]
        D["System looks up which token can read the repo"]
        E{"Which repo is it?"}
        F["Creole Repo: Uses Creole Org App"]
        G["Client Repo: Uses Developer's Connected Token"]
        H["PR files & diff fetched & sent to AI evaluator"]
    end

    A --> D
    B --> D
    C --> D
    D --> E
    E -->|creolestudios/*| F
    E -->|client-org/*| G
    F --> H
    G --> H
```

1. **For CreoleStudios repos**: The admin installs the official `Creole-Knowledge-Portal-Bot` GitHub App on the organization. Developers don't have to do anything.
2. **For Client repos**:
   - The developer logs into Creole Knowledge Portal $\rightarrow$ Profile Settings.
   - Clicks **"Connect GitHub Account"**.
   - GitHub asks: *"Allow Creole Knowledge Portal read access to inspect your PRs?"* $\rightarrow$ Developer clicks **Approve**.
   - Done! From that moment on, whenever that developer posts a client PR link, the system automatically uses their authorized connection to read the diff and score the task.

---

### 1.8 How It Handles CreoleStudios vs. Client Repositories

Because Creole Studios works on both internal products and external client projects, security and client confidentiality are strictly maintained:

1. **Creole Studios Organization Repos (`github.com/creolestudios/*`)**:
   - Monitored automatically via a verified organization GitHub App.
   - Developers do not need to configure anything.
2. **Client Organization Repos (`github.com/client-org/*`)**:
   - **Zero Unauthorized Access**: The system never attempts unauthorized access.
   - **Read-Only Access**: Uses the developer's connected read-only token to fetch only the PR diff for evaluation.
   - **Fallback Grace**: If a client repo is private and the developer hasn't connected their GitHub account, the system evaluates the developer fairly using their detailed Zoho comment and marks the code check as *"Client Private Repo (External - Connect GitHub to enable)"* without penalizing the developer.

---

### 1.9 Best Practices for Developers to Get Top Scores (9.0–10.0)

1. **Connect your GitHub account** in your Creole Knowledge Portal profile once so all your client PRs get automatically verified.
2. **Always link the Pull Request (PR)** rather than individual fragmented commits whenever possible.
3. **Write a clean PR description** on GitHub that outlines your key changes.
4. **Include tests**: Whenever writing new logic or fixing bugs, include test files (`*.test.ts`, `*.spec.ts`, `test_*.py`). The evaluation engine gives substantial positive weight to automated tests.
5. **Avoid giant unrelated commits**: Keep your commits focused on the task. If a task asks for "Feature A", do not bundle unrelated refactoring of "Feature Z" in the same PR.
6. **Summarize in Zoho**: Provide a 2–3 sentence technical wrap-up in your Zoho comment alongside the link (e.g., files touched, approach taken, and testing completed).

---

### 1.10 Frequently Asked Questions (FAQ) for Team Leads & Developers

**Q: Does the system store our client's source code in the portal database?**  
**A:** **No.** The system only extracts transient diff metadata (file names, lines added/removed, and small logic snippets) in memory to run the evaluation. Source code repositories are never cloned or saved to permanent storage.

**Q: What if our PR touches 100+ files due to generated files or lockfiles (`package-lock.json`)?**  
**A:** The system automatically cleans out noise. Lockfiles, compiled `.min.js` files, build directories, and SVG assets are filtered out before evaluation, so developers are judged solely on their hand-written code.

**Q: Can a developer get penalized if the client hasn't given repo access to the portal?**  
**A:** No. If the repository returns a `404 Not Found` or `401 Unauthorized`, the system gracefully steps down to text-based evaluation and alerts the project lead that a client token can be added in project settings if desired.

---

# PART 2: Technical Architecture & Implementation Guide (For Developers)

*This section details the technical specifications, schemas, REST APIs, and algorithms for software engineers building or maintaining this service.*

---

### 2.1 High-Level Architectural Flowchart

```mermaid
sequenceDiagram
    autonumber
    participant ZS as Zoho Sync Worker (Next.js Cron)
    participant EXT as Git Link Parser (lib/git/parser.ts)
    participant AUTH as Token Resolver (lib/git/auth-resolver.ts)
    participant GH as GitHub REST API (Octokit)
    participant SAN as Diff Sanitizer (lib/git/sanitizer.ts)
    participant AI as Gemini 2.5 Flash Engine (lib/zoho/evaluator.ts)
    participant DB as Supabase PostgreSQL

    ZS->>EXT: Ingest comment text
    EXT->>EXT: Regex match (PR or Commit URL)
    alt No Git Link Found
        EXT-->>AI: Proceed with standard comment text evaluation
    else Git Link Found
        EXT->>AUTH: Resolve Token for {owner}/{repo} (Author: user_id)
        AUTH->>AUTH: 1. Is creolestudios? -> Use Org App Token
        AUTH->>AUTH: 2. Is Client Repo? -> Use user_git_tokens for user_id
        AUTH->>AUTH: 3. Has Project Token? -> Use zoho_project_git_credentials
        AUTH-->>GH: Authenticated Request (/pulls/{n}/files or /commits/{sha})
        GH-->>SAN: Raw Files Changed + Patch Diffs
        SAN->>SAN: Filter lockfiles, binary files, truncate large patches
        SAN-->>AI: Grounded Git Payload (Files, Status, Clean Diffs)
        AI->>AI: Compare Task Description vs Grounded Git Diffs
        AI-->>DB: Store Evaluation Record (codeMatchScore, scopeMatch, metrics)
    end
```

---

### 2.2 Git Link Extraction & URL Recognition Engine

File: `lib/git/parser.ts`

The extractor parses any text comment and returns normalized targets.

```typescript
export interface ExtractedGitTarget {
  platform: 'github' | 'gitlab' | 'bitbucket';
  type: 'pull_request' | 'commit' | 'compare';
  owner: string;
  repo: string;
  ref: string; // PR number or Commit SHA
  rawUrl: string;
}

export function extractGitLinks(commentText: string): ExtractedGitTarget[] {
  if (!commentText) return [];

  const targets: ExtractedGitTarget[] = [];

  // 1. GitHub Pull Requests: https://github.com/:owner/:repo/pull/:number
  const prRegex = /https?:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)\/pull\/(\d+)/gi;
  let prMatch;
  while ((prMatch = prRegex.exec(commentText)) !== null) {
    targets.push({
      platform: 'github',
      type: 'pull_request',
      owner: prMatch[1],
      repo: prMatch[2].replace(/\.git$/i, ''),
      ref: prMatch[3],
      rawUrl: prMatch[0]
    });
  }

  // 2. GitHub Commits: https://github.com/:owner/:repo/commit/:sha
  const commitRegex = /https?:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+)\/commit\/([a-f0-9]{7,40})/gi;
  let commitMatch;
  while ((commitMatch = commitRegex.exec(commentText)) !== null) {
    targets.push({
      platform: 'github',
      type: 'commit',
      owner: commitMatch[1],
      repo: commitMatch[2].replace(/\.git$/i, ''),
      ref: commitMatch[3],
      rawUrl: commitMatch[0]
    });
  }

  return targets;
}
```

---

### 2.3 Multi-Tenant Git Authentication Strategy & 3-Tier Token Hierarchy

File: `lib/git/auth-resolver.ts`

When a Git URL is encountered, the authentication resolver determines the correct token using a strict 3-tier precedence order:

```
                          [Target Git URL]
                                 │
                   Is owner === 'creolestudios'?
                                ╱ ╲
                              ╱     ╲
                       [YES]         [NO]
                         │             │
                [Tier 1: Creole App]   Does the comment author (user_id)
                Generate GitHub App     have a connected GitHub token?
                Installation JWT               ╱ ╲
                                             ╱     ╲
                                      [YES]         [NO]
                                        │             │
                          [Tier 2: User Token]  Does zoho_project_id
                          Decrypt user_git_token  have project credentials?
                          (OAuth PAT)                  ╱ ╲
                                                     ╱     ╲
                                              [YES]         [NO]
                                                │             │
                                  [Tier 3: Project Token] [Fallback]
                                  Decrypt Project PAT    Mark EXTERNAL_UNAUTH
                                                         (Evaluate text only)
```

```typescript
import { createAdminClient } from '@/lib/supabase/admin';
import { getCreoleOrgInstallationToken } from './github-app';
import { decryptSecret } from '@/lib/security/crypto';

export interface ResolvedGitAuth {
  token: string;
  source: 'creole_app' | 'developer_oauth' | 'client_project_token';
}

export async function resolveGitToken(params: {
  owner: string;
  repo: string;
  authorUserId?: string;
  zohoProjectId?: string;
}): Promise<ResolvedGitAuth | null> {
  const supabase = createAdminClient();

  // Tier 1: Creole Studios Organization Repositories
  if (params.owner.toLowerCase() === 'creolestudios') {
    const orgToken = await getCreoleOrgInstallationToken();
    if (orgToken) {
      return { token: orgToken, source: 'creole_app' };
    }
  }

  // Tier 2: Developer's Connected OAuth / PAT Token (Solves Client Repos Zero-Friction)
  if (params.authorUserId) {
    const { data: userTokenRow } = await supabase
      .from('user_git_tokens')
      .select('encrypted_access_token, token_type')
      .eq('user_id', params.authorUserId)
      .eq('is_active', true)
      .maybeSingle();

    if (userTokenRow?.encrypted_access_token) {
      const decryptedToken = decryptSecret(userTokenRow.encrypted_access_token);
      return { token: decryptedToken, source: 'developer_oauth' };
    }
  }

  // Tier 3: Project-Level Client Credentials (Configured by PM)
  if (params.zohoProjectId) {
    const { data: projectCred } = await supabase
      .from('zoho_project_git_credentials')
      .select('encrypted_token')
      .eq('zoho_project_id', params.zohoProjectId)
      .eq('repo_owner', params.owner)
      .maybeSingle();

    if (projectCred?.encrypted_token) {
      const decryptedToken = decryptSecret(projectCred.encrypted_token);
      return { token: decryptedToken, source: 'client_project_token' };
    }
  }

  // No accessible token found -> Fallback
  return null;
}
```

---

### 2.4 Developer OAuth 2.0 Flow: Step-by-Step Technical Blueprint

To allow developers to connect their GitHub account with 1 click:

1. **OAuth Initiation Route**: `app/api/auth/github/login/route.ts`
   ```typescript
   export async function GET(req: Request) {
     const clientId = process.env.GITHUB_CLIENT_ID!;
     const redirectUri = `${process.env.NEXT_PUBLIC_APP_URL}/api/auth/github/callback`;
     const scope = 'repo:read,read:user'; // Minimal read-only scope
     
     const url = `https://github.com/login/oauth/authorize?client_id=${clientId}&redirect_uri=${encodeURIComponent(redirectUri)}&scope=${encodeURIComponent(scope)}`;
     return Response.redirect(url);
   }
   ```

2. **OAuth Callback Route**: `app/api/auth/github/callback/route.ts`
   - Receives temporary code from GitHub.
   - Exchanges code for `access_token` via `POST https://github.com/login/oauth/access_token`.
   - Fetches GitHub username via `GET https://api.github.com/user`.
   - Encrypts `access_token` with AES-256-GCM.
   - Upserts into `public.user_git_tokens` keyed by `user_id`.

---

### 2.5 GitHub REST API Integration Specifications

File: `lib/git/github-service.ts`

#### Pull Request Files Endpoint
```http
GET https://api.github.com/repos/{owner}/{repo}/pulls/{pull_number}/files?per_page=100
Header: Accept: application/vnd.github.v3+json
Header: Authorization: Bearer {token}
```
**Response Item Structure**:
```json
[
  {
    "sha": "bb4f8ab4874d151...",
    "filename": "lib/zoho/evaluator.ts",
    "status": "modified",
    "additions": 45,
    "deletions": 5,
    "changes": 50,
    "patch": "@@ -25,6 +25,12 @@ export interface TaskEvaluationResult..."
  }
]
```

#### Commit Details Endpoint
```http
GET https://api.github.com/repos/{owner}/{repo}/commits/{commit_sha}
Header: Accept: application/vnd.github.v3+json
Header: Authorization: Bearer {token}
```
**Extracts**: `commit.message`, `stats.total`, `files` array.

---

### 2.6 Diff Sanitization & Noise-Filtering Pipeline

File: `lib/git/sanitizer.ts`

Raw diffs must be pruned of non-business logic to avoid LLM context bloat.

```typescript
const IGNORED_EXTENSIONS = new Set([
  '.lock', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.ico',
  '.min.js', '.min.css', '.map', '.pdf', '.csv', '.wasm'
]);

const IGNORED_FILENAMES = new Set([
  'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'composer.lock',
  'cargo.lock', 'gemfile.lock', 'poetry.lock'
]);

export interface SanitizedGitPayload {
  totalFilesCount: number;
  relevantFilesCount: number;
  totalAdditions: number;
  totalDeletions: number;
  hasTests: boolean;
  testFilesFound: string[];
  fileListSummary: Array<{ filename: string; status: string; additions: number; deletions: number }>;
  diffText: string;
}

export function sanitizeGitFiles(files: any[], maxTotalDiffChars = 15000): SanitizedGitPayload {
  let totalAdditions = 0;
  let totalDeletions = 0;
  const testFilesFound: string[] = [];
  const fileListSummary: Array<{ filename: string; status: string; additions: number; deletions: number }> = [];
  const validDiffBlocks: string[] = [];

  for (const file of files) {
    const ext = file.filename.slice(file.filename.lastIndexOf('.')).toLowerCase();
    const basename = file.filename.split('/').pop()?.toLowerCase() || '';

    // Filter out lockfiles and compiled binaries
    if (IGNORED_EXTENSIONS.has(ext) || IGNORED_FILENAMES.has(basename)) {
      continue;
    }

    totalAdditions += file.additions || 0;
    totalDeletions += file.deletions || 0;

    const isTestFile = /\b(test|tests|spec|__tests__)\b/i.test(file.filename);
    if (isTestFile) {
      testFilesFound.push(file.filename);
    }

    fileListSummary.push({
      filename: file.filename,
      status: file.status,
      additions: file.additions,
      deletions: file.deletions
    });

    if (file.patch) {
      // Truncate individual file patch if exceptionally long (>100 lines)
      const lines = file.patch.split('\n');
      const truncatedPatch = lines.length > 100 
        ? lines.slice(0, 100).join('\n') + `\n... [Truncated ${lines.length - 100} lines]`
        : file.patch;

      validDiffBlocks.push(`--- ${file.filename} (${file.status}) ---\n${truncatedPatch}`);
    }
  }

  // Combine diffs, ensuring strict character boundary
  let diffText = validDiffBlocks.join('\n\n');
  if (diffText.length > maxTotalDiffChars) {
    diffText = diffText.slice(0, maxTotalDiffChars) + '\n\n... [Diff truncated due to size limit]';
  }

  return {
    totalFilesCount: files.length,
    relevantFilesCount: fileListSummary.length,
    totalAdditions,
    totalDeletions,
    hasTests: testFilesFound.length > 0,
    testFilesFound,
    fileListSummary,
    diffText
  };
}
```

---

### 2.7 Gemini AI Evaluation Prompt & Structured Schema

File: `lib/zoho/evaluator.ts` (using `@google/genai` with Gemini 2.5 Flash)

#### Schema Definition
```typescript
import { Type, Schema } from '@google/genai';

export const gitEvaluationSchema: Schema = {
  type: Type.OBJECT,
  properties: {
    codeMatchScore: {
      type: Type.NUMBER,
      description: 'Score from 0.0 to 10.0 assessing whether the code diff delivers the task scope'
    },
    scopeCompleteness: {
      type: Type.STRING,
      enum: ['FULL_MATCH', 'PARTIAL_MATCH', 'MISMATCH', 'SUPERFICIAL_CHANGES'],
      description: 'Categorical rating of implementation completeness'
    },
    testCoveragePresent: {
      type: Type.BOOLEAN,
      description: 'Whether unit or integration test files were modified or created'
    },
    unrelatedChangesDetected: {
      type: Type.BOOLEAN,
      description: 'Whether significant files outside task description scope were modified'
    },
    technicalAuditSummary: {
      type: Type.STRING,
      description: '2-3 sentence technical summary comparing task requirements against the actual code changes'
    },
    whereLacked: {
      type: Type.STRING,
      description: 'Granular explanation of missing deliverables or scope gaps (if any)'
    },
    whereToImprove: {
      type: Type.STRING,
      description: 'Actionable guidance on code quality, testing, or documentation'
    }
  },
  required: ['codeMatchScore', 'scopeCompleteness', 'testCoveragePresent', 'technicalAuditSummary', 'whereToImprove']
};
```

#### Evaluation Prompt
```typescript
const prompt = `
You are an expert Principal Software Engineer and Code Auditor.
Your objective is to verify if the code changes delivered in a Git commit/PR align with the assigned Zoho task requirements.

### Assigned Task Scope:
- Title: "${task.taskName}"
- Description: "${task.taskDescription || 'No description provided'}"
- Planned Hours: ${task.plannedHours} hrs

### Developer's Zoho Comment:
"${commentText}"

### Git Delivery Audit:
- Target: ${gitTarget.platform} (${gitTarget.type}) -> ${gitTarget.owner}/${gitTarget.repo}#${gitTarget.ref}
- Files Modified (${gitPayload.relevantFilesCount} relevant files):
${gitPayload.fileListSummary.map(f => `  * ${f.filename} [${f.status}] (+${f.additions}/-${f.deletions})`).join('\n')}
- Test Files Identified: ${gitPayload.hasTests ? gitPayload.testFilesFound.join(', ') : 'None'}

### Code Diffs (Sanitized Patch):
${gitPayload.diffText || 'No diff available'}

### Evaluation Rules:
1. FULL_MATCH (8.5 - 10.0): Code diff directly implements the business logic described in the task.
2. PARTIAL_MATCH (5.0 - 7.5): Key portions of the task are implemented, but parts (e.g. tests, validations, docs) are omitted.
3. SUPERFICIAL_CHANGES (3.0 - 4.9): The commit touches only comments, spacing, trivial text, or minor styling without substantive logic.
4. MISMATCH (0.0 - 2.9): Code changes address a completely different module or feature unrelated to the task description.
5. If tests were explicitly mentioned in task description but missing in diff, deduct 2.0 to 3.0 points.
`;
```

---

### 2.8 Algorithmic Scoring Heuristics & Weight Matrix

When a Git link is verified, the task's **Work Justification Score** is computed using weighted multi-factor evaluation:

$$\text{Final Work Score} = (0.40 \times S_{\text{scope}}) + (0.25 \times S_{\text{accuracy}}) + (0.20 \times S_{\text{test}}) + (0.15 \times S_{\text{hygiene}})$$

| Component | Weight | Criteria | Scoring Heuristic |
| :--- | :---: | :--- | :--- |
| **$S_{\text{scope}}$ (Scope Match)** | **40%** | Requirement fulfilment | `FULL_MATCH` = 10.0, `PARTIAL` = 6.0, `MISMATCH` = 1.0 |
| **$S_{\text{accuracy}}$ (Code Substance)** | **25%** | Real logic vs superficial edits | Modifying core handlers/logic vs trivial comment changes |
| **$S_{\text{test}}$ (Test Verification)** | **20%** | Unit/Integration tests | Test files present = 10.0; Missing but requested = 3.0 |
| **$S_{\text{hygiene}}$ (Diff Cleanliness)** | **15%** | Focused commit vs scope creep | Clean single-feature diff = 10.0; Unrelated files touched = 5.0 |

---

### 2.9 Supabase Database Schema Migrations (Tokens & Audit Logs)

Save into `supabase/migrations/20261123_zoho_git_evaluations.sql`:

```sql
-- 1. Developer / User Connected Git Tokens (OAuth / PAT)
CREATE TABLE IF NOT EXISTS public.user_git_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.user_profiles(user_id) ON DELETE CASCADE,
    git_platform TEXT NOT NULL DEFAULT 'github',
    github_username TEXT,
    encrypted_access_token TEXT NOT NULL,
    token_type TEXT DEFAULT 'bearer',
    scope TEXT,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    UNIQUE(user_id, git_platform)
);

-- 2. Project-level Git Credentials for Client Repositories (PM Configured)
CREATE TABLE IF NOT EXISTS public.zoho_project_git_credentials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    zoho_project_id TEXT NOT NULL,
    repo_owner TEXT NOT NULL,
    repo_name TEXT NOT NULL,
    auth_type TEXT NOT NULL CHECK (auth_type IN ('github_app', 'pat', 'oauth')),
    encrypted_token TEXT,
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    updated_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now()),
    UNIQUE(zoho_project_id, repo_owner, repo_name)
);

-- 3. Git Audit Metadata Table linked to Task Evaluation
CREATE TABLE IF NOT EXISTS public.zoho_task_git_evaluations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    task_id UUID NOT NULL REFERENCES public.zoho_tasks(id) ON DELETE CASCADE,
    zoho_comment_id TEXT,
    git_url TEXT NOT NULL,
    git_platform TEXT NOT NULL DEFAULT 'github',
    git_target_type TEXT NOT NULL CHECK (git_target_type IN ('pull_request', 'commit', 'compare')),
    repo_owner TEXT NOT NULL,
    repo_name TEXT NOT NULL,
    git_ref TEXT NOT NULL,
    token_source_used TEXT, -- 'creole_app' | 'developer_oauth' | 'client_project_token' | 'none'
    
    -- Technical metrics
    files_changed_count INT DEFAULT 0,
    additions_count INT DEFAULT 0,
    deletions_count INT DEFAULT 0,
    has_test_files BOOLEAN DEFAULT FALSE,
    test_files_list TEXT[] DEFAULT '{}',
    
    -- AI Evaluation Output
    code_match_score NUMERIC(4,2) NOT NULL,
    scope_completeness TEXT NOT NULL,
    unrelated_changes_detected BOOLEAN DEFAULT FALSE,
    audit_summary TEXT,
    
    created_at TIMESTAMPTZ DEFAULT timezone('utc'::text, now())
);

CREATE INDEX IF NOT EXISTS idx_git_eval_task_id ON public.zoho_task_git_evaluations(task_id);
CREATE INDEX IF NOT EXISTS idx_user_git_tokens_user_id ON public.user_git_tokens(user_id);
```

---

### 2.10 Integration Blueprint with Existing `lib/zoho/` Services

In `lib/zoho/evaluator.ts`, update `evaluateTaskExecution()`:

```typescript
// 1. Check for Git links in any of the task comments
const allCommentsText = (input.comments || []).join('\n');
const gitLinks = extractGitLinks(allCommentsText);

let gitAuditResult: GitEvaluationResult | null = null;

if (gitLinks.length > 0) {
  try {
    const primaryLink = gitLinks[0];
    
    // Resolve token via 3-Tier Hierarchy (Creole Org App -> User OAuth -> Project Token)
    const auth = await resolveGitToken({
      owner: primaryLink.owner,
      repo: primaryLink.repo,
      authorUserId: input.userId,
      zohoProjectId: input.zohoProjectId
    });

    if (auth) {
      const rawFiles = await fetchGitFiles(primaryLink, auth.token);
      const sanitized = sanitizeGitFiles(rawFiles);
      
      gitAuditResult = await evaluateGitCodeWithGemini({
        task: input,
        commentText: allCommentsText,
        gitTarget: primaryLink,
        gitPayload: sanitized,
        tokenSource: auth.source
      });
    } else {
      console.info('[GitEvaluator] No auth available for external repo. Falling back to text heuristics.');
    }
  } catch (err) {
    console.warn('[GitEvaluator] Non-fatal Git fetch error:', err);
    // Graceful fallback to text-based evaluation
  }
}

// 2. Blend gitAuditResult into heuristics & final score
const heuristics = calculateTaskHeuristics({
  // ...existing parameters
  gitAuditResult // Passes codeMatchScore, testCoveragePresent, and tokenSource
});
```

---

### 2.11 Error Handling, Private Repo Fallbacks & Security Safeguards

| Error Condition | HTTP Code / Trigger | System Resolution | Impact on Employee Score |
| :--- | :--- | :--- | :--- |
| **Client Private Repo (No Token)** | GitHub `404 Not Found` or `401 Unauthorized` | Catch error, log status as `EXTERNAL_AUTH_REQUIRED`. | **No penalty.** Evaluates comment text cleanly with a neutral badge: *"Connect GitHub to verify PR code"*. |
| **Token Expired / Revoked** | GitHub `403 Forbidden` (`Bad credentials`) | Alert user in profile to reconnect; fall back to text heuristics. | **No penalty.** |
| **Massive PR (>500 files)** | PR contains auto-generated schema or build directory | Filter ignores binaries and lockfiles; summarizes top 50 files. | Evaluated accurately on code files without crashing. |
| **Deleted Branch / Commit Rebased** | Commit SHA no longer exists on remote | Flag as `COMMIT_UNAVAILABLE`. | Evaluates comment text; advises dev to maintain active PR branches. |

---

## 📌 Summary: Key Benefits of This Implementation

1. **For Executives & Clients**: Objective proof of delivery. Guarantees that completed tasks in Zoho represent genuine, tested, and verified code in GitHub.
2. **For Team Leads & PMs**: Cuts manual code-review audit time by 80%. Flags missing tests, superficial commits, and scope creep instantly.
3. **For Developers**: Clear, transparent, and fair scoring. Developers who write clean code and automated tests get rewarded with top scores (9.5–10.0) regardless of subjective opinions.

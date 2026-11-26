# Creole Knowledge Portal

Internal Creole Studios app. It started as personalized morning tech blogs plus an AI digest, and now holds several products in one Next.js repo. The **active product is Zoho task evaluation**. Digests, quizzes, blog roulette, and AI interview are still in the tree; they are not what is being shipped.

Live site: [https://ckp.nikcreations.com/creole-knowledge-portal/](https://ckp.nikcreations.com/creole-knowledge-portal/)

| Layer | Technology |
|-------|------------|
| Web | Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS 4 |
| Auth + Postgres | Supabase (Magic Link, Google OAuth) |
| Blog pipeline | `fetch-blogs/` — Python, FastAPI, Celery, MongoDB, Redis |
| AI | Google Gemini |
| Infra | AWS ECS Fargate, Pulumi — see [`infra/README.md`](infra/README.md) |

---

## How this repo should be handled

Handle it as a **modular monolith you stabilize**, not as a rewrite and not as five products to extract.

The unique value here is homemade: Gemini scoring of Zoho work, planned-task scaffolding, proctored interviews. Payload, an ATS, or WordPress cannot replace that. Splitting into services would also be the wrong move for a 1–2 person team whose Zoho rules still change every few days — that tax shows up as coordinated deploys, not faster patches.

**Do this in order.**

### 1. Make the repo honest again (this week)

Turn off `ignoreBuildErrors` / `ignoreDuringBuilds`, drop `|| true` from `npm test`, and make CI fail on type/lint/test. Until that happens, every Next.js or `sharp` CVE is a guess, because you cannot tell a real break from noise. That is the actual time-to-fix problem, not “we should have used Payload.”

**Status:** `npm test` fails on failure and currently passes. `typescript.ignoreBuildErrors` is off. `eslint.ignoreDuringBuilds` stays on until 24 pre-existing `react-hooks` errors in interview/Zoho UI are fixed — `npm run lint` still reports them. If Docker OOM comes back with typecheck on, run `tsc --noEmit` as a separate CI job with more memory instead of silencing errors.

### 2. Freeze everything that is not Zoho

Interview, blog roulette, quizzes, and fetch-blogs stay in the repo, but they are maintenance-only: no new features, no drive-by refactors. One admin dashboard already loads all of them as tabs; a Zoho hotfix should not have to re-verify a 4k-line interview page.

### 3. Draw module walls, keep one deploy

Treat `lib/zoho`, `lib/ai-interview`, `lib/blog-roulette`, `lib/quizzes`, `fetch-blogs` as separate products that share auth and UI. Public barrels only; no reaching into another module’s internals. Split later only if a module needs a different runtime (Python workers already do) or a different release cadence.

### 4. Thin the third-party edges; keep the product logic

- **Keep:** scoring heuristics, evaluation UI, planner, Gemini prompts — that *is* the product.
- **Thin:** `lib/zoho/client.ts` (~1k lines of OAuth/sync) behind a small Zoho adapter with timeouts and schema validation so an API change stays in one file. Same idea for Gemini and Supabase.
- **Replace later, if at all:** hardcoded admin emails → `user_profiles.role` (middleware already reads role; callback still special-cases Priya’s emails). In-process cron → a real scheduler once workers are actually running.

### 5. Do not grow the kitchen sink

New work goes into the module it belongs to, or it does not ship. A sixth product in this app is how you get another 4k-line page and another ignored build.

### 6. Infra last, and only the missing piece

Web is live; API/workers at desired count 0 means the original digest pipeline is not production. Either scale that up with secrets and images, or admit digest is local/dev-only and stop pretending it is a third production service.

The “swap custom glue for maintained tools” idea applies **only at the edges** (auth roles, CMS-like blog editing, cron, image CVE patching). It does not apply to Zoho evaluation or interviews. Those stay custom; you just stop letting them contaminate the rest of the app, and you stop shipping on a pipeline that cannot fail.

---

## Local commands

```bash
npm install
cp .env.example .env.local   # do not set NEXT_PUBLIC_BASE_PATH locally
npm run dev                  # http://localhost:3000
```

Optional blog pipeline: `cd fetch-blogs && cp .env.example .env && docker compose up` — see [`fetch-blogs/README.md`](fetch-blogs/README.md).

| Command | Description |
|---------|-------------|
| `npm run dev` | Next.js on port 3000 |
| `npm run build` | Production build |
| `npm run lint` | ESLint |
| `npm run test` | Vitest |
| `npm run test:e2e` | Playwright |
| `bash scripts/ci-test.sh` | Local quality gate |

Dev-only mock auth: `?mockUser=true` (disabled in production).

---

## Further docs

- Setup, secrets, ECS, OIDC: [`infra/README.md`](infra/README.md)
- Architecture: [`wiki/pages/architecture.md`](wiki/pages/architecture.md)
- Agent / folder map: [`CLAUDE.md`](CLAUDE.md)
- Service manifest: [`prototype.config.yaml`](prototype.config.yaml)

Private — Creole Studios internal use.

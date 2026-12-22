---
title: Security CI/CD Pipeline Architecture
created: 2026-12-21
updated: 2026-12-21
tags: security, ci-cd, sast, sca, dast
---
# Security CI/CD Pipeline Architecture

This document tracks the standardized security workflows for the Creole Knowledge Portal.

## Phase 1: SAST & Secret Scanning (`.github/workflows/sast-pipeline.yml`)

* **Triggers:** Every `push` (all branches), `pull_request`, and `workflow_dispatch` (ignores `**.md` and `docs/**`).
* **Concurrency:** Cancels older in-progress runs on the same branch/PR.
* **Jobs:**
  1. **`gitleaks` (Secret Scanning):** Checks out with `fetch-depth: 0` and scans files + full git history (`--redact`) → outputs `gitleaks-report.json` as an artifact.
  2. **`semgrep` (SAST):** Runs via cached `uvx semgrep scan` with targeted packs (`p/typescript`, `p/react`, `p/nextjs`, `p/python`, `p/security-audit`) on `app`, `components`, `lib`, `fetch-blogs`, and `middleware.ts` (using `.semgrepignore` to skip vendor/generated files) → outputs `semgrep-report.json` & `semgrep-report.sarif` and uploads SARIF to GitHub Security.
  3. **`sast-scorecard` (SAST Scorecard):** Runs after `gitleaks` and `semgrep` (`needs: [gitleaks, semgrep]`) to combine both into a unified summary table.

## Relationship to Existing Workflows

* **`.github/workflows/quality-gate.yml`:** Continues handling ESLint, Ruff, Vitest, pytest, Next.js build, and `infra/` typecheck.
* **`.github/workflows/security-pipeline.yml`:** Continues handling deep SonarQube, Newman, OWASP ZAP, and DefectDojo reporting.

## Phase 2: SCA & IaC (`.github/workflows/sca-pipeline.yml`)

* **Triggers:** Every `push` (all branches), `pull_request`, weekly `schedule` (Monday 06:00 UTC to catch newly disclosed CVEs), and `workflow_dispatch`.
* **Trivy (`trivy` job):** Automatically scans all Node.js lockfiles (`package-lock.json`, `infra/package-lock.json`), Python lockfiles (`fetch-blogs/uv.lock`), `Dockerfile`, and IaC → outputs `trivy-report.json` & `trivy-report.sarif`, writes a `Sr 1, 2, 3...` Summary Table, and uploads SARIF to GitHub Security.

## Phase 3: Passive DAST (`.github/workflows/dast-pipeline.yml`)

* **Triggers:** Every `push` (all branches), `pull_request`, weekly `schedule` (Monday 07:00 UTC), and `workflow_dispatch` (accepts optional `target_url`).
* **Target Resolution:** Uses `target_url` input or `vars.STAGING_URL` when provided; otherwise builds and starts an ephemeral container from `Dockerfile` on `http://localhost:3000`.
* **Authenticated Private Pages:** When `DAST_SUPABASE_URL`, `DAST_SUPABASE_SERVICE_ROLE_KEY`, and `DAST_TEST_EMAIL` secrets are set, `.github/scripts/get-dast-cookie.mjs` generates a magic link via Supabase Admin API, logs in with headless Playwright, and injects the masked `AUTH_COOKIE` into ZAP and Nuclei.
* **Scanners (Non-Active / Safe, Separate Jobs → `dast-scorecard`):**
  1. **`prepare-target`:** Resolves external URL or builds & shares the ephemeral Docker image once.
  2. **`zap` (OWASP ZAP Baseline `-j`):** Passive scan + Ajax Spider (`zap-report.json` & `zap-report.html`).
  3. **`nuclei` (Nuclei Scan):** Non-intrusive templates (`-etags intrusive,dos,fuzz -severity medium,high,critical` → `nuclei-report.json`).
  4. **`dast-scorecard`:** Aggregates `zap` and `nuclei` results into a unified summary table.

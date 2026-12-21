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
  2. **`semgrep` (SAST):** Scans the repository root (`.`) using `--config auto` (automatically detects JS/TS, Next.js, Express, Python, etc., excluding `node_modules`, `.next`, `dist`, `build`, `.venv`, `coverage`, `reports`, `security`) → outputs `semgrep-report.json` & `semgrep-report.sarif` as artifacts and uploads SARIF to GitHub Security (when enabled).

## Relationship to Existing Workflows

* **`.github/workflows/quality-gate.yml`:** Continues handling ESLint, Ruff, Vitest, pytest, Next.js build, and `infra/` typecheck.
* **`.github/workflows/security-pipeline.yml`:** Continues handling deep SonarQube, Newman, OWASP ZAP, and DefectDojo reporting.

## Phase 2: SCA & IaC (`.github/workflows/sca-pipeline.yml`)

* **Triggers:** Every `push` (all branches), `pull_request`, weekly `schedule` (Monday 06:00 UTC to catch newly disclosed CVEs), and `workflow_dispatch`.
* **Trivy (`trivy` job):** Automatically scans all Node.js lockfiles (`package-lock.json`, `infra/package-lock.json`), Python lockfiles (`fetch-blogs/uv.lock`), `Dockerfile`, and IaC → outputs `trivy-report.json` & `trivy-report.sarif`, writes a `Sr 1, 2, 3...` Summary Table, and uploads SARIF to GitHub Security.

## Upcoming Phases (on `feat/security-pipeline`)

* **Phase 3 (DAST):** Authenticated OWASP ZAP Baseline + Ajax Spider (`-j`) + Nuclei.

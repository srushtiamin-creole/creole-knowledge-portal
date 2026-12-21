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

## Upcoming Phases (on `feat/security-pipeline`)

* **Phase 2 (SCA):** Trivy (Node, Python, Docker, IaC) + Dependabot.
* **Phase 3 (DAST):** Authenticated OWASP ZAP Baseline + Ajax Spider (`-j`) + Nuclei.

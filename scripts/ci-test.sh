#!/bin/bash

# Local quality gate. Lint and unit tests are blocking.
# Report-only scripts below are best-effort and must not hide a failed gate.

set -euo pipefail

echo "Starting local quality gate..."

mkdir -p reports

lint_status=0
test_status=0

echo "Running ESLint (blocking)..."
npm run lint || lint_status=$?

echo "Running unit tests (blocking)..."
npm test || test_status=$?

echo "Writing best-effort reports (non-blocking)..."
npm run lint:report || true
npm run format:report || true
npm run audit:report || true
npm run test:report || true

if [ "$lint_status" -ne 0 ] || [ "$test_status" -ne 0 ]; then
  echo "Quality gate failed (lint exit ${lint_status}, test exit ${test_status})."
  exit 1
fi

echo "Quality gate passed. Reports are in the reports/ directory."

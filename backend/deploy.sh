#!/usr/bin/env bash
# Build Lambda bundles and deploy the stack with SAM CLI (no Docker needed).
# Usage: AWS_PROFILE=winterhacks ./deploy.sh [core|solver|agent ...]
set -euo pipefail
cd "$(dirname "$0")"
python build.py "$@"
eval "$(aws configure export-credentials --format env)"
sam deploy --template-file template.yaml

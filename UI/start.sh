#!/usr/bin/env bash
# Build the frontend once, then serve UI + API on http://127.0.0.1:8000
set -e
cd "$(dirname "$0")/.."
[ -d UI/web/dist ] || (cd UI/web && npm install && npm run build)
exec .venv/bin/python -m uvicorn UI.server.app:app --port 8000

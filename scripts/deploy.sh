#!/usr/bin/env bash
set -euo pipefail

COMMIT_MSG="${1:-Deploy UniBus updates ($(date '+%Y-%m-%d %H:%M'))}"

echo "1/4 Running TypeScript check..."
npm run lint

echo "2/4 Building production bundle..."
npm run build

if [ -f ".env" ] || [ -n "${DATABASE_URL:-}" ]; then
  echo "3/4 Syncing database schema with Drizzle..."
  npx drizzle-kit push --config=src/db/drizzle.config.ts --force
else
  echo "3/4 Skipping Drizzle schema push (no .env or DATABASE_URL found)."
fi

echo "4/4 Committing and pushing to origin/main..."
git add -A
if ! git diff --cached --quiet; then
  git commit -m "$COMMIT_MSG"
else
  echo "No new changes to commit."
fi

git push origin main

if [ -n "${RENDER_DEPLOY_HOOK_URL:-}" ]; then
  echo "Triggering Render deploy hook..."
  curl -fsS -X POST "$RENDER_DEPLOY_HOOK_URL" >/dev/null
  echo "Render deploy hook triggered."
fi

echo "Deploy complete! origin/main is up to date."

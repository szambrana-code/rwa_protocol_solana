#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
echo "Probando DATABASE_URL..."
npx ts-node scripts/test-db-connection.ts

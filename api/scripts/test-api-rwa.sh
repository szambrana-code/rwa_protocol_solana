#!/usr/bin/env bash
# Pruebas rápidas contra la API RWA (health + auth + get-master-status).
# Requiere: API_URL (opcional), TEST_COMPANY_ID + TEST_API_KEY para pasos autenticados.
set -euo pipefail
cd "$(dirname "$0")/.."

API_URL="${API_URL:-http://127.0.0.1:3000}"

echo "== Health / ping =="
curl -sS "${API_URL}/health" | head -c 500 || true
echo ""
curl -sS "${API_URL}/ping" | head -c 500 || true
echo ""

if [[ -z "${TEST_COMPANY_ID:-}" || -z "${TEST_API_KEY:-}" ]]; then
  echo ""
  echo "Sin TEST_COMPANY_ID / TEST_API_KEY: omitiendo auth y get-master-status."
  echo "Configura variables o ejecuta: npx ts-node scripts/get-api-context.ts"
  exit 0
fi

echo "== POST /auth =="
AUTH_JSON=$(curl -sS -X POST "${API_URL}/auth" \
  -H "Content-Type: application/json" \
  -d "{\"company_id\":\"${TEST_COMPANY_ID}\",\"api_key\":\"${TEST_API_KEY}\"}")
echo "$AUTH_JSON"
TOKEN=$(echo "$AUTH_JSON" | node -e "try{const j=JSON.parse(require('fs').readFileSync(0,'utf8'));process.stdout.write(j.authResult?.token||'');}catch(e){}")

if [[ -z "$TOKEN" ]]; then
  echo "No se obtuvo token (revisa credenciales)."
  exit 1
fi

echo ""
echo "== GET /get-master-status =="
curl -sS "${API_URL}/get-master-status" \
  -H "Authorization: Bearer ${TOKEN}" | head -c 2000 || true
echo ""

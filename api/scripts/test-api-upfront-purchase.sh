#!/usr/bin/env bash
# §12 guía: smoke test contra API — upfront (requiere API levantada, empresa en BD, deployments, keypairs servidor).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -f "$ROOT/.env" ]]; then
  set -a
  # shellcheck source=/dev/null
  source "$ROOT/.env"
  set +a
fi

API_URL="${API_URL:-http://127.0.0.1:3000}"
COMPANY_ID="${TEST_COMPANY_ID:-}"
API_KEY="${TEST_API_KEY:-}"

if [[ -z "$COMPANY_ID" || -z "$API_KEY" ]]; then
  echo "Define TEST_COMPANY_ID y TEST_API_KEY en el entorno o en api/.env"
  exit 1
fi

echo "→ POST $API_URL/auth"
AUTH_JSON=$(curl -sS -X POST "$API_URL/auth" \
  -H 'Content-Type: application/json' \
  -d "{\"company_id\":\"$COMPANY_ID\",\"api_key\":\"$API_KEY\"}")

TOKEN=$(node -e "const j=JSON.parse(process.argv[1]); console.log(j.authResult?.token||'');" "$AUTH_JSON")
if [[ -z "$TOKEN" ]]; then
  echo "No se obtuvo token. Respuesta: $AUTH_JSON"
  exit 1
fi

ITEM_ID="${TEST_ITEM_ID:-1}"
ITEM_PRICE="${TEST_ITEM_PRICE:-800}"
USER_ADDR="${TEST_USER_ADDRESS:-11111111111111111111111111111112}"

echo "→ POST $API_URL/merso-buy-item (paymentMode UPFRONT)"
BUY_JSON=$(curl -sS -X POST "$API_URL/merso-buy-item" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d "{\"itemId\":\"$ITEM_ID\",\"itemPrice\":\"$ITEM_PRICE\",\"userAddress\":\"$USER_ADDR\",\"paymentMode\":\"UPFRONT\"}")

echo "$BUY_JSON" | node -e "const j=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(JSON.stringify(j,null,2));"
echo ""
echo "Siguiente paso manual: deserializar transactionBase64, firmar con la wallet del comprador, enviar a la red,"
echo "luego: POST $API_URL/merso-upfront-confirm con itemSaleId y signature."

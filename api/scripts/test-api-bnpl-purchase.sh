#!/usr/bin/env bash
# §12 guía: smoke test BNPL (requiere BNPL_PURCHASE_ALT_ADDRESS y keypairs en api/.env).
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
  echo "Define TEST_COMPANY_ID y TEST_API_KEY"
  exit 1
fi

AUTH_JSON=$(curl -sS -X POST "$API_URL/auth" \
  -H 'Content-Type: application/json' \
  -d "{\"company_id\":\"$COMPANY_ID\",\"api_key\":\"$API_KEY\"}")
TOKEN=$(node -e "const j=JSON.parse(process.argv[1]); console.log(j.authResult?.token||'');" "$AUTH_JSON")
if [[ -z "$TOKEN" ]]; then
  echo "Auth fallida: $AUTH_JSON"
  exit 1
fi

ITEM_ID="${TEST_ITEM_ID:-1}"
ITEM_PRICE="${TEST_ITEM_PRICE:-800}"
USER_ADDR="${TEST_USER_ADDRESS:-11111111111111111111111111111112}"

echo "→ POST /merso-buy-item (PNPL — sin paymentMode UPFRONT)"
curl -sS -X POST "$API_URL/merso-buy-item" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d "{\"itemId\":\"$ITEM_ID\",\"itemPrice\":\"$ITEM_PRICE\",\"userAddress\":\"$USER_ADDR\",\"paymentMode\":\"PNPL\"}" \
  | node -e "console.log(JSON.stringify(JSON.parse(require('fs').readFileSync(0,'utf8')),null,2))"
echo ""
echo "Luego firma y envía la tx v0; POST /merso-bnpl-confirm con loanId y signature."

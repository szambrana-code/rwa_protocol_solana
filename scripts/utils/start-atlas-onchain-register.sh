#!/usr/bin/env bash
# Alta on-chain BNPL + Upfront para la compañía "Start Atlas" (wallet = companies.wallet_address).
# Requiere .env en la raíz con ANCHOR_PROVIDER_URL y MERSO_*_PROGRAM_ID alineados al cluster.
# Firmante: ADMIN_WALLET (o SIGNER_WALLET / ANCHOR_WALLET); por defecto admin devnet del repo.
#
# Override opcionales:
#   START_ATLAS_CUSTOMER   — wallet del comercio (default: ED8Z6q…)
#   START_ATLAS_FIRST_MINT — primer mint BNPL (default: USDC devnet 4zMMC9…)
#   START_ATLAS_FEE_BPS    — default 50
#   START_ATLAS_DAILY_LIMIT / START_ATLAS_MAX_USER — default 100 y 10 (mismo criterio que preconfig)
#
# Uso (raíz del monorepo): bash scripts/utils/start-atlas-onchain-register.sh
#   o: npm run start-atlas:onchain-register

set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"

if [[ -f .env ]]; then
  set -a
  # shellcheck source=/dev/null
  source .env
  set +a
fi

export ADMIN_WALLET="${ADMIN_WALLET:-wallets/devnet/roles/admin.json}"

START_ATLAS_CUSTOMER="${START_ATLAS_CUSTOMER:-ED8Z6qMS3S8NEKSVFScaefk5U9N153CNXDKrKT3A9Y8Y}"
START_ATLAS_FIRST_MINT="${START_ATLAS_FIRST_MINT:-4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU}"
START_ATLAS_FEE_BPS="${START_ATLAS_FEE_BPS:-50}"
START_ATLAS_DAILY_LIMIT="${START_ATLAS_DAILY_LIMIT:-100}"
START_ATLAS_MAX_USER="${START_ATLAS_MAX_USER:-10}"

echo "── Start Atlas on-chain (customer=${START_ATLAS_CUSTOMER:0:8}…, first_mint=${START_ATLAS_FIRST_MINT:0:8}…) ──"
echo "   ADMIN_WALLET=${ADMIN_WALLET}"

echo ""
echo "=== 1) BNPL add_new_customer ==="
npx ts-node scripts/test/merso_bnpl_rwa/add-new-customer.ts \
  "$START_ATLAS_CUSTOMER" \
  "$START_ATLAS_FIRST_MINT" \
  "$START_ATLAS_FEE_BPS" \
  "$START_ATLAS_DAILY_LIMIT" \
  "$START_ATLAS_MAX_USER"

echo ""
echo "=== 2) Upfront add_new_customer (mismo fee bps) ==="
npx ts-node scripts/test/merso_upfront_rwa/add-new-customer.ts \
  "$START_ATLAS_CUSTOMER" \
  "$START_ATLAS_FEE_BPS"

echo ""
echo "=== Referencia API (POST /auth) ==="
echo "   company_id (ejemplo demos): a98bfbdb-22c2-4e85-b27b-04b5aaf74dc0"
echo "   Ajusta si tu fila companies.id en BD es otra."

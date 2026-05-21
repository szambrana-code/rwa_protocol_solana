# Utilidades (raíz)

Scripts reutilizados o inspirados en **bnpl_protocol_solana/scripts**, adaptados al monorepo **RWA**.

| Comando npm | Descripción |
|-------------|-------------|
| `npm run idl:sync-api` | Copia `target/idl/*.json` → `api/idls/` (tras `anchor build`). |
| `npm run verify:programs` | Comprueba en RPC que los 6 programas RWA existen y son ejecutables. |
| `npm run wallets:export-protocol` | Muestra formats Base58 / notas para importar la wallet protocolo (no subir salida). |
| `npm run wallet:init-devnet` | Crea `wallets/devnet/`: Squads (3), `roles/` (owner, admin, executor), `test-customer-keypair.json`, `test-user*.json`. |
| `npm run wallets:balances-devnet` | Lista saldo en RPC (env) de todos los `.json` keypair bajo `wallets/devnet/` (`--json` opcional). |
| `npm run env:wallets-save -- devnet` | Escribe en `.env` las públicas de `wallets/devnet/test-user*.json` y `test-customer*.json` (prioriza `wallets/` sobre `.wallets/`). |

## Módulo TypeScript

- `update-dotenv.ts`: `updateDotenv({ CLAVE: 'valor' }, { comment?: string, prefix?: string })` para otros scripts.

## Squads

Ver `scripts/squads/README.md`.

## Mainnet (producción)

Guía operativa con todos los `npm run` en orden: `docs/GUIA_EJECUCION_MAINNET.md`.

# Utilidades (raíz)

Scripts reutilizados o inspirados en **bnpl_protocol_solana/scripts**, adaptados al monorepo **RWA**.

| Comando npm | Descripción |
|-------------|-------------|
| `npm run idl:sync-api` | Copia `target/idl/*.json` → `api/idls/` (tras `anchor build`). |
| `npm run verify:programs` | Comprueba en RPC que los 6 programas RWA existen y son ejecutables. |
| `npm run wallets:export-protocol` | Muestra formats Base58 / notas para importar la wallet protocolo (no subir salida). |
| `npm run env:wallets-save -- devnet` | Escribe en `.env` las públicas de `.wallets/devnet/test-user*.json` (`TEST_USER_ADDRESS` si el fichero es `test-user-keypair.json`). |

## Módulo TypeScript

- `update-dotenv.ts`: `updateDotenv({ CLAVE: 'valor' }, { comment?: string, prefix?: string })` para otros scripts.

## Squads

Ver `scripts/squads/README.md`.

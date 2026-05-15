# Scripts de la API RWA

Utilidades tomadas o inspiradas en **bnpl_protocol_solana/api/scripts**, adaptadas a **compañías**, **loans RWA** y JWT **admin** (`JWT_MERSO_SECRET`).

## NPM (desde `api/`)

| Script | Descripción |
|--------|-------------|
| `npm run migrate` | Aplica `database/migrations/*.sql` en orden (tabla `api_schema_migrations`). |
| `npm run migrate:status` | Lista migraciones aplicadas. |
| `npm run test-api:complete` | Auth + `merso-buy-item` upfront (§12). |
| `npm run test-api:bnpl` / `test-api:upfront` | Bash de flujos manuales. |
| `npm run verify:tx -- <sig>` | Inspecciona una transacción en la RPC. |
| `npm run token:admin` | Emite JWT `type: admin`. |
| `npm run script:test-values` | Sugiere `TEST_*` desde último loan / item_sale. |
| `npm run script:verify-idls` | Comprueba IDL `*_rwa.json` en `target/idl` o `api/idls`. |
| `npm run script:test-rpc` | `getVersion` / slot con `getConnection()`. |
| `npm run script:check-tables` | Columnas de tablas del esquema RWA. |
| `npm run script:test-db` | Conexión PostgreSQL. |
| `npm run script:test-api` | `test-api-rwa.sh` (health + auth + master). |
| `npm run script:api-context` | Lista `companies` y pistas para `TEST_API_KEY`. |
| `npm run script:verify-loan-pda -- <uuid>` | BD + `getAccountInfo(loan_pda)`. |
| `npm run script:verify-helius` | Comprueba `HELIUS_WEBHOOK_SECRET`. |
| `npm run script:test-merchant-webhook-w2` | Receptor local + `set-webhook-url` + flujo reserva Web2 / eventos firmados (ver `docs/guia-prueba-webhook-w2-desde-cero.md`). |

## Seguridad

- No guardes **api_key** en claro en Git. Usa `.api-keys.json` en `.gitignore` local o solo variables de entorno.
- El token admin es sensible; no lo registres en logs públicos.

## IDLs

Tras `anchor build` en la raíz del monorepo: `npm run idl:sync-api` (script en el `package.json` **de la raíz**) para copiar a `api/idls/`.

# Squads

Scripts tomados del repo **bnpl_protocol_solana** (`scripts/squads/`), alineados con el flujo RWA: el **vault** Squads como candidato a `RolesState.owner` en `merso_master_rwa` (`SQUADS_VAULT_PDA`).

## Mainnet Merso RWA (cuentas actuales)

| Cuenta | Dirección |
|--------|-----------|
| Multisig | `8bmbMGbsN7P5oS2JNyTuCjadkejBL7yr9tdcce6J6Ejo` |
| Vault | `7bC79Gvr43LRA51ZknXVgw4cJqXxzUmiTFTUqbcTw3bo` |

Miembros: David `FmCNw8bVjmgccnR995R5gkrQ4iukqj6HqRrkHYPw6SKo` · Carlos `DsjMyXWTv7STHb5MmBgf6k2vwQpA3RCygdSYjjp3ZRAX` · Fran `2f2NFzr3D3THwrcdCs5MGFM6jfxiivWyahViCtxz2SE3`

Detalle en `docs/GUIA_DESPLIEGUE_CONTRATOS_MAINNET.md` y `docs/GUIA_PASO_A_PASO_DEVNET_MAINNET.md` §3.

## Devnet (scripts locales)

## Requisitos

- Dependencias de la raíz: `npm install` (incluye `@sqds/multisig`, `@solana/web3.js`, `dotenv`).
- Wallets Squads por defecto bajo `wallets/devnet/` (crear todo devnet — Squads, roles, test customer/user — con `npm run wallet:init-devnet`):
  - `protocol-keypair.json`
  - `treasury-keypair.json`
  - `fee-collector-keypair.json`

O variables en `.env`:

- `PROTOCOL_WALLET_PATH` / `PROTOCOL_WALLET_BASE64`
- `TREASURY_WALLET_PATH` / `TREASURY_WALLET_BASE64`
- `FEE_COLLECTOR_WALLET_PATH` / `FEE_COLLECTOR_WALLET_BASE64`
- RPC devnet: `SOLANA_RPC_URL`, `HELIUS_RPC_URL` o `ANCHOR_PROVIDER_URL`

## Comandos

```bash
npm run squads:create-devnet
npm run squads:ensure-rent-exempt
```

Tras crear el Squad, copia `SQUADS_MULTISIG_PDA` y `SQUADS_VAULT_PDA` al `.env` y usa el **vault** como owner al inicializar roles.

### Roles ya creados con otro owner

Tras desplegar el programa master con `update_roles_owner`:

```bash
# Firmar con la keypair del owner on-chain actual (p. ej. owner.json)
npm run squads:align-roles-owner
```

Solo añadir el vault como **admin** (sin cambiar owner):

```bash
npx ts-node scripts/squads/align-roles-owner-to-squads-vault.ts --grant-admin-only
```

Inicialización nueva con vault como owner desde `.env`:

```bash
MERSO_USE_SQUADS_VAULT_AS_ROLES_OWNER=1 npx ts-node scripts/test/merso_master_rwa/initialize-roles.ts
```

El archivo `scripts/squads/.create-key-devnet.json` (create key interno) no debe subirse al repositorio.

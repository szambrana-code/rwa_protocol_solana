# Squads (devnet)

Scripts tomados del repo **bnpl_protocol_solana** (`scripts/squads/`), alineados con el flujo RWA: multisig en **devnet** como candidato a `RolesState.owner` en `merso_master_rwa` (`SQUADS_VAULT_PDA`).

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

El archivo `scripts/squads/.create-key-devnet.json` (create key interno) no debe subirse al repositorio.

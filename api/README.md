# API RWA Solana

Backend REST para el protocolo RWA (BNPL + upfront) sobre Solana.  
Guía de construcción por fases: `docs/GUIA_CONSTRUCCION_API_RWA_SOLANA.md` (raíz del monorepo).

## Fase 0 (actual)

- TypeScript, ESLint, Prettier, `dotenv`
- Estructura de carpetas según la guía §3
- Punto de entrada mínimo: `npm run dev`

## Base de datos (paridad Ethereum)

`database/schema.sql` define las tablas **`companies`**, **`users`**, **`deployments`**, **`item_sales`**, **`transactions`** con los mismos nombres que `rwa_protocol-ethereum/src/database/` (los valores en `deployments.*_address` son Program IDs Solana Base58). Ver `docs/GUIA_CONSTRUCCION_API_RWA_SOLANA.md` §4.

## Requisitos

- Node ≥ 18

## Uso

```bash
cd api
cp .env.example .env
npm install
npm run dev
```

## Scripts

| Script            | Descripción        |
|-------------------|--------------------|
| `npm run dev`     | `ts-node-dev` hot  |
| `npm run build`   | `tsc` → `dist/`    |
| `npm run start`   | `node dist/index.js` |
| `npm run lint`    | ESLint             |
| `npm run format`  | Prettier write     |

## Postgres local (opcional)

```bash
docker compose up -d
```

Puerto host **5433** para no chocar con un PostgreSQL en 5432.

Desde la raíz del monorepo también:

```bash
npm run api:dev
npm run api:build
```

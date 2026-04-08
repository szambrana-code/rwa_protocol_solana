# API RWA Solana

Backend REST para el protocolo RWA (BNPL + upfront) sobre Solana.  
Guía de construcción por fases: `docs/GUIA_CONSTRUCCION_API_RWA_SOLANA.md` (raíz del monorepo).

## Fase 7 (documentación y hardening)

- **OpenAPI 3** servido en **`/api-docs`** (Swagger UI) y **`/api-docs.json`**.
- **Guía de operación** (despliegue, proxy, rate limit, webhook, auditoría): [`docs/OPERACION.md`](./docs/OPERACION.md).
- **Rate limiting** opcional (`RATE_LIMIT_ENABLED=true`), con límites separados para `POST /auth`.
- **Scripts** `npm run audit:deps` y `npm run audit:deps:prod` para revisión de dependencias.
- **`TRUST_PROXY=true`** cuando la API está detrás de un proxy (IPs reales para rate limit).

Desactivar documentación en producción: `SWAGGER_ENABLED=false`.

## Consulta de préstamos (paridad bnpl_protocol_solana)

Con JWT de **compañía** o **admin** (ver OpenAPI tag **Loans**):

- `GET /user-loans?userAddress=<wallet>&page=&limit=` — con JWT admin, añadir `company_id` en query.
- `GET /loan/:id` — detalle; la compañía solo ve préstamos propios.
- `GET /loan/:loanId/transactions` — filas `loan_transactions` enlazadas al préstamo.

## Base de datos (paridad Ethereum)

`database/schema.sql` define las tablas **`companies`**, **`users`**, **`deployments`**, **`item_sales`**, **`transactions`** con los mismos nombres que `rwa_protocol-ethereum/src/database/` (los valores en `deployments.*_address` son Program IDs Solana Base58). Ver la guía del monorepo §4.

## Requisitos

- Node ≥ 18

## Uso

```bash
cd api
cp .env.example .env
npm install
npm run dev
```

Abrir en el navegador: `http://localhost:3000/api-docs` (puerto según `PORT`).

## Scripts

| Script                    | Descripción                          |
|---------------------------|--------------------------------------|
| `npm run dev`             | `ts-node-dev` hot                    |
| `npm run build`           | `tsc` → `dist/`                      |
| `npm run start`           | `node dist/index.js`                 |
| `npm run lint`            | ESLint                               |
| `npm run migrate`         | Migraciones SQL                      |
| `npm run audit:deps`      | `npm audit` (incluye devDependencies)|
| `npm run audit:deps:prod` | `npm audit --omit=dev`               |
| `npm run test-api:bnpl`   | Script bash de prueba BNPL           |
| `npm run test-api:upfront`| Script bash de prueba upfront        |
| `npm run test-api:complete` | Flujo completo TypeScript       |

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

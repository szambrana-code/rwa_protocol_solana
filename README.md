# Merso RWA — Protocolo de activos del mundo real en Solana

[![Solana](https://img.shields.io/badge/chain-Solana-9945FF?logo=solana&logoColor=white)](https://solana.com/)
[![Anchor](https://img.shields.io/badge/framework-Anchor-0C0C0C?logo=rust&logoColor=white)](https://www.anchor-lang.com/)
[![TypeScript](https://img.shields.io/badge/API-TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License](https://img.shields.io/badge/license-ISC-blue.svg)](#licencia-y-enlaces)

Monorepo que implementa un **protocolo RWA (Real World Assets)** sobre **Solana**: emisión y gobierno on-chain, liquidez en pool, compras **BNPL** (pago aplazado) y **upfront** (pago anticipado), con una **API** off-chain para empresas, usuarios y conciliación con la cadena.

---

## Qué es este protocolo

| Icono | Capa | Rol |
| :---: | --- | --- |
| 🏛️ | **Master** | Orquestación y estado global del ecosistema RWA. |
| 🔐 | **Authorization** | Permisos, roles y control de quién puede operar. |
| 📊 | **Limits** | Cuotas y límites operativos para reducir riesgo y abuso. |
| 🏊 | **Pool** | Liquidez y movimientos de fondos asociados al protocolo. |
| 🛒 | **BNPL** | Compra fraccionada / aplazada con préstamos y cuotas on-chain. |
| 💳 | **Upfront** | Flujos de pago por adelantado alineados con el mismo ecosistema. |
| 🌐 | **API (`api/`)** | Backend **Express** + **PostgreSQL**: JWT, empresas, préstamos, compras, monitoreo de pagos y eventos de cadena (p. ej. webhooks / RPC). |

En conjunto, el stack une **lógica verificable en Solana** (programas **Anchor** en Rust) con **servicios tradicionales** (base de datos, correo, rate limiting) para operar un producto RWA de extremo a extremo.

---

## Stack tecnológico

### On-chain

- **Rust** + **Anchor** (`@coral-xyz/anchor`) — seis programas desacoplados y un crate común `common/` (`merso_common`).
- **SPL Token** — mints y cuentas asociadas para representación de valor.
- **Solana Runtime** — PDAs, CPI entre programas, metadatos de seguridad (`security.txt` vía `merso_common`).

### Off-chain y herramientas

- **Node.js ≥ 18**, **TypeScript** — tests (`ts-mocha`), migraciones y scripts de cliente.
- **@solana/web3.js**, **@solana/spl-token** — construcción de transacciones y lectura de red.
- **API**: **Express**, **pg** (PostgreSQL), **jsonwebtoken**, **helmet**, **cors**, **winston**, **swagger-ui-express**, **nodemailer**, **bcrypt**, **tweetnacl** (ver `api/package.json`).
- **CI**: `.github/workflows/ci.yml` — formato, **clippy** y build del workspace Rust.
- **Seguridad**: [`SECURITY.md`](SECURITY.md) — divulgación responsable para programas on-chain.

---

## Estructura del repositorio

| Ruta | Contenido |
|------|-----------|
| `common/` | Crate compartido: constantes, errores, helpers, macro de seguridad. |
| `programs/merso_*` | Seis programas Anchor: `master`, `authorization`, `limits`, `pool`, `bnpl`, `upfront`. |
| `api/` | Servicio HTTP, esquema SQL, migraciones y scripts operativos. |
| `tests/` | Suite TypeScript contra los programas. |
| `migrations/` | Despliegue e inicialización en red de pruebas. |
| `scripts/client`, `scripts/test`, `scripts/utils` | Clientes de ejemplo, stress tests, utilidades y alineación de PDAs / entorno. |

Los **program IDs** de referencia (p. ej. devnet/localnet) viven en `Anchor.toml` y en cada `declare_id!`; las keypairs de despliegue deben coincidir (`anchor keys sync`). Variables como `MERSO_MASTER_RWA_PROGRAM_ID` y `MERSO_AUTHORIZATION_RWA_PROGRAM_ID` se documentan en el `.env` raíz.

---

## Inicio rápido

### Programas Anchor (Rust)

```bash
yarn install
anchor build
```

Ejecutar tests del workspace (según `Anchor.toml`):

```bash
anchor test
# o, desde la raíz con los scripts npm del package.json:
npm run test:rwa:all
```

### API (TypeScript)

```bash
npm run build          # compila api/
npm run api:dev        # desarrollo con recarga
npm run api:migrate    # aplica migraciones PostgreSQL (requiere `api/.env` configurado)
```

Scripts útiles del monorepo: `idl:sync-api`, `idl:build-and-sync`, `deploy:rwa:all`, `client:rwa:buy`, `verify:rwa:onchain` — ver `package.json` en la raíz.

### Entorno de desarrollo (Rust + Solana CLI)

Si instalas desde cero en Ubuntu/Debian, puedes usar el script del repo y seguir cualquier guía interna que mantengáis en documentación propia:

```bash
chmod +x scripts/utils/PreConfigLocalnet/install-dev-dependencies.sh
./scripts/utils/PreConfigLocalnet/install-dev-dependencies.sh
```

---

## Seguridad, verificación y gobernanza

- **Política de vulnerabilidades**: [`SECURITY.md`](SECURITY.md).
- **Metadatos on-chain**: los binarios pueden incluir **security.txt**; revisar y actualizar contactos/URLs en `common/src/security_macro.rs` antes de mainnet.
- **Upgrades**: la autoridad de upgrade debe gestionarse con criterio de producción (p. ej. multisig **Squads** / **Realms**); el repositorio incluye scripts auxiliares bajo `scripts/squads/`.
- **Verified builds**: compatible con el flujo habitual de **anchor verify** / builds verificables según vuestra política interna.

---

## Licencia y enlaces

- **Licencia**: ISC (ver `package.json` / archivo de licencia del proyecto).
- **Repositorio**: [GitLab — rwa_protocol_solana](https://gitlab.com/samuzg-merso/rwa_protocol_solana)

---

*Protocolo RWA en Solana (Merso) — master, autorización, límites, pool, BNPL y upfront, con API integrada.*

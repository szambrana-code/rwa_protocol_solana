# Guía — scripts cliente `merso_master_rwa` (localnet)

**Guía extendida (docs del proyecto):** [`docs/merso_master_rwa/GUIA_EJECUCION_SCRIPTS.md`](../../../docs/merso_master_rwa/GUIA_EJECUCION_SCRIPTS.md)

Scripts en TypeScript para llamar al programa **RWA** (`MasterState` + `RolesState`). Patrón similar a `bnpl_protocol_solana/scripts/test/merso_master`, sin pool/treasury.

**Todos los comandos asumen:** directorio raíz del repo `rwa_protocol_solana` y Node ≥ 18.

---

## 1. Preparar localnet

1. **Validador local**

   ```bash
   solana-test-validator
   ```

   En otra terminal, comprueba RPC (por defecto los scripts usan `http://localhost:8899`).

2. **Build del programa e IDL**

   ```bash
   anchor build
   ```

   Debe existir `target/idl/merso_master_rwa.json`.

3. **Desplegar e inicializar** (recomendado en localnet)

   ```bash
   npx ts-node migrations/test/deploy-merso-master-rwa.ts
   ```

   O el flujo manual que ya uses (deploy + `initialize_master` / `initialize_roles`).

4. **Wallets de roles (localnet)**

   ```bash
   npm run wallets:roles:create
   npm run wallets:roles:airdrop
   ```

5. **`.env`** (mínimo útil en localnet)

   | Variable | Ejemplo / notas |
   |----------|------------------|
   | `ANCHOR_PROVIDER_URL` | `http://localhost:8899` |
   | `MERSO_MASTER_RWA_PROGRAM_ID` | Debe coincidir con `idl.address` en `target/idl/merso_master_rwa.json` |
   | `ANCHOR_WALLET` | Opcional; si no está, por defecto se usa `wallets/localnet/roles/owner.json` |
   | `RWA_OWNER_PUBKEY`, `RWA_ADMIN_PUBKEY`, `RWA_EXECUTOR_PUBKEY` | Opcional; para `initialize-roles.ts` sin argumentos |
   | `SIGNER_WALLET` | Ruta a otra keypair (admin, upgrade, etc.) cuando el script debe firmar con otra cuenta |

---

## 2. Cómo ejecutar los scripts

Desde la raíz del proyecto:

```bash
npx ts-node scripts/test/merso_master/<archivo>.ts [argumentos...]
```

Con variables de entorno en la misma línea:

```bash
SIGNER_WALLET=wallets/localnet/roles/admin.json npx ts-node scripts/test/merso_master/pause-protocol.ts true
```

---

## 3. Tabla de scripts

| Archivo | Uso |
|---------|-----|
| `get-state.ts` | Lee y muestra `MasterState` (+ `RolesState` si existe). |
| `get-roles-state.ts` | Solo `RolesState` (requiere roles inicializados). |
| `initialize-master.ts` | `[version] [upgrade_authority_pubkey]` — crea `MasterState` si no existe. |
| `initialize-roles.ts` | `<owner> <admin> <executor>` **o** sin args usando `RWA_*_PUBKEY` del `.env`. |
| `pause-protocol.ts` | `true` o `false` — pausa / reanuda. Con roles: firmar como owner o admin (`SIGNER_WALLET`). |
| `set-authority.ts` | `<nueva_authority_pubkey>` — opcional `AUTHORITY_WALLET` o `SIGNER_WALLET` para la keypair firmante. |
| `set-upgrade-authority.ts` | `<nueva_upgrade_pubkey>` — debe firmar la `upgrade_authority` actual. |
| `set-authority-by-upgrade.ts` | `<nueva_authority_pubkey>` — recuperación firmando con `upgrade_authority`. |
| `grant-role.ts` | `admin` o `executor` + `<user_pubkey>` — solo owner/admin firmando. |
| `revoke-role.ts` | `admin` o `executor` + `<user_pubkey>` — solo owner/admin firmando. |
| `check-role.ts` | `<user_pubkey>` + `owner` / `admin` / `executor` — solo lectura on-chain (no hay `check_role` en RWA). |
| `assert-master-active.ts` | Simula `assert_master_active`. |
| `assert-owner.ts` | `<pubkey>` — simula `assert_owner`. |
| `assert-admin.ts` | `<pubkey>` — simula `assert_admin`. |
| `assert-executor.ts` | `<pubkey>` — simula `assert_executor`. |

---

## 4. Orden típico en localnet (desde cero)

1. Validador + `anchor build` + deploy/init (p. ej. `deploy-merso-master-rwa.ts`).
2. `wallets:roles:create` + `wallets:roles:airdrop`.
3. Comprobar estado:

   ```bash
   npx ts-node scripts/test/merso_master/get-state.ts
   ```

4. Si falta solo `initialize_roles` (master ya existe):

   ```bash
   npx ts-node scripts/test/merso_master/initialize-roles.ts
   ```

   o con pubkeys explícitas:

   ```bash
   npx ts-node scripts/test/merso_master/initialize-roles.ts <OWNER> <ADMIN> <EXECUTOR>
   ```

---

## 5. Utilidades compartidas

- `scripts/test/utils/env.ts` — carga `.env` y defaults.
- `scripts/test/utils/provider.ts` — conexión y wallets (`getProvider`, `getScriptProvider`).
- `scripts/test/utils/program.ts` — instancia `Program` con el IDL RWA.
- `scripts/test/utils/pdas.ts` — PDAs `master` y `roles_state`.

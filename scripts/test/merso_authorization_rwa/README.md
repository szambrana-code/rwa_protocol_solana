# Scripts cliente `merso_authorization_rwa`

**Guía detallada (ejecución, entorno, errores):** [`docs/merso_authorization_rwa/GUIA_EJECUCION_SCRIPTS.md`](../../../docs/merso_authorization_rwa/GUIA_EJECUCION_SCRIPTS.md)

Programa **`merso_authorization_rwa`**: una sola instrucción pública, **`verify_authorization`**
(firma off-chain del **EXECUTOR**, anti-replay PDA `used_digest`, enlace con **`merso_master_rwa`**).

La lógica del mensaje es **RWA (6 campos)**, no la de BNPL (7 campos). Basado en
`bnpl_protocol_solana/scripts/test/merso_authorization`, adaptado a campos RWA y cuentas actuales.

---

## Requisitos

- `anchor build` → existen `target/idl/merso_authorization_rwa.json` y `merso_master_rwa.json`.
- **`.env`**: `MERSO_MASTER_RWA_PROGRAM_ID`, `MERSO_AUTHORIZATION_RWA_PROGRAM_ID`, `ANCHOR_PROVIDER_URL` (opcional, default `http://localhost:8899`).
- **RolesState** de `merso_master_rwa` con al menos un **Executor**; **MasterState** activo (no pausado).
- El **executor** que firma el digest debe estar en `roles_state.executors`.

---

## Comandos (desde la raíz del repo)

```bash
npx ts-node scripts/test/merso_authorization_rwa/verify_authorization.ts <args...>
```

### `verify_authorization.ts`

Invoca on-chain `verify_authorization` con el mensaje canónico:

`customer`, `item_id`, `item_token`, `item_price`, `user_address`, `nonce`.

**Uso:**

```text
npx ts-node scripts/test/merso_authorization_rwa/verify_authorization.ts \
  <customer> <item_id> <item_token> <item_price> <user_address> <nonce>
```

**Ejemplo:**

```bash
npx ts-node scripts/test/merso_authorization_rwa/verify_authorization.ts \
  7xKX... \
  1 \
  So11... \
  99000 \
  9xYz... \
  1730000000000
```

**Variables de entorno (opcionales):**

| Variable | Descripción |
|----------|-------------|
| `EXECUTOR_KEYPAIR_PATH` | Ruta al keypair del executor (si no se usa, se usa `RWA_EXECUTOR_WALLET` o `wallets/localnet/roles/executor.json` si existe, o `ANCHOR_WALLET` como firmante del digest) |
| `RWA_EXECUTOR_WALLET` | Alternativa ruta a keypair del executor |
| `ANCHOR_WALLET` | Payer de la tx (rent PDA); por defecto `wallets/localnet/roles/owner.json` vía `env.ts` |

La salida muestra la **PDA `used_digest`** creada (mismo digest no puede reutilizarse).

### `derive-used-digest.ts`

Solo calcula **digest SHA256** + **PDA `used_digest`** (sin RPC, sin firma). Útil para comprobar derivación antes de enviar.

```bash
npx ts-node scripts/test/merso_authorization_rwa/derive-used-digest.ts \
  <customer> <item_id> <item_token> <item_price> <user_address> <nonce>
```

---

## Diferencias respecto a BNPL (`merso_authorization`)

| BNPL | RWA |
|------|-----|
| 7 campos (`original_collection`, `token_id`, …) | 6 campos (`customer`, `item_id`, `item_token`, `item_price`, `user_address`, `nonce`) |
| Cuentas sin `master_state` (según versión BNPL) | `payer`, `merso_master_program`, `master_state`, `authority_signer`, `roles_state`, `used_digest`, `system_program` |
| IDs `MERSO_*` genéricos | `MERSO_MASTER_RWA_PROGRAM_ID`, `MERSO_AUTHORIZATION_RWA_PROGRAM_ID` |

---

## Pruebas automatizadas

```bash
yarn test:merso-authorization-rwa
```

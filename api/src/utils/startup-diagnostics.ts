/**
 * Banner de arranque: RPC (Helius), BD, wallets, Squads, PDAs, IDLs, eventos on-chain y workers.
 */
import * as fs from "fs";
import * as path from "path";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import {
  getCommitment,
  getConnection,
  getMasterProgramId,
  resolveRpcEndpointChain,
  resolveRpcEndpointWithSource,
  withRpcFallback,
} from "../config/solana";
import {
  BLOCKCHAIN_LISTENER_EVENTS_BNPL,
  BLOCKCHAIN_LISTENER_EVENTS_UPFRONT,
} from "../services/BlockchainEvent.service";
import { loadExecutorKeypair, loadRelayerKeypair } from "./keypair-loader";
import { logger } from "./logger";
import { resolveMersoIdlPath } from "./resolve-merso-idl-path";

const BANNER = "[RWA API][Arranque]";

const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");

type RwaIdlName =
  | "merso_master_rwa"
  | "merso_authorization_rwa"
  | "merso_limits_rwa"
  | "merso_pool_rwa"
  | "merso_bnpl_rwa"
  | "merso_upfront_rwa";

type ProgramIdRow = {
  idlName: RwaIdlName;
  label: string;
  envKeys: readonly string[];
  /** Solo master: mismo default que `getMasterProgramId()` si no hay env. */
  useMasterDefault?: true;
};

const PROGRAM_ID_ROWS: ProgramIdRow[] = [
  {
    idlName: "merso_master_rwa",
    label: "merso_master_rwa",
    envKeys: ["MERSO_MASTER_RWA_PROGRAM_ID", "MERSO_MASTER_PROGRAM_ID"],
    useMasterDefault: true,
  },
  {
    idlName: "merso_authorization_rwa",
    label: "merso_authorization_rwa",
    envKeys: ["MERSO_AUTHORIZATION_RWA_PROGRAM_ID"],
  },
  {
    idlName: "merso_limits_rwa",
    label: "merso_limits_rwa",
    envKeys: ["MERSO_LIMITS_RWA_PROGRAM_ID"],
  },
  {
    idlName: "merso_pool_rwa",
    label: "merso_pool_rwa",
    envKeys: ["MERSO_POOL_RWA_PROGRAM_ID"],
  },
  {
    idlName: "merso_bnpl_rwa",
    label: "merso_bnpl_rwa",
    envKeys: ["MERSO_BNPL_RWA_PROGRAM_ID"],
  },
  {
    idlName: "merso_upfront_rwa",
    label: "merso_upfront_rwa",
    envKeys: ["MERSO_UPFRONT_RWA_PROGRAM_ID"],
  },
];

function tryReadIdlProgramAddress(idlBaseName: string): string | null {
  const p = resolveIdlPath(idlBaseName);
  if (!fs.existsSync(p)) return null;
  try {
    const j = JSON.parse(fs.readFileSync(p, "utf8")) as { address?: string };
    const a = j.address?.trim();
    return a || null;
  } catch {
    return null;
  }
}

function formatResolvedProgramId(row: ProgramIdRow): { pk: string; source: string } {
  for (const k of row.envKeys) {
    const v = process.env[k]?.trim();
    if (v) return { pk: v, source: k };
  }
  const fromIdl = tryReadIdlProgramAddress(row.idlName);
  if (fromIdl) {
    return { pk: fromIdl, source: `IDL → address (${row.idlName}.json)` };
  }
  if (row.useMasterDefault) {
    return {
      pk: getMasterProgramId().toBase58(),
      source: "default getMasterProgramId() (solana.ts)",
    };
  }
  return { pk: "(no definido)", source: "sin env ni address en IDL" };
}

function resolveIdlPath(idlBaseName: string): string {
  return resolveMersoIdlPath(__dirname, idlBaseName);
}

function maskRpcUrl(url: string): string {
  return url
    .replace(/([?&]api-key=)[^&]*/gi, "$1***")
    .replace(/([?&]apiKey=)[^&]*/gi, "$1***");
}

function maskDatabaseUrl(url: string): string {
  try {
    const u = new URL(url);
    if (u.password) u.password = "***";
    return u.toString();
  } catch {
    return "(URL no parseable)";
  }
}

function expandHome(p: string): string {
  if (p.startsWith("~")) {
    return path.join(process.env.HOME ?? "", p.slice(1));
  }
  return p;
}

function tryPubkeyFromKeypairPath(envPath: string | undefined): string | undefined {
  if (!envPath?.trim()) return undefined;
  let full = expandHome(envPath.trim());
  if (!path.isAbsolute(full)) {
    full = path.resolve(process.cwd(), full);
  }
  if (!fs.existsSync(full)) return undefined;
  try {
    const raw = JSON.parse(fs.readFileSync(full, "utf8")) as number[];
    return Keypair.fromSecretKey(Uint8Array.from(raw)).publicKey.toBase58();
  } catch {
    return undefined;
  }
}

export type StartupDiagnosticsOptions = {
  databaseConnected: boolean;
  enableBlockchainEvents: boolean;
  blockchainListening: boolean;
  enablePaymentMonitor: boolean;
  paymentMonitorIntervalMs: number;
  paymentMonitorPassive: boolean;
  enablePurchaseMonitor: boolean;
  purchaseMonitorIntervalMs: number;
  /** Webhooks HTTP salientes al comercio + reserva `item_id` (MERCHANT_WEBHOOK_W2_ENABLED). */
  enableMerchantWebhookW2: boolean;
  merchantReservationTtlMs: number;
  merchantReservationSweepIntervalMs: number;
  merchantWebhookRequestTimeoutMs: number;
};

export async function logStartupDiagnostics(
  opts: StartupDiagnosticsOptions
): Promise<void> {
  const line = (msg: string) => logger.info(`${BANNER} ${msg}`);

  line("══════════════════════════════════════════════════════════════");
  line("Resumen de entorno RWA API");
  line("══════════════════════════════════════════════════════════════");

  const { source: rpcSource } = resolveRpcEndpointWithSource();
  let solanaConn: Connection | null = null;
  try {
    solanaConn = getConnection();
    const endpoint = solanaConn.rpcEndpoint;
    const helius = /helius/i.test(endpoint);
    const maskedRpc = maskRpcUrl(endpoint);
    line(`RPC fuente env: ${rpcSource} | commitment: ${getCommitment()}`);
    if (helius) {
      line(`Conexión Helius (RPC estable): ${maskedRpc}`);
    } else {
      line(`Endpoint RPC: ${maskedRpc}`);
    }
    const chain = resolveRpcEndpointChain();
    if (chain.length > 1) {
      line(
        `RPC respaldo arranque (${chain.length} URLs): ${chain
          .map((u) => maskRpcUrl(u))
          .join(" → ")}`
      );
    }
    try {
      const ver = await withRpcFallback((c) => c.getVersion());
      line(`getVersion OK: ${JSON.stringify(ver)}`);
    } catch (e) {
      logger.info(
        `${BANNER} getVersion no respondió en ningún nodo de la cadena (no bloquea la API): ${
          e instanceof Error ? e.message : String(e)
        }`
      );
    }
  } catch (e) {
    logger.warn(
      `${BANNER} No se pudo inicializar el cliente Solana RPC: ${
        e instanceof Error ? e.message : String(e)
      }`
    );
    line(`RPC fuente env: ${rpcSource} | commitment: ${getCommitment()}`);
    line(
      "Endpoint RPC: (error al crear Connection; revisa HELIUS_RPC_URL / ANCHOR_PROVIDER_URL / SOLANA_RPC_URL)"
    );
  }

  const dbUrl = process.env.DATABASE_URL?.trim();
  if (opts.databaseConnected && dbUrl) {
    line(`PostgreSQL: OK | ${maskDatabaseUrl(dbUrl)}`);
  } else if (opts.databaseConnected) {
    line("PostgreSQL: OK");
  } else {
    line("PostgreSQL: no conectado");
  }

  line("— Wallets servidor (relayer / executor en TX API) —");
  let relayerLoaded = false;
  let executorLoaded = false;
  try {
    const relayer = loadRelayerKeypair();
    relayerLoaded = true;
    line(`Relayer (fee payer compras BNPL/upfront): ${relayer.publicKey.toBase58()}`);
  } catch {
    line("Relayer: (no configurado; BNPL_RELAYER_KEYPAIR_PATH / _BASE64)");
  }
  try {
    const ex = loadExecutorKeypair();
    executorLoaded = true;
    line(`Executor (firma digest autorización): ${ex.publicKey.toBase58()}`);
  } catch {
    line(
      "Executor keypair API: (no configurado; BNPL_EXECUTOR_KEYPAIR_PATH, EXECUTOR_KEYPAIR_PATH o RWA_EXECUTOR_WALLET ruta al .json)"
    );
  }
  if (!relayerLoaded || !executorLoaded) {
    line(
      "  → Rutas en api/.env respecto a cwd (suele ser api/): p. ej. ../wallets/devnet/roles/owner.json como relayer si pagas fees con owner."
    );
  }

  const ownerPk =
    process.env.RWA_OWNER_PUBKEY?.trim() ||
    tryPubkeyFromKeypairPath(process.env.RWA_OWNER_WALLET);
  const adminPk =
    process.env.RWA_ADMIN_PUBKEY?.trim() ||
    tryPubkeyFromKeypairPath(process.env.RWA_ADMIN_WALLET);
  const execPkEnv =
    process.env.RWA_EXECUTOR_PUBKEY?.trim() ||
    tryPubkeyFromKeypairPath(process.env.RWA_EXECUTOR_WALLET);

  line("— Roles referencia (.env monorepo / RWA_* ) —");
  line(`Owner:   ${ownerPk ?? "(no en env)"}`);
  line(`Admin:   ${adminPk ?? "(no en env)"}`);
  line(`Executor pubkey env: ${execPkEnv ?? "(no en env)"}`);

  const protoPath =
    process.env.PROTOCOL_WALLET_PATH?.trim() || process.env.PROTOCOL_WALLET?.trim();
  const protoPk = tryPubkeyFromKeypairPath(protoPath);
  if (protoPk) {
    line(`Wallet protocolo (PROTOCOL_WALLET_PATH): ${protoPk}`);
  } else if (process.env.PROTOCOL_WALLET_BASE64?.trim()) {
    line("Wallet protocolo: PROTOCOL_WALLET_BASE64 definido");
  }

  line("— Squads —");
  line(
    `SQUADS_MULTISIG_PDA: ${process.env.SQUADS_MULTISIG_PDA?.trim() || "(no definido)"}`
  );
  line(
    `SQUADS_VAULT_PDA:    ${process.env.SQUADS_VAULT_PDA?.trim() || "(no definido)"}`
  );

  const mid = getMasterProgramId();
  const [masterPda] = PublicKey.findProgramAddressSync([MASTER_SEED], mid);
  const [rolesPda] = PublicKey.findProgramAddressSync([ROLES_STATE_SEED], mid);
  line("— PDAs master_state / roles_state —");
  line(`master_state: ${masterPda.toBase58()}`);
  line(`roles_state:  ${rolesPda.toBase58()}`);

  /** No bloquear app.listen: la RPC puede tardar o timeout en Heroku. */
  const rawRolesMs = process.env.STARTUP_ROLES_STATE_RPC_MS?.trim();
  const skipRolesProbe =
    process.env.STARTUP_SKIP_ROLES_STATE_PROBE === "true" || rawRolesMs === "0";
  let rolesProbeMs = 12_000;
  if (rawRolesMs !== undefined && rawRolesMs !== "" && rawRolesMs !== "0") {
    const n = Number(rawRolesMs);
    if (Number.isFinite(n) && n >= 3_000) {
      rolesProbeMs = Math.min(n, 60_000);
    }
  }

  if (!solanaConn) {
    line("roles_state on-chain: (sin conexión RPC; no se consultó)");
  } else if (skipRolesProbe) {
    line(
      "roles_state on-chain: (omitido — STARTUP_SKIP_ROLES_STATE_PROBE=true o STARTUP_ROLES_STATE_RPC_MS=0)"
    );
  } else {
    line(
      "roles_state on-chain: comprobando en segundo plano (no retrasa el puerto HTTP)…"
    );
    const pda = rolesPda;
    const ms = rolesProbeMs;
    void (async () => {
      try {
        const info = await withRpcFallback(async (c) => {
          const acctPromise = c.getAccountInfo(pda, { commitment: "processed" });
          const timeoutPromise = new Promise<never>((_, rej) => {
            setTimeout(
              () =>
                rej(
                  new Error(`timeout ${ms}ms (STARTUP_ROLES_STATE_RPC_MS / RPC lento)`)
                ),
              ms
            );
          });
          return await Promise.race([acctPromise, timeoutPromise]);
        });
        logger.info(
          `${BANNER} roles_state on-chain: ${
            info ? "cuenta presente" : "sin cuenta (no init)"
          }`
        );
      } catch (e) {
        logger.info(
          `${BANNER} roles_state getAccountInfo omitido (RPC no disponible en la cadena; no bloquea la API): ${
            e instanceof Error ? e.message : String(e)
          }`
        );
      }
    })();
  }

  const alt = process.env.BNPL_PURCHASE_ALT_ADDRESS?.trim();
  line(`ALT v0 compra BNPL (BNPL_PURCHASE_ALT_ADDRESS): ${alt || "(no definido)"}`);
  line(
    "  Puntero por red: tabla `bnpl_alt_pointers` (migración 008) puede anular la pubkey anterior; sin fila se usa la env."
  );
  const altUpfront = process.env.UPFRONT_PURCHASE_ALT_ADDRESS?.trim();
  line(
    `ALT v0 compra UPFRONT (UPFRONT_PURCHASE_ALT_ADDRESS): ${
      altUpfront || "(no definido; se reutiliza BNPL_PURCHASE_ALT_ADDRESS si existe)"
    }`
  );
  const upInline = process.env.UPFRONT_INLINE_WSOL_WRAP?.trim().toLowerCase();
  const upInlineOn = upInline === "1" || upInline === "true" || upInline === "yes";
  line(
    `UPFRONT+WSOL: ${
      upInlineOn
        ? "wrap en la misma tx (UPFRONT_INLINE_WSOL_WRAP=true)"
        : "prefund por defecto (sin wrap en tx compra; ≥ itemPrice en ATA o 422 UPFRONT_WSOL_PREFUND_REQUIRED)"
    }`
  );
  const bnplInline = process.env.BNPL_INLINE_WSOL_WRAP?.trim().toLowerCase();
  const bnplInlineOff =
    bnplInline === "0" || bnplInline === "false" || bnplInline === "no";
  line(
    `BNPL+WSOL: ${
      bnplInlineOff
        ? "prefund (BNPL_INLINE_WSOL_WRAP=false; ≥ itemPrice en ATA o 422 BNPL_WSOL_PREFUND_REQUIRED; POST /merso-prepare-wsol-wrap)"
        : "wrap en la misma tx por defecto (pon false para prefund)"
    }`
  );
  const autoExt = process.env.BNPL_ALT_AUTO_EXTEND?.trim().toLowerCase();
  const autoOn = autoExt === "1" || autoExt === "true" || autoExt === "yes";
  line(
    `BNPL ALT auto-extend: ${
      autoOn ? "activo" : "off"
    } (BNPL_ALT_AUTO_EXTEND) — autoridad: ${
      process.env.BNPL_ALT_AUTHORITY_KEYPAIR_PATH?.trim() ||
      (process.env.BNPL_ALT_AUTHORITY_KEYPAIR_BASE64?.trim()
        ? "(base64)"
        : "(no configurada)")
    }`
  );
  const autoRotRaw = process.env.BNPL_ALT_AUTO_ROTATE?.trim().toLowerCase() ?? "";
  const rotOff = autoRotRaw === "0" || autoRotRaw === "false" || autoRotRaw === "no";
  const rotOnExplicit =
    autoRotRaw === "1" || autoRotRaw === "true" || autoRotRaw === "yes";
  const rotOn = rotOff ? false : rotOnExplicit || (!autoRotRaw && autoOn);
  line(
    `BNPL ALT auto-rotación (256 filas → nueva cuenta ALT + puntero en BD): ${
      rotOn ? "activo" : "off"
    } (BNPL_ALT_AUTO_ROTATE; si no está definido, mismo criterio que auto-extend)`
  );
  if (alt) {
    line(
      "  ALT BNPL: si auto-extend está activo y faltan cuentas, cada /merso-buy-item hace extendLookupTable sobre la **misma** pubkey hasta llenarla."
    );
    line(
      "  Si auto-rotación está activo y la tabla está llena, la API crea una ALT nueva, la extiende con las cuentas del flujo y guarda la pubkey en `bnpl_alt_pointers`."
    );
    line(
      "  Compras rápidas: ejecuta una vez `npm run bnpl:rwa:alt-extend-flow -- <ALT>` (PURCHASE_ALT_* en .env) y deja BNPL_ALT_AUTO_EXTEND off en Heroku si la tabla ya está completa."
    );
  }

  line("— Programas RWA: program id · fuente · IDL —");
  for (const row of PROGRAM_ID_ROWS) {
    const { pk, source } = formatResolvedProgramId(row);
    const idlPath = resolveIdlPath(row.idlName);
    const idlOk = fs.existsSync(idlPath);
    line(
      `  ${pk}  · ${source}  · ${
        idlOk ? `IDL OK → ${idlPath}` : `IDL FALTA → ${idlPath}`
      }`
    );
  }

  line("— BlockchainEventService (listeners WebSocket Anchor) —");
  if (!opts.enableBlockchainEvents) {
    line("  Desactivado: ENABLE_BLOCKCHAIN_EVENTS=false");
  } else if (opts.blockchainListening) {
    line("  ACTIVO: suscrito a programas por filas en tabla deployments");
    line(
      `  BNPL (${
        BLOCKCHAIN_LISTENER_EVENTS_BNPL.length
      } eventos): ${BLOCKCHAIN_LISTENER_EVENTS_BNPL.join(", ")}`
    );
    line(
      `  Upfront (${
        BLOCKCHAIN_LISTENER_EVENTS_UPFRONT.length
      } eventos): ${BLOCKCHAIN_LISTENER_EVENTS_UPFRONT.join(", ")}`
    );
  } else {
    line("  Sin suscripción (deployments vacío o error previo)");
    line(`  BNPL previstos: ${BLOCKCHAIN_LISTENER_EVENTS_BNPL.join(", ")}`);
    line(`  Upfront previstos: ${BLOCKCHAIN_LISTENER_EVENTS_UPFRONT.join(", ")}`);
  }

  line("— Workers monitoreo RWA —");
  if (opts.enablePaymentMonitor) {
    line(
      `  PaymentMonitor (sync BnplLoan ↔ BD, BNPL RWA): ON — cada ${
        opts.paymentMonitorIntervalMs
      }ms, modo ${opts.paymentMonitorPassive ? "passive" : "active"}`
    );
  } else {
    line("  PaymentMonitor: OFF");
  }
  if (opts.enablePurchaseMonitor) {
    line(
      `  PurchaseMonitor (préstamos pendientes / reconciliación BNPL): ON — cada ${opts.purchaseMonitorIntervalMs}ms`
    );
  } else {
    line("  PurchaseMonitor: OFF (ENABLE_PURCHASE_MONITOR=true para activar)");
  }
  line(
    "  Upfront RWA: correlación principal vía BlockchainEvent (itemSold, etc.) + HTTP/webhook; sin worker de polling dedicado"
  );
  const wh = process.env.HELIUS_WEBHOOK_SECRET?.trim();
  line(`  Webhook Helius (HELIUS_WEBHOOK_SECRET): ${wh ? "definido" : "no definido"}`);

  line("— Webhooks comercio Web2 (HTTP saliente, reserva item_id) —");
  if (!opts.enableMerchantWebhookW2) {
    line("  Desactivado: MERCHANT_WEBHOOK_W2_ENABLED distinto de true");
    line(
      "  Sin reservas en BD ni eventos item.reserved / item.purchased / item.released hacia companies.webhook_url"
    );
  } else {
    line(
      "  ACTIVO: validación doble buy-item + confirm; MerchantReservationSweepWorker (TTL caducidad)"
    );
    line(
      `  Eventos hacia el comercio: item.reserved (post /merso-buy-item), item.purchased (confirm OK), item.released (fallo confirm / timeout barrido)`
    );
    line(
      `  TTL reserva (MERCHANT_RESERVATION_TTL_MS): ${opts.merchantReservationTtlMs} ms`
    );
    line(
      `  Intervalo barrido (MERCHANT_RESERVATION_SWEEP_INTERVAL_MS): ${opts.merchantReservationSweepIntervalMs} ms`
    );
    line(
      `  Timeout POST al comercio (MERCHANT_WEBHOOK_REQUEST_TIMEOUT_MS): ${opts.merchantWebhookRequestTimeoutMs} ms`
    );
    line(
      "  Rutas API: POST /set-webhook-url (JWT compañía); firma cabecera X-Webhook-Signature = timestamp,hex (HMAC SHA-256)"
    );
    line(
      "  Referencia: docs/webhook-comercio-reserva-item.md · docs/comercio-webhook-w2-ui-demo-y-pruebas.md"
    );
  }

  line("══════════════════════════════════════════════════════════════");
}

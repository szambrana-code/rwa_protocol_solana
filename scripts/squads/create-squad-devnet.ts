#!/usr/bin/env ts-node
/**
 * Crea un Squad (multisig) en Solana devnet para usar como OWNER del protocolo RWA (p. ej. `RolesState.owner` en merso_master_rwa).
 *
 * Miembros: 1) Protocol, 2) Treasury, 3) Fee Collector (tres wallets vía .env o `wallets/devnet/`).
 * Umbral: 2 de 3 (cualquier 2 firmas pueden aprobar una propuesta).
 *
 * Tras crear el Squad, comprueba que Multisig PDA y Vault PDA estén exentas de renta;
 * si alguna tiene menos lamports que el mínimo, transfiere la diferencia desde la wallet del creador.
 *
 * Uso (desde la raíz del monorepo):
 *   npm run squads:create-devnet
 *   # o: npx ts-node scripts/squads/create-squad-devnet.ts
 *
 * Requiere en `.env` (o rutas por defecto en `wallets/devnet/`; generar con `npm run wallet:init-devnet`):
 *   - PROTOCOL_WALLET_PATH o PROTOCOL_WALLET_BASE64 (creador, paga la tx y posibles top-ups de renta)
 *   - TREASURY_WALLET_PATH o TREASURY_WALLET_BASE64
 *   - FEE_COLLECTOR_WALLET_PATH o FEE_COLLECTOR_WALLET_BASE64
 *   - SOLANA_RPC_URL o HELIUS_RPC_URL apuntando a devnet
 *
 * La wallet **Protocol** (miembro 1) paga fees y rent: necesita SOL en devnet. Si ves
 * "Attempt to debit an account but found no record of a prior credit", haz airdrop:
 *   solana airdrop 2 <PROTOCOL_PUBKEY> --url https://api.devnet.solana.com
 *   (o https://faucet.solana.com con la misma dirección)
 *
 * Al terminar imprime SQUADS_MULTISIG_PDA y SQUADS_VAULT_PDA (este último suele usarse como owner en `initialize-roles`).
 *
 * Usa el mismo program ID de Squads que el SDK (@sqds/multisig) que en bnpl_protocol_solana.
 */

import * as dotenv from "dotenv";
import * as path from "path";
import * as fs from "fs";
import {
  Connection,
  Keypair,
  PublicKey,
  SendTransactionError,
  Transaction,
  SystemProgram,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import * as multisig from "@sqds/multisig";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(process.cwd(), ".env.local") });

function loadKeypair(
  envPath: string,
  envBase64: string,
  defaultPath: string
): Keypair {
  const base64 = process.env[envBase64];
  const walletPath = process.env[envPath] || defaultPath;

  if (base64 && !base64.includes("/") && !base64.includes("\\")) {
    try {
      const walletJson = Buffer.from(base64, "base64").toString("utf-8");
      const walletData = JSON.parse(walletJson);
      return Keypair.fromSecretKey(Uint8Array.from(walletData));
    } catch (_) {
      // fallback to path
    }
  }

  const expandedPath = walletPath.startsWith("~")
    ? path.join(process.env.HOME || "", walletPath.slice(1))
    : path.isAbsolute(walletPath)
    ? walletPath
    : path.resolve(process.cwd(), walletPath);

  if (!fs.existsSync(expandedPath)) {
    throw new Error(`No se encontró la wallet. Buscado: ${expandedPath}`);
  }
  const walletData = JSON.parse(fs.readFileSync(expandedPath, "utf-8"));
  return Keypair.fromSecretKey(Uint8Array.from(walletData));
}

function getConnection(): Connection {
  const rpc =
    process.env.HELIUS_RPC_URL ||
    process.env.SOLANA_RPC_URL ||
    process.env.ANCHOR_PROVIDER_URL ||
    "https://api.devnet.solana.com";
  return new Connection(rpc, "confirmed");
}

/** ~0.05 SOL: margen para fee + cuentas nuevas del multisig en devnet */
const RECOMMENDED_CREATOR_LAMPORTS = 50_000_000;

function printAirdropHelp(creatorPub: PublicKey, rpcEndpoint: string): void {
  const pk = creatorPub.toBase58();
  console.error(
    "\n❌ La wallet que paga (Protocol / miembro 1) no tiene saldo suficiente en esta RPC."
  );
  console.error("   Dirección:", pk);
  console.error("   RPC:", rpcEndpoint);
  console.error("\n   Opción A — CLI Solana:");
  console.error(`     solana airdrop 2 ${pk} --url ${rpcEndpoint}`);
  console.error("     (repite si hace falta; algunos faucets limitan por día)");
  console.error(
    "\n   Opción B — navegador: https://faucet.solana.com (red devnet, pega la dirección de arriba)\n"
  );
}

async function assertCreatorHasSol(
  connection: Connection,
  creator: Keypair
): Promise<void> {
  const bal = await connection.getBalance(creator.publicKey, "confirmed");
  if (bal === 0) {
    printAirdropHelp(creator.publicKey, connection.rpcEndpoint);
    throw new Error(
      "Wallet Protocol sin SOL en devnet: imposible firmar/pagar la transacción (airdrop primero)."
    );
  }
  if (bal < RECOMMENDED_CREATOR_LAMPORTS) {
    console.warn(
      `   ⚠️  Saldo bajo del pagador: ${bal} lamports (~${(bal / 1e9).toFixed(
        4
      )} SOL). ` +
        `Recomendado ≥ ${RECOMMENDED_CREATOR_LAMPORTS} lamports (~0.05 SOL) para fees + rent.`
    );
  }
}

/**
 * Comprueba si la cuenta existe y tiene al menos el mínimo rent-exempt.
 * Si no, transfiere la diferencia desde el payer.
 */
async function ensureRentExempt(
  connection: Connection,
  accountPubkey: PublicKey,
  payer: Keypair,
  label: string
): Promise<void> {
  const info = await connection.getAccountInfo(accountPubkey);
  if (!info) {
    console.log(
      `   ${label}: cuenta aún no existe en chain (puede crearse al primer uso).`
    );
    return;
  }
  const dataLength = info.data.length;
  const minRent = await connection.getMinimumBalanceForRentExemption(
    dataLength
  );
  const current = info.lamports;
  if (current >= minRent) {
    console.log(
      `   ${label}: exenta de renta (${current} >= ${minRent} lamports).`
    );
    return;
  }
  const needed = minRent - current;
  console.log(
    `   ${label}: faltan ${needed} lamports para rent-exempt → transfiriendo...`
  );
  const tx = new Transaction().add(
    SystemProgram.transfer({
      fromPubkey: payer.publicKey,
      toPubkey: accountPubkey,
      lamports: needed,
    })
  );
  await sendAndConfirmTransaction(connection, tx, [payer], {
    skipPreflight: false,
    commitment: "confirmed",
  });
  console.log(`   ${label}: ahora exenta de renta.`);
}

const defaults = {
  protocol: path.join(
    process.cwd(),
    "wallets",
    "devnet",
    "protocol-keypair.json"
  ),
  treasury: path.join(
    process.cwd(),
    "wallets",
    "devnet",
    "treasury-keypair.json"
  ),
  feeCollector: path.join(
    process.cwd(),
    "wallets",
    "devnet",
    "fee-collector-keypair.json"
  ),
};

async function main() {
  console.log("🔧 Creando Squad (multisig) en devnet (RWA)...\n");

  const connection = getConnection();

  const member1 = loadKeypair(
    "PROTOCOL_WALLET_PATH",
    "PROTOCOL_WALLET_BASE64",
    defaults.protocol
  );
  const member2 = loadKeypair(
    "TREASURY_WALLET_PATH",
    "TREASURY_WALLET_BASE64",
    defaults.treasury
  );
  const member3 = loadKeypair(
    "FEE_COLLECTOR_WALLET_PATH",
    "FEE_COLLECTOR_WALLET_BASE64",
    defaults.feeCollector
  );

  const creator = member1;

  console.log("   Miembro 1 (Protocol):", member1.publicKey.toString());
  console.log("   Miembro 2 (Treasury):", member2.publicKey.toString());
  console.log("   Miembro 3 (Fee Collector):", member3.publicKey.toString());
  console.log("   Umbral: 2 de 3");

  await assertCreatorHasSol(connection, creator);

  const createKeyKeypair = Keypair.generate();
  const createKey = createKeyKeypair.publicKey;

  const { Permissions } = multisig.types;

  const [multisigPda] = multisig.getMultisigPda({ createKey });
  const [programConfigPda] = multisig.getProgramConfigPda({});
  const programConfig =
    await multisig.accounts.ProgramConfig.fromAccountAddress(
      connection,
      programConfigPda
    );
  const configTreasury = programConfig.treasury;

  const ix = multisig.instructions.multisigCreateV2({
    createKey,
    creator: creator.publicKey,
    multisigPda,
    configAuthority: null,
    timeLock: 0,
    members: [
      { key: member1.publicKey, permissions: Permissions.all() },
      { key: member2.publicKey, permissions: Permissions.all() },
      { key: member3.publicKey, permissions: Permissions.all() },
    ],
    threshold: 2,
    treasury: configTreasury,
    rentCollector: null,
  });

  const tx = new Transaction().add(ix);
  let signature: string;
  try {
    signature = await sendAndConfirmTransaction(
      connection,
      tx,
      [creator, createKeyKeypair],
      { skipPreflight: false, commitment: "confirmed" }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    if (
      msg.includes("no record of a prior credit") ||
      msg.includes("Insufficient funds") ||
      msg.includes("insufficient funds")
    ) {
      printAirdropHelp(creator.publicKey, connection.rpcEndpoint);
    }
    if (err instanceof SendTransactionError) {
      try {
        const logs = await err.getLogs(connection);
        if (logs?.length) {
          console.error("   Logs simulación:", logs.join("\n   "));
        }
      } catch {
        /* ignorar */
      }
    }
    throw err;
  }

  const [vaultPda] = multisig.getVaultPda({ multisigPda, index: 0 });

  console.log("\n✅ Squad creado correctamente.");
  console.log("   Transaction:", signature);
  console.log("   Multisig PDA:", multisigPda.toString());
  console.log("   Vault PDA (index 0):", vaultPda.toString());

  console.log("\n🔒 Comprobando exención de renta de las cuentas...");
  await ensureRentExempt(connection, multisigPda, creator, "Multisig PDA");
  await ensureRentExempt(connection, vaultPda, creator, "Vault PDA (index 0)");

  const createKeyPath = path.join(__dirname, ".create-key-devnet.json");
  fs.writeFileSync(
    createKeyPath,
    JSON.stringify(Array.from(createKeyKeypair.secretKey))
  );
  console.log(
    "\n📋 Añade a tu .env para usar este Squad como OWNER del protocolo RWA:"
  );
  console.log(`   SQUADS_MULTISIG_PDA=${multisigPda.toString()}`);
  console.log(`   SQUADS_VAULT_PDA=${vaultPda.toString()}`);
  console.log(
    "\n   En initialize-roles (merso_master_rwa) usa owner = SQUADS_VAULT_PDA (no el Multisig PDA)."
  );
  console.log(
    "   CreateKey guardado en",
    createKeyPath,
    "(local, no compartir; está en .gitignore)."
  );
  console.log(
    "\n   Miembros del Squad: Protocol, Treasury, Fee Collector (2 de 3 para aprobar)."
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

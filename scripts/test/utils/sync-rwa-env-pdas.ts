/**
 * Deriva PDAs globales del stack RWA a partir de los Program IDs en `.env`
 * y las imprime (o reescribe el bloque marcado en `.env` con --write).
 *
 * Uso (raíz del repo):
 *   npx ts-node scripts/test/utils/sync-rwa-env-pdas.ts
 *   npx ts-node scripts/test/utils/sync-rwa-env-pdas.ts --write
 *   (Reescribe el bloque «# 3. PDAs» en `.env` raíz hasta antes de SQUADS_MULTISIG.)
 *
 * Requiere en entorno (p. ej. `.env` cargado vía shell o variables ya exportadas):
 *   MERSO_MASTER_RWA_PROGRAM_ID
 *   MERSO_LIMITS_RWA_PROGRAM_ID
 *   MERSO_POOL_RWA_PROGRAM_ID
 *   MERSO_BNPL_RWA_PROGRAM_ID
 *   MERSO_UPFRONT_RWA_PROGRAM_ID
 *
 * Si existe RWA_TEST_LIMITS_CUSTOMER_PUBKEY, también imprime MERSO_UPFRONT_RWA_TEST_CUSTOMER_PDA.
 */
import { PublicKey } from "@solana/web3.js";
import * as fs from "fs";
import * as path from "path";

import { loadEnvFileOptional } from "./env";
import {
  allowedBuyerPda,
  bnplStatePda,
  upfrontCustomerPda,
  upfrontStatePda,
  limitsAuthorityPda,
  masterStatePda,
  poolStatePda,
  rolesStatePda,
} from "./pdas";

loadEnvFileOptional();

function mustPid(name: string): PublicKey {
  const raw = process.env[name]?.trim();
  if (!raw) {
    throw new Error(`Falta ${name} en .env o en el entorno.`);
  }
  return new PublicKey(raw);
}

function buildBlock(): string {
  const masterPid = mustPid("MERSO_MASTER_RWA_PROGRAM_ID");
  const limitsPid = mustPid("MERSO_LIMITS_RWA_PROGRAM_ID");
  const poolPid = mustPid("MERSO_POOL_RWA_PROGRAM_ID");
  const bnplPid = mustPid("MERSO_BNPL_RWA_PROGRAM_ID");
  const upfrontPid = mustPid("MERSO_UPFRONT_RWA_PROGRAM_ID");

  const masterState = masterStatePda(masterPid);
  const rolesState = rolesStatePda(masterPid);
  const limitsAuthority = limitsAuthorityPda(limitsPid);
  const poolState = poolStatePda(poolPid);
  const bnplState = bnplStatePda(bnplPid);
  const upfrontState = upfrontStatePda(upfrontPid);

  const lines = [
    "# PDAs globales RWA (copiar al .env junto a los MERSO_*_PROGRAM_ID)",
    `MERSO_MASTER_RWA_MASTER_STATE_PDA=${masterState.toBase58()}`,
    `MERSO_MASTER_RWA_ROLES_STATE_PDA=${rolesState.toBase58()}`,
    `MERSO_LIMITS_RWA_LIMITS_AUTHORITY_PDA=${limitsAuthority.toBase58()}`,
    `MERSO_POOL_RWA_POOL_STATE_PDA=${poolState.toBase58()}`,
    `MERSO_BNPL_RWA_BNPL_STATE_PDA=${bnplState.toBase58()}`,
    `MERSO_UPFRONT_RWA_UPFRONT_STATE_PDA=${upfrontState.toBase58()}`,
  ];

  const allowedBuyerBnpl = allowedBuyerPda(poolPid, poolState, bnplState);
  const allowedBuyerUpfront = allowedBuyerPda(poolPid, poolState, upfrontState);
  lines.push(
    "# allowed_buyer pool: tercer seed = bnpl_state o upfront_state (add_allowed_buyer)",
    `MERSO_POOL_RWA_ALLOWED_BUYER_BNPL_PDA=${allowedBuyerBnpl.toBase58()}`,
    `MERSO_POOL_RWA_ALLOWED_BUYER_UPFRONT_PDA=${allowedBuyerUpfront.toBase58()}`,
    `# Alias legacy (API/scripts antiguos)`,
    `MERSO_POOL_RWA_ALLOWED_BUYER_PDA=${allowedBuyerBnpl.toBase58()}`
  );

  const testCustomerPk = process.env.RWA_TEST_LIMITS_CUSTOMER_PUBKEY?.trim();
  if (testCustomerPk) {
    try {
      const cust = new PublicKey(testCustomerPk);
      const upfrontCust = upfrontCustomerPda(upfrontPid, cust);
      lines.push(
        `# Opcional: UpfrontCustomer para RWA_TEST_LIMITS_CUSTOMER_PUBKEY`,
        `MERSO_UPFRONT_RWA_TEST_CUSTOMER_PDA=${upfrontCust.toBase58()}`
      );
    } catch {
      /* ignorar pubkey inválida */
    }
  }

  return lines.join("\n") + "\n";
}

function writeSnippetFile(snippetPath: string, body: string): void {
  const full = path.isAbsolute(snippetPath)
    ? snippetPath
    : path.join(process.cwd(), snippetPath);
  fs.writeFileSync(full, body, "utf-8");
}

/** Sustituye en `.env` el bloque desde «# 3. PDAs» hasta antes de `SQUADS_MULTISIG_PDA`. */
function writeEnvPdaSection(): void {
  const envPath = path.join(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) {
    throw new Error(".env no encontrado en la raíz del repo");
  }
  let text = fs.readFileSync(envPath, "utf-8");
  const innerLines = buildBlock()
    .split("\n")
    .filter((line) => !line.startsWith("# PDAs globales RWA (copiar"));
  const inner = innerLines.join("\n").trimEnd();
  const newSection =
    "# -----------------------------------------------------------------------------\n" +
    "# 3. PDAs (globales: npm run env:sync-rwa-pdas)\n" +
    "# -----------------------------------------------------------------------------\n" +
    inner +
    "\n";
  const re = /# -+\n# 3\. PDAs[^\n]*\n# -+\n[\s\S]*?(?=\nSQUADS_MULTISIG_PDA=)/;
  if (!re.test(text)) {
    throw new Error(
      "No se encontró el bloque # 3. PDAs … SQUADS_MULTISIG_PDA en .env"
    );
  }
  text = text.replace(re, newSection);
  fs.writeFileSync(envPath, text, "utf-8");
  console.log("✅ Bloque # 3. PDAs actualizado en .env");
}

function main(): void {
  const writeSnippet = process.argv.includes("--write-snippet");
  const writeEnv = process.argv.includes("--write");
  const block = buildBlock();

  if (writeEnv) {
    writeEnvPdaSection();
  }

  if (writeSnippet) {
    const out = ".env.rwa.pdas.snippet";
    writeSnippetFile(out, block);
    console.log(
      `✅ Fragmento escrito en ${out} (fusiona manualmente con .env si quieres)`
    );
  }

  console.log("\nCopiar o verificar en .env (además de los PROGRAM_ID):\n");
  console.log(block.trimEnd());
  console.log(
    "\nNota: merso_authorization_rwa no tiene PDA de estado global; solo used_digest por mensaje."
  );
  console.log(
    "\nOpcional: npm run env:sync-rwa-pdas:snippet → genera .env.rwa.pdas.snippet"
  );
}

main();

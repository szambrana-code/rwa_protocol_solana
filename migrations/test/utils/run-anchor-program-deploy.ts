/**
 * Despliega el .so con **`solana program deploy`** (misma idea que `deploy-merso-bnpl-rwa.ts`).
 *
 * `anchor program deploy` a menudo **no aplica** `--max-sign-attempts` a todas las fases
 * (p. ej. IDL / rutas internas) y en logs solo ves ~5 reintentos de blockhash; el CLI
 * de Solana sí respeta `--max-sign-attempts` en la subida del binario.
 *
 * No sube IDL on-chain (los clientes usan `target/idl/*.json`). Salida en vivo: stdio inherit.
 *
 * Env:
 *   MERSO_PROGRAM_DEPLOY_MAX_SIGN_ATTEMPTS (default 250)
 *   MERSO_PROGRAM_DEPLOY_CU_PRICE — micro-lamports/CU (recomendado si devnet va lleno)
 */

import { spawnSync } from "child_process";
import { existsSync } from "fs";
import * as path from "path";

export type AnchorProgramDeployOptions = {
  programName: string;
  walletPath: string;
  cluster: string;
  programKeypairPath: string;
  cwd?: string;
};

function collectSpawnFailureMessage(
  label: string,
  status: number | null,
  error: Error | undefined
): string {
  const parts = [label];
  if (status !== null && status !== 0) {
    parts.push(`exit ${status}`);
  }
  if (error?.message) {
    parts.push(error.message);
  }
  return parts.join(" — ");
}

export type AnchorProgramDeployResult = {
  ok: boolean;
  combinedOutput: string;
  /** Siempre true: este flujo no sube IDL on-chain (solo binario). */
  usedNoIdlFallback: boolean;
};

function parseMaxSignAttempts(): number {
  return Math.max(
    5,
    parseInt(process.env.MERSO_PROGRAM_DEPLOY_MAX_SIGN_ATTEMPTS ?? "250", 10) ||
      250
  );
}

function parseCuPriceMicro(): number {
  const cuRaw = process.env.MERSO_PROGRAM_DEPLOY_CU_PRICE?.trim();
  if (cuRaw === undefined || cuRaw === "") {
    return NaN;
  }
  return parseInt(cuRaw, 10);
}

export function runAnchorProgramDeploy(
  opts: AnchorProgramDeployOptions
): AnchorProgramDeployResult {
  const cwd = opts.cwd ?? process.cwd();
  const soPath = path.join(cwd, "target", "deploy", `${opts.programName}.so`);

  if (!existsSync(soPath)) {
    return {
      ok: false,
      combinedOutput: `No existe ${soPath} (anchor build primero).`,
      usedNoIdlFallback: true,
    };
  }
  if (!existsSync(opts.programKeypairPath)) {
    return {
      ok: false,
      combinedOutput: `No existe program keypair: ${opts.programKeypairPath}`,
      usedNoIdlFallback: true,
    };
  }

  const maxAttempts = parseMaxSignAttempts();
  const cuPrice = parseCuPriceMicro();
  const hasCu = Number.isFinite(cuPrice) && cuPrice > 0;

  console.log(
    `   (solana program deploy: --max-sign-attempts ${maxAttempts} --use-rpc` +
      (hasCu ? ` --with-compute-unit-price ${cuPrice}` : "") +
      ")\n"
  );

  const argv: string[] = [
    "program",
    "deploy",
    "--url",
    opts.cluster,
    "--program-id",
    opts.programKeypairPath,
    "--keypair",
    opts.walletPath,
    "--use-rpc",
    "--commitment",
    "confirmed",
    "--max-sign-attempts",
    String(maxAttempts),
    "--verbose",
  ];
  if (hasCu) {
    argv.push("--with-compute-unit-price", String(cuPrice));
  }
  argv.push(soPath);

  const r = spawnSync("solana", argv, {
    cwd,
    stdio: "inherit",
    env: process.env,
  });

  if (r.status === 0) {
    return { ok: true, combinedOutput: "", usedNoIdlFallback: true };
  }

  const msg = collectSpawnFailureMessage(
    "solana program deploy",
    r.status,
    r.error
  );
  if (
    msg.includes("Max retries") ||
    msg.includes("Data writes") ||
    msg.includes("Blockhash expired")
  ) {
    console.error(
      "\n   Cola / blockhash: sube reintentos o prioridad de fee, p. ej.\n" +
        "   MERSO_PROGRAM_DEPLOY_MAX_SIGN_ATTEMPTS=400\n" +
        "   MERSO_PROGRAM_DEPLOY_CU_PRICE=20000\n" +
        "   O reintenta cuando baje “transactions pending” en devnet.\n"
    );
  }
  return { ok: false, combinedOutput: msg, usedNoIdlFallback: true };
}

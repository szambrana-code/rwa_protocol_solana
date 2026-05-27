import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import * as fs from "fs";
import * as path from "path";

const IDL_REL = path.join("target", "idl", "merso_master_rwa.json");

/**
 * Cliente Anchor para `merso_master_rwa` (v0.32+: `new Program(idl, provider)`).
 * Retorno `any` para evitar tipado genérico de cuentas sin `target/types` generado.
 */
export function getMersoMasterRwaProgram(provider: anchor.AnchorProvider): any {
  const idlPath = path.join(process.cwd(), IDL_REL);
  if (!fs.existsSync(idlPath)) {
    throw new Error(`Falta ${idlPath}. Ejecuta \`anchor build\`.`);
  }
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf8")) as anchor.Idl;
  const pidStr = process.env.MERSO_MASTER_RWA_PROGRAM_ID?.trim();
  if (!pidStr) {
    throw new Error(
      "Define MERSO_MASTER_RWA_PROGRAM_ID en .env (program id desplegado)."
    );
  }
  if (idl.address && idl.address !== pidStr) {
    throw new Error(
      `MERSO_MASTER_RWA_PROGRAM_ID (${pidStr}) ≠ idl.address (${idl.address}).`
    );
  }
  return new Program(idl, provider) as Program;
}

const IDL_AUTH_REL = path.join("target", "idl", "merso_authorization_rwa.json");
const IDL_LIMITS_REL = path.join("target", "idl", "merso_limits_rwa.json");
const IDL_POOL_REL = path.join("target", "idl", "merso_pool_rwa.json");
const IDL_BNPL_REL = path.join("target", "idl", "merso_bnpl_rwa.json");
const IDL_UPFRONT_REL = path.join("target", "idl", "merso_upfront_rwa.json");

/** Cliente Anchor para `merso_authorization_rwa` (tests / scripts). */
export function getMersoAuthorizationRwaProgram(
  provider: anchor.AnchorProvider
): any {
  const idlPath = path.join(process.cwd(), IDL_AUTH_REL);
  if (!fs.existsSync(idlPath)) {
    throw new Error(`Falta ${idlPath}. Ejecuta \`anchor build\`.`);
  }
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf8")) as anchor.Idl;
  const pidStr = process.env.MERSO_AUTHORIZATION_RWA_PROGRAM_ID?.trim();
  if (!pidStr) {
    throw new Error(
      "Define MERSO_AUTHORIZATION_RWA_PROGRAM_ID en .env (program id desplegado)."
    );
  }
  if (idl.address && idl.address !== pidStr) {
    throw new Error(
      `MERSO_AUTHORIZATION_RWA_PROGRAM_ID (${pidStr}) ≠ idl.address (${idl.address}). Ejecuta \`anchor build\` o alinea .env.`
    );
  }
  return new Program(idl, provider) as Program;
}

/** Cliente Anchor para `merso_limits_rwa` (scripts/tests). */
export function getMersoLimitsRwaProgram(provider: anchor.AnchorProvider): any {
  const idlPath = path.join(process.cwd(), IDL_LIMITS_REL);
  if (!fs.existsSync(idlPath)) {
    throw new Error(`Falta ${idlPath}. Ejecuta \`anchor build\`.`);
  }
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf8")) as anchor.Idl;
  const pidStr = process.env.MERSO_LIMITS_RWA_PROGRAM_ID?.trim();
  if (!pidStr) {
    throw new Error(
      "Define MERSO_LIMITS_RWA_PROGRAM_ID en .env (program id desplegado)."
    );
  }
  if (idl.address && idl.address !== pidStr) {
    throw new Error(
      `MERSO_LIMITS_RWA_PROGRAM_ID (${pidStr}) ≠ idl.address (${idl.address}).`
    );
  }
  return new Program(idl, provider) as Program;
}

/** Cliente Anchor para `merso_pool_rwa` (scripts/tests). */
export function getMersoPoolRwaProgram(provider: anchor.AnchorProvider): any {
  const idlPath = path.join(process.cwd(), IDL_POOL_REL);
  if (!fs.existsSync(idlPath)) {
    throw new Error(`Falta ${idlPath}. Ejecuta \`anchor build\`.`);
  }
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf8")) as anchor.Idl;
  const pidStr = process.env.MERSO_POOL_RWA_PROGRAM_ID?.trim();
  if (!pidStr) {
    throw new Error(
      "Define MERSO_POOL_RWA_PROGRAM_ID en .env (program id desplegado)."
    );
  }
  if (idl.address && idl.address !== pidStr) {
    throw new Error(
      `MERSO_POOL_RWA_PROGRAM_ID (${pidStr}) ≠ idl.address (${idl.address}).`
    );
  }
  return new Program(idl, provider) as Program;
}

/** Cliente Anchor para `merso_bnpl_rwa` (scripts/tests). */
export function getMersoBnplRwaProgram(provider: anchor.AnchorProvider): any {
  const idlPath = path.join(process.cwd(), IDL_BNPL_REL);
  if (!fs.existsSync(idlPath)) {
    throw new Error(`Falta ${idlPath}. Ejecuta \`anchor build\`.`);
  }
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf8")) as anchor.Idl;
  const pidStr = process.env.MERSO_BNPL_RWA_PROGRAM_ID?.trim();
  if (!pidStr) {
    throw new Error(
      "Define MERSO_BNPL_RWA_PROGRAM_ID en .env (program id desplegado)."
    );
  }
  if (idl.address && idl.address !== pidStr) {
    throw new Error(
      `MERSO_BNPL_RWA_PROGRAM_ID (${pidStr}) ≠ idl.address (${idl.address}).`
    );
  }
  return new Program(idl, provider) as Program;
}

/** Cliente Anchor para `merso_upfront_rwa` (scripts/tests). */
export function getMersoUpfrontRwaProgram(
  provider: anchor.AnchorProvider
): any {
  const idlPath = path.join(process.cwd(), IDL_UPFRONT_REL);
  if (!fs.existsSync(idlPath)) {
    throw new Error(`Falta ${idlPath}. Ejecuta \`anchor build\`.`);
  }
  const idl = JSON.parse(fs.readFileSync(idlPath, "utf8")) as anchor.Idl;
  const pidStr = process.env.MERSO_UPFRONT_RWA_PROGRAM_ID?.trim();
  if (!pidStr) {
    throw new Error(
      "Define MERSO_UPFRONT_RWA_PROGRAM_ID en .env (program id desplegado)."
    );
  }
  if (idl.address && idl.address !== pidStr) {
    throw new Error(
      `MERSO_UPFRONT_RWA_PROGRAM_ID (${pidStr}) ≠ idl.address (${idl.address}).`
    );
  }
  return new Program(idl, provider) as Program;
}

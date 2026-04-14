import * as fs from "fs";
import * as path from "path";
import * as anchor from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getCommitment, getConnection } from "./solana";

export type DeploymentAddresses = {
  master_address: string;
  authorization_address: string;
  bnpl_address: string;
  limits_address: string;
  token_pool_address: string;
};

function idlPath(name: string): string {
  const dir = process.env.MERSO_IDL_DIR?.trim();
  if (dir) {
    return path.join(dir, `${name}.json`);
  }
  return path.join(__dirname, "../../..", "target", "idl", `${name}.json`);
}

function loadProgram(
  idlName: string,
  programId: PublicKey,
  connection: Connection = getConnection()
): anchor.Program {
  const p = idlPath(idlName);
  if (!fs.existsSync(p)) {
    throw new Error(`IDL no encontrada: ${p} (idl ${idlName})`);
  }
  const idlRaw = JSON.parse(fs.readFileSync(p, "utf8")) as anchor.Idl & {
    address?: string;
  };
  idlRaw.address = programId.toBase58();
  const wallet = new anchor.Wallet(Keypair.generate());
  const provider = new anchor.AnchorProvider(connection, wallet, {
    commitment: getCommitment(),
  });
  return new anchor.Program(idlRaw, provider);
}

export type BnplProgramsBundle = {
  master: anchor.Program;
  authorization: anchor.Program;
  bnpl: anchor.Program;
  limits: anchor.Program;
  pool: anchor.Program;
  ids: {
    master: PublicKey;
    authorization: PublicKey;
    bnpl: PublicKey;
    limits: PublicKey;
    pool: PublicKey;
  };
};

const deploymentBnplProgramCache = new Map<string, anchor.Program>();
const deploymentUpfrontProgramCache = new Map<string, anchor.Program>();

/** Programa `merso_upfront_rwa` por despliegue (listeners / lecturas). */
export function getUpfrontProgramForDeploymentRow(row: {
  id: string;
  upfront_address: string;
}): anchor.Program {
  let p = deploymentUpfrontProgramCache.get(row.id);
  if (!p) {
    p = loadProgram("merso_upfront_rwa", new PublicKey(row.upfront_address));
    deploymentUpfrontProgramCache.set(row.id, p);
  }
  return p;
}

/** Reutiliza la misma instancia Program BNPL por `deployment.id` (workers / polling). */
export function getBnplProgramForDeploymentRow(row: {
  id: string;
  master_address: string;
  authorization_address: string;
  bnpl_address: string;
  limits_address: string;
  token_pool_address: string;
}): anchor.Program {
  let p = deploymentBnplProgramCache.get(row.id);
  if (!p) {
    const b = loadBnplProgramsFromDeployment({
      master_address: row.master_address,
      authorization_address: row.authorization_address,
      bnpl_address: row.bnpl_address,
      limits_address: row.limits_address,
      token_pool_address: row.token_pool_address,
    });
    p = b.bnpl;
    deploymentBnplProgramCache.set(row.id, p);
  }
  return p;
}

export function loadBnplProgramsFromDeployment(
  d: DeploymentAddresses,
  connection?: Connection
): BnplProgramsBundle {
  const conn = connection ?? getConnection();
  const master = new PublicKey(d.master_address);
  const authorization = new PublicKey(d.authorization_address);
  const bnpl = new PublicKey(d.bnpl_address);
  const limits = new PublicKey(d.limits_address);
  const pool = new PublicKey(d.token_pool_address);
  return {
    master: loadProgram("merso_master_rwa", master, conn),
    authorization: loadProgram("merso_authorization_rwa", authorization, conn),
    bnpl: loadProgram("merso_bnpl_rwa", bnpl, conn),
    limits: loadProgram("merso_limits_rwa", limits, conn),
    pool: loadProgram("merso_pool_rwa", pool, conn),
    ids: { master, authorization, bnpl, limits, pool },
  };
}

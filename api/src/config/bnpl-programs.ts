import * as fs from "fs";
import * as path from "path";
import * as anchor from "@coral-xyz/anchor";
import { Keypair, PublicKey } from "@solana/web3.js";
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

function loadProgram(idlName: string, programId: PublicKey): anchor.Program {
  const p = idlPath(idlName);
  if (!fs.existsSync(p)) {
    throw new Error(`IDL no encontrada: ${p} (idl ${idlName})`);
  }
  const idlRaw = JSON.parse(fs.readFileSync(p, "utf8")) as anchor.Idl & {
    address?: string;
  };
  idlRaw.address = programId.toBase58();
  const wallet = new anchor.Wallet(Keypair.generate());
  const provider = new anchor.AnchorProvider(getConnection(), wallet, {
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

export function loadBnplProgramsFromDeployment(
  d: DeploymentAddresses
): BnplProgramsBundle {
  const master = new PublicKey(d.master_address);
  const authorization = new PublicKey(d.authorization_address);
  const bnpl = new PublicKey(d.bnpl_address);
  const limits = new PublicKey(d.limits_address);
  const pool = new PublicKey(d.token_pool_address);
  return {
    master: loadProgram("merso_master_rwa", master),
    authorization: loadProgram("merso_authorization_rwa", authorization),
    bnpl: loadProgram("merso_bnpl_rwa", bnpl),
    limits: loadProgram("merso_limits_rwa", limits),
    pool: loadProgram("merso_pool_rwa", pool),
    ids: { master, authorization, bnpl, limits, pool },
  };
}

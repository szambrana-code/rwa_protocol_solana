import * as fs from "fs";
import * as path from "path";
import * as anchor from "@coral-xyz/anchor";
import type { Idl } from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { getCommitment, getConnection } from "./solana";

export type UpfrontDeploymentAddresses = {
  master_address: string;
  authorization_address: string;
  upfront_address: string;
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
  connection: Connection
): anchor.Program {
  const p = idlPath(idlName);
  if (!fs.existsSync(p)) {
    throw new Error(`IDL no encontrada: ${p}`);
  }
  const idlRaw = JSON.parse(fs.readFileSync(p, "utf8")) as Idl & { address?: string };
  idlRaw.address = programId.toBase58();
  const wallet = new anchor.Wallet(Keypair.generate());
  const provider = new anchor.AnchorProvider(connection, wallet, {
    commitment: getCommitment(),
  });
  return new anchor.Program(idlRaw, provider);
}

export type UpfrontProgramsBundle = {
  master: anchor.Program;
  authorization: anchor.Program;
  upfront: anchor.Program;
  ids: { master: PublicKey; authorization: PublicKey; upfront: PublicKey };
};

export function loadUpfrontProgramsFromDeployment(
  d: UpfrontDeploymentAddresses,
  connection?: Connection
): UpfrontProgramsBundle {
  const conn = connection ?? getConnection();
  const master = new PublicKey(d.master_address);
  const authorization = new PublicKey(d.authorization_address);
  const upfront = new PublicKey(d.upfront_address);
  return {
    master: loadProgram("merso_master_rwa", master, conn),
    authorization: loadProgram("merso_authorization_rwa", authorization, conn),
    upfront: loadProgram("merso_upfront_rwa", upfront, conn),
    ids: { master, authorization, upfront },
  };
}

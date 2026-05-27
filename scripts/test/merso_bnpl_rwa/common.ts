import * as anchor from "@coral-xyz/anchor";
import { PublicKey } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  bnplCustomerRelationPda,
  bnplStatePda,
  customerAllowedMintPda,
  customerConfigPda,
  loanPda,
  masterStatePda,
  poolStatePda,
  rolesStatePda,
  userCustomerConfigPda,
} from "../utils/pdas";

export function parseU64(label: string, s: string): bigint {
  const t = s.trim();
  if (!/^\d+$/.test(t)) {
    throw new Error(`${label}: se esperaba entero decimal u64, recibido: ${s}`);
  }
  return BigInt(t);
}

export function parseU16(label: string, s: string): number {
  const n = Number(s);
  if (!Number.isInteger(n) || n < 0 || n > 65535) {
    throw new Error(`${label}: se esperaba u16, recibido: ${s}`);
  }
  return n;
}

export function bn(n: bigint): anchor.BN {
  return new anchor.BN(n.toString());
}

export function pickMethod(program: any, ...names: string[]): any {
  for (const n of names) {
    const fn = (program.methods as any)[n];
    if (typeof fn === "function") return fn.bind(program.methods);
  }
  throw new Error(
    `No se encontró método en IDL. Probados: ${names.join(", ")}`
  );
}

export function deriveBnplContext(params: {
  bnplProgramId: PublicKey;
  masterProgramId: PublicKey;
  limitsProgramId: PublicKey;
  poolProgramId: PublicKey;
  customerWallet: PublicKey;
  userWallet: PublicKey;
  itemMint: PublicKey;
  itemId?: bigint;
}) {
  const {
    bnplProgramId,
    masterProgramId,
    limitsProgramId,
    poolProgramId,
    customerWallet,
    userWallet,
    itemMint,
    itemId = 0n,
  } = params;

  const bnplState = bnplStatePda(bnplProgramId);
  const masterState = masterStatePda(masterProgramId);
  const rolesState = rolesStatePda(masterProgramId);
  const poolState = poolStatePda(poolProgramId);
  const customerConfigBnpl = customerConfigPda(bnplProgramId, customerWallet);
  const customerConfigLimits = customerConfigPda(
    limitsProgramId,
    customerWallet
  );
  const userCustomerConfig = userCustomerConfigPda(
    limitsProgramId,
    customerWallet,
    userWallet
  );
  const customerAllowedMint = customerAllowedMintPda(
    bnplProgramId,
    customerWallet,
    itemMint
  );
  const bnplCustomerRelation = bnplCustomerRelationPda(
    limitsProgramId,
    bnplState,
    customerWallet
  );
  const loan = loanPda(bnplProgramId, customerWallet, userWallet, itemId);
  return {
    bnplState,
    masterState,
    rolesState,
    poolState,
    customerConfigBnpl,
    customerConfigLimits,
    userCustomerConfig,
    customerAllowedMint,
    bnplCustomerRelation,
    loan,
  };
}

export function deriveTokenAccounts(params: {
  tokenMint: PublicKey;
  user: PublicKey;
  customer: PublicKey;
  bnplState: PublicKey;
  poolState: PublicKey;
  tokenProgram?: PublicKey;
}) {
  const tokenProgram = params.tokenProgram ?? TOKEN_PROGRAM_ID;
  return {
    tokenProgram,
    userTokenAccount: getAssociatedTokenAddressSync(
      params.tokenMint,
      params.user,
      false,
      tokenProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID
    ),
    poolTokenAccount: getAssociatedTokenAddressSync(
      params.tokenMint,
      params.poolState,
      true,
      tokenProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID
    ),
    bnplTokenAccount: getAssociatedTokenAddressSync(
      params.tokenMint,
      params.bnplState,
      true,
      tokenProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID
    ),
    customerTokenAccount: getAssociatedTokenAddressSync(
      params.tokenMint,
      params.customer,
      true,
      tokenProgram,
      ASSOCIATED_TOKEN_PROGRAM_ID
    ),
  };
}

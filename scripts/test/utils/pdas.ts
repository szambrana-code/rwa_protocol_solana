import { PublicKey } from "@solana/web3.js";

const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");
const LIMITS_AUTHORITY_SEED = Buffer.from("limits_authority");
const CUSTOMER_CONFIG_SEED = Buffer.from("customer_config");
const USER_CUSTOMER_CONFIG_SEED = Buffer.from("user_customer_config");
const BNPL_CUSTOMER_RELATION_SEED = Buffer.from("bnpl_customer_relation");
const AUTHORIZATION_USED_DIGEST_SEED = Buffer.from("used_digest");
const BNPL_STATE_SEED = Buffer.from("bnpl_state");
const UPFRONT_STATE_SEED = Buffer.from("upfront_state");
const UPFRONT_CUSTOMER_SEED = Buffer.from("upfront_customer");
const CUSTOMER_ALLOWED_MINT_SEED = Buffer.from("customer_allowed_mint");
const LOAN_SEED = Buffer.from("loan");
const POOL_STATE_SEED = Buffer.from("pool_state");
const ALLOWED_BUYER_SEED = Buffer.from("allowed_buyer");

export function masterStatePda(programId: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync([MASTER_SEED], programId);
  return pda;
}

export function rolesStatePda(programId: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync([ROLES_STATE_SEED], programId);
  return pda;
}

export function limitsAuthorityPda(programId: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [LIMITS_AUTHORITY_SEED],
    programId
  );
  return pda;
}

export function customerConfigPda(
  programId: PublicKey,
  customerWallet: PublicKey
): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [CUSTOMER_CONFIG_SEED, customerWallet.toBuffer()],
    programId
  );
  return pda;
}

export function userCustomerConfigPda(
  programId: PublicKey,
  customerWallet: PublicKey,
  user: PublicKey
): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [USER_CUSTOMER_CONFIG_SEED, customerWallet.toBuffer(), user.toBuffer()],
    programId
  );
  return pda;
}

export function bnplCustomerRelationPda(
  programId: PublicKey,
  mersoBnpl: PublicKey,
  customerWallet: PublicKey
): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [
      BNPL_CUSTOMER_RELATION_SEED,
      mersoBnpl.toBuffer(),
      customerWallet.toBuffer(),
    ],
    programId
  );
  return pda;
}

export function poolStatePda(programId: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync([POOL_STATE_SEED], programId);
  return pda;
}

/** En el flujo BNPL, `buyer` en seeds = PDA `bnpl_state` (no la wallet del usuario). */
export function allowedBuyerPda(
  programId: PublicKey,
  poolState: PublicKey,
  buyer: PublicKey
): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [ALLOWED_BUYER_SEED, poolState.toBuffer(), buyer.toBuffer()],
    programId
  );
  return pda;
}

export function authorizationUsedDigestPda(
  authorizationProgramId: PublicKey,
  digest: Buffer
): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [AUTHORIZATION_USED_DIGEST_SEED, digest],
    authorizationProgramId
  );
  return pda;
}

export function bnplStatePda(programId: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync([BNPL_STATE_SEED], programId);
  return pda;
}

export function upfrontStatePda(programId: PublicKey): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [UPFRONT_STATE_SEED],
    programId
  );
  return pda;
}

/** PDA `UpfrontCustomer`: seeds `[upfront_customer, customer_wallet]`. */
export function upfrontCustomerPda(
  upfrontProgramId: PublicKey,
  customerWallet: PublicKey
): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [UPFRONT_CUSTOMER_SEED, customerWallet.toBuffer()],
    upfrontProgramId
  );
  return pda;
}

export function customerAllowedMintPda(
  bnplProgramId: PublicKey,
  customerWallet: PublicKey,
  itemMint: PublicKey
): PublicKey {
  const [pda] = PublicKey.findProgramAddressSync(
    [
      CUSTOMER_ALLOWED_MINT_SEED,
      customerWallet.toBuffer(),
      itemMint.toBuffer(),
    ],
    bnplProgramId
  );
  return pda;
}

export function loanPda(
  bnplProgramId: PublicKey,
  customerWallet: PublicKey,
  userWallet: PublicKey,
  itemId: bigint
): PublicKey {
  const itemIdLe = Buffer.alloc(8);
  itemIdLe.writeBigUInt64LE(itemId);
  const [pda] = PublicKey.findProgramAddressSync(
    [LOAN_SEED, customerWallet.toBuffer(), userWallet.toBuffer(), itemIdLe],
    bnplProgramId
  );
  return pda;
}

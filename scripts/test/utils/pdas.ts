import { PublicKey } from "@solana/web3.js";

const MASTER_SEED = Buffer.from("master");
const ROLES_STATE_SEED = Buffer.from("roles_state");
const LIMITS_AUTHORITY_SEED = Buffer.from("limits_authority");
const CUSTOMER_CONFIG_SEED = Buffer.from("customer_config");
const USER_CUSTOMER_CONFIG_SEED = Buffer.from("user_customer_config");
const BNPL_CUSTOMER_RELATION_SEED = Buffer.from("bnpl_customer_relation");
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

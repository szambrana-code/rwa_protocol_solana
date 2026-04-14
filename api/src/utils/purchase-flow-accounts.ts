import { PublicKey, SystemProgram } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID } from "@solana/spl-token";

/** Fila para persistir en `accounts` (una cuenta Solana por rol en el flujo). */
export type PurchaseAccountRow = {
  account_kind: string;
  pubkey: string;
};

function row(kind: string, pk: PublicKey): PurchaseAccountRow {
  return { account_kind: kind, pubkey: pk.toBase58() };
}

/** Cuentas usadas al construir la compra BNPL v0 (verify + limits + open + pool + forward). */
export function buildBnplPurchaseAccountRows(opts: {
  ids: {
    master: PublicKey;
    authorization: PublicKey;
    limits: PublicKey;
    pool: PublicKey;
    bnpl: PublicKey;
  };
  tokenProgram: PublicKey;
  masterState: PublicKey;
  rolesState: PublicKey;
  poolState: PublicKey;
  bnplState: PublicKey;
  loan: PublicKey;
  usedDigest: PublicKey;
  customerAllowedMint: PublicKey;
  customerConfigBnpl: PublicKey;
  customerConfigLimits: PublicKey;
  userCustomerConfig: PublicKey;
  bnplCustomerRelation: PublicKey;
  allowedBuyer: PublicKey;
  itemMint: PublicKey;
  executor: PublicKey;
  relayer: PublicKey;
  buyerWallet: PublicKey;
  customerWallet: PublicKey;
  userTokenAccount: PublicKey;
  poolTokenAccount: PublicKey;
  bnplTokenAccount: PublicKey;
  customerTokenAccount: PublicKey;
  altAddress: PublicKey;
}): PurchaseAccountRow[] {
  const o = opts;
  return [
    row("system_program", SystemProgram.programId),
    row("merso_master_program", o.ids.master),
    row("merso_authorization_program", o.ids.authorization),
    row("merso_limits_program", o.ids.limits),
    row("merso_pool_program", o.ids.pool),
    row("merso_bnpl_program", o.ids.bnpl),
    row("spl_token_program", o.tokenProgram),
    row("associated_token_program", ASSOCIATED_TOKEN_PROGRAM_ID),
    row("master_state", o.masterState),
    row("roles_state", o.rolesState),
    row("pool_state", o.poolState),
    row("bnpl_state", o.bnplState),
    row("loan", o.loan),
    row("used_digest", o.usedDigest),
    row("customer_allowed_mint", o.customerAllowedMint),
    row("customer_config_bnpl", o.customerConfigBnpl),
    row("customer_config_limits", o.customerConfigLimits),
    row("user_customer_config", o.userCustomerConfig),
    row("bnpl_customer_relation", o.bnplCustomerRelation),
    row("allowed_buyer", o.allowedBuyer),
    row("item_mint", o.itemMint),
    row("executor", o.executor),
    row("relayer", o.relayer),
    row("buyer_wallet", o.buyerWallet),
    row("customer_wallet", o.customerWallet),
    row("user_token_account", o.userTokenAccount),
    row("pool_token_account", o.poolTokenAccount),
    row("bnpl_token_account", o.bnplTokenAccount),
    row("customer_token_account", o.customerTokenAccount),
    row("lookup_table", o.altAddress),
  ];
}

/** Cuentas usadas al construir compra upfront (verify + buy_item_from). */
export function buildUpfrontPurchaseAccountRows(opts: {
  ids: {
    master: PublicKey;
    authorization: PublicKey;
    upfront: PublicKey;
    pool: PublicKey;
  };
  tokenProgram: PublicKey;
  masterState: PublicKey;
  rolesState: PublicKey;
  upfrontState: PublicKey;
  upfrontCustomer: PublicKey;
  usedDigest: PublicKey;
  itemMint: PublicKey;
  executor: PublicKey;
  relayer: PublicKey;
  buyerWallet: PublicKey;
  customerWallet: PublicKey;
  payoutWallet: PublicKey;
  poolState: PublicKey;
  userTokenAccount: PublicKey;
  customerTokenAccount: PublicKey;
  poolTokenAccount: PublicKey;
}): PurchaseAccountRow[] {
  const o = opts;
  return [
    row("system_program", SystemProgram.programId),
    row("merso_master_program", o.ids.master),
    row("merso_authorization_program", o.ids.authorization),
    row("merso_upfront_program", o.ids.upfront),
    row("merso_pool_program", o.ids.pool),
    row("spl_token_program", o.tokenProgram),
    row("associated_token_program", ASSOCIATED_TOKEN_PROGRAM_ID),
    row("master_state", o.masterState),
    row("roles_state", o.rolesState),
    row("upfront_state", o.upfrontState),
    row("upfront_customer", o.upfrontCustomer),
    row("used_digest", o.usedDigest),
    row("item_mint", o.itemMint),
    row("executor", o.executor),
    row("relayer", o.relayer),
    row("buyer_wallet", o.buyerWallet),
    row("customer_wallet", o.customerWallet),
    row("payout_wallet", o.payoutWallet),
    row("pool_state", o.poolState),
    row("user_token_account", o.userTokenAccount),
    row("customer_token_account", o.customerTokenAccount),
    row("pool_token_account", o.poolTokenAccount),
  ];
}

use anchor_lang::prelude::*;

/// Préstamo BNPL RWA por ítem (sin NFT): 50% inicial off-chain/pool y 4 × 12,5% vía cuotas on-chain.
#[account]
pub struct BnplLoan {
    pub customer_wallet: Pubkey,
    pub user: Pubkey,
    pub item_id: u64,
    pub item_token_mint: Pubkey,
    pub item_price: u64,
    pub split_payment: u64,
    pub installments_remaining: u8,
    pub unpayment_number: u8,
    pub last_payment_ts: i64,
    pub completed: bool,
    /// Tras `deposit_and_withdraw_pool_for_bnpl` (50% al pool + 85% precio del pool al ATA BNPL).
    pub pool_withdraw_done: bool,
    /// Tras `forward_bnpl_pool_payout_to_merchant` (del ATA BNPL al comercio).
    pub pool_leg_complete: bool,
    pub bump: u8,
}

impl BnplLoan {
    pub const LEN: usize = 32 + 32 + 8 + 32 + 8 + 8 + 1 + 1 + 8 + 1 + 1 + 1 + 1;
}

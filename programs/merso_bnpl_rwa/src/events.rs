use anchor_lang::prelude::*;

#[event]
pub struct BnplInitialized {
    pub authority: Pubkey,
    pub limits_program: Pubkey,
    pub pool_program: Pubkey,
}

#[event]
pub struct AllowedItemMintAdded {
    pub mint: Pubkey,
}

#[event]
pub struct AllowedItemMintRemoved {
    pub mint: Pubkey,
}

#[event]
pub struct CustomerFeeSet {
    pub customer_wallet: Pubkey,
    pub fee_bps_1000: u16,
}

#[event]
pub struct BnplPurchaseOpened {
    pub customer_wallet: Pubkey,
    pub user: Pubkey,
    pub item_id: u64,
    pub item_token: Pubkey,
    pub item_price: u64,
    pub split_payment: u64,
}

/// Tras `complete_bnpl_purchase_pool`: 50% al vault del pool + 85% del precio al comercio (paridad flujo BNPL RWA).
#[event]
pub struct BnplPoolLegCompleted {
    pub customer_wallet: Pubkey,
    pub user: Pubkey,
    pub item_id: u64,
    pub item_token: Pubkey,
    pub item_price: u64,
    pub down_payment_to_pool: u64,
    pub merchant_payout_from_pool: u64,
}

/// Tras `forward_bnpl_pool_payout_to_merchant`: `approve` del ATA del usuario al PDA BNPL por las 4 cuotas restantes.
#[event]
pub struct PaymentAuthorityDelegated {
    pub customer_wallet: Pubkey,
    pub user: Pubkey,
    pub item_id: u64,
    pub item_token: Pubkey,
    pub total_amount_delegated: u64,
}

#[event]
pub struct RwaPortionPaid {
    pub customer_wallet: Pubkey,
    pub user: Pubkey,
    pub item_id: u64,
    pub installments_remaining: u8,
    /// Vault del token pool (`pool_state`) que recibe la cuota (paridad Ethereum: user → pool).
    pub pool_vault: Pubkey,
}

/// Cobro automático fallido por saldo: se incrementa `unpayment_number` (paridad `pay_user_nft_portion_automatic`).
#[event]
pub struct RwaUnpaymentRecorded {
    pub customer_wallet: Pubkey,
    pub user: Pubkey,
    pub item_id: u64,
    pub unpayment_number: u8,
}

#[event]
pub struct RwaLoanLiquidatedByUnpayment {
    pub customer_wallet: Pubkey,
    pub user: Pubkey,
    pub item_id: u64,
    pub unpayment_number: u8,
}

#[event]
pub struct BnplPauseSet {
    pub stopped: bool,
}

use anchor_lang::prelude::*;

#[event]
pub struct UpfrontInitialized {
    pub authority: Pubkey,
    pub merso_treasury: Pubkey,
}

#[event]
pub struct NewCustomerAdded {
    pub customer_wallet: Pubkey,
    pub fee_bps_1000: u16,
}

#[event]
pub struct CustomerPayoutWalletUpdated {
    pub customer_wallet: Pubkey,
    pub new_payout_wallet: Pubkey,
}

#[event]
pub struct CustomerFeeUpdated {
    pub customer_wallet: Pubkey,
    pub fee_bps_1000: u16,
}

#[event]
pub struct ItemSold {
    pub customer_wallet: Pubkey,
    pub item_id: u64,
    pub user_address: Pubkey,
    pub item_price: u64,
}

#[event]
pub struct UpfrontPauseSet {
    pub stopped: bool,
}

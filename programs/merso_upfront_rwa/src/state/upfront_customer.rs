use anchor_lang::prelude::*;

#[account]
pub struct UpfrontCustomer {
    /// Clave estable del registro (clave del `mapping` en Solidity).
    pub customer_key: Pubkey,
    /// Cartera que recibe `itemPrice - fee` (modificable).
    pub payout_wallet: Pubkey,
    pub fee_bps_1000: u16,
    pub bump: u8,
}

impl UpfrontCustomer {
    pub const LEN: usize = 32 + 32 + 2 + 1;
}

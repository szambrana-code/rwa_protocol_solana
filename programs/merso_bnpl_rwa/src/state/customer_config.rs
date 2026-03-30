use anchor_lang::prelude::*;

#[account]
pub struct CustomerConfig {
    pub customer_wallet: Pubkey,
    /// Fee en base 1000 (1..=1000), paridad con Solidity.
    pub fee_bps_1000: u16,
    pub bump: u8,
}

impl CustomerConfig {
    pub const LEN: usize = 32 + 2 + 1;
}

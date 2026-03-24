use anchor_lang::prelude::*;

#[account]
pub struct BNPLCustomerRelation {
    pub customer_wallet: Pubkey,
    pub merso_bnpl: Pubkey,
    pub active: bool,
    pub bump: u8,
}

impl BNPLCustomerRelation {
    pub const LEN: usize = 32 + 32 + 1 + 1;
}

use anchor_lang::prelude::*;

#[account]
pub struct UserCustomerConfig {
    pub customer_wallet: Pubkey,
    pub user: Pubkey,
    pub specific_user_loans: u64,
    pub current_user_loans: u64,
    pub bump: u8,
}

impl UserCustomerConfig {
    pub const LEN: usize = 32 + 32 + 8 + 8 + 1;
}

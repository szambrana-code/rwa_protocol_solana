use anchor_lang::prelude::*;

#[account]
pub struct CustomerConfig {
    pub customer_wallet: Pubkey,
    pub customer_max_daily_loans: u64,
    pub current_customer_loans: u64,
    pub last_time_renewal_customer_loans: i64,
    pub customer_user_loans: u64,
    pub bump: u8,
}

impl CustomerConfig {
    pub const LEN: usize = 32 + 8 + 8 + 8 + 8 + 1;
}

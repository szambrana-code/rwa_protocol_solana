use anchor_lang::prelude::*;

#[account]
pub struct LimitsAuthority {
    pub authority: Pubkey,
    pub bump: u8,
}

impl LimitsAuthority {
    pub const LEN: usize = 32 + 1;
}

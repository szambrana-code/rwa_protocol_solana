use anchor_lang::prelude::*;

#[account]
pub struct BnplState {
    pub authority: Pubkey,
    pub limits_program: Pubkey,
    pub pool_program: Pubkey,
    pub is_stopped: bool,
    pub bump: u8,
}

impl BnplState {
    pub const LEN: usize = 32 + 32 + 32 + 1 + 1;
}

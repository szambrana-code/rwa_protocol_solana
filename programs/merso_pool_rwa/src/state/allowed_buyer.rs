use anchor_lang::prelude::*;

/// Paridad con `mapping(address => bool) public allowedBuyers` en `MersoTokenPoolRWA`.
#[account]
pub struct AllowedBuyer {
    pub pool_state: Pubkey,
    pub buyer: Pubkey,
    pub is_allowed: bool,
    pub bump: u8,
}

impl AllowedBuyer {
    pub const LEN: usize = 32 + 32 + 1 + 1;
}

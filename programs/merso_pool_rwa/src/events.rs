use anchor_lang::prelude::*;

/// Paridad con `event TokenWithdrawn` en `MersoTokenPoolRWA`.
#[event]
pub struct TokenWithdrawn {
    pub token: Pubkey,
    pub amount: u64,
    pub user: Pubkey,
}

#[event]
pub struct AllowedBuyerUpdated {
    pub buyer: Pubkey,
    pub allowed: bool,
}

#[event]
pub struct TokenLiquiditySnapshot {
    pub token: Pubkey,
    pub liquidity: u64,
}

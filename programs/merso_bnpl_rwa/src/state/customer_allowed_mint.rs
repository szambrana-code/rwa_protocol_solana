use anchor_lang::prelude::*;

/// Mint permitido para ítems de un **cliente** concreto (paridad `customerAllowedTokens[customer][token]` en Solidity).
#[account]
pub struct CustomerAllowedMint {
    pub customer_wallet: Pubkey,
    pub mint: Pubkey,
    pub bump: u8,
}

impl CustomerAllowedMint {
    pub const LEN: usize = 32 + 32 + 1;
}

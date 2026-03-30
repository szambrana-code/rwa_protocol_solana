use anchor_lang::prelude::*;

#[account]
pub struct AllowedItemMint {
    pub mint: Pubkey,
    pub bump: u8,
}

impl AllowedItemMint {
    pub const LEN: usize = 32 + 1;
}

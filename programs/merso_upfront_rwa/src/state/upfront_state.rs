use anchor_lang::prelude::*;

#[account]
pub struct UpfrontState {
    pub authority: Pubkey,
    /// Recibe la parte de fee Merso (`MERSO_WALLET` en Solidity).
    pub merso_treasury: Pubkey,
    pub is_stopped: bool,
    pub bump: u8,
}

impl UpfrontState {
    pub const LEN: usize = 32 + 32 + 1 + 1;
}

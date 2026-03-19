use anchor_lang::prelude::*;
use merso_common::constants::{MAX_ADMINS, MAX_EXECUTORS};

/// Owner, Admins, Executors — réplica lógica de roles Ethereum (§2.4, RWA_PROTOCOL_SUMMARY §2).
#[account]
pub struct RolesState {
    pub owner: Pubkey,
    pub admins: Vec<Pubkey>,
    pub executors: Vec<Pubkey>,
    pub bump: u8,
}

impl RolesState {
    pub const LEN: usize = 32 + (4 + MAX_ADMINS * 32) + (4 + MAX_EXECUTORS * 32) + 1;
}

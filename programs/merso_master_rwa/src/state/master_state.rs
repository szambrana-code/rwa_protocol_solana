use anchor_lang::prelude::*;

/// Estado global del protocolo RWA (§2.4). Alineado con `ProtocolMaster` Ethereum (`isMasterActive`, authority).
#[account]
pub struct MasterState {
    pub authority: Pubkey,
    pub upgrade_authority: Pubkey,
    pub is_active: bool,
    pub version: u8,
    pub bump: u8,
    /// PDA `RolesState` tras `initialize_roles`; None hasta entonces.
    pub roles_state: Option<Pubkey>,
}

impl MasterState {
    pub const LEN: usize = 32 + 32 + 1 + 1 + 1 + (1 + 32);
}

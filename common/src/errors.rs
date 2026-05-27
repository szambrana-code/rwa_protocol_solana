//! Errores compartidos del protocolo RWA (§2.3.7) y master.

use anchor_lang::prelude::*;

#[error_code]
pub enum MersoError {
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Invalid authority")]
    InvalidAuthority,
    #[msg("Protocol is paused")]
    ProtocolPaused,
    #[msg("Zero pubkey not allowed")]
    ZeroAddress,
    #[msg("Cannot remove yourself from this role")]
    CannotRemoveSelf,
    #[msg("Invalid role")]
    NotValidRole,
    #[msg("Invalid upgrade authority")]
    InvalidUpgradeAuthority,
    #[msg("Invalid protocol version")]
    InvalidProtocolVersion,
}

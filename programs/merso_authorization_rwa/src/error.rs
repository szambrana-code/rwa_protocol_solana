use anchor_lang::prelude::*;

#[error_code]
pub enum AuthorizationError {
    #[msg("Digest already used (replay)")]
    DigestAlreadyUsed,

    #[msg("Invalid signature")]
    InvalidSignature,

    #[msg("Signer is not an executor in RolesState")]
    SignerNotExecutor,

    #[msg("Invalid RolesState account (wrong owner program)")]
    InvalidRolesState,

    #[msg("Invalid authorization message or PDA")]
    InvalidMessage,

    #[msg("Protocol is paused (MasterState)")]
    ProtocolPaused,

    #[msg("Invalid MasterState PDA, layout, or roles_state link")]
    InvalidMasterState,

    #[msg("merso_master_program is not the expected Merso master program ID")]
    WrongMasterProgram,

    #[msg("authority_signer cannot be the default (zero) pubkey")]
    InvalidAuthoritySigner,
}

use anchor_lang::prelude::*;

/// Errores equivalentes a `TokenPoolRWA__*` en `contracts/TokenPool.sol`.
#[error_code]
pub enum PoolError {
    #[msg("Master protocol is not active (TokenPoolRWA__MasterNotActive)")]
    MasterNotActive,

    #[msg("Caller is not an allowed buyer (TokenPoolRWA__NotAllowedBuyer)")]
    NotAllowedBuyer,

    #[msg("Unauthorized (TokenPoolRWA__Unauthorized)")]
    Unauthorized,

    #[msg("Token transfer failed (TokenPoolRWA__TransferFailed)")]
    TransferFailed,

    #[msg("Amount must be greater than zero")]
    ZeroAmount,

    #[msg("Zero pubkey not allowed")]
    ZeroAddress,

    #[msg("Invalid master state account")]
    InvalidMasterState,

    #[msg("Pool vault must be the canonical ATA for pool_state and mint (SPL Token program)")]
    InvalidPoolVault,

    #[msg("token_program must be SPL Token or Token-2022 and match mint/token account owners")]
    InvalidTokenProgram,
}

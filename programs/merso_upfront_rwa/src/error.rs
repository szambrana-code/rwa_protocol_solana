use anchor_lang::prelude::*;

#[error_code]
pub enum UpfrontError {
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Wrong master program")]
    WrongMasterProgram,
    #[msg("Wrong pool program")]
    WrongPoolProgram,
    #[msg("Invalid pool vault token account")]
    InvalidPoolVault,
    #[msg("Protocol stopped or master inactive")]
    ProtocolStopped,
    #[msg("Contract temporarily stopped")]
    TemporaryStopped,
    #[msg("Invalid customer fee (must be 10..=1000 bps)")]
    InvalidCustomerFee,
    #[msg("Invalid payout wallet")]
    InvalidWallet,
    #[msg("Invalid customer (not registered)")]
    InvalidCustomer,
    #[msg("Zero address")]
    ZeroAddress,
    #[msg("Invalid item price")]
    InvalidItemPrice,
    /// Paridad Solidity `MersoRWA__InvalidSignature` / digest de autorización inválido o ausente.
    #[msg("Used digest does not match authorization")]
    InvalidUsedDigest,
    #[msg("User address does not match signer")]
    UserMismatch,
    #[msg("Invalid mint")]
    InvalidMint,
    #[msg("Invalid token program for mint or token accounts")]
    InvalidTokenProgram,
    #[msg("Token account is not the canonical ATA for owner and mint")]
    InvalidAssociatedToken,
    #[msg("Token transfer failed")]
    TransferFailed,
}

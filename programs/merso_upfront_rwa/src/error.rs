use anchor_lang::prelude::*;

#[error_code]
pub enum UpfrontError {
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Wrong master program")]
    WrongMasterProgram,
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
    #[msg("Used digest does not match authorization")]
    InvalidUsedDigest,
    #[msg("User address does not match signer")]
    UserMismatch,
    #[msg("Invalid mint")]
    InvalidMint,
    #[msg("Token transfer failed")]
    TransferFailed,
}

use anchor_lang::prelude::*;

#[error_code]
pub enum LimitsError {
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Zero pubkey not allowed")]
    ZeroAddress,
    #[msg("BNPL-customer relation not found")]
    BNPLCustomerRelationNotFound,
    #[msg("Customer daily loans limit already set")]
    CustomerDailyLoansLimitAlreadySet,
    #[msg("Customer user loans limit already set")]
    CustomerUserLoansLimitAlreadySet,
    #[msg("Customer daily loans limit not set")]
    CustomerDailyLoansLimitNotSet,
    #[msg("Customer user loans limit not set")]
    CustomerUserLoansLimitNotSet,
    #[msg("User loans limit cannot be zero")]
    UserLoansLimitCannotBeZero,
    #[msg("Maximum daily loans reached")]
    MaximumDailyLoansReached,
    #[msg("User loans limit reached")]
    UserLoansLimitReached,
    #[msg("Invalid customer")]
    InvalidCustomer,
    #[msg("Invalid user config")]
    InvalidUserConfig,
    #[msg("No loans to subtract")]
    NoLoansToSubtract,
    #[msg("Invalid limit")]
    InvalidLimit,
}

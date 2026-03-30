use anchor_lang::prelude::*;

#[error_code]
pub enum BnplError {
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Wrong master program")]
    WrongMasterProgram,
    #[msg("Wrong limits program")]
    WrongLimitsProgram,
    #[msg("Contract is stopped")]
    Stopped,
    #[msg("Invalid mint")]
    InvalidMint,
    #[msg("Invalid item price")]
    InvalidItemPrice,
    #[msg("Invalid used digest account")]
    InvalidUsedDigest,
    #[msg("BNPL customer relation inactive")]
    InactiveRelation,
    #[msg("User must match authorization message")]
    UserMismatch,
    #[msg("Too soon between installments")]
    InstallmentTooSoon,
    #[msg("No installments remaining")]
    NoInstallmentsRemaining,
    #[msg("Loan already completed")]
    LoanAlreadyCompleted,
    #[msg("Transfer failed")]
    TransferFailed,
    #[msg("Pool program mismatch")]
    WrongPoolProgram,
    #[msg("Allowed buyer invalid or not allowed")]
    InvalidAllowedBuyer,
    #[msg("Item price must be divisible for pool maths (2 and 100)")]
    InvalidItemPriceDivisors,
    #[msg("Pool leg already completed for this loan")]
    PoolLegAlreadyDone,
    #[msg("Complete pool leg before paying installments")]
    PoolLegIncomplete,
    #[msg("Pool deposit/withdraw step not done yet")]
    PoolWithdrawStepIncomplete,
    #[msg("Pool withdraw step already done")]
    PoolWithdrawStepAlreadyDone,
    #[msg("Token account has no delegate to BNPL PDA or insufficient delegated amount")]
    InsufficientTokenDelegate,
    #[msg("Executor fee payer balance too low for automatic instruction")]
    InsufficientExecutorBalance,
    #[msg("Too soon since last event to register unpayment")]
    UnpaymentTooSoon,
    #[msg("Invalid customer fee (must be between 1 and 1000)")]
    InvalidCustomerFee,
    #[msg("Customer already registered for this BNPL")]
    CustomerAlreadyRegistered,
    #[msg("Invalid loans limit (must be > 0)")]
    InvalidLoanLimit,
    #[msg("Item / loan not registered for this customer")]
    ItemNotRegistered,
}

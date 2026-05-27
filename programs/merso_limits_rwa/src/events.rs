use anchor_lang::prelude::*;

#[event]
pub struct CustomerAddedToBNPL {
    pub customer_wallet: Pubkey,
    pub merso_bnpl: Pubkey,
}

#[event]
pub struct CustomerAndUserLoansLimitSet {
    pub customer_wallet: Pubkey,
    pub customer_daily_limit: u64,
    pub maximum_user_limit: u64,
}

#[event]
pub struct NewLoanAdded {
    pub customer_wallet: Pubkey,
    pub user: Pubkey,
    pub current_customer_loans: u64,
    pub current_user_loans: u64,
}

#[event]
pub struct CustomerDailyLoansLimitRead {
    pub customer_wallet: Pubkey,
    pub value: u64,
}

#[event]
pub struct CustomerUserLoansLimitRead {
    pub customer_wallet: Pubkey,
    pub value: u64,
}

#[event]
pub struct UserLoansLimitRead {
    pub customer_wallet: Pubkey,
    pub user: Pubkey,
    pub value: u64,
}

#[event]
pub struct CurrentCustomerLoansRead {
    pub customer_wallet: Pubkey,
    pub value: u64,
}

#[event]
pub struct CurrentUserLoansRead {
    pub customer_wallet: Pubkey,
    pub user: Pubkey,
    pub value: u64,
}

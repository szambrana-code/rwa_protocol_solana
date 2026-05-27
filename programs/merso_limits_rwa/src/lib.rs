pub mod constants;
pub mod error;
pub mod events;
pub mod instructions;
pub mod constraints;
pub mod state;

use anchor_lang::prelude::*;
pub use instructions::*;

declare_id!("Cn2ihv4aLWDwKX9Z1R3FzJj5Vh2oJx4RWLzo5PeUgxgw");
merso_common::merso_security_txt!("Merso Limits RWA");

#[program]
pub mod merso_limits_rwa {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        instructions::initialize::handler(ctx)
    }

    pub fn add_customer_to_bnpl(
        ctx: Context<AddCustomerToBnpl>,
        merso_bnpl: Pubkey,
        customer_wallet: Pubkey,
    ) -> Result<()> {
        instructions::add_customer_to_bnpl::handler(ctx, merso_bnpl, customer_wallet)
    }

    pub fn set_customer_and_user_loans_limit(
        ctx: Context<SetCustomerAndUserLoansLimit>,
        merso_bnpl: Pubkey,
        customer_wallet: Pubkey,
        customer_daily_limit: u64,
        maximum_user_limit: u64,
    ) -> Result<()> {
        instructions::set_customer_and_user_loans_limit::handler(
            ctx,
            merso_bnpl,
            customer_wallet,
            customer_daily_limit,
            maximum_user_limit,
        )
    }

    pub fn ensure_user_customer_config(
        ctx: Context<EnsureUserCustomerConfig>,
        customer_wallet: Pubkey,
        user_wallet: Pubkey,
    ) -> Result<()> {
        instructions::ensure_user_customer_config::handler(ctx, customer_wallet, user_wallet)
    }

    pub fn add_new_loan(
        ctx: Context<AddNewLoan>,
        merso_bnpl: Pubkey,
        customer_wallet: Pubkey,
        user: Pubkey,
    ) -> Result<()> {
        instructions::add_new_loan::handler(ctx, merso_bnpl, customer_wallet, user)
    }

    pub fn modify_customer_daily_loans_limit(
        ctx: Context<ModifyCustomerDailyLoansLimit>,
        customer_wallet: Pubkey,
        limit: u64,
    ) -> Result<()> {
        instructions::modify_customer_daily_loans_limit::handler(ctx, customer_wallet, limit)
    }

    pub fn modify_limit_for_every_user(
        ctx: Context<ModifyLimitForEveryUser>,
        customer_wallet: Pubkey,
        limit: u64,
    ) -> Result<()> {
        instructions::modify_limit_for_every_user::handler(ctx, customer_wallet, limit)
    }

    pub fn modify_limit_for_specific_user(
        ctx: Context<ModifyLimitForSpecificUser>,
        user: Pubkey,
        customer_wallet: Pubkey,
        limit: u64,
    ) -> Result<()> {
        instructions::modify_limit_for_specific_user::handler(ctx, user, customer_wallet, limit)
    }

    pub fn subtract_loan_from_user(
        ctx: Context<SubtractLoanFromUser>,
        merso_bnpl: Pubkey,
        user: Pubkey,
        customer_wallet: Pubkey,
    ) -> Result<()> {
        instructions::subtract_loan_from_user::handler(ctx, merso_bnpl, user, customer_wallet)
    }

    pub fn set_authority(ctx: Context<SetAuthority>, new_authority: Pubkey) -> Result<()> {
        instructions::set_authority::handler(ctx, new_authority)
    }

    pub fn get_customer_daily_loans_limit(
        ctx: Context<GetCustomerDailyLoansLimit>,
        customer_wallet: Pubkey,
    ) -> Result<()> {
        instructions::get_customer_daily_loans_limit::handler(ctx, customer_wallet)
    }

    pub fn get_customer_user_loans_limit(
        ctx: Context<GetCustomerUserLoansLimit>,
        customer_wallet: Pubkey,
    ) -> Result<()> {
        instructions::get_customer_user_loans_limit::handler(ctx, customer_wallet)
    }

    pub fn get_user_loans_limit_for_customer(
        ctx: Context<GetUserLoansLimitForCustomer>,
        user: Pubkey,
        customer_wallet: Pubkey,
    ) -> Result<()> {
        instructions::get_user_loans_limit_for_customer::handler(ctx, user, customer_wallet)
    }

    pub fn get_current_customer_loans(
        ctx: Context<GetCurrentCustomerLoans>,
        customer_wallet: Pubkey,
    ) -> Result<()> {
        instructions::get_current_customer_loans::handler(ctx, customer_wallet)
    }

    pub fn get_current_user_loans(
        ctx: Context<GetCurrentUserLoans>,
        user: Pubkey,
        customer_wallet: Pubkey,
    ) -> Result<()> {
        instructions::get_current_user_loans::handler(ctx, user, customer_wallet)
    }
}

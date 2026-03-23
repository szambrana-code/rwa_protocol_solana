use anchor_lang::prelude::*;

use crate::constants::{
    BNPL_CUSTOMER_RELATION_SEED, CUSTOMER_CONFIG_SEED, SECONDS_PER_DAY, USER_CUSTOMER_CONFIG_SEED,
};
use crate::error::LimitsError;
use crate::events::NewLoanAdded;
use crate::state::{BNPLCustomerRelation, CustomerConfig, UserCustomerConfig};

#[derive(Accounts)]
#[instruction(merso_bnpl: Pubkey, customer_wallet: Pubkey, user: Pubkey)]
pub struct AddNewLoan<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    #[account(
        seeds = [BNPL_CUSTOMER_RELATION_SEED, merso_bnpl.as_ref(), customer_wallet.as_ref()],
        bump = bnpl_customer_relation.bump
    )]
    pub bnpl_customer_relation: Account<'info, BNPLCustomerRelation>,
    #[account(
        mut,
        seeds = [CUSTOMER_CONFIG_SEED, customer_wallet.as_ref()],
        bump = customer_config.bump
    )]
    pub customer_config: Account<'info, CustomerConfig>,
    #[account(
        init_if_needed,
        payer = signer,
        space = 8 + UserCustomerConfig::LEN,
        seeds = [USER_CUSTOMER_CONFIG_SEED, customer_wallet.as_ref(), user.as_ref()],
        bump
    )]
    pub user_customer_config: Account<'info, UserCustomerConfig>,
    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<AddNewLoan>,
    merso_bnpl: Pubkey,
    customer_wallet: Pubkey,
    user: Pubkey,
) -> Result<()> {
    require!(user != Pubkey::default(), LimitsError::ZeroAddress);
    require!(ctx.accounts.signer.key() == merso_bnpl, LimitsError::Unauthorized);
    require!(
        ctx.accounts.bnpl_customer_relation.customer_wallet == customer_wallet
            && ctx.accounts.bnpl_customer_relation.merso_bnpl == merso_bnpl
            && ctx.accounts.bnpl_customer_relation.active,
        LimitsError::BNPLCustomerRelationNotFound
    );

    let now = Clock::get()?.unix_timestamp;
    let customer_cfg = &mut ctx.accounts.customer_config;
    require!(
        customer_cfg.customer_wallet == customer_wallet,
        LimitsError::InvalidCustomer
    );

    if now - customer_cfg.last_time_renewal_customer_loans > SECONDS_PER_DAY {
        customer_cfg.current_customer_loans = 0;
        customer_cfg.last_time_renewal_customer_loans = now;
    }
    require!(
        customer_cfg.current_customer_loans < customer_cfg.customer_max_daily_loans,
        LimitsError::MaximumDailyLoansReached
    );
    customer_cfg.current_customer_loans += 1;

    let user_cfg = &mut ctx.accounts.user_customer_config;
    if user_cfg.customer_wallet == Pubkey::default() {
        user_cfg.customer_wallet = customer_wallet;
        user_cfg.user = user;
        user_cfg.specific_user_loans = 0;
        user_cfg.current_user_loans = 0;
        user_cfg.bump = ctx.bumps.user_customer_config;
    }
    require!(
        user_cfg.customer_wallet == customer_wallet && user_cfg.user == user,
        LimitsError::InvalidUserConfig
    );
    if user_cfg.specific_user_loans == 0 {
        user_cfg.specific_user_loans = customer_cfg.customer_user_loans;
    }
    require!(
        user_cfg.current_user_loans < user_cfg.specific_user_loans,
        LimitsError::UserLoansLimitReached
    );
    user_cfg.current_user_loans += 1;

    emit!(NewLoanAdded {
        customer_wallet,
        user,
        current_customer_loans: customer_cfg.current_customer_loans,
        current_user_loans: user_cfg.current_user_loans
    });
    Ok(())
}

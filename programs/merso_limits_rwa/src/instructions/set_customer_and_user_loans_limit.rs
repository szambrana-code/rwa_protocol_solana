use anchor_lang::prelude::*;

use crate::constants::{BNPL_CUSTOMER_RELATION_SEED, CUSTOMER_CONFIG_SEED};
use crate::error::LimitsError;
use crate::events::CustomerAndUserLoansLimitSet;
use crate::state::{BNPLCustomerRelation, CustomerConfig};

#[derive(Accounts)]
#[instruction(merso_bnpl: Pubkey, customer_wallet: Pubkey)]
pub struct SetCustomerAndUserLoansLimit<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    #[account(
        seeds = [BNPL_CUSTOMER_RELATION_SEED, merso_bnpl.as_ref(), customer_wallet.as_ref()],
        bump = bnpl_customer_relation.bump
    )]
    pub bnpl_customer_relation: Account<'info, BNPLCustomerRelation>,
    #[account(
        init_if_needed,
        payer = signer,
        space = 8 + CustomerConfig::LEN,
        seeds = [CUSTOMER_CONFIG_SEED, customer_wallet.as_ref()],
        bump
    )]
    pub customer_config: Account<'info, CustomerConfig>,
    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<SetCustomerAndUserLoansLimit>,
    merso_bnpl: Pubkey,
    customer_wallet: Pubkey,
    customer_daily_limit: u64,
    maximum_user_limit: u64,
) -> Result<()> {
    require!(customer_wallet != Pubkey::default(), LimitsError::ZeroAddress);
    require!(customer_daily_limit > 0, LimitsError::InvalidLimit);
    require!(maximum_user_limit > 0, LimitsError::InvalidLimit);
    require!(ctx.accounts.signer.key() == merso_bnpl, LimitsError::Unauthorized);
    require!(
        ctx.accounts.bnpl_customer_relation.customer_wallet == customer_wallet
            && ctx.accounts.bnpl_customer_relation.merso_bnpl == merso_bnpl
            && ctx.accounts.bnpl_customer_relation.active,
        LimitsError::BNPLCustomerRelationNotFound
    );

    let customer = &mut ctx.accounts.customer_config;
    if customer.customer_max_daily_loans != 0 {
        return Err(error!(LimitsError::CustomerDailyLoansLimitAlreadySet));
    }
    if customer.customer_user_loans != 0 {
        return Err(error!(LimitsError::CustomerUserLoansLimitAlreadySet));
    }

    customer.customer_wallet = customer_wallet;
    customer.customer_max_daily_loans = customer_daily_limit;
    customer.current_customer_loans = 0;
    customer.last_time_renewal_customer_loans = Clock::get()?.unix_timestamp;
    customer.customer_user_loans = maximum_user_limit;
    customer.bump = ctx.bumps.customer_config;

    emit!(CustomerAndUserLoansLimitSet {
        customer_wallet,
        customer_daily_limit,
        maximum_user_limit
    });
    Ok(())
}

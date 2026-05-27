use anchor_lang::prelude::*;
use merso_common::constants::{MASTER_SEED, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED};

use crate::constants::{BNPL_CUSTOMER_RELATION_SEED, CUSTOMER_CONFIG_SEED};
use crate::error::LimitsError;
use crate::events::CustomerAndUserLoansLimitSet;
use crate::constraints;
use crate::state::{BNPLCustomerRelation, CustomerConfig};

#[derive(Accounts)]
#[instruction(merso_bnpl: Pubkey, customer_wallet: Pubkey)]
pub struct SetCustomerAndUserLoansLimit<'info> {
    /// Paga rent de `customer_config` al crear la PDA (debe ser cuenta sistema sin datos;
    /// no puede ser el PDA BNPL).
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut)]
    pub signer: Signer<'info>,
    /// CHECK: programa master RWA fijado en common (§16.1 sustitución de cuenta)
    #[account(
        constraint = merso_master_program.key() == MERSO_MASTER_RWA_PROGRAM_ID @ LimitsError::Unauthorized,
        constraint = merso_master_program.executable @ LimitsError::Unauthorized
    )]
    pub merso_master_program: UncheckedAccount<'info>,
    /// CHECK: PDA `master_state` del master
    #[account(
        seeds = [MASTER_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub master_state: UncheckedAccount<'info>,
    /// CHECK: PDA `roles_state` del master
    #[account(
        seeds = [ROLES_STATE_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub roles_state: UncheckedAccount<'info>,
    #[account(
        seeds = [BNPL_CUSTOMER_RELATION_SEED, merso_bnpl.as_ref(), customer_wallet.as_ref()],
        bump = bnpl_customer_relation.bump
    )]
    pub bnpl_customer_relation: Account<'info, BNPLCustomerRelation>,
    #[account(
        init_if_needed,
        payer = payer,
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
    require!(customer_daily_limit > 0, LimitsError::InvalidLimit);
    require!(maximum_user_limit > 0, LimitsError::InvalidLimit);
    constraints::only_allowed_bnpl_on_active_master(
        ctx.accounts.signer.key(),
        merso_bnpl,
        customer_wallet,
        &ctx.accounts.bnpl_customer_relation,
        &ctx.accounts.master_state,
        &ctx.accounts.roles_state,
    )?;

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

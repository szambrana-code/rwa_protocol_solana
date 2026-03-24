use anchor_lang::prelude::*;
use merso_common::constants::{MASTER_SEED, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED};

use crate::constants::CUSTOMER_CONFIG_SEED;
use crate::error::LimitsError;
use crate::constraints;
use crate::state::CustomerConfig;

#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey)]
pub struct ModifyCustomerDailyLoansLimit<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    /// CHECK: Master program fijo de RWA
    #[account(
        constraint = merso_master_program.key() == MERSO_MASTER_RWA_PROGRAM_ID @ LimitsError::Unauthorized,
        constraint = merso_master_program.executable @ LimitsError::Unauthorized
    )]
    pub merso_master_program: UncheckedAccount<'info>,
    /// CHECK: PDA master_state
    #[account(
        seeds = [MASTER_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub master_state: UncheckedAccount<'info>,
    /// CHECK: PDA roles_state
    #[account(
        seeds = [ROLES_STATE_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub roles_state: UncheckedAccount<'info>,
    #[account(
        mut,
        seeds = [CUSTOMER_CONFIG_SEED, customer_wallet.as_ref()],
        bump = customer_config.bump,
        constraint = customer_config.customer_wallet == customer_wallet @ LimitsError::InvalidCustomer
    )]
    pub customer_config: Account<'info, CustomerConfig>,
}

pub fn handler(
    ctx: Context<ModifyCustomerDailyLoansLimit>,
    _customer_wallet: Pubkey,
    limit: u64,
) -> Result<()> {
    require!(limit > 0, LimitsError::InvalidLimit);
    constraints::only_owner_or_admin_on_active_master(
        ctx.accounts.signer.key(),
        &ctx.accounts.master_state,
        &ctx.accounts.roles_state,
    )?;

    let customer = &mut ctx.accounts.customer_config;
    require!(
        customer.customer_max_daily_loans > 0,
        LimitsError::CustomerDailyLoansLimitNotSet
    );
    customer.customer_max_daily_loans = limit;
    Ok(())
}

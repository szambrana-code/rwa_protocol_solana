use anchor_lang::prelude::*;
use merso_common::constants::{MASTER_SEED, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED};
use merso_common::helpers::{assert_master_roles_state_matches, try_parse_roles_state_data};

use crate::constants::CUSTOMER_CONFIG_SEED;
use crate::error::LimitsError;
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
        bump = customer_config.bump
    )]
    pub customer_config: Account<'info, CustomerConfig>,
}

pub fn handler(
    ctx: Context<ModifyCustomerDailyLoansLimit>,
    customer_wallet: Pubkey,
    limit: u64,
) -> Result<()> {
    require!(limit > 0, LimitsError::InvalidLimit);
    assert_master_roles_state_matches(&ctx.accounts.master_state.to_account_info(), &ctx.accounts.roles_state.key())
        .map_err(|_| error!(LimitsError::Unauthorized))?;
    let data = ctx.accounts.roles_state.try_borrow_data()?;
    let (owner, admins, _executors) =
        try_parse_roles_state_data(&data).map_err(|_| error!(LimitsError::Unauthorized))?;
    let signer = ctx.accounts.signer.key();
    require!(
        signer == owner || admins.iter().any(|a| *a == signer),
        LimitsError::Unauthorized
    );

    let customer = &mut ctx.accounts.customer_config;
    require!(customer.customer_wallet == customer_wallet, LimitsError::InvalidCustomer);
    require!(
        customer.customer_max_daily_loans > 0,
        LimitsError::CustomerDailyLoansLimitNotSet
    );
    customer.customer_max_daily_loans = limit;
    Ok(())
}

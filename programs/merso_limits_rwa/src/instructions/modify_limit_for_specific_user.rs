use anchor_lang::prelude::*;
use merso_common::constants::{MASTER_SEED, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED};

use crate::constants::USER_CUSTOMER_CONFIG_SEED;
use crate::error::LimitsError;
use crate::constraints;
use crate::state::UserCustomerConfig;

#[derive(Accounts)]
#[instruction(user: Pubkey, customer_wallet: Pubkey)]
pub struct ModifyLimitForSpecificUser<'info> {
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
        seeds = [USER_CUSTOMER_CONFIG_SEED, customer_wallet.as_ref(), user.as_ref()],
        bump = user_customer_config.bump,
        constraint = user_customer_config.customer_wallet == customer_wallet @ LimitsError::InvalidUserConfig,
        constraint = user_customer_config.user == user @ LimitsError::InvalidUserConfig
    )]
    pub user_customer_config: Account<'info, UserCustomerConfig>,
}

pub fn handler(
    ctx: Context<ModifyLimitForSpecificUser>,
    _user: Pubkey,
    _customer_wallet: Pubkey,
    limit: u64,
) -> Result<()> {
    require!(limit > 0, LimitsError::UserLoansLimitCannotBeZero);
    constraints::only_owner_or_admin_on_active_master(
        ctx.accounts.signer.key(),
        &ctx.accounts.master_state,
        &ctx.accounts.roles_state,
    )?;

    let user_cfg = &mut ctx.accounts.user_customer_config;
    user_cfg.specific_user_loans = limit;
    Ok(())
}

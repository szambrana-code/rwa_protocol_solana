use anchor_lang::prelude::*;
use merso_common::constants::{MASTER_SEED, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED};
use merso_common::helpers::{assert_master_roles_state_matches, try_parse_roles_state_data};

use crate::constants::USER_CUSTOMER_CONFIG_SEED;
use crate::error::LimitsError;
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
        bump = user_customer_config.bump
    )]
    pub user_customer_config: Account<'info, UserCustomerConfig>,
}

pub fn handler(
    ctx: Context<ModifyLimitForSpecificUser>,
    user: Pubkey,
    customer_wallet: Pubkey,
    limit: u64,
) -> Result<()> {
    require!(limit > 0, LimitsError::UserLoansLimitCannotBeZero);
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

    let user_cfg = &mut ctx.accounts.user_customer_config;
    require!(
        user_cfg.customer_wallet == customer_wallet && user_cfg.user == user,
        LimitsError::InvalidUserConfig
    );
    user_cfg.specific_user_loans = limit;
    Ok(())
}

use anchor_lang::prelude::*;
use merso_common::constants::{MASTER_SEED, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED};
use merso_common::helpers::try_parse_roles_state_data;

use crate::constants::{BNPL_CUSTOMER_RELATION_SEED, USER_CUSTOMER_CONFIG_SEED};
use crate::error::LimitsError;
use crate::state::{BNPLCustomerRelation, UserCustomerConfig};

#[derive(Accounts)]
#[instruction(merso_bnpl: Pubkey, user: Pubkey, customer_wallet: Pubkey)]
pub struct SubtractLoanFromUser<'info> {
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
        seeds = [BNPL_CUSTOMER_RELATION_SEED, merso_bnpl.as_ref(), customer_wallet.as_ref()],
        bump = bnpl_customer_relation.bump
    )]
    pub bnpl_customer_relation: Account<'info, BNPLCustomerRelation>,
    #[account(
        mut,
        seeds = [USER_CUSTOMER_CONFIG_SEED, customer_wallet.as_ref(), user.as_ref()],
        bump = user_customer_config.bump
    )]
    pub user_customer_config: Account<'info, UserCustomerConfig>,
}

pub fn handler(
    ctx: Context<SubtractLoanFromUser>,
    merso_bnpl: Pubkey,
    user: Pubkey,
    customer_wallet: Pubkey,
) -> Result<()> {
    let signer = ctx.accounts.signer.key();
    let roles_data = ctx.accounts.roles_state.try_borrow_data()?;
    let (_owner, _admins, executors) =
        try_parse_roles_state_data(&roles_data).map_err(|_| error!(LimitsError::Unauthorized))?;
    let is_executor = executors.iter().any(|e| *e == signer);
    let is_allowed_bnpl = signer == merso_bnpl
        && ctx.accounts.bnpl_customer_relation.customer_wallet == customer_wallet
        && ctx.accounts.bnpl_customer_relation.merso_bnpl == merso_bnpl
        && ctx.accounts.bnpl_customer_relation.active;
    require!(is_executor || is_allowed_bnpl, LimitsError::Unauthorized);

    let user_cfg = &mut ctx.accounts.user_customer_config;
    require!(
        user_cfg.customer_wallet == customer_wallet && user_cfg.user == user,
        LimitsError::InvalidUserConfig
    );
    require!(user_cfg.current_user_loans > 0, LimitsError::NoLoansToSubtract);
    user_cfg.current_user_loans -= 1;
    Ok(())
}

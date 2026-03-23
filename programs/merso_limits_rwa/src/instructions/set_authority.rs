use anchor_lang::prelude::*;
use merso_common::constants::{MASTER_SEED, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED};
use merso_common::helpers::{assert_master_roles_state_matches, try_parse_roles_state_data};

use crate::constants::LIMITS_AUTHORITY_SEED;
use crate::error::LimitsError;
use crate::state::LimitsAuthority;

#[derive(Accounts)]
pub struct SetAuthority<'info> {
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
        seeds = [LIMITS_AUTHORITY_SEED],
        bump = limits_authority.bump
    )]
    pub limits_authority: Account<'info, LimitsAuthority>,
}

pub fn handler(ctx: Context<SetAuthority>, new_authority: Pubkey) -> Result<()> {
    require!(new_authority != Pubkey::default(), LimitsError::ZeroAddress);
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

    ctx.accounts.limits_authority.authority = new_authority;
    Ok(())
}

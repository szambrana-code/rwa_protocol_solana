use anchor_lang::prelude::*;
use merso_common::constants::{MASTER_SEED, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED};

use crate::constants::LIMITS_AUTHORITY_SEED;
use crate::error::LimitsError;
use crate::constraints;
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
    constraints::require_non_default_pubkey(&new_authority)?;
    constraints::only_owner_or_admin_on_active_master(
        ctx.accounts.signer.key(),
        &ctx.accounts.master_state,
        &ctx.accounts.roles_state,
    )?;

    ctx.accounts.limits_authority.authority = new_authority;
    Ok(())
}

use anchor_lang::prelude::*;

use merso_common::constants::{MASTER_SEED, ROLES_STATE_SEED};

use crate::constants::UPFRONT_STATE_SEED;
use crate::error::UpfrontError;
use crate::events::UpfrontPauseSet;
use crate::helpers::{
    require_master_program_and_roles_linked, require_owner_or_admin_master,
};
use crate::state::UpfrontState;

/// Paridad Solidity `stopContractTemporary` / `startContractTemporary`: **solo** `onlyAdmin` (aquí
/// owner∪admin como en BNPL); **no** `onlyNotStopped` — el master puede estar inactivo.
#[derive(Accounts)]
pub struct SetPause<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    /// CHECK: ID fijo `merso_master_rwa` y cuenta ejecutable.
    #[account(
        constraint = merso_master_program.key() == merso_common::constants::MERSO_MASTER_RWA_PROGRAM_ID @ UpfrontError::WrongMasterProgram,
        constraint = merso_master_program.executable @ UpfrontError::WrongMasterProgram
    )]
    pub merso_master_program: UncheckedAccount<'info>,
    /// CHECK: PDA `master_state` del master RWA.
    #[account(
        seeds = [MASTER_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub master_state: UncheckedAccount<'info>,
    /// CHECK: PDA `roles_state` del master RWA.
    #[account(
        seeds = [ROLES_STATE_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub roles_state: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [UPFRONT_STATE_SEED],
        bump = upfront_state.bump,
    )]
    pub upfront_state: Account<'info, UpfrontState>,
}

pub fn handler(ctx: Context<SetPause>, stopped: bool) -> Result<()> {
    require_master_program_and_roles_linked(
        &ctx.accounts.merso_master_program.to_account_info(),
        &ctx.accounts.master_state.to_account_info(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;
    require_owner_or_admin_master(
        ctx.accounts.authority.key(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;
    ctx.accounts.upfront_state.is_stopped = stopped;
    emit!(UpfrontPauseSet { stopped });
    Ok(())
}

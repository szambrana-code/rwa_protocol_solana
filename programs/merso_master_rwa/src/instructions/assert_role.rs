//! Instrucciones de solo lectura para CPI: fallan si el pubkey dado no tiene el rol.
//! Equivalente a require(isOwner/isAdmin/isExecutor(addr)) en Solidity.

use anchor_lang::prelude::*;

use crate::constants::{MASTER_SEED, ROLES_STATE_SEED};
use crate::helpers::{is_admin, is_executor, is_owner};
use crate::state::MasterState;
use crate::state::RolesState;
use merso_common::errors::MersoError;

#[derive(Accounts)]
pub struct AssertOwner<'info> {
    #[account(seeds = [MASTER_SEED], bump = master_state.bump)]
    pub master_state: Account<'info, MasterState>,

    #[account(seeds = [ROLES_STATE_SEED], bump = roles_state.bump)]
    pub roles_state: Account<'info, RolesState>,
}

pub fn handler_owner(ctx: Context<AssertOwner>, address: Pubkey) -> Result<()> {
    let master = &ctx.accounts.master_state;
    let roles = &ctx.accounts.roles_state;
    require!(
        master.roles_state == Some(roles.key()),
        MersoError::InvalidAuthority
    );
    let ok = is_owner(roles, &address);
    require!(ok, MersoError::InvalidAuthority);
    Ok(())
}

#[derive(Accounts)]
pub struct AssertAdmin<'info> {
    #[account(seeds = [MASTER_SEED], bump = master_state.bump)]
    pub master_state: Account<'info, MasterState>,

    #[account(seeds = [ROLES_STATE_SEED], bump = roles_state.bump)]
    pub roles_state: Account<'info, RolesState>,
}

pub fn handler_admin(ctx: Context<AssertAdmin>, address: Pubkey) -> Result<()> {
    let master = &ctx.accounts.master_state;
    let roles = &ctx.accounts.roles_state;
    require!(
        master.roles_state == Some(roles.key()),
        MersoError::InvalidAuthority
    );
    let ok = is_admin(roles, &address);
    require!(ok, MersoError::InvalidAuthority);
    Ok(())
}

#[derive(Accounts)]
pub struct AssertExecutor<'info> {
    #[account(seeds = [MASTER_SEED], bump = master_state.bump)]
    pub master_state: Account<'info, MasterState>,

    #[account(seeds = [ROLES_STATE_SEED], bump = roles_state.bump)]
    pub roles_state: Account<'info, RolesState>,
}

pub fn handler_executor(ctx: Context<AssertExecutor>, address: Pubkey) -> Result<()> {
    let master = &ctx.accounts.master_state;
    let roles = &ctx.accounts.roles_state;
    require!(
        master.roles_state == Some(roles.key()),
        MersoError::InvalidAuthority
    );
    let ok = is_executor(roles, &address);
    require!(ok, MersoError::InvalidAuthority);
    Ok(())
}

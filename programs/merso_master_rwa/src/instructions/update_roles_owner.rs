use anchor_lang::prelude::*;

use crate::constants::{MASTER_SEED, ROLES_STATE_SEED};
use crate::events;
use crate::state::{MasterState, RolesState};
use merso_common::errors::MersoError;

#[derive(Accounts)]
pub struct UpdateRolesOwner<'info> {
    pub signer: Signer<'info>,

    #[account(
        seeds = [MASTER_SEED],
        bump = master_state.bump
    )]
    pub master_state: Account<'info, MasterState>,

    #[account(
        mut,
        seeds = [ROLES_STATE_SEED],
        bump = roles_state.bump
    )]
    pub roles_state: Account<'info, RolesState>,
}

pub fn handler(ctx: Context<UpdateRolesOwner>, new_owner: Pubkey) -> Result<()> {
    require!(new_owner != Pubkey::default(), MersoError::ZeroAddress);

    let master = &ctx.accounts.master_state;
    require!(
        master.roles_state == Some(ctx.accounts.roles_state.key()),
        MersoError::InvalidAuthority
    );

    let roles = &mut ctx.accounts.roles_state;
    let old_owner = roles.owner;
    if old_owner == new_owner {
        return Ok(());
    }

    require!(
        ctx.accounts.signer.key() == old_owner,
        MersoError::Unauthorized
    );

    roles.owner = new_owner;

    emit!(events::RolesOwnerUpdated {
        old_owner,
        new_owner,
    });
    Ok(())
}

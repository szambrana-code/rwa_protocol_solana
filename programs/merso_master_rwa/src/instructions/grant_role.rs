use anchor_lang::prelude::*;

use crate::constants::{MASTER_SEED, ROLES_STATE_SEED};
use crate::events;
use crate::state::{MasterState, Role, RolesState};
use merso_common::constants::{MAX_ADMINS, MAX_EXECUTORS};
use merso_common::errors::MersoError;
use merso_common::helpers::assert_governance_strict_roles;

#[derive(Accounts)]
pub struct GrantRole<'info> {
    #[account(mut)]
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

pub fn handler(ctx: Context<GrantRole>, role: Role, user: Pubkey) -> Result<()> {
    let master = &ctx.accounts.master_state;
    let roles = &ctx.accounts.roles_state;
    require!(
        master.roles_state == Some(ctx.accounts.roles_state.key()),
        MersoError::InvalidAuthority
    );
    assert_governance_strict_roles(
        &ctx.accounts.signer.key(),
        &master.authority,
        &roles.owner,
        &roles.admins,
        &roles.executors,
        true,
    )?;
    require!(role != Role::Owner, MersoError::NotValidRole);
    require!(user != Pubkey::default(), MersoError::ZeroAddress);

    let rs = &mut ctx.accounts.roles_state;
    match role {
        Role::Admin => {
            require!(rs.admins.len() < MAX_ADMINS, MersoError::InvalidAuthority);
            if !rs.admins.contains(&user) {
                rs.admins.push(user);
            }
        }
        Role::Executor => {
            require!(
                rs.executors.len() < MAX_EXECUTORS,
                MersoError::InvalidAuthority
            );
            if !rs.executors.contains(&user) {
                rs.executors.push(user);
            }
        }
        Role::Owner => return Err(MersoError::NotValidRole.into()),
    }
    let role_u8 = match role {
        Role::Owner => 0u8,
        Role::Admin => 1u8,
        Role::Executor => 2u8,
    };
    emit!(events::RoleGranted {
        role: role_u8,
        user
    });
    Ok(())
}

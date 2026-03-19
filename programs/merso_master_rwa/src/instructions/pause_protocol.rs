use anchor_lang::prelude::*;

use crate::events;
use crate::state::{MasterState, RolesState};
use merso_common::constants::{MASTER_SEED, ROLES_STATE_SEED};
use merso_common::errors::MersoError;
use merso_common::helpers::{assert_authority, assert_governance_strict_roles};

#[derive(Accounts)]
pub struct PauseProtocol<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,

    #[account(
        mut,
        seeds = [MASTER_SEED],
        bump = master_state.bump
    )]
    pub master_state: Account<'info, MasterState>,

    /// Si ya existe RolesState: Owner/Admin pueden pausar (multisig). Si None, solo `authority`.
    pub roles_state: Option<Account<'info, RolesState>>,
}

pub fn handler(ctx: Context<PauseProtocol>, paused: bool) -> Result<()> {
    let master = &ctx.accounts.master_state;
    let (roles_pda, _) = Pubkey::find_program_address(&[ROLES_STATE_SEED], ctx.program_id);

    match master.roles_state {
        Some(linked) => {
            require!(linked == roles_pda, MersoError::InvalidAuthority);
            let rs = ctx
                .accounts
                .roles_state
                .as_ref()
                .ok_or(MersoError::InvalidAuthority)?;
            require!(rs.key() == roles_pda, MersoError::InvalidAuthority);
            assert_governance_strict_roles(
                &ctx.accounts.signer.key(),
                &master.authority,
                &rs.owner,
                &rs.admins,
                &rs.executors,
                true,
            )?;
        }
        None => {
            require!(
                ctx.accounts.roles_state.is_none(),
                MersoError::InvalidAuthority
            );
            assert_authority(&ctx.accounts.signer.key(), &master.authority)?;
        }
    }
    ctx.accounts.master_state.is_active = !paused;
    emit!(events::ProtocolToggled {
        is_active: ctx.accounts.master_state.is_active,
    });
    Ok(())
}

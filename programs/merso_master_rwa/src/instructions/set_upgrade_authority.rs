use anchor_lang::prelude::*;

use crate::events;
use crate::state::MasterState;
use merso_common::constants::MASTER_SEED;
use merso_common::errors::MersoError;
use merso_common::helpers::assert_upgrade_authority;

#[derive(Accounts)]
pub struct SetUpgradeAuthority<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,

    #[account(
        mut,
        seeds = [MASTER_SEED],
        bump = master_state.bump
    )]
    pub master_state: Account<'info, MasterState>,
}

pub fn handler(ctx: Context<SetUpgradeAuthority>, new_upgrade_authority: Pubkey) -> Result<()> {
    require!(
        new_upgrade_authority != Pubkey::default(),
        MersoError::ZeroAddress
    );
    assert_upgrade_authority(
        &ctx.accounts.signer.key(),
        &ctx.accounts.master_state.upgrade_authority,
    )?;
    let old = ctx.accounts.master_state.upgrade_authority;
    ctx.accounts.master_state.upgrade_authority = new_upgrade_authority;
    emit!(events::UpgradeAuthorityUpdated {
        old_upgrade_authority: old,
        new_upgrade_authority,
    });
    Ok(())
}

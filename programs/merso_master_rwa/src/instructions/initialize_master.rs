use anchor_lang::prelude::*;

use crate::events;
use crate::state::MasterState;
use merso_common::constants::MASTER_SEED;
use merso_common::errors::MersoError;
use merso_common::helpers::get_rent_exempt_minimum_for_2_years;
use anchor_lang::system_program::{self, Transfer};

#[derive(Accounts)]
pub struct InitializeMaster<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    /// CHECK: multisig o wallet que podrá rotar program upgrade authority vía Solana + set_upgrade_authority.
    pub upgrade_authority: UncheckedAccount<'info>,

    #[account(
        init,
        payer = authority,
        space = 8 + MasterState::LEN,
        seeds = [MASTER_SEED],
        bump
    )]
    pub master_state: Account<'info, MasterState>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<InitializeMaster>, version: u8) -> Result<()> {
    require!(version >= 1, MersoError::InvalidProtocolVersion);
    require!(
        ctx.accounts.upgrade_authority.key() != Pubkey::default(),
        MersoError::ZeroAddress
    );

    let rent_target = get_rent_exempt_minimum_for_2_years(8 + MasterState::LEN)?;
    let lamports = ctx.accounts.master_state.to_account_info().lamports();
    if lamports < rent_target {
        let extra = rent_target - lamports;
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                Transfer {
                    from: ctx.accounts.authority.to_account_info(),
                    to: ctx.accounts.master_state.to_account_info(),
                },
            ),
            extra,
        )?;
    }

    let ms = &mut ctx.accounts.master_state;
    ms.authority = ctx.accounts.authority.key();
    ms.upgrade_authority = ctx.accounts.upgrade_authority.key();
    ms.is_active = true;
    ms.version = version;
    ms.bump = ctx.bumps.master_state;
    ms.roles_state = None;

    emit!(events::MasterInitialized {
        authority: ms.authority,
        upgrade_authority: ms.upgrade_authority,
        version: ms.version,
    });
    Ok(())
}

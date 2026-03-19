use anchor_lang::prelude::*;

use crate::constants::{MASTER_SEED, ROLES_STATE_SEED};
use crate::events;
use crate::state::{MasterState, RolesState};
use merso_common::errors::MersoError;
use merso_common::helpers::get_rent_exempt_minimum_for_2_years;

#[derive(Accounts)]
pub struct InitializeRoles<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    #[account(
        mut,
        seeds = [MASTER_SEED],
        bump = master_state.bump
    )]
    pub master_state: Account<'info, MasterState>,

    #[account(
        init,
        payer = authority,
        space = 8 + RolesState::LEN,
        seeds = [ROLES_STATE_SEED],
        bump
    )]
    pub roles_state: Account<'info, RolesState>,

    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<InitializeRoles>,
    owner: Pubkey,
    admin: Pubkey,
    executor_initial: Pubkey,
) -> Result<()> {
    require!(
        ctx.accounts.master_state.roles_state.is_none(),
        MersoError::InvalidAuthority
    );
    require!(
        ctx.accounts.authority.key() == ctx.accounts.master_state.authority,
        MersoError::Unauthorized
    );
    require!(owner != Pubkey::default(), MersoError::ZeroAddress);
    require!(admin != Pubkey::default(), MersoError::ZeroAddress);
    require!(
        executor_initial != Pubkey::default(),
        MersoError::ZeroAddress
    );

    let rs = &mut ctx.accounts.roles_state;
    rs.owner = owner;
    rs.admins = vec![admin];
    rs.executors = vec![executor_initial];
    rs.bump = ctx.bumps.roles_state;

    let ms = &mut ctx.accounts.master_state;
    ms.roles_state = Some(ctx.accounts.roles_state.key());

    let rent = get_rent_exempt_minimum_for_2_years(8 + RolesState::LEN)?;
    let lamports = ctx.accounts.roles_state.to_account_info().lamports();
    if lamports < rent {
        let additional = rent - lamports;
        let ix = anchor_lang::solana_program::system_instruction::transfer(
            &ctx.accounts.authority.key(),
            &ctx.accounts.roles_state.key(),
            additional,
        );
        anchor_lang::solana_program::program::invoke(
            &ix,
            &[
                ctx.accounts.authority.to_account_info(),
                ctx.accounts.roles_state.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
            ],
        )?;
    }

    emit!(events::RoleGranted {
        role: 0,
        user: owner
    });
    emit!(events::RoleGranted {
        role: 1,
        user: admin
    });
    emit!(events::RoleGranted {
        role: 2,
        user: executor_initial
    });
    Ok(())
}

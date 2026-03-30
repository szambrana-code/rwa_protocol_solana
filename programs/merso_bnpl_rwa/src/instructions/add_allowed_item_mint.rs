use anchor_lang::prelude::*;

use crate::constants::{ALLOWED_ITEM_MINT_SEED, BNPL_STATE_SEED};
use crate::error::BnplError;
use crate::events::AllowedItemMintAdded;
use crate::helpers::require_master_and_roles;
use crate::state::{AllowedItemMint, BnplState};

#[derive(Accounts)]
#[instruction(mint: Pubkey)]
pub struct AddAllowedItemMint<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    /// CHECK: ID fijo `merso_master_rwa` y cuenta ejecutable.
    #[account(
        constraint = merso_master_program.key() == merso_common::constants::MERSO_MASTER_RWA_PROGRAM_ID @ BnplError::WrongMasterProgram,
        constraint = merso_master_program.executable @ BnplError::WrongMasterProgram
    )]
    pub merso_master_program: UncheckedAccount<'info>,
    /// CHECK: PDA `master_state` del master RWA.
    #[account(
        seeds = [merso_common::constants::MASTER_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub master_state: UncheckedAccount<'info>,
    /// CHECK: PDA `roles_state` del master RWA.
    #[account(
        seeds = [merso_common::constants::ROLES_STATE_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub roles_state: UncheckedAccount<'info>,

    #[account(
        mut,
        seeds = [BNPL_STATE_SEED],
        bump = bnpl_state.bump,
        constraint = bnpl_state.authority == authority.key() @ BnplError::Unauthorized,
        constraint = !bnpl_state.is_stopped @ BnplError::Stopped
    )]
    pub bnpl_state: Account<'info, BnplState>,

    #[account(
        init,
        payer = authority,
        space = 8 + AllowedItemMint::LEN,
        seeds = [ALLOWED_ITEM_MINT_SEED, mint.as_ref()],
        bump
    )]
    pub allowed_item_mint: Account<'info, AllowedItemMint>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<AddAllowedItemMint>, mint: Pubkey) -> Result<()> {
    require!(mint != Pubkey::default(), BnplError::InvalidMint);
    require_master_and_roles(
        &ctx.accounts.merso_master_program.to_account_info(),
        &ctx.accounts.master_state.to_account_info(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;

    let allowed = &mut ctx.accounts.allowed_item_mint;
    allowed.mint = mint;
    allowed.bump = ctx.bumps.allowed_item_mint;

    emit!(AllowedItemMintAdded { mint });
    Ok(())
}

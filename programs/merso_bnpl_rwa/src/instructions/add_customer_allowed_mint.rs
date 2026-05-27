use anchor_lang::prelude::*;

use crate::constants::{BNPL_STATE_SEED, CUSTOMER_ALLOWED_MINT_SEED, CUSTOMER_CONFIG_SEED};
use crate::error::BnplError;
use crate::events::CustomerAllowedMintAdded;
use crate::helpers::{
    require_master_and_roles, require_owner_or_admin_master, require_spl_mint_account,
};
use crate::state::{BnplState, CustomerAllowedMint, CustomerConfig};

#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey, mint: Pubkey)]
pub struct AddCustomerAllowedMint<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    /// CHECK: ID fijo `merso_master_rwa` y cuenta ejecutable.
    #[account(
        constraint = merso_master_program.key() == merso_common::constants::MERSO_MASTER_RWA_PROGRAM_ID @ BnplError::WrongMasterProgram,
        constraint = merso_master_program.executable @ BnplError::WrongMasterProgram
    )]
    pub merso_master_program: UncheckedAccount<'info>,
    /// CHECK: PDA `master_state` del programa master RWA (`MASTER_SEED`).
    #[account(
        seeds = [merso_common::constants::MASTER_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub master_state: UncheckedAccount<'info>,
    /// CHECK: PDA `roles_state` del programa master RWA (`ROLES_STATE_SEED`).
    #[account(
        seeds = [merso_common::constants::ROLES_STATE_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub roles_state: UncheckedAccount<'info>,

    #[account(
        seeds = [BNPL_STATE_SEED],
        bump = bnpl_state.bump,
        constraint = !bnpl_state.is_stopped @ BnplError::Stopped
    )]
    pub bnpl_state: Account<'info, BnplState>,

    #[account(
        seeds = [CUSTOMER_CONFIG_SEED, customer_wallet.as_ref()],
        bump = registered_customer.bump,
        constraint = registered_customer.customer_wallet == customer_wallet @ BnplError::Unauthorized
    )]
    pub registered_customer: Account<'info, CustomerConfig>,

    /// CHECK: mint SPL (guía §14 / §19.3).
    #[account(constraint = mint_account.key() == mint @ BnplError::InvalidMint)]
    pub mint_account: UncheckedAccount<'info>,

    #[account(
        init,
        payer = authority,
        space = 8 + CustomerAllowedMint::LEN,
        seeds = [CUSTOMER_ALLOWED_MINT_SEED, customer_wallet.as_ref(), mint.as_ref()],
        bump
    )]
    pub customer_allowed_mint: Account<'info, CustomerAllowedMint>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<AddCustomerAllowedMint>, customer_wallet: Pubkey, mint: Pubkey) -> Result<()> {
    require!(customer_wallet != Pubkey::default(), BnplError::Unauthorized);
    require!(mint != Pubkey::default(), BnplError::InvalidMint);
    require!(customer_wallet != mint, BnplError::InvalidMint);
    require_spl_mint_account(&ctx.accounts.mint_account.to_account_info())?;
    require_master_and_roles(
        &ctx.accounts.merso_master_program.to_account_info(),
        &ctx.accounts.master_state.to_account_info(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;
    require_owner_or_admin_master(
        ctx.accounts.authority.key(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;

    let row = &mut ctx.accounts.customer_allowed_mint;
    row.customer_wallet = customer_wallet;
    row.mint = mint;
    row.bump = ctx.bumps.customer_allowed_mint;

    emit!(CustomerAllowedMintAdded {
        customer_wallet,
        mint,
    });
    Ok(())
}

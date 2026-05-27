use anchor_lang::prelude::*;

use crate::constants::{BNPL_STATE_SEED, CUSTOMER_ALLOWED_MINT_SEED, CUSTOMER_CONFIG_SEED};
use crate::error::BnplError;
use crate::events::CustomerAllowedMintRemoved;
use crate::helpers::{require_master_and_roles, require_owner_or_admin_master};
use crate::state::{BnplState, CustomerAllowedMint, CustomerConfig};

#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey, mint: Pubkey)]
pub struct RemoveCustomerAllowedMint<'info> {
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

    #[account(
        mut,
        close = authority,
        seeds = [CUSTOMER_ALLOWED_MINT_SEED, customer_wallet.as_ref(), mint.as_ref()],
        bump = customer_allowed_mint.bump,
        constraint = customer_allowed_mint.customer_wallet == customer_wallet @ BnplError::Unauthorized,
        constraint = customer_allowed_mint.mint == mint @ BnplError::InvalidMint
    )]
    pub customer_allowed_mint: Account<'info, CustomerAllowedMint>,
}

pub fn handler(ctx: Context<RemoveCustomerAllowedMint>, customer_wallet: Pubkey, mint: Pubkey) -> Result<()> {
    require!(customer_wallet != Pubkey::default(), BnplError::Unauthorized);
    require!(mint != Pubkey::default(), BnplError::InvalidMint);
    require_master_and_roles(
        &ctx.accounts.merso_master_program.to_account_info(),
        &ctx.accounts.master_state.to_account_info(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;
    require_owner_or_admin_master(
        ctx.accounts.authority.key(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;

    emit!(CustomerAllowedMintRemoved {
        customer_wallet,
        mint,
    });
    Ok(())
}

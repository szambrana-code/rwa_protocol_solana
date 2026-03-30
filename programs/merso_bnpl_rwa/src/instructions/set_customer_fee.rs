use anchor_lang::prelude::*;

use crate::constants::{BNPL_STATE_SEED, CUSTOMER_CONFIG_SEED};
use crate::error::BnplError;
use crate::events::CustomerFeeSet;
use crate::helpers::{require_master_and_roles, require_owner_or_admin_master};
use crate::state::{BnplState, CustomerConfig};

#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey)]
pub struct SetCustomerFee<'info> {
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
        seeds = [BNPL_STATE_SEED],
        bump = bnpl_state.bump,
        constraint = !bnpl_state.is_stopped @ BnplError::Stopped
    )]
    pub bnpl_state: Account<'info, BnplState>,

    #[account(
        init_if_needed,
        payer = authority,
        space = 8 + CustomerConfig::LEN,
        seeds = [CUSTOMER_CONFIG_SEED, customer_wallet.as_ref()],
        bump
    )]
    pub customer_config: Account<'info, CustomerConfig>,

    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<SetCustomerFee>,
    customer_wallet: Pubkey,
    fee_bps_1000: u16,
) -> Result<()> {
    require!(
        customer_wallet != Pubkey::default(),
        BnplError::Unauthorized
    );
    require!(
        fee_bps_1000 > 0 && fee_bps_1000 <= 1000,
        BnplError::InvalidCustomerFee
    );
    require_master_and_roles(
        &ctx.accounts.merso_master_program.to_account_info(),
        &ctx.accounts.master_state.to_account_info(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;
    require_owner_or_admin_master(
        ctx.accounts.authority.key(),
        &ctx.accounts.roles_state.to_account_info(),
    )?;

    let cfg = &mut ctx.accounts.customer_config;
    cfg.customer_wallet = customer_wallet;
    cfg.fee_bps_1000 = fee_bps_1000;
    cfg.bump = ctx.bumps.customer_config;

    emit!(CustomerFeeSet {
        customer_wallet,
        fee_bps_1000,
    });
    Ok(())
}

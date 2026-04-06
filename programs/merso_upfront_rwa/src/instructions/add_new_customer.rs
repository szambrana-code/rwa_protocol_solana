use anchor_lang::prelude::*;

use merso_common::constants::{MASTER_SEED, ROLES_STATE_SEED};

use crate::constants::{MAX_FEE_BPS_1000, MIN_FEE_BPS_1000, UPFRONT_CUSTOMER_SEED, UPFRONT_STATE_SEED};
use crate::error::UpfrontError;
use crate::events::NewCustomerAdded;
use crate::helpers::{
    require_master_and_roles, require_nonzero_pubkey, require_owner_or_admin_master,
};
use crate::state::{UpfrontCustomer, UpfrontState};

/// Paridad Solidity: `onlyAdmin` + `onlyNonZeroAddress(customer)` + `onlyNotStopped` + `CustomerAlreadyAdded`
/// (Anchor `init` en la PDA del cliente) + rango de fee.
#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey)]
pub struct AddNewCustomer<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,

    /// CHECK: ID fijo `merso_master_rwa` y cuenta ejecutable.
    #[account(
        constraint = merso_master_program.key() == merso_common::constants::MERSO_MASTER_RWA_PROGRAM_ID @ UpfrontError::WrongMasterProgram,
        constraint = merso_master_program.executable @ UpfrontError::WrongMasterProgram
    )]
    pub merso_master_program: UncheckedAccount<'info>,
    /// CHECK: PDA `master_state` del master RWA.
    #[account(
        seeds = [MASTER_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub master_state: UncheckedAccount<'info>,
    /// CHECK: PDA `roles_state` del master RWA.
    #[account(
        seeds = [ROLES_STATE_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub roles_state: UncheckedAccount<'info>,

    #[account(
        seeds = [UPFRONT_STATE_SEED],
        bump = upfront_state.bump,
        constraint = !upfront_state.is_stopped @ UpfrontError::TemporaryStopped
    )]
    pub upfront_state: Account<'info, UpfrontState>,

    #[account(
        init,
        payer = authority,
        space = 8 + UpfrontCustomer::LEN,
        seeds = [UPFRONT_CUSTOMER_SEED, customer_wallet.as_ref()],
        bump
    )]
    pub customer: Account<'info, UpfrontCustomer>,

    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<AddNewCustomer>, customer_wallet: Pubkey, fee_bps_1000: u16) -> Result<()> {
    require_nonzero_pubkey(&customer_wallet)?;
    require!(
        fee_bps_1000 >= MIN_FEE_BPS_1000 && fee_bps_1000 <= MAX_FEE_BPS_1000,
        UpfrontError::InvalidCustomerFee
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

    let c = &mut ctx.accounts.customer;
    c.customer_key = customer_wallet;
    c.payout_wallet = customer_wallet;
    c.fee_bps_1000 = fee_bps_1000;
    c.bump = ctx.bumps.customer;

    emit!(NewCustomerAdded {
        customer_wallet,
        fee_bps_1000,
    });
    Ok(())
}

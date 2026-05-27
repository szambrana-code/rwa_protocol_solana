use anchor_lang::prelude::*;
use merso_common::constants::{MASTER_SEED, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED};

use crate::constants::BNPL_CUSTOMER_RELATION_SEED;
use crate::error::LimitsError;
use crate::events::CustomerAddedToBNPL;
use crate::constraints;
use crate::state::BNPLCustomerRelation;

#[derive(Accounts)]
#[instruction(merso_bnpl: Pubkey, customer_wallet: Pubkey)]
pub struct AddCustomerToBnpl<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    /// CHECK: Master program fijo de RWA
    #[account(
        constraint = merso_master_program.key() == MERSO_MASTER_RWA_PROGRAM_ID @ LimitsError::Unauthorized,
        constraint = merso_master_program.executable @ LimitsError::Unauthorized
    )]
    pub merso_master_program: UncheckedAccount<'info>,
    /// CHECK: PDA master_state
    #[account(
        seeds = [MASTER_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub master_state: UncheckedAccount<'info>,
    /// CHECK: PDA roles_state
    #[account(
        seeds = [ROLES_STATE_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub roles_state: UncheckedAccount<'info>,
    #[account(
        init_if_needed,
        payer = signer,
        space = 8 + BNPLCustomerRelation::LEN,
        seeds = [BNPL_CUSTOMER_RELATION_SEED, merso_bnpl.as_ref(), customer_wallet.as_ref()],
        bump
    )]
    pub bnpl_customer_relation: Account<'info, BNPLCustomerRelation>,
    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<AddCustomerToBnpl>,
    merso_bnpl: Pubkey,
    customer_wallet: Pubkey,
) -> Result<()> {
    constraints::require_non_default_pubkey(&merso_bnpl)?;
    constraints::require_non_default_pubkey(&customer_wallet)?;
    constraints::only_owner_or_admin_on_active_master(
        ctx.accounts.signer.key(),
        &ctx.accounts.master_state,
        &ctx.accounts.roles_state,
    )?;

    let relation = &mut ctx.accounts.bnpl_customer_relation;
    relation.customer_wallet = customer_wallet;
    relation.merso_bnpl = merso_bnpl;
    relation.active = true;
    relation.bump = ctx.bumps.bnpl_customer_relation;

    emit!(CustomerAddedToBNPL {
        customer_wallet,
        merso_bnpl
    });
    Ok(())
}

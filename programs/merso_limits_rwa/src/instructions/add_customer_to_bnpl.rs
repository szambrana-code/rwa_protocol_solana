use anchor_lang::prelude::*;
use merso_common::constants::{MASTER_SEED, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED};
use merso_common::helpers::{assert_master_roles_state_matches, try_parse_roles_state_data};

use crate::constants::BNPL_CUSTOMER_RELATION_SEED;
use crate::error::LimitsError;
use crate::events::CustomerAddedToBNPL;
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
    require!(merso_bnpl != Pubkey::default(), LimitsError::ZeroAddress);
    require!(customer_wallet != Pubkey::default(), LimitsError::ZeroAddress);

    assert_master_roles_state_matches(&ctx.accounts.master_state.to_account_info(), &ctx.accounts.roles_state.key())
        .map_err(|_| error!(LimitsError::Unauthorized))?;
    let data = ctx.accounts.roles_state.try_borrow_data()?;
    let (owner, admins, _executors) =
        try_parse_roles_state_data(&data).map_err(|_| error!(LimitsError::Unauthorized))?;
    let signer = ctx.accounts.signer.key();
    require!(
        signer == owner || admins.iter().any(|a| *a == signer),
        LimitsError::Unauthorized
    );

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

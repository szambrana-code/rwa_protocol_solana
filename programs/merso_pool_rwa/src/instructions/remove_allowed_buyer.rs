use anchor_lang::prelude::*;
use merso_common::constants::{MASTER_SEED, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED};

use crate::constants::{ALLOWED_BUYER_SEED, POOL_STATE_SEED};
use crate::error::PoolError;
use crate::events::AllowedBuyerUpdated;
use crate::helpers::{assert_master_roles_linked, require_protocol_admin};
use crate::state::{AllowedBuyer, PoolState};

#[derive(Accounts)]
#[instruction(buyer: Pubkey)]
pub struct RemoveAllowedBuyer<'info> {
    #[account(mut)]
    pub admin: Signer<'info>,

    /// CHECK: se valida id ejecutable del master RWA.
    #[account(
        constraint = merso_master_program.key() == MERSO_MASTER_RWA_PROGRAM_ID @ PoolError::InvalidMasterState,
        constraint = merso_master_program.executable @ PoolError::InvalidMasterState
    )]
    pub merso_master_program: UncheckedAccount<'info>,
    /// CHECK: PDA del master RWA validada por seeds + enlace con roles_state en runtime.
    #[account(
        seeds = [MASTER_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub master_state: UncheckedAccount<'info>,
    /// CHECK: PDA roles del master validada por seeds + linkage contra master_state.
    #[account(
        seeds = [ROLES_STATE_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub roles_state: UncheckedAccount<'info>,

    #[account(
        seeds = [POOL_STATE_SEED],
        bump = pool_state.bump
    )]
    pub pool_state: Account<'info, PoolState>,

    #[account(
        mut,
        seeds = [ALLOWED_BUYER_SEED, pool_state.key().as_ref(), buyer.as_ref()],
        bump = allowed_buyer.bump
    )]
    pub allowed_buyer: Account<'info, AllowedBuyer>,
}

pub fn handler(ctx: Context<RemoveAllowedBuyer>, buyer: Pubkey) -> Result<()> {
    require!(buyer != Pubkey::default(), PoolError::ZeroAddress);
    assert_master_roles_linked(&ctx.accounts.master_state, &ctx.accounts.roles_state)?;
    require_protocol_admin(ctx.accounts.admin.key(), &ctx.accounts.roles_state)?;

    let rec = &mut ctx.accounts.allowed_buyer;
    require!(
        rec.pool_state == ctx.accounts.pool_state.key() && rec.buyer == buyer,
        PoolError::TransferFailed
    );
    rec.is_allowed = false;

    emit!(AllowedBuyerUpdated {
        buyer,
        allowed: false,
    });
    Ok(())
}

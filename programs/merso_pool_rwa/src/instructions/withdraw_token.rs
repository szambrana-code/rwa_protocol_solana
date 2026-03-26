use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};
use merso_common::constants::{MASTER_SEED, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED};

use crate::constants::POOL_STATE_SEED;
use crate::error::PoolError;
use crate::events::TokenWithdrawn;
use crate::helpers::{
    assert_master_roles_linked, require_pool_token_account_is_canonical_vault, require_protocol_owner,
};
use crate::state::PoolState;

/// `withdrawToken` — **solo `onlyOwner`**; en Solidity **no** exige master activo.
#[derive(Accounts)]
#[instruction(token_mint: Pubkey, amount: u64)]
pub struct WithdrawToken<'info> {
    pub owner: Signer<'info>,

    /// CHECK: se valida id ejecutable del master RWA.
    #[account(
        constraint = merso_master_program.key() == MERSO_MASTER_RWA_PROGRAM_ID @ PoolError::InvalidMasterState,
        constraint = merso_master_program.executable @ PoolError::InvalidMasterState
    )]
    pub merso_master_program: UncheckedAccount<'info>,
    /// CHECK: PDA del master RWA validada por seeds.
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

    pub token_mint: Account<'info, Mint>,

    #[account(mut)]
    pub pool_token_account: Account<'info, TokenAccount>,

    #[account(mut)]
    pub owner_token_account: Account<'info, TokenAccount>,

    #[account(
        seeds = [POOL_STATE_SEED],
        bump = pool_state.bump
    )]
    pub pool_state_signer: Account<'info, PoolState>,

    pub token_program: Program<'info, Token>,
}

pub fn handler(ctx: Context<WithdrawToken>, token_mint: Pubkey, amount: u64) -> Result<()> {
    assert_master_roles_linked(&ctx.accounts.master_state, &ctx.accounts.roles_state)?;
    require_protocol_owner(ctx.accounts.owner.key(), &ctx.accounts.roles_state)?;

    require!(amount > 0, PoolError::ZeroAmount);
    require!(
        ctx.accounts.pool_state_signer.key() == ctx.accounts.pool_state.key(),
        PoolError::TransferFailed
    );
    require!(
        ctx.accounts.token_mint.key() == token_mint,
        PoolError::TransferFailed
    );
    require!(
        ctx.accounts.pool_token_account.owner == ctx.accounts.pool_state.key(),
        PoolError::TransferFailed
    );
    require!(
        ctx.accounts.pool_token_account.mint == token_mint,
        PoolError::TransferFailed
    );
    require!(
        ctx.accounts.owner_token_account.mint == token_mint,
        PoolError::TransferFailed
    );
    require!(
        ctx.accounts.owner_token_account.owner == ctx.accounts.owner.key(),
        PoolError::TransferFailed
    );
    require!(
        ctx.accounts.pool_token_account.amount >= amount,
        PoolError::TransferFailed
    );
    require_pool_token_account_is_canonical_vault(
        &ctx.accounts.pool_state.key(),
        &token_mint,
        &ctx.accounts.pool_token_account.key(),
    )?;

    let seeds = &[POOL_STATE_SEED, &[ctx.accounts.pool_state.bump]];
    let signer = &[&seeds[..]];

    let cpi = CpiContext::new_with_signer(
        ctx.accounts.token_program.to_account_info(),
        Transfer {
            from: ctx.accounts.pool_token_account.to_account_info(),
            to: ctx.accounts.owner_token_account.to_account_info(),
            authority: ctx.accounts.pool_state_signer.to_account_info(),
        },
        signer,
    );
    token::transfer(cpi, amount)?;

    emit!(TokenWithdrawn {
        token: token_mint,
        amount,
        user: ctx.accounts.owner.key(),
    });
    Ok(())
}

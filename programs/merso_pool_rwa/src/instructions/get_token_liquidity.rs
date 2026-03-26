use anchor_lang::prelude::*;
use anchor_spl::token::{Mint, TokenAccount};

use crate::constants::POOL_STATE_SEED;
use crate::error::PoolError;
use crate::events::TokenLiquiditySnapshot;
use crate::helpers::require_pool_token_account_is_canonical_vault;
use crate::state::PoolState;

/// Paridad con `getTokenLiquidity` (lectura de `IERC20.balanceOf(address(this))`).
#[derive(Accounts)]
pub struct GetTokenLiquidity<'info> {
    pub reader: Signer<'info>,

    #[account(
        seeds = [POOL_STATE_SEED],
        bump = pool_state.bump
    )]
    pub pool_state: Account<'info, PoolState>,

    pub token_mint: Account<'info, Mint>,

    #[account(
        constraint = pool_token_account.owner == pool_state.key() @ PoolError::TransferFailed,
        constraint = pool_token_account.mint == token_mint.key() @ PoolError::TransferFailed
    )]
    pub pool_token_account: Account<'info, TokenAccount>,
}

pub fn handler(ctx: Context<GetTokenLiquidity>) -> Result<()> {
    let token_mint = ctx.accounts.token_mint.key();
    require_pool_token_account_is_canonical_vault(
        &ctx.accounts.pool_state.key(),
        &token_mint,
        &ctx.accounts.pool_token_account.key(),
    )?;

    let liquidity = ctx.accounts.pool_token_account.amount;
    emit!(TokenLiquiditySnapshot {
        token: ctx.accounts.token_mint.key(),
        liquidity,
    });
    Ok(())
}

use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

use crate::constants::POOL_STATE_SEED;
use crate::error::PoolError;
use crate::helpers::require_pool_token_account_is_canonical_vault;
use crate::state::PoolState;

/// En Solidity cualquiera puede enviar ERC20 al contrato; aquí el usuario transfiere al vault del pool.
#[derive(Accounts)]
#[instruction(token_mint: Pubkey, amount: u64)]
pub struct TransferTokensToPool<'info> {
    #[account(mut)]
    pub sender: Signer<'info>,

    #[account(
        seeds = [POOL_STATE_SEED],
        bump = pool_state.bump
    )]
    pub pool_state: Account<'info, PoolState>,

    pub token_mint: Account<'info, Mint>,

    #[account(mut)]
    pub sender_token_account: Account<'info, TokenAccount>,

    #[account(
        init_if_needed,
        payer = sender,
        associated_token::mint = token_mint,
        associated_token::authority = pool_state,
    )]
    pub pool_token_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
    pub associated_token_program: Program<'info, AssociatedToken>,
}

pub fn handler(ctx: Context<TransferTokensToPool>, token_mint: Pubkey, amount: u64) -> Result<()> {
    require!(amount > 0, PoolError::ZeroAmount);
    require!(
        ctx.accounts.token_mint.key() == token_mint,
        PoolError::TransferFailed
    );
    require!(
        ctx.accounts.sender_token_account.owner == ctx.accounts.sender.key(),
        PoolError::TransferFailed
    );
    require!(
        ctx.accounts.sender_token_account.mint == token_mint,
        PoolError::TransferFailed
    );
    require!(
        ctx.accounts.pool_token_account.mint == token_mint,
        PoolError::TransferFailed
    );
    require!(
        ctx.accounts.pool_token_account.owner == ctx.accounts.pool_state.key(),
        PoolError::TransferFailed
    );
    require_pool_token_account_is_canonical_vault(
        &ctx.accounts.pool_state.key(),
        &token_mint,
        &ctx.accounts.pool_token_account.key(),
    )?;

    let cpi = CpiContext::new(
        ctx.accounts.token_program.to_account_info(),
        Transfer {
            from: ctx.accounts.sender_token_account.to_account_info(),
            to: ctx.accounts.pool_token_account.to_account_info(),
            authority: ctx.accounts.sender.to_account_info(),
        },
    );
    token::transfer(cpi, amount)?;
    Ok(())
}

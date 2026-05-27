use anchor_lang::prelude::*;
use anchor_spl::token_interface::{self, Mint, TokenAccount, TokenInterface, TransferChecked};
use merso_common::constants::{MASTER_SEED, MERSO_MASTER_RWA_PROGRAM_ID, ROLES_STATE_SEED};

use crate::constants::{ALLOWED_BUYER_SEED, POOL_STATE_SEED};
use crate::error::PoolError;
use crate::events::TokenWithdrawn;
use crate::helpers::{
    assert_master_active, assert_master_roles_linked, require_allowed_spl_token_program,
    require_mint_and_token_accounts_program, require_pool_token_account_is_canonical_vault,
};
use crate::state::{AllowedBuyer, PoolState};

/// `withdrawTokenToBuyItem` — `onlyAllowedBuyer` + `onlyNotStopped`.
#[derive(Accounts)]
#[instruction(token_mint: Pubkey, amount: u64)]
pub struct WithdrawTokenToBuyItem<'info> {
    pub buyer: Signer<'info>,

    /// CHECK: se valida id ejecutable del master RWA.
    #[account(
        constraint = merso_master_program.key() == MERSO_MASTER_RWA_PROGRAM_ID @ PoolError::InvalidMasterState,
        constraint = merso_master_program.executable @ PoolError::InvalidMasterState
    )]
    pub merso_master_program: UncheckedAccount<'info>,
    /// CHECK: PDA del master RWA validada por seeds + `assert_master_active`.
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
        seeds = [ALLOWED_BUYER_SEED, pool_state.key().as_ref(), buyer.key().as_ref()],
        bump = allowed_buyer.bump,
        constraint = allowed_buyer.pool_state == pool_state.key() @ PoolError::TransferFailed,
        constraint = allowed_buyer.buyer == buyer.key() @ PoolError::TransferFailed,
        constraint = allowed_buyer.is_allowed @ PoolError::NotAllowedBuyer
    )]
    pub allowed_buyer: Account<'info, AllowedBuyer>,

    pub token_mint: InterfaceAccount<'info, Mint>,

    pub token_program: Interface<'info, TokenInterface>,

    #[account(mut)]
    pub pool_token_account: InterfaceAccount<'info, TokenAccount>,

    #[account(mut)]
    pub buyer_token_account: InterfaceAccount<'info, TokenAccount>,

    #[account(
        seeds = [POOL_STATE_SEED],
        bump = pool_state.bump
    )]
    pub pool_state_signer: Account<'info, PoolState>,
}

pub fn handler(ctx: Context<WithdrawTokenToBuyItem>, token_mint: Pubkey, amount: u64) -> Result<()> {
    assert_master_active(&ctx.accounts.master_state.to_account_info())?;
    assert_master_roles_linked(&ctx.accounts.master_state, &ctx.accounts.roles_state)?;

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
        ctx.accounts.buyer_token_account.mint == token_mint,
        PoolError::TransferFailed
    );
    require!(
        ctx.accounts.buyer_token_account.owner == ctx.accounts.buyer.key(),
        PoolError::TransferFailed
    );
    require!(
        ctx.accounts.pool_token_account.amount >= amount,
        PoolError::TransferFailed
    );

    let tp = ctx.accounts.token_program.key();
    require_allowed_spl_token_program(&tp)?;
    require_mint_and_token_accounts_program(
        &ctx.accounts.token_mint.to_account_info(),
        &tp,
        &[
            &ctx.accounts.pool_token_account.to_account_info(),
            &ctx.accounts.buyer_token_account.to_account_info(),
        ],
    )?;
    require_pool_token_account_is_canonical_vault(
        &ctx.accounts.pool_state.key(),
        &token_mint,
        &ctx.accounts.pool_token_account.key(),
        &tp,
    )?;

    let seeds = &[POOL_STATE_SEED, &[ctx.accounts.pool_state.bump]];
    let signer = &[&seeds[..]];

    let cpi = CpiContext::new_with_signer(
        ctx.accounts.token_program.to_account_info(),
        TransferChecked {
            from: ctx.accounts.pool_token_account.to_account_info(),
            mint: ctx.accounts.token_mint.to_account_info(),
            to: ctx.accounts.buyer_token_account.to_account_info(),
            authority: ctx.accounts.pool_state_signer.to_account_info(),
        },
        signer,
    );
    token_interface::transfer_checked(cpi, amount, ctx.accounts.token_mint.decimals)?;

    emit!(TokenWithdrawn {
        token: token_mint,
        amount,
        user: ctx.accounts.buyer.key(),
    });
    Ok(())
}

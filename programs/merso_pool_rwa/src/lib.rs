//! `merso_pool_rwa` — implementación Solana de [`MersoTokenPoolRWA`](../../contracts/TokenPool.sol).
//!
//! - Pausa global: `merso_master_rwa` activo (`onlyNotStopped` → `assert_master_active`) solo en retiros de comprador.
//! - `withdrawToken`: solo **owner** del master; **no** comprueba master activo (igual que Solidity).
//! - `addAllowedBuyer` / `removeAllowedBuyer`: solo **admin** del master (`isAdmin`).
//! - Liquidez: saldo del vault SPL del PDA `pool_state` (equivalente a `balanceOf(address(this))`).

pub mod constants;
pub mod error;
pub mod events;
pub mod helpers;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;
pub use instructions::*;

declare_id!("GBgDVV6XKxnnr7XWmN43bTpEEbEjjCjaeroBDG1EAUyv");
merso_common::merso_security_txt!("Merso Pool RWA");

#[program]
pub mod merso_pool_rwa {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        instructions::initialize::handler(ctx)
    }

    pub fn transfer_tokens_to_pool(
        ctx: Context<TransferTokensToPool>,
        token_mint: Pubkey,
        amount: u64,
    ) -> Result<()> {
        instructions::transfer_tokens_to_pool::handler(ctx, token_mint, amount)
    }

    pub fn add_allowed_buyer(ctx: Context<AddAllowedBuyer>, buyer: Pubkey) -> Result<()> {
        instructions::add_allowed_buyer::handler(ctx, buyer)
    }

    pub fn remove_allowed_buyer(ctx: Context<RemoveAllowedBuyer>, buyer: Pubkey) -> Result<()> {
        instructions::remove_allowed_buyer::handler(ctx, buyer)
    }

    pub fn withdraw_token_to_buy_item(
        ctx: Context<WithdrawTokenToBuyItem>,
        token_mint: Pubkey,
        amount: u64,
    ) -> Result<()> {
        instructions::withdraw_token_to_buy_item::handler(ctx, token_mint, amount)
    }

    pub fn withdraw_token(ctx: Context<WithdrawToken>, token_mint: Pubkey, amount: u64) -> Result<()> {
        instructions::withdraw_token::handler(ctx, token_mint, amount)
    }

    pub fn get_token_liquidity(ctx: Context<GetTokenLiquidity>) -> Result<()> {
        instructions::get_token_liquidity::handler(ctx)
    }
}

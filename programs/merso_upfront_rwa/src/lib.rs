//! **merso_upfront_rwa** — pago al contado con comisión Merso (paridad `MersoUpfrontRWA.sol`):
//! alta de cliente y fee, `buy_item_from` tras `verify_authorization` + `used_digest`,
//! reparto SPL usuario → tesorería Merso + cartera de payout del comercio.
//!
//! Validaciones alineadas con **`docs/GUIA_ECOSISTEMA_SOLANA_DESARROLLO_PROGRAMAS.md`** (§14 mint/ATA,
//! §16.1 cuentas y programa de token, §16.2 aritmética y orden) y con el patrón de `merso_pool_rwa` /
//! `merso_bnpl_rwa`.

pub mod constants;
pub mod error;
pub mod events;
pub mod helpers;
#[allow(ambiguous_glob_reexports)]
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use instructions::*;

declare_id!("FVad2nFv7uuurZ9scbapFxqweaRELgXrDXMDNWQrcRVm");

merso_common::merso_security_txt!("Merso Upfront RWA");

#[program]
pub mod merso_upfront_rwa {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>, merso_treasury: Pubkey) -> Result<()> {
        instructions::initialize::handler(ctx, merso_treasury)
    }

    pub fn add_new_customer(
        ctx: Context<AddNewCustomer>,
        customer_wallet: Pubkey,
        fee_bps_1000: u16,
    ) -> Result<()> {
        instructions::add_new_customer::handler(ctx, customer_wallet, fee_bps_1000)
    }

    pub fn modify_customer_payout_wallet(
        ctx: Context<ModifyCustomerPayoutWallet>,
        customer_wallet: Pubkey,
        new_payout_wallet: Pubkey,
    ) -> Result<()> {
        instructions::modify_customer_payout_wallet::handler(ctx, customer_wallet, new_payout_wallet)
    }

    pub fn modify_customer_fee(
        ctx: Context<ModifyCustomerFee>,
        customer_wallet: Pubkey,
        fee_bps_1000: u16,
    ) -> Result<()> {
        instructions::modify_customer_fee::handler(ctx, customer_wallet, fee_bps_1000)
    }

    pub fn set_pause(ctx: Context<SetPause>, stopped: bool) -> Result<()> {
        instructions::set_pause::handler(ctx, stopped)
    }

    /// Misma tx debe incluir `verify_authorization` y esta instrucción (anti-replay vía `used_digest`).
    pub fn buy_item_from(
        ctx: Context<BuyItemFrom>,
        customer_wallet: Pubkey,
        item_id: u64,
        item_price: u64,
        user_address: Pubkey,
        item_token: Pubkey,
        nonce: u64,
    ) -> Result<()> {
        instructions::buy_item_from::handler(
            ctx,
            customer_wallet,
            item_id,
            item_price,
            user_address,
            item_token,
            nonce,
        )
    }

    // --- Lecturas tipo `view` (eventos + `msg!`, como `merso_limits_rwa` / `get_token_liquidity` en pool) ---

    pub fn get_customer_payout_wallet(
        ctx: Context<GetCustomerPayoutWallet>,
        customer_wallet: Pubkey,
    ) -> Result<()> {
        instructions::get_customer_payout_wallet::handler(ctx, customer_wallet)
    }

    pub fn get_customer_fee(
        ctx: Context<GetCustomerFee>,
        customer_wallet: Pubkey,
    ) -> Result<()> {
        instructions::get_customer_fee::handler(ctx, customer_wallet)
    }

    pub fn get_authorization_program(ctx: Context<GetAuthorizationProgram>) -> Result<()> {
        instructions::get_authorization_program::handler(ctx)
    }

    pub fn get_merso_treasury(ctx: Context<GetMersoTreasury>) -> Result<()> {
        instructions::get_merso_treasury::handler(ctx)
    }
}

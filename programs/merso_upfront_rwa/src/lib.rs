//! **merso_upfront_rwa** — pago al contado con comisión Merso (paridad `MersoUpfrontRWA.sol`):
//! alta de cliente y fee, `buy_item_from` tras `verify_authorization` + `used_digest`,
//! reparto SPL usuario → tesorería Merso + cartera de payout del comercio.
//!
//! ### Equivalencia modificadores / errores Solidity → Solana
//!
//! | Solidity | Solana (este programa) |
//! |----------|-------------------------|
//! | `onlyAdmin` | `require_owner_or_admin_master` (owner ∪ admins del `RolesState`, como BNPL; en EVM `isAdmin` es solo rol ADMIN) |
//! | `onlyNonZeroAddress` | `require_nonzero_pubkey` / constraints en cuentas |
//! | `onlyNotStopped` | `require_master_and_roles` (master activo) + `!upfront_state.is_stopped` en cuenta |
//! | `stop` / `start` sin `onlyNotStopped` | `set_pause` usa `require_master_program_and_roles_linked` (sin exigir master activo) |
//! | `nonReentrant` | No equivalente directo; runtime Solana limita reentrada en una invocación |
//! | `CustomerAlreadyAdded` | `init` en PDA cliente (fallo si ya existe) |
//!
//! Validaciones SPL: **`docs/GUIA_ECOSISTEMA_SOLANA_DESARROLLO_PROGRAMAS.md`** (§14, §16) y patrón
//! `merso_pool_rwa` / `merso_bnpl_rwa`.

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

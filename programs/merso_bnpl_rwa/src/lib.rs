//! **merso_bnpl_rwa** — BNPL para RWA sin NFT (guía §2.8): préstamo por ítem, autorización
//! `used_digest`, cuotas SPL hacia el comercio y CPI a `merso_limits_rwa`.

pub mod constants;
pub mod error;
pub mod events;
pub mod helpers;
#[allow(ambiguous_glob_reexports)]
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;
pub use instructions::*;

declare_id!("2HuQzZfPGK2fqkTyiMcVk9oxHXr1PCYBQnRBnq6nJqAh");
merso_common::merso_security_txt!("Merso BNPL RWA");

#[program]
pub mod merso_bnpl_rwa {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        instructions::initialize::handler(ctx)
    }

    pub fn add_customer_allowed_mint(
        ctx: Context<AddCustomerAllowedMint>,
        customer_wallet: Pubkey,
        mint: Pubkey,
    ) -> Result<()> {
        instructions::add_customer_allowed_mint::handler(ctx, customer_wallet, mint)
    }

    pub fn remove_customer_allowed_mint(
        ctx: Context<RemoveCustomerAllowedMint>,
        customer_wallet: Pubkey,
        mint: Pubkey,
    ) -> Result<()> {
        instructions::remove_customer_allowed_mint::handler(ctx, customer_wallet, mint)
    }

    pub fn set_customer_fee(
        ctx: Context<SetCustomerFee>,
        customer_wallet: Pubkey,
        fee_bps_1000: u16,
    ) -> Result<()> {
        instructions::set_customer_fee::handler(ctx, customer_wallet, fee_bps_1000)
    }

    /// Orquesta en una sola instrucción: CPI `add_customer_to_bnpl` + `set_customer_and_user_loans_limit`
    /// (firmando como PDA `bnpl_state`) y crea `CustomerConfig` + primer `CustomerAllowedMint`.
    pub fn add_new_customer(
        ctx: Context<AddNewCustomer>,
        customer_wallet: Pubkey,
        first_item_mint: Pubkey,
        fee_bps_1000: u16,
        customer_daily_limit: u64,
        maximum_user_limit: u64,
    ) -> Result<()> {
        instructions::add_new_customer::handler(
            ctx,
            customer_wallet,
            first_item_mint,
            fee_bps_1000,
            customer_daily_limit,
            maximum_user_limit,
        )
    }

    pub fn set_pause(ctx: Context<SetPause>, stopped: bool) -> Result<()> {
        instructions::set_pause::handler(ctx, stopped)
    }

    pub fn open_bnpl_purchase(
        ctx: Context<OpenBnplPurchase>,
        customer_wallet: Pubkey,
        item_id: u64,
        item_token: Pubkey,
        item_price: u64,
        user_address: Pubkey,
        nonce: u64,
    ) -> Result<()> {
        instructions::open_bnpl_purchase::handler(
            ctx,
            customer_wallet,
            item_id,
            item_token,
            item_price,
            user_address,
            nonce,
        )
    }

    /// Paso 1 pool: 50% al vault + retiro 85% del precio al ATA de `bnpl_state` (`withdraw_token_to_buy_item`).
    pub fn deposit_and_withdraw_pool_for_bnpl(
        ctx: Context<DepositAndWithdrawPoolForBnpl>,
        customer_wallet: Pubkey,
        item_id: u64,
    ) -> Result<()> {
        instructions::deposit_and_withdraw_pool_for_bnpl::handler(ctx, customer_wallet, item_id)
    }

    /// Paso 2 pool: transfiere ese 85% del ATA BNPL al comercio. Misma tx que el paso 1 recomendado.
    pub fn forward_bnpl_pool_payout_to_merchant(
        ctx: Context<ForwardBnplPoolPayoutToMerchant>,
        customer_wallet: Pubkey,
        item_id: u64,
    ) -> Result<()> {
        instructions::forward_bnpl_pool_payout_to_merchant::handler(ctx, customer_wallet, item_id)
    }

    pub fn pay_rwa_portion(
        ctx: Context<PayRwaPortion>,
        customer_wallet: Pubkey,
        item_id: u64,
        item_token: Pubkey,
    ) -> Result<()> {
        instructions::pay_rwa_portion::handler(ctx, customer_wallet, item_id, item_token)
    }

    /// Cuota BNPL con **executor** + `transfer_checked` vía delegación al PDA BNPL (sin firma del usuario).
    pub fn pay_rwa_portion_automatic(
        ctx: Context<PayRwaPortionAutomatic>,
        customer_wallet: Pubkey,
        borrower: Pubkey,
        item_id: u64,
        item_token: Pubkey,
    ) -> Result<()> {
        instructions::pay_rwa_portion_automatic::handler(
            ctx,
            customer_wallet,
            borrower,
            item_id,
            item_token,
        )
    }

    /// Registra impago manual (executor), con liquidación automática al llegar al umbral.
    pub fn add_unpayment_rwa(
        ctx: Context<AddUnpaymentRwa>,
        customer_wallet: Pubkey,
        borrower: Pubkey,
        item_id: u64,
    ) -> Result<()> {
        instructions::add_unpayment_rwa::handler(ctx, customer_wallet, borrower, item_id)
    }
}

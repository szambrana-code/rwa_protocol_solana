use anchor_lang::prelude::*;

use crate::constants::UPFRONT_CUSTOMER_SEED;
use crate::error::UpfrontError;
use crate::events::CustomerPayoutWalletRead;
use crate::helpers::require_nonzero_pubkey;
use crate::state::UpfrontCustomer;

/// Paridad `getCustomerWallet(address)` — lectura vía evento (misma dinámica que `merso_limits_rwa` getters).
#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey)]
pub struct GetCustomerPayoutWallet<'info> {
    #[account(
        seeds = [UPFRONT_CUSTOMER_SEED, customer_wallet.as_ref()],
        bump = customer.bump,
        constraint = customer.customer_key == customer_wallet @ UpfrontError::InvalidCustomer
    )]
    pub customer: Account<'info, UpfrontCustomer>,
}

pub fn handler(ctx: Context<GetCustomerPayoutWallet>, customer_wallet: Pubkey) -> Result<()> {
    require_nonzero_pubkey(&customer_wallet)?;
    let payout_wallet = ctx.accounts.customer.payout_wallet;
    msg!(
        "getCustomerWallet[{}] = {}",
        customer_wallet,
        payout_wallet
    );
    emit!(CustomerPayoutWalletRead {
        customer_wallet,
        payout_wallet,
    });
    Ok(())
}

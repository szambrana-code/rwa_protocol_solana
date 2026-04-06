use anchor_lang::prelude::*;

use crate::constants::UPFRONT_CUSTOMER_SEED;
use crate::error::UpfrontError;
use crate::events::CustomerFeeRead;
use crate::helpers::require_nonzero_pubkey;
use crate::state::UpfrontCustomer;

/// Paridad `getCustomerFee(address)`.
#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey)]
pub struct GetCustomerFee<'info> {
    #[account(
        seeds = [UPFRONT_CUSTOMER_SEED, customer_wallet.as_ref()],
        bump = customer.bump,
        constraint = customer.customer_key == customer_wallet @ UpfrontError::InvalidCustomer
    )]
    pub customer: Account<'info, UpfrontCustomer>,
}

pub fn handler(ctx: Context<GetCustomerFee>, customer_wallet: Pubkey) -> Result<()> {
    require_nonzero_pubkey(&customer_wallet)?;
    let fee_bps_1000 = ctx.accounts.customer.fee_bps_1000;
    msg!(
        "getCustomerFee[{}] = {}",
        customer_wallet,
        fee_bps_1000
    );
    emit!(CustomerFeeRead {
        customer_wallet,
        fee_bps_1000,
    });
    Ok(())
}

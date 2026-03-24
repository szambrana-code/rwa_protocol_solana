use anchor_lang::prelude::*;

use crate::constants::CUSTOMER_CONFIG_SEED;
use crate::error::LimitsError;
use crate::events::CurrentCustomerLoansRead;
use crate::state::CustomerConfig;

#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey)]
pub struct GetCurrentCustomerLoans<'info> {
    #[account(
        seeds = [CUSTOMER_CONFIG_SEED, customer_wallet.as_ref()],
        bump = customer_config.bump,
        constraint = customer_config.customer_wallet == customer_wallet @ LimitsError::InvalidCustomer
    )]
    pub customer_config: Account<'info, CustomerConfig>,
}

pub fn handler(ctx: Context<GetCurrentCustomerLoans>, customer_wallet: Pubkey) -> Result<()> {
    let value = ctx.accounts.customer_config.current_customer_loans;
    msg!("currentCustomerLoans[{}] = {}", customer_wallet, value);
    emit!(CurrentCustomerLoansRead {
        customer_wallet,
        value
    });
    Ok(())
}

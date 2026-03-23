use anchor_lang::prelude::*;

use crate::constants::CUSTOMER_CONFIG_SEED;
use crate::events::CustomerDailyLoansLimitRead;
use crate::state::CustomerConfig;

#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey)]
pub struct GetCustomerDailyLoansLimit<'info> {
    #[account(
        seeds = [CUSTOMER_CONFIG_SEED, customer_wallet.as_ref()],
        bump = customer_config.bump
    )]
    pub customer_config: Account<'info, CustomerConfig>,
}

pub fn handler(ctx: Context<GetCustomerDailyLoansLimit>, customer_wallet: Pubkey) -> Result<()> {
    let value = ctx.accounts.customer_config.customer_max_daily_loans;
    msg!("customerMaxDailyLoans[{}] = {}", customer_wallet, value);
    emit!(CustomerDailyLoansLimitRead {
        customer_wallet,
        value
    });
    Ok(())
}

use anchor_lang::prelude::*;

use crate::constants::USER_CUSTOMER_CONFIG_SEED;
use crate::error::LimitsError;
use crate::events::UserLoansLimitRead;
use crate::state::UserCustomerConfig;

#[derive(Accounts)]
#[instruction(user: Pubkey, customer_wallet: Pubkey)]
pub struct GetUserLoansLimitForCustomer<'info> {
    #[account(
        seeds = [USER_CUSTOMER_CONFIG_SEED, customer_wallet.as_ref(), user.as_ref()],
        bump = user_customer_config.bump,
        constraint = user_customer_config.customer_wallet == customer_wallet @ LimitsError::InvalidUserConfig,
        constraint = user_customer_config.user == user @ LimitsError::InvalidUserConfig
    )]
    pub user_customer_config: Account<'info, UserCustomerConfig>,
}

pub fn handler(
    ctx: Context<GetUserLoansLimitForCustomer>,
    user: Pubkey,
    customer_wallet: Pubkey,
) -> Result<()> {
    let value = ctx.accounts.user_customer_config.specific_user_loans;
    msg!(
        "specificUserLoans[{}][{}] = {}",
        customer_wallet,
        user,
        value
    );
    emit!(UserLoansLimitRead {
        customer_wallet,
        user,
        value
    });
    Ok(())
}

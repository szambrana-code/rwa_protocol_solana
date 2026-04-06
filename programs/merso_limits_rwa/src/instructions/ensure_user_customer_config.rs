use anchor_lang::prelude::*;

use crate::constants::USER_CUSTOMER_CONFIG_SEED;
use crate::constraints;
use crate::error::LimitsError;
use crate::state::UserCustomerConfig;

/// Crea la PDA `user_customer_config` si no existe (rent pagado por `fee_payer`).
/// Debe ser **instrucción de nivel superior** (no CPI desde BNPL): así `fee_payer` firma la tx
/// y no aparece `AccountNotSigner` / signer privilege en CPI anidado.
#[derive(Accounts)]
#[instruction(customer_wallet: Pubkey, user_wallet: Pubkey)]
pub struct EnsureUserCustomerConfig<'info> {
    #[account(mut)]
    pub fee_payer: Signer<'info>,
    #[account(
        mut,
        constraint = user_signer.key() == user_wallet @ LimitsError::Unauthorized
    )]
    pub user_signer: Signer<'info>,
    #[account(
        init_if_needed,
        payer = fee_payer,
        space = 8 + UserCustomerConfig::LEN,
        seeds = [
            USER_CUSTOMER_CONFIG_SEED,
            customer_wallet.as_ref(),
            user_wallet.as_ref()
        ],
        bump
    )]
    pub user_customer_config: Account<'info, UserCustomerConfig>,
    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<EnsureUserCustomerConfig>,
    customer_wallet: Pubkey,
    user_wallet: Pubkey,
) -> Result<()> {
    constraints::require_non_default_pubkey(&customer_wallet)?;
    constraints::require_non_default_pubkey(&user_wallet)?;

    let cfg = &mut ctx.accounts.user_customer_config;
    if cfg.customer_wallet == Pubkey::default() {
        cfg.customer_wallet = customer_wallet;
        cfg.user = user_wallet;
        cfg.specific_user_loans = 0;
        cfg.current_user_loans = 0;
        cfg.bump = ctx.bumps.user_customer_config;
    }
    require!(
        cfg.customer_wallet == customer_wallet && cfg.user == user_wallet,
        LimitsError::InvalidUserConfig
    );
    Ok(())
}

use anchor_lang::prelude::*;

use crate::constants::UPFRONT_STATE_SEED;
use crate::events::MersoTreasuryRead;
use crate::state::UpfrontState;

/// Paridad `getMersoWallet()` — `UpfrontState.merso_treasury`.
#[derive(Accounts)]
pub struct GetMersoTreasury<'info> {
    #[account(
        seeds = [UPFRONT_STATE_SEED],
        bump = upfront_state.bump,
    )]
    pub upfront_state: Account<'info, UpfrontState>,
}

pub fn handler(ctx: Context<GetMersoTreasury>) -> Result<()> {
    let merso_treasury = ctx.accounts.upfront_state.merso_treasury;
    msg!("getMersoWallet = {}", merso_treasury);
    emit!(MersoTreasuryRead { merso_treasury });
    Ok(())
}

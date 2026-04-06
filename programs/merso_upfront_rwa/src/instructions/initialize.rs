use anchor_lang::prelude::*;

use crate::constants::UPFRONT_STATE_SEED;
use crate::error::UpfrontError;
use crate::events::UpfrontInitialized;
use crate::state::UpfrontState;

/// Paridad constructor Solidity: fija tesorería Merso (`merso_treasury`); master y autorización son IDs
/// de programa en `merso_common` / despliegue (no mutables en cadena como `immutable` en EVM).
#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + UpfrontState::LEN,
        seeds = [UPFRONT_STATE_SEED],
        bump
    )]
    pub upfront_state: Account<'info, UpfrontState>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<Initialize>, merso_treasury: Pubkey) -> Result<()> {
    require!(
        ctx.accounts.authority.key() != Pubkey::default(),
        UpfrontError::Unauthorized
    );
    require!(
        merso_treasury != Pubkey::default(),
        UpfrontError::InvalidWallet
    );
    let st = &mut ctx.accounts.upfront_state;
    st.authority = ctx.accounts.authority.key();
    st.merso_treasury = merso_treasury;
    st.is_stopped = false;
    st.bump = ctx.bumps.upfront_state;

    emit!(UpfrontInitialized {
        authority: st.authority,
        merso_treasury: st.merso_treasury,
    });
    Ok(())
}

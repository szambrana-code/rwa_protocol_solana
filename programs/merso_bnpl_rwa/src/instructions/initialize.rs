use anchor_lang::prelude::*;

use merso_common::constants::{MERSO_LIMITS_RWA_PROGRAM_ID, MERSO_POOL_RWA_PROGRAM_ID};

use crate::constants::BNPL_STATE_SEED;
use crate::error::BnplError;
use crate::events::BnplInitialized;
use crate::state::BnplState;

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub authority: Signer<'info>,
    #[account(
        init,
        payer = authority,
        space = 8 + BnplState::LEN,
        seeds = [BNPL_STATE_SEED],
        bump
    )]
    pub bnpl_state: Account<'info, BnplState>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<Initialize>) -> Result<()> {
    require!(
        ctx.accounts.authority.key() != Pubkey::default(),
        BnplError::Unauthorized
    );
    let st = &mut ctx.accounts.bnpl_state;
    st.authority = ctx.accounts.authority.key();
    st.limits_program = MERSO_LIMITS_RWA_PROGRAM_ID;
    st.pool_program = MERSO_POOL_RWA_PROGRAM_ID;
    st.is_stopped = false;
    st.bump = ctx.bumps.bnpl_state;

    emit!(BnplInitialized {
        authority: st.authority,
        limits_program: st.limits_program,
        pool_program: st.pool_program,
    });
    Ok(())
}

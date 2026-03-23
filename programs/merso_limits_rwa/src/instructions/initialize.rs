use anchor_lang::prelude::*;

use crate::constants::LIMITS_AUTHORITY_SEED;
use crate::state::LimitsAuthority;

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(mut)]
    pub signer: Signer<'info>,
    #[account(
        init,
        payer = signer,
        space = 8 + LimitsAuthority::LEN,
        seeds = [LIMITS_AUTHORITY_SEED],
        bump
    )]
    pub limits_authority: Account<'info, LimitsAuthority>,
    pub system_program: Program<'info, System>,
}

pub fn handler(ctx: Context<Initialize>) -> Result<()> {
    let limits_authority = &mut ctx.accounts.limits_authority;
    limits_authority.authority = ctx.accounts.signer.key();
    limits_authority.bump = ctx.bumps.limits_authority;
    Ok(())
}

//! Instrucción de solo lectura para CPI: falla si el protocolo no está activo.
//! Equivalente a require(getMasterStatus()) en Solidity.

use anchor_lang::prelude::*;

use crate::constants::MASTER_SEED;
use crate::helpers::get_master_status;
use crate::state::MasterState;
use merso_common::errors::MersoError;

#[derive(Accounts)]
pub struct AssertMasterActive<'info> {
    #[account(
        seeds = [MASTER_SEED],
        bump = master_state.bump
    )]
    pub master_state: Account<'info, MasterState>,
}

pub fn handler(ctx: Context<AssertMasterActive>) -> Result<()> {
    let active = get_master_status(&ctx.accounts.master_state);
    require!(active, MersoError::ProtocolPaused);
    Ok(())
}

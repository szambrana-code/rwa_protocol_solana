use anchor_lang::prelude::*;

use merso_common::constants::MERSO_AUTHORIZATION_RWA_PROGRAM_ID;

use crate::events::AuthorizationProgramRead;

/// Paridad `getAuthorizationAddress()` — ID fijado en `merso_common` (como `AUTHORIZATION` inmutable en Solidity).
#[derive(Accounts)]
pub struct GetAuthorizationProgram {}

pub fn handler(_ctx: Context<GetAuthorizationProgram>) -> Result<()> {
    let authorization_program = MERSO_AUTHORIZATION_RWA_PROGRAM_ID;
    msg!("getAuthorizationAddress = {}", authorization_program);
    emit!(AuthorizationProgramRead {
        authorization_program,
    });
    Ok(())
}

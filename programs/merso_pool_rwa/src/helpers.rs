use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address_with_program_id;
use anchor_spl::token;
use anchor_spl::token_2022;

use merso_common::constants::MERSO_MASTER_RWA_PROGRAM_ID;
use merso_common::helpers::{
    assert_master_active as common_master_active, assert_master_roles_state_matches,
    try_parse_roles_state_data,
};

use crate::error::PoolError;

/// `onlyNotStopped` / `PROTOCOL_MASTER.getMasterStatus()` -> `merso_master_rwa` activo.
pub fn assert_master_active(master_state_info: &AccountInfo) -> Result<()> {
    common_master_active(master_state_info, &MERSO_MASTER_RWA_PROGRAM_ID)
        .map_err(|_| error!(PoolError::MasterNotActive))
}

/// Endurece la validacion: `master_state.roles_state` debe apuntar al `roles_state` pasado.
pub fn assert_master_roles_linked(
    master_state: &UncheckedAccount,
    roles_state: &UncheckedAccount,
) -> Result<()> {
    assert_master_roles_state_matches(&master_state.to_account_info(), &roles_state.key())
        .map_err(|_| error!(PoolError::InvalidMasterState))
}

/// `ProtocolMaster.isOwner` via `RolesState` del master RWA.
pub fn require_protocol_owner(signer: Pubkey, roles_state: &UncheckedAccount) -> Result<()> {
    let data = roles_state.try_borrow_data()?;
    let (owner, _, _) =
        try_parse_roles_state_data(&data).map_err(|_| error!(PoolError::Unauthorized))?;
    require!(signer == owner, PoolError::Unauthorized);
    Ok(())
}

/// `ProtocolMaster.isAdmin` - solo admins del array (no exige ser owner).
pub fn require_protocol_admin(signer: Pubkey, roles_state: &UncheckedAccount) -> Result<()> {
    let data = roles_state.try_borrow_data()?;
    let (_, admins, _) =
        try_parse_roles_state_data(&data).map_err(|_| error!(PoolError::Unauthorized))?;
    require!(
        admins.iter().any(|a| *a == signer),
        PoolError::Unauthorized
    );
    Ok(())
}

/// Solo `spl_token` o `spl_token_2022` como programa de token en CPI / ATA.
pub fn require_allowed_spl_token_program(program_id: &Pubkey) -> Result<()> {
    require!(
        *program_id == token::ID || *program_id == token_2022::ID,
        PoolError::InvalidTokenProgram
    );
    Ok(())
}

/// Mint y cuentas de token deben estar bajo el mismo `token_program` indicado.
pub fn require_mint_and_token_accounts_program<'info>(
    mint: &AccountInfo<'info>,
    token_program_key: &Pubkey,
    token_accounts: &[&AccountInfo<'info>],
) -> Result<()> {
    require!(mint.owner == token_program_key, PoolError::InvalidTokenProgram);
    for a in token_accounts {
        require!(a.owner == token_program_key, PoolError::InvalidTokenProgram);
    }
    Ok(())
}

/// El vault del pool debe ser el ATA canonico del PDA `pool_state` para el `mint` y el programa de token usado.
/// Evita pasar otra `TokenAccount` con `owner == pool_state` y el mismo mint (cuenta paralela no prevista).
pub fn require_pool_token_account_is_canonical_vault(
    pool_state: &Pubkey,
    token_mint: &Pubkey,
    pool_token_account: &Pubkey,
    token_program_id: &Pubkey,
) -> Result<()> {
    let expected = get_associated_token_address_with_program_id(
        pool_state,
        token_mint,
        token_program_id,
    );
    require!(
        *pool_token_account == expected,
        PoolError::InvalidPoolVault
    );
    Ok(())
}

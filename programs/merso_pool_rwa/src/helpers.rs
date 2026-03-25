use anchor_lang::prelude::*;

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

//! Funciones tipo "view" del ProtocolMaster Solidity: getMasterStatus, isOwner, isAdmin, isExecutor.
//! En Solana no hay vistas que devuelvan valor; el cliente (o otro programa con las cuentas)
//! usa estas funciones para obtener el mismo resultado a partir de MasterState y RolesState.

use anchor_lang::prelude::*;

use crate::state::{MasterState, RolesState};

/// Equivalente a `getMasterStatus()`: indica si el protocolo está activo.
#[inline]
pub fn get_master_status(master_state: &MasterState) -> bool {
    master_state.is_active
}

/// Equivalente a `isOwner(address)`: true si `address` es el owner en RolesState.
#[inline]
pub fn is_owner(roles_state: &RolesState, address: &Pubkey) -> bool {
    roles_state.owner == *address
}

/// Equivalente a `isAdmin(address)`: true si `address` está en la lista de admins.
#[inline]
pub fn is_admin(roles_state: &RolesState, address: &Pubkey) -> bool {
    roles_state.admins.contains(address)
}

/// Equivalente a `isExecutor(address)`: true si `address` está en la lista de executors.
#[inline]
pub fn is_executor(roles_state: &RolesState, address: &Pubkey) -> bool {
    roles_state.executors.contains(address)
}

//! Helpers compartidos (rent, gobernanza master, lectura pausa). Ver guía §2.3.
//!
//! Incluye serialización / digest de autorización alineado con `contracts/Authorization.sol`
//! (`AuthorizationRWA`: customer, itemId, itemToken, itemPrice, userAddress, nonce).  
//! El digest en Solana es SHA256(mensaje) + Ed25519; en Ethereum es EIP-712 + ECDSA (no intercambiables).

use anchor_lang::prelude::*;
use sha2::{Digest, Sha256};

use crate::constants::MASTER_SEED;
use crate::errors::MersoError;
use crate::role::Role;

pub fn rent_exempt_lamports(data_len: usize) -> Result<u64> {
    Ok(Rent::get()?.minimum_balance(data_len))
}

/// Renta mínima aproximada para ~2 años (mismo criterio que BNPL para cuentas de estado).
pub fn get_rent_exempt_minimum_for_2_years(space: usize) -> Result<u64> {
    let rent = Rent::get()?;
    let lamports_per_byte_year = rent.lamports_per_byte_year;
    (space as u64 + 128u64)
        .checked_mul(lamports_per_byte_year)
        .and_then(|x| x.checked_mul(2))
        .ok_or(MersoError::InvalidAuthority.into())
}

pub fn assert_authority(signer: &Pubkey, authority: &Pubkey) -> Result<()> {
    require!(signer == authority, MersoError::Unauthorized);
    Ok(())
}

pub fn assert_upgrade_authority(signer: &Pubkey, upgrade_authority: &Pubkey) -> Result<()> {
    require!(
        signer == upgrade_authority,
        MersoError::InvalidUpgradeAuthority
    );
    Ok(())
}

/// Con RolesState: solo Owner o Admin. Sin RolesState: solo `authority`.
pub fn assert_governance_strict_roles(
    signer: &Pubkey,
    authority: &Pubkey,
    owner: &Pubkey,
    admins: &[Pubkey],
    _executors: &[Pubkey],
    roles_state_is_some: bool,
) -> Result<()> {
    if roles_state_is_some {
        let is_owner = signer == owner;
        let is_admin = admins.iter().any(|a| a == signer);
        require!(is_owner || is_admin, MersoError::Unauthorized);
    } else {
        require!(signer == authority, MersoError::Unauthorized);
    }
    Ok(())
}

pub fn has_role(
    signer: &Pubkey,
    owner: &Pubkey,
    admins: &[Pubkey],
    executors: &[Pubkey],
    role: Role,
) -> bool {
    match role {
        Role::Owner => signer == owner,
        Role::Admin => admins.iter().any(|a| a == signer),
        Role::Executor => executors.iter().any(|e| e == signer),
    }
}

/// Solo comprueba que el signer tenga el rol indicado (Owner, Admin o Executor).
pub fn assert_role_only(
    signer: &Pubkey,
    owner: &Pubkey,
    admins: &[Pubkey],
    executors: &[Pubkey],
    required_role: Role,
) -> Result<()> {
    require!(
        has_role(signer, owner, admins, executors, required_role),
        MersoError::Unauthorized
    );
    Ok(())
}

/// Pool/BNPL/authorization: master PDA del programa master, protocolo activo (`is_active`).
pub fn assert_master_active(
    master_state_info: &AccountInfo,
    master_program_id: &Pubkey,
) -> Result<()> {
    require!(
        master_state_info.owner == master_program_id,
        MersoError::InvalidAuthority
    );
    let (expected_pda, _) = Pubkey::find_program_address(&[MASTER_SEED], master_program_id);
    require!(
        master_state_info.key() == expected_pda,
        MersoError::InvalidAuthority
    );
    let data = master_state_info.try_borrow_data()?;
    require!(data.len() >= 73, MersoError::InvalidAuthority);
    require!(data[72] != 0, MersoError::ProtocolPaused);
    Ok(())
}

/// Tras [`assert_master_active`], comprueba que `MasterState.roles_state == Some(expected_roles)`.
/// Layout `MasterState` (Anchor): 8 disc + authority 32 + upgrade 32 + is_active 1 + version 1 + bump 1 + Option&lt;Pubkey&gt; 33.
pub fn assert_master_roles_state_matches(
    master_state_info: &AccountInfo,
    expected_roles: &Pubkey,
) -> Result<()> {
    let data = master_state_info.try_borrow_data()?;
    // Inicio de `roles_state: Option<Pubkey>` tras discriminador 8 + campos fijos de MasterState.
    const ROLES_OPTION_OFFSET: usize = 8 + 32 + 32 + 1 + 1 + 1;
    require!(
        data.len() >= ROLES_OPTION_OFFSET + 33,
        MersoError::InvalidAuthority
    );
    require!(data[ROLES_OPTION_OFFSET] == 1, MersoError::InvalidAuthority);
    let pk = Pubkey::try_from(&data[ROLES_OPTION_OFFSET + 1..ROLES_OPTION_OFFSET + 33])
        .map_err(|_| MersoError::InvalidAuthority)?;
    require!(pk == *expected_roles, MersoError::InvalidAuthority);
    Ok(())
}

/// Parsea datos crudos de `RolesState` (Anchor: 8 disc + owner 32 + vec admins + vec executors + bump 1).
/// Usado por `merso_authorization_rwa` para comprobar executors sin depender del crate `merso_master_rwa`.
pub fn try_parse_roles_state_data(data: &[u8]) -> Result<(Pubkey, Vec<Pubkey>, Vec<Pubkey>)> {
    const DISCRIMINATOR_LEN: usize = 8;
    const OWNER_LEN: usize = 32;
    const MIN_LEN: usize = DISCRIMINATOR_LEN + OWNER_LEN + 4 + 4 + 1;
    require!(data.len() >= MIN_LEN, MersoError::InvalidAuthority);
    let offset = DISCRIMINATOR_LEN;
    let owner =
        Pubkey::try_from(&data[offset..offset + OWNER_LEN]).map_err(|_| MersoError::InvalidAuthority)?;
    let offset = offset + OWNER_LEN;
    let admins_len = u32::from_le_bytes([
        data[offset],
        data[offset + 1],
        data[offset + 2],
        data[offset + 3],
    ]) as usize;
    let offset = offset + 4;
    require!(
        data.len() >= offset + admins_len * 32 + 4 + 1,
        MersoError::InvalidAuthority
    );
    let mut admins = Vec::with_capacity(admins_len.min(32));
    for i in 0..admins_len {
        let start = offset + i * 32;
        admins.push(
            Pubkey::try_from(&data[start..start + 32]).map_err(|_| MersoError::InvalidAuthority)?,
        );
    }
    let offset = offset + admins_len * 32;
    let executors_len = u32::from_le_bytes([
        data[offset],
        data[offset + 1],
        data[offset + 2],
        data[offset + 3],
    ]) as usize;
    let offset = offset + 4;
    require!(
        data.len() >= offset + executors_len * 32 + 1,
        MersoError::InvalidAuthority
    );
    let mut executors = Vec::with_capacity(executors_len.min(64));
    for i in 0..executors_len {
        let start = offset + i * 32;
        executors.push(
            Pubkey::try_from(&data[start..start + 32]).map_err(|_| MersoError::InvalidAuthority)?,
        );
    }
    Ok((owner, admins, executors))
}

/// Tamaño del payload serializado (6 campos como en `Authorization.sol`).
pub const AUTHORIZATION_MESSAGE_LEN: usize = 32 + 8 + 32 + 8 + 32 + 8; // 120

/// Mensaje canónico de autorización RWA (6 campos, `[AUTHORIZATION_MESSAGE_LEN]` bytes), mismo orden
/// semántico que el struct EIP-712 en `AuthorizationRWA`:
/// `Authorization(address customer,uint256 itemId,address itemToken,uint256 itemPrice,address userAddress,uint256 nonce)`.
///
/// Layout (little-endian `u64` para ids/precio/nonce, típico Solana):
/// `customer` (32) · `item_id` (8) · `item_token` (32) · `item_price` (8) · `user_address` (32) · `nonce` (8).
///
/// **Nota:** esto no replica `abi.encode` ni `_hashTypedDataV4`; el backend que firma para Solana debe
/// construir exactamente estos bytes antes de SHA256 + Ed25519.
pub fn serialize_authorization_message(
    customer: &Pubkey,
    item_id: u64,
    item_token: &Pubkey,
    item_price: u64,
    user_address: &Pubkey,
    nonce: u64,
) -> Vec<u8> {
    let mut out = Vec::with_capacity(AUTHORIZATION_MESSAGE_LEN);
    out.extend_from_slice(customer.as_ref());
    out.extend_from_slice(&item_id.to_le_bytes());
    out.extend_from_slice(item_token.as_ref());
    out.extend_from_slice(&item_price.to_le_bytes());
    out.extend_from_slice(user_address.as_ref());
    out.extend_from_slice(&nonce.to_le_bytes());
    debug_assert_eq!(out.len(), AUTHORIZATION_MESSAGE_LEN);
    out
}

/// Digest SHA256 del mensaje; lo que debe firmar el executor off-chain (Ed25519) y anti-replay en cadena.
pub fn authorization_message_digest(
    customer: &Pubkey,
    item_id: u64,
    item_token: &Pubkey,
    item_price: u64,
    user_address: &Pubkey,
    nonce: u64,
) -> [u8; 32] {
    let serialized = serialize_authorization_message(
        customer,
        item_id,
        item_token,
        item_price,
        user_address,
        nonce,
    );
    let arr = Sha256::digest(&serialized);
    let mut out = [0u8; 32];
    out.copy_from_slice(arr.as_slice());
    out
}

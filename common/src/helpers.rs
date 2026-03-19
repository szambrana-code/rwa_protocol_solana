//! Helpers compartidos (rent, gobernanza master, lectura pausa). Ver guía §2.3.

use anchor_lang::prelude::*;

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

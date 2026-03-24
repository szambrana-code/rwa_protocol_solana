//! Comprobaciones de cuentas y reglas de acceso al estilo Solana/Anchor.
//! Complementan los `constraint = ...` en `#[account(...)]` con validación en runtime (PDAs del master,
//! roles, BNPL). Orden recomendado: master activo → enlace roles → rol / BNPL → lógica de negocio.

use anchor_lang::prelude::*;
use merso_common::constants::MERSO_MASTER_RWA_PROGRAM_ID;
use merso_common::helpers::{
    assert_master_active, assert_master_roles_state_matches, try_parse_roles_state_data,
};

use crate::error::LimitsError;
use crate::state::BNPLCustomerRelation;

/// Pubkey distinto del default (equivalente a comprobar dirección cero).
pub fn require_non_default_pubkey(pk: &Pubkey) -> Result<()> {
    require!(*pk != Pubkey::default(), LimitsError::ZeroAddress);
    Ok(())
}

/// Master no pausado + `master_state.roles_state` coherente con la PDA pasada.
pub fn require_master_active_and_roles_linked(
    master_state: &UncheckedAccount,
    roles_state: &UncheckedAccount,
) -> Result<()> {
    assert_master_active(&master_state.to_account_info(), &MERSO_MASTER_RWA_PROGRAM_ID)?;
    assert_master_roles_state_matches(
        &master_state.to_account_info(),
        &roles_state.key(),
    )?;
    Ok(())
}

/// Owner o admin según `RolesState` del programa master.
pub fn require_owner_or_admin(signer: Pubkey, roles_state: &UncheckedAccount) -> Result<()> {
    let data = roles_state.try_borrow_data()?;
    let (owner, admins, _) =
        try_parse_roles_state_data(&data).map_err(|_| error!(LimitsError::Unauthorized))?;
    require!(
        signer == owner || admins.iter().any(|a| *a == signer),
        LimitsError::Unauthorized
    );
    Ok(())
}

/// Instrucciones de gobernanza: master activo, roles enlazados, owner o admin.
pub fn only_owner_or_admin_on_active_master(
    signer: Pubkey,
    master_state: &UncheckedAccount,
    roles_state: &UncheckedAccount,
) -> Result<()> {
    require_master_active_and_roles_linked(master_state, roles_state)?;
    require_owner_or_admin(signer, roles_state)?;
    Ok(())
}

/// Relación BNPL–customer activa y coherente con los argumentos de la instrucción.
pub fn require_bnpl_relation_for_customer(
    relation: &Account<BNPLCustomerRelation>,
    customer_wallet: Pubkey,
    merso_bnpl: Pubkey,
) -> Result<()> {
    require!(
        relation.customer_wallet == customer_wallet
            && relation.merso_bnpl == merso_bnpl
            && relation.active,
        LimitsError::BNPLCustomerRelationNotFound
    );
    Ok(())
}

/// El firmante debe ser la clave del programa BNPL indicado.
pub fn require_signer_is_bnpl_program(signer: Pubkey, merso_bnpl: Pubkey) -> Result<()> {
    require!(signer == merso_bnpl, LimitsError::Unauthorized);
    Ok(())
}

/// Flujo BNPL que muta límites: firmante = BNPL, relación válida, master activo y roles enlazados.
pub fn only_allowed_bnpl_on_active_master(
    signer: Pubkey,
    merso_bnpl: Pubkey,
    customer_wallet: Pubkey,
    relation: &Account<BNPLCustomerRelation>,
    master_state: &UncheckedAccount,
    roles_state: &UncheckedAccount,
) -> Result<()> {
    require_non_default_pubkey(&customer_wallet)?;
    require_non_default_pubkey(&merso_bnpl)?;
    require_signer_is_bnpl_program(signer, merso_bnpl)?;
    require_bnpl_relation_for_customer(relation, customer_wallet, merso_bnpl)?;
    require_master_active_and_roles_linked(master_state, roles_state)?;
    Ok(())
}

/// `subtract_loan_from_user`: executor del master **o** BNPL autorizado para ese customer; master activo.
pub fn only_executor_or_bnpl_on_active_master(
    signer: Pubkey,
    merso_bnpl: Pubkey,
    customer_wallet: Pubkey,
    relation: &Account<BNPLCustomerRelation>,
    master_state: &UncheckedAccount,
    roles_state: &UncheckedAccount,
) -> Result<()> {
    require_master_active_and_roles_linked(master_state, roles_state)?;
    let data = roles_state.try_borrow_data()?;
    let (_, _, executors) =
        try_parse_roles_state_data(&data).map_err(|_| error!(LimitsError::Unauthorized))?;
    let is_executor = executors.iter().any(|e| *e == signer);
    let is_allowed_bnpl = signer == merso_bnpl
        && relation.customer_wallet == customer_wallet
        && relation.merso_bnpl == merso_bnpl
        && relation.active;
    require!(is_executor || is_allowed_bnpl, LimitsError::Unauthorized);
    Ok(())
}

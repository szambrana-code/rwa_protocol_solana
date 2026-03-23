//! Verificación Ed25519 + SHA256 + anti-replay. Campos alineados con `AuthorizationRWA` en
//! `contracts/Authorization.sol` (customer, itemId, itemToken, itemPrice, userAddress, nonce).
//!
//! Constraints Anchor (equivalente a “modifiers”): PDAs del master vía `seeds::program`, ID del
//! programa master fijado en `common`, `authority_signer` no nulo; el handler valida pausa y enlace
//! `master.roles_state` (no expresable solo con constraints).

use anchor_lang::prelude::*;
use anchor_lang::system_program;
use brine_ed25519::sig_verify;

use crate::error::AuthorizationError;
use crate::state::UsedDigestMarker;
use merso_common::constants::{
    AUTHORIZATION_USED_DIGEST_SEED, MERSO_MASTER_RWA_PROGRAM_ID, MASTER_SEED, ROLES_STATE_SEED,
};
use merso_common::helpers::{
    assert_master_roles_state_matches, authorization_message_digest, try_parse_roles_state_data,
};

#[derive(Accounts)]
pub struct VerifyAuthorization<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    /// Programa **`merso_master_rwa`**: ID fijado en `merso_common` y cuenta ejecutable (no wallet arbitraria).
    /// CHECK: Restricciones `constraint` anotadas; no usamos `Program<>` para no acoplar crates.
    #[account(
        constraint = merso_master_program.key() == MERSO_MASTER_RWA_PROGRAM_ID @ AuthorizationError::WrongMasterProgram,
        constraint = merso_master_program.executable @ AuthorizationError::WrongMasterProgram
    )]
    pub merso_master_program: UncheckedAccount<'info>,

    /// PDA `[MASTER_SEED]` bajo `merso_master_program` (validación Anchor).
    /// CHECK: `seeds` + `seeds::program` + `bump` comprueban la PDA canónica.
    #[account(
        seeds = [MASTER_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub master_state: UncheckedAccount<'info>,

    /// Pubkey del executor que firmó el digest off-chain (no firma esta tx).
    #[account(
        constraint = authority_signer.key() != Pubkey::default() @ AuthorizationError::InvalidAuthoritySigner
    )]
    /// CHECK: Debe estar en `roles_state.executors` (handler).
    pub authority_signer: UncheckedAccount<'info>,

    /// PDA `[ROLES_STATE_SEED]` bajo `merso_master_program`.
    /// CHECK: `seeds` + `seeds::program` + `bump`; enlace con `master_state` en el handler.
    #[account(
        seeds = [ROLES_STATE_SEED],
        bump,
        seeds::program = merso_master_program.key()
    )]
    pub roles_state: UncheckedAccount<'info>,

    /// PDA `used_digest` (cliente deriva con `[AUTHORIZATION_USED_DIGEST_SEED, digest]`).
    /// Si ya existe cargo → replay.
    /// CHECK: Clave y vacío validados en handler; luego se crea la cuenta con `UsedDigestMarker`.
    #[account(mut)]
    pub used_digest: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
}

pub fn handler(
    ctx: Context<VerifyAuthorization>,
    customer: Pubkey,
    item_id: u64,
    item_token: Pubkey,
    item_price: u64,
    user_address: Pubkey,
    nonce: u64,
    signature: [u8; 64],
) -> Result<()> {
    require!(customer != Pubkey::default(), AuthorizationError::InvalidMessage);
    require!(user_address != Pubkey::default(), AuthorizationError::InvalidMessage);
    require!(item_token != Pubkey::default(), AuthorizationError::InvalidMessage);

    let master_info = ctx.accounts.master_state.to_account_info();
    {
        let master_data = master_info.try_borrow_data()?;
        require!(
            master_data.len() >= 73,
            AuthorizationError::InvalidMasterState
        );
        require!(
            master_data[72] != 0,
            AuthorizationError::ProtocolPaused
        );
    }

    let roles_state_info = ctx.accounts.roles_state.to_account_info();
    assert_master_roles_state_matches(&master_info, &roles_state_info.key()).map_err(|_| {
        error!(AuthorizationError::InvalidMasterState)
    })?;

    let digest = authorization_message_digest(
        &customer,
        item_id,
        &item_token,
        item_price,
        &user_address,
        nonce,
    );

    let (expected_pda, bump) = Pubkey::find_program_address(
        &[AUTHORIZATION_USED_DIGEST_SEED, digest.as_slice()],
        ctx.program_id,
    );
    require!(
        ctx.accounts.used_digest.key() == expected_pda,
        AuthorizationError::InvalidMessage
    );
    require!(
        ctx.accounts.used_digest.data_is_empty() && ctx.accounts.used_digest.lamports() == 0,
        AuthorizationError::DigestAlreadyUsed
    );

    let signer_pubkey = ctx.accounts.authority_signer.key();
    let pubkey_bytes: [u8; 32] = signer_pubkey.to_bytes();
    sig_verify(&pubkey_bytes, &signature, &digest).map_err(|_| AuthorizationError::InvalidSignature)?;

    let roles_data = roles_state_info.try_borrow_data()?;
    let (_owner, _admins, executors) = try_parse_roles_state_data(&roles_data)
        .map_err(|_| AuthorizationError::InvalidRolesState)?;
    require!(
        executors.iter().any(|e| *e == signer_pubkey),
        AuthorizationError::SignerNotExecutor
    );

    let space = 8 + UsedDigestMarker::LEN;
    let rent = Rent::get()?;
    let lamports = rent.minimum_balance(space);
    let seeds: &[&[&[u8]]] = &[&[
        AUTHORIZATION_USED_DIGEST_SEED,
        digest.as_slice(),
        &[bump],
    ]];
    system_program::create_account(
        CpiContext::new_with_signer(
            ctx.accounts.system_program.to_account_info(),
            system_program::CreateAccount {
                from: ctx.accounts.payer.to_account_info(),
                to: ctx.accounts.used_digest.to_account_info(),
            },
            seeds,
        ),
        lamports,
        space as u64,
        ctx.program_id,
    )?;
    let mut used_digest_data = ctx.accounts.used_digest.try_borrow_mut_data()?;
    let disc = <UsedDigestMarker as anchor_lang::Discriminator>::DISCRIMINATOR;
    used_digest_data[0..8].copy_from_slice(disc);
    used_digest_data[8..9].copy_from_slice(&[bump]);

    Ok(())
}

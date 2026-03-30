use anchor_lang::prelude::*;

use merso_common::constants::{
    AUTHORIZATION_USED_DIGEST_SEED, MERSO_AUTHORIZATION_RWA_PROGRAM_ID, MERSO_MASTER_RWA_PROGRAM_ID,
    TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID,
};
use merso_common::helpers::{
    assert_master_active, assert_master_roles_state_matches, authorization_message_digest,
    try_parse_roles_state_data,
};

use crate::error::BnplError;

pub fn require_master_and_roles(
    merso_master_program: &AccountInfo,
    master_state: &AccountInfo,
    roles_state: &AccountInfo,
) -> Result<()> {
    require!(
        merso_master_program.key() == MERSO_MASTER_RWA_PROGRAM_ID,
        BnplError::WrongMasterProgram
    );
    require!(merso_master_program.executable, BnplError::WrongMasterProgram);
    assert_master_active(master_state, &MERSO_MASTER_RWA_PROGRAM_ID)?;
    assert_master_roles_state_matches(master_state, &roles_state.key())?;
    Ok(())
}

pub fn require_used_digest_matches(
    used_digest: &AccountInfo,
    customer: &Pubkey,
    item_id: u64,
    item_token: &Pubkey,
    item_price: u64,
    user_address: &Pubkey,
    nonce: u64,
) -> Result<()> {
    let digest = authorization_message_digest(
        customer,
        item_id,
        item_token,
        item_price,
        user_address,
        nonce,
    );
    let (expected_pda, _) = Pubkey::find_program_address(
        &[AUTHORIZATION_USED_DIGEST_SEED, digest.as_slice()],
        &MERSO_AUTHORIZATION_RWA_PROGRAM_ID,
    );
    require!(used_digest.key() == expected_pda, BnplError::InvalidUsedDigest);
    require!(
        used_digest.owner == &MERSO_AUTHORIZATION_RWA_PROGRAM_ID,
        BnplError::InvalidUsedDigest
    );
    require!(
        used_digest.data_len() >= 8 + 1,
        BnplError::InvalidUsedDigest
    );
    Ok(())
}

/// Paridad `onlyAdmin` / `ProtocolMaster.isAdmin` en Solidity: owner o admin del master RWA.
pub fn require_owner_or_admin_master(signer: Pubkey, roles_state: &AccountInfo) -> Result<()> {
    let data = roles_state.try_borrow_data()?;
    let (owner, admins, _) =
        try_parse_roles_state_data(&data).map_err(|_| error!(BnplError::Unauthorized))?;
    require!(
        signer == owner || admins.iter().any(|a| *a == signer),
        BnplError::Unauthorized
    );
    Ok(())
}

/// Owner del mint = Token Program o Token-2022 oficial (guía §14.1 / §16.1).
pub fn require_spl_mint_account(mint_ai: &AccountInfo) -> Result<()> {
    require!(
        *mint_ai.owner == TOKEN_PROGRAM_ID || *mint_ai.owner == TOKEN_2022_PROGRAM_ID,
        BnplError::InvalidMint
    );
    Ok(())
}

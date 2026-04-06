use anchor_lang::prelude::*;
use anchor_spl::associated_token::get_associated_token_address_with_program_id;
use anchor_spl::token;
use anchor_spl::token_2022;

use merso_common::constants::{
    AUTHORIZATION_USED_DIGEST_SEED, MERSO_AUTHORIZATION_RWA_PROGRAM_ID, MERSO_MASTER_RWA_PROGRAM_ID,
    TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID,
};
use merso_common::helpers::{
    assert_master_active, assert_master_roles_state_matches, authorization_message_digest,
    try_parse_roles_state_data,
};

use crate::error::UpfrontError;

pub fn require_master_and_roles(
    merso_master_program: &AccountInfo,
    master_state: &AccountInfo,
    roles_state: &AccountInfo,
) -> Result<()> {
    require!(
        merso_master_program.key() == MERSO_MASTER_RWA_PROGRAM_ID,
        UpfrontError::WrongMasterProgram
    );
    require!(
        merso_master_program.executable,
        UpfrontError::WrongMasterProgram
    );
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
    require!(
        used_digest.key() == expected_pda,
        UpfrontError::InvalidUsedDigest
    );
    require!(
        used_digest.owner == &MERSO_AUTHORIZATION_RWA_PROGRAM_ID,
        UpfrontError::InvalidUsedDigest
    );
    require!(
        used_digest.data_len() >= 8 + 1,
        UpfrontError::InvalidUsedDigest
    );
    Ok(())
}

pub fn require_owner_or_admin_master(signer: Pubkey, roles_state: &AccountInfo) -> Result<()> {
    let data = roles_state.try_borrow_data()?;
    let (owner, admins, _) =
        try_parse_roles_state_data(&data).map_err(|_| error!(UpfrontError::Unauthorized))?;
    require!(
        signer == owner || admins.iter().any(|a| *a == signer),
        UpfrontError::Unauthorized
    );
    Ok(())
}

pub fn require_spl_mint_account(mint_ai: &AccountInfo) -> Result<()> {
    require!(
        *mint_ai.owner == TOKEN_PROGRAM_ID || *mint_ai.owner == TOKEN_2022_PROGRAM_ID,
        UpfrontError::InvalidMint
    );
    Ok(())
}

/// Solo Token Program o Token-2022 oficiales (guía §14.1 / §16.1).
pub fn require_allowed_token_program(tp: &Pubkey) -> Result<()> {
    require!(
        *tp == token::ID || *tp == token_2022::ID,
        UpfrontError::InvalidTokenProgram
    );
    Ok(())
}

/// Mint y cuentas SPL deben pertenecer al mismo `token_program` pasado (guía §16.1 «Program ID del Token»).
pub fn require_mint_and_token_accounts_program<'info>(
    mint: &AccountInfo<'info>,
    token_program_key: &Pubkey,
    token_accounts: &[&AccountInfo<'info>],
) -> Result<()> {
    require!(
        mint.owner == token_program_key,
        UpfrontError::InvalidTokenProgram
    );
    for a in token_accounts {
        require!(
            a.owner == token_program_key,
            UpfrontError::InvalidTokenProgram
        );
    }
    Ok(())
}

/// ATA canónico para `(wallet, mint)` y el programa de token usado (guía §14.1 «ATA correcto»).
pub fn require_canonical_associated_token_address(
    wallet: &Pubkey,
    mint: &Pubkey,
    token_program: &Pubkey,
    token_account: &Pubkey,
) -> Result<()> {
    let expected = get_associated_token_address_with_program_id(wallet, mint, token_program);
    require!(
        *token_account == expected,
        UpfrontError::InvalidAssociatedToken
    );
    Ok(())
}

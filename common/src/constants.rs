//! Constantes compartidas (semillas, límites, programas SPL). Ampliar según §2.3.2.

use anchor_lang::prelude::*;

/// Program ID de **`merso_master_rwa`** (debe coincidir con `declare_id!` de ese programa y con `[programs.*]` en `Anchor.toml` por red).
/// Otros programas del stack (p. ej. autorización) pueden fijarlo en constraints para rechazar un “master” falso.
pub const MERSO_MASTER_RWA_PROGRAM_ID: Pubkey =
    pubkey!("3s9KS2qb8zm2A11xpsbNT25sgo9B2q88pei9Jqy8qxP4");

/// Program ID de **`merso_authorization_rwa`** (mismo valor que `declare_id!` en ese programa y `Anchor.toml`).
/// Sincronizar con `.env` → `MERSO_AUTHORIZATION_RWA_PROGRAM_ID` y `target/deploy/merso_authorization_rwa-keypair.json`.
pub const MERSO_AUTHORIZATION_RWA_PROGRAM_ID: Pubkey =
    pubkey!("5ofj3hA4VrEWAiv3cNfoDRiPq5x2kR5zcooRr41hmJ4d");

pub const MASTER_SEED: &[u8] = b"master";
pub const ROLES_STATE_SEED: &[u8] = b"roles_state";
pub const AUTHORIZATION_USED_DIGEST_SEED: &[u8] = b"used_digest";

pub const MAX_ADMINS: usize = 3;
pub const MAX_EXECUTORS: usize = 10;

pub const TOKEN_PROGRAM_ID: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const TOKEN_2022_PROGRAM_ID: Pubkey = pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");

pub const MAX_PAYMENT_NUMBER: u8 = 5;
pub const MAX_UNPAYMENT_NUMBER: u8 = 4;

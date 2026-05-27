//! Constantes compartidas (semillas, límites, programas SPL). Ampliar según §2.3.2.

use anchor_lang::prelude::*;

/// Program ID de **`merso_master_rwa`** (debe coincidir con `declare_id!` de ese programa y con `[programs.*]` en `Anchor.toml` por red).
/// Otros programas del stack (p. ej. autorización) pueden fijarlo en constraints para rechazar un “master” falso.
pub const MERSO_MASTER_RWA_PROGRAM_ID: Pubkey =
    pubkey!("Hy8twh1kPC1VG8zZpEh3qA8hSnAR2hajGkeWXRuF4xdH");

/// Program ID de **`merso_authorization_rwa`** (mismo valor que `declare_id!` en ese programa y `Anchor.toml`).
/// Sincronizar con `.env` → `MERSO_AUTHORIZATION_RWA_PROGRAM_ID` y `target/deploy/merso_authorization_rwa-keypair.json`.
pub const MERSO_AUTHORIZATION_RWA_PROGRAM_ID: Pubkey =
    pubkey!("4Pce7HVoMp6bnaN3HRuqZxRcRyDPRQDPBbiTvMJRMa27");

/// Program ID de **`merso_limits_rwa`** (debe coincidir con `declare_id!` y `Anchor.toml`).
pub const MERSO_LIMITS_RWA_PROGRAM_ID: Pubkey =
    pubkey!("Cn2ihv4aLWDwKX9Z1R3FzJj5Vh2oJx4RWLzo5PeUgxgw");

/// Program ID de **`merso_pool_rwa`** (`declare_id!` + `Anchor.toml`).
pub const MERSO_POOL_RWA_PROGRAM_ID: Pubkey =
    pubkey!("AWs9QDRPWWHXnCDNHjoZFuqudS8f7TN6tyDcNoJ2CZEc");

/// Program ID de **`merso_bnpl_rwa`**. Usado p. ej. por el pool para PDAs BNPL si hiciera falta.
pub const MERSO_BNPL_RWA_PROGRAM_ID: Pubkey =
    pubkey!("2HuQzZfPGK2fqkTyiMcVk9oxHXr1PCYBQnRBnq6nJqAh");

/// Program ID de **`merso_upfront_rwa`** (`declare_id!` + `Anchor.toml`).
pub const MERSO_UPFRONT_RWA_PROGRAM_ID: Pubkey =
    pubkey!("FVad2nFv7uuurZ9scbapFxqweaRELgXrDXMDNWQrcRVm");

/// Semilla del estado global BNPL (misma en `programs/merso_bnpl_rwa`).
pub const BNPL_STATE_SEED: &[u8] = b"bnpl_state";

pub const MASTER_SEED: &[u8] = b"master";
pub const ROLES_STATE_SEED: &[u8] = b"roles_state";
pub const AUTHORIZATION_USED_DIGEST_SEED: &[u8] = b"used_digest";

pub const MAX_ADMINS: usize = 3;
pub const MAX_EXECUTORS: usize = 10;

pub const TOKEN_PROGRAM_ID: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const TOKEN_2022_PROGRAM_ID: Pubkey = pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");

pub const MAX_PAYMENT_NUMBER: u8 = 5;
pub const MAX_UNPAYMENT_NUMBER: u8 = 4;

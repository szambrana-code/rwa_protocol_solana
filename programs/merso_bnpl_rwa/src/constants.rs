//! Semillas del programa BNPL RWA. Las de relación / config con límites deben coincidir con
//! `programs/merso_limits_rwa/src/constants.rs`.
//!
//! `customer_allowed_mint`: PDA por par (cliente, mint), paridad con `customerAllowedTokens` en Solidity.

pub const BNPL_STATE_SEED: &[u8] = b"bnpl_state";
pub const CUSTOMER_ALLOWED_MINT_SEED: &[u8] = b"customer_allowed_mint";
pub const CUSTOMER_CONFIG_SEED: &[u8] = b"customer_config";
pub const LOAN_SEED: &[u8] = b"loan";

/// Cuotas del 12,5% tras el 50% inicial (paridad guía §2.8 / Ethereum BNPL).
pub const BNPL_INSTALLMENT_COUNT: u8 = 4;
pub const MAX_UNPAYMENTS_BEFORE_LIQUIDATION: u8 = 6;

/// Mínimo entre cuotas automáticas (test: 30 s; producción suele ser días — ajustar antes de mainnet).
pub const MIN_SECONDS_BETWEEN_INSTALLMENTS: i64 = 30;

/// Mínimo entre registros de impago en cobro automático (anti-spam; paridad BNPL legacy).
pub const MIN_SECONDS_BETWEEN_UNPAYMENTS: i64 = 5;

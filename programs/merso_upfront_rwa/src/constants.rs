pub const UPFRONT_STATE_SEED: &[u8] = b"upfront_state";
/// Clave estable del cliente (clave del `mapping` en Solidity).
pub const UPFRONT_CUSTOMER_SEED: &[u8] = b"upfront_customer";

/// Fee mínima en base 1000 (paridad `MersoUpfrontRWA`: fee >= 10).
pub const MIN_FEE_BPS_1000: u16 = 10;
pub const MAX_FEE_BPS_1000: u16 = 1000;

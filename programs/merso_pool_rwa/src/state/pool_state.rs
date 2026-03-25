use anchor_lang::prelude::*;

/// Cuenta raíz del pool: autoridad de los vaults SPL (ATA del PDA `pool_state`).
/// En Solidity el contrato es `address(this)`; aquí el PDA cumple ese rol.
#[account]
pub struct PoolState {
    pub bump: u8,
}

impl PoolState {
    pub const LEN: usize = 1;
}

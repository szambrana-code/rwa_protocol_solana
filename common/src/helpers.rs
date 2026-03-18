//! Helpers compartidos (rent, digest, fees, SPL). Esqueleto — ver guía §2.3.

use anchor_lang::prelude::*;

pub fn rent_exempt_lamports(data_len: usize) -> Result<u64> {
    Ok(Rent::get()?.minimum_balance(data_len))
}

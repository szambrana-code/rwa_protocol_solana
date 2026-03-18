//! Errores compartidos opcionales (§2.3.7).

use anchor_lang::prelude::*;

#[error_code]
pub enum MersoRwaError {
    #[msg("Esqueleto: definir errores comunes del protocolo")]
    Placeholder,
}

//! Lógica y constantes compartidas entre programas RWA (ver guía §2.3).

pub mod constants;

pub use constants::{
    MERSO_AUTHORIZATION_RWA_PROGRAM_ID, MERSO_MASTER_RWA_PROGRAM_ID,
};
pub mod errors;
pub mod helpers;
pub mod role;
mod security_macro;

pub use errors::MersoError;
pub use helpers::AUTHORIZATION_MESSAGE_LEN;
pub use role::Role;

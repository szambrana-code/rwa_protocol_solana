//! Lógica y constantes compartidas entre programas RWA (ver guía §2.3).

pub mod constants;
pub mod errors;
pub mod helpers;
pub mod role;
mod security_macro;

pub use errors::MersoError;
pub use role::Role;

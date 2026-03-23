//! **merso_authorization_rwa** — verificación de autorizaciones firmadas por un **EXECUTOR**
//! del `RolesState` de `merso_master_rwa`.
//!
//! Misma lógica que `AuthorizationRWA` en `contracts/Authorization.sol`: anti-replay por digest,
//! comprobación de executor vía `ProtocolMaster`/RolesState. Exige además **`MasterState`** activo,
//! PDA canónica de **`RolesState`** y que `master.roles_state` coincida con esa cuenta.
//! En Solana el mensaje firmado son 6 campos → SHA256 → Ed25519.

pub mod error;
pub mod instructions;
pub mod state;

use anchor_lang::prelude::*;

pub use error::*;
pub use instructions::*;
pub use state::*;

declare_id!("5ofj3hA4VrEWAiv3cNfoDRiPq5x2kR5zcooRr41hmJ4d");

merso_common::merso_security_txt!("Merso Authorization RWA");

#[program]
pub mod merso_authorization_rwa {
    use super::*;

    /// Verifica firma Ed25519 del digest SHA256 del mensaje canónico (6 campos, ver `Authorization.sol`).
    /// Anti-replay: crea PDA `used_digest`. Cuentas: `payer`, `merso_master_program`, `master_state`, `authority_signer`, `roles_state`, `used_digest`, `system_program`.
    /// El firmante off-chain debe estar en `roles_state.executors`.
    pub fn verify_authorization(
        ctx: Context<VerifyAuthorization>,
        customer: Pubkey,
        item_id: u64,
        item_token: Pubkey,
        item_price: u64,
        user_address: Pubkey,
        nonce: u64,
        signature: [u8; 64],
    ) -> Result<()> {
        instructions::verify_authorization::handler(
            ctx,
            customer,
            item_id,
            item_token,
            item_price,
            user_address,
            nonce,
            signature,
        )
    }
}

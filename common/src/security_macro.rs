//! Macro para incrustar [security.txt](https://github.com/neodyme-labs/solana-security-txt) en cada programa.
//! Cada crate programa debe depender de `solana-security-txt` y llamar `merso_security_txt!("Nombre");` en `lib.rs`.
//!
//! **Importante:** sustituye URLs y `contacts` por los datos reales de tu organización antes de mainnet.

/// Incrusta metadatos de seguridad en el binario del programa (visible con `query-security-txt` / exploradores).
#[macro_export]
macro_rules! merso_security_txt {
    ($name:literal) => {
        #[cfg(not(feature = "no-entrypoint"))]
        ::solana_security_txt::security_txt! {
            name: $name,
            project_url: "https://github.com/merso-io/rwa_protocol_solana",
            contacts: "mailto:security@merso.example,link:https://github.com/merso-io/rwa_protocol_solana/blob/main/SECURITY.md",
            policy: "https://github.com/merso-io/rwa_protocol_solana/blob/main/SECURITY.md",
            preferred_languages: "es en",
            source_code: "https://github.com/merso-io/rwa_protocol_solana"
        }
    };
}

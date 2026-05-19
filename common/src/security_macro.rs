//! Macro para incrustar [security.txt](https://github.com/neodyme-labs/solana-security-txt) en cada programa.
//! Cada crate programa debe depender de `solana-security-txt` y llamar `merso_security_txt!("Nombre");` en `lib.rs`.
//!
//! Mantener `contacts`, `policy` y URLs alineados con [`SECURITY.md`](../../SECURITY.md) en la raíz del repo.

/// Incrusta metadatos de seguridad en el binario del programa (visible con `query-security-txt` / exploradores).
#[macro_export]
macro_rules! merso_security_txt {
    ($name:literal) => {
        #[cfg(not(feature = "no-entrypoint"))]
        ::solana_security_txt::security_txt! {
            name: $name,
            project_url: "https://gitlab.com/samuzg-merso/rwa_protocol_solana",
            contacts: "mailto:szambrana@merso.io,link:https://gitlab.com/samuzg-merso/rwa_protocol_solana/-/blob/main/SECURITY.md",
            policy: "https://gitlab.com/samuzg-merso/rwa_protocol_solana/-/blob/main/SECURITY.md",
            preferred_languages: "es en",
            source_code: "https://gitlab.com/samuzg-merso/rwa_protocol_solana"
        }
    };
}

# Política de divulgación de vulnerabilidades (Merso RWA — Solana)

## Contacto

Si crees haber encontrado una vulnerabilidad de seguridad en los programas on-chain de este repositorio:

- **Preferido:** escribe a **[szambrana@merso.io](mailto:szambrana@merso.io)** con el asunto `Security — Merso RWA Solana` y, si es posible, cifra el informe (PGP bajo petición).
- **Alternativa (GitLab):** abre un [**issue confidencial**](https://gitlab.com/samuzg-merso/rwa_protocol_solana/-/issues/new?issue[confidential]=true) en este proyecto describiendo el impacto sin detalles que permitan explotación pública inmediata.
- **On-chain:** la misma política y contacto figuran en el **security.txt** incrustado en cada `.so` desplegado (extraíble con [`query-security-txt`](https://crates.io/crates/query-security-txt) o exploradores que lo soporten). Los metadatos se generan con `merso_security_txt!` en `common/src/security_macro.rs`.

Repositorio: [gitlab.com/samuzg-merso/rwa_protocol_solana](https://gitlab.com/samuzg-merso/rwa_protocol_solana)

## Qué incluir

- Descripción del impacto y pasos para reproducir (o PoC).
- Red afectada (localnet / devnet / mainnet-beta) y, si aplica, dirección del programa (`program id`).
- No explotes la vulnerabilidad contra usuarios reales ni extraigas fondos.

## Alcance

- Programas bajo `programs/merso_*_rwa/` (master, authorization, limits, pool, bnpl, upfront) y el crate compartido `common/`.
- **Fuera de alcance de este documento:** API (`api/`), frontends, infraestructura de hosting y operaciones off-chain. Para esos componentes, contacta por el mismo correo indicando que no es un informe de programa on-chain.

## Tiempos de respuesta (orientativos)

| Gravedad | Ejemplos | Acuse de recibo | Actualización |
|----------|----------|-----------------|---------------|
| **Crítica** | Pérdida de fondos, bypass de roles/autorización en mainnet | ≤ 48 h laborables | Según coordinación; prioridad máxima en mainnet con valor en juego |
| **Alta** | Escalada de privilegios, corrupción de estado on-chain sin PoC de robo inmediato | ≤ 5 días laborables | Plan de mitigación en acuerdo con el informante |
| **Media / baja** | DoS, fugas de información limitadas, issues solo en devnet/localnet | ≤ 10 días laborables | Se valorará en próximas releases |

Estos plazos son objetivos de buena fe, no un SLA contractual. Los informes en **mainnet-beta con TVL** tienen prioridad sobre devnet o localnet.

## Actualizar metadatos

Tras cambiar este archivo o `common/src/security_macro.rs`, ejecuta `anchor build` y **vuelve a desplegar** (o upgrade) los programas para que el `security.txt` on-chain coincida con la política publicada aquí.

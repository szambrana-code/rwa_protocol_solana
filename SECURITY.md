# Política de divulgación de vulnerabilidades (Merso RWA — Solana)

## Contacto

Si crees haber encontrado una vulnerabilidad de seguridad en los programas on-chain de este repositorio:

- **Preferido:** abre un aviso privado en GitHub (**Security → Report a vulnerability**) si el repositorio lo permite.
- **Alternativa:** escribe a la dirección indicada en el campo `contacts` del **security.txt** incrustado en cada `.so` desplegado (extraíble con [`query-security-txt`](https://crates.io/crates/query-security-txt) o herramientas de exploradores que lo soporten).

## Qué incluir

- Descripción del impacto y pasos para reproducir (o PoC).
- Red afectada (localnet / devnet / mainnet-beta) y, si aplica, dirección del programa (`program id`).
- No explotes la vulnerabilidad contra usuarios reales ni extraigas fondos.

## Alcance

- Programas bajo `programs/merso_*_rwa/`.
- Infraestructura off-chain (API, frontends) puede tener otro canal de contacto; este documento se centra en **programas Solana** del workspace.

## Respuesta

Intentaremos acusar recibo en un plazo razonable. Los plazos dependen de la gravedad y del entorno (mainnet con TVL tiene prioridad).

## Actualizar metadatos

Los enlaces en `SECURITY.md` y en el macro `merso_security_txt!` (`common`) deben mantenerse alineados con el repositorio y el correo/equipo reales antes de **mainnet** con valor en juego.

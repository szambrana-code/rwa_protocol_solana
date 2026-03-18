// Fase 2: despliegue multi-programa (ver guía).
// anchor deploy --provider.cluster localnet

import * as anchor from "@coral-xyz/anchor";

async function main() {
  anchor.setProvider(anchor.AnchorProvider.env());
  // Placeholder: desplegar programas según orden de dependencias
}

main().catch(console.error);

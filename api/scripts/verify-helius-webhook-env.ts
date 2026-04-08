/**
 * Comprueba variables mínimas para el webhook Helius (reconciliación).
 * Uso (desde api/): npx ts-node scripts/verify-helius-webhook-env.ts
 */

import "dotenv/config";

function main(): void {
  const secret = process.env.HELIUS_WEBHOOK_SECRET?.trim();
  console.log(
    "HELIUS_WEBHOOK_SECRET:",
    secret ? `definida (${secret.length} caracteres)` : "NO definida"
  );
  if (!secret) {
    console.log("Configúrala en .env para que POST /helius-webhook valide cabeceras.");
    process.exit(1);
  }
  console.log("OK para validar solicitudes al webhook.");
}

main();

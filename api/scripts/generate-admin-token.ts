/**
 * Genera JWT admin compatible con verifyJWT (type: admin, JWT_MERSO_SECRET).
 * Uso (desde api/): npx ts-node scripts/generate-admin-token.ts
 */

import "dotenv/config";
import jwt from "jsonwebtoken";

async function main(): Promise<void> {
  const secret = process.env.JWT_MERSO_SECRET?.trim();
  if (!secret) {
    console.error("JWT_MERSO_SECRET no está definido en .env");
    process.exit(1);
  }

  const expiresIn = process.env.JWT_ADMIN_EXPIRES_IN || "12h";
  const token = jwt.sign({ type: "admin" }, secret, { expiresIn });

  console.log("Token (Authorization: Bearer <token>):");
  console.log(token);
  console.log("\nEjemplo:");
  console.log(
    `curl -s -H "Authorization: Bearer ${token.slice(0, 40)}..." "${
      process.env.API_URL || "http://127.0.0.1:3000"
    }/get-master-status"`
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

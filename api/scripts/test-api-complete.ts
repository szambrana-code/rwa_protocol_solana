/**
 * Orquestación mínima §12: auth + solicitud de compra upfront (sin firmar tx on-chain).
 * Uso desde api/: npx ts-node scripts/test-api-complete.ts
 */
import "dotenv/config";

const base = process.env.API_URL?.trim() || "http://127.0.0.1:3000";
const companyId = process.env.TEST_COMPANY_ID?.trim();
const apiKey = process.env.TEST_API_KEY?.trim();

async function main(): Promise<void> {
  if (!companyId || !apiKey) {
    console.error("Faltan TEST_COMPANY_ID y TEST_API_KEY en .env");
    process.exit(1);
  }

  const authRes = await fetch(`${base}/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ company_id: companyId, api_key: apiKey }),
  });
  const authJson = (await authRes.json()) as { authResult?: { token: string } };
  const token = authJson.authResult?.token;
  if (!token) {
    console.error("Auth fallida", authJson);
    process.exit(1);
  }

  const user =
    process.env.TEST_USER_ADDRESS?.trim() || "11111111111111111111111111111112";
  const buyRes = await fetch(`${base}/merso-buy-item`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      itemId: process.env.TEST_ITEM_ID || "1",
      itemPrice: process.env.TEST_ITEM_PRICE || "800",
      userAddress: user,
      paymentMode: "UPFRONT",
    }),
  });
  const buyJson = await buyRes.json();
  console.log(JSON.stringify(buyJson, null, 2));
  if (!buyRes.ok) {
    process.exit(1);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

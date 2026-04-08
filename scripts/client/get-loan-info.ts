#!/usr/bin/env ts-node
/**
 * GET /loan/:id — JWT compañía o admin.
 * Uso: npx ts-node scripts/client/get-loan-info.ts <loanId>
 */

import { loadRootEnv, getApiUrl, apiJson } from "./common-rwa";

loadRootEnv();

async function main(): Promise<void> {
  const loanId = process.argv[2]?.trim();
  if (!loanId) {
    console.error("Uso: npx ts-node scripts/client/get-loan-info.ts <loanId>");
    process.exit(1);
  }

  const token = process.env.API_TOKEN?.trim() || "";
  if (!token) {
    console.error("API_TOKEN no configurado.");
    process.exit(1);
  }

  const apiUrl = getApiUrl();
  const { ok, status, data, text } = await apiJson<unknown>(
    `${apiUrl}/loan/${encodeURIComponent(loanId)}`,
    { method: "GET", token }
  );

  if (!ok) {
    console.error(`HTTP ${status}:`, text);
    process.exit(1);
  }

  console.log(JSON.stringify(data, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

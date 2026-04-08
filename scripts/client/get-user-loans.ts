#!/usr/bin/env ts-node
/**
 * GET /user-loans?userAddress=&page=&limit=
 * Con JWT admin, añade company_id en query (TEST_COMPANY_ID o COMPANY_ID).
 *
 * Uso: npx ts-node scripts/client/get-user-loans.ts [userAddress] [page] [limit]
 */

import { loadRootEnv, getApiUrl, apiJson } from "./common-rwa";

loadRootEnv();

interface UserLoansRes {
  success?: boolean;
  loans?: unknown[];
  page?: number;
  limit?: number;
  total?: number;
  error?: string;
}

async function main(): Promise<void> {
  const userAddress =
    process.argv[2]?.trim() ||
    process.env.TEST_USER_ADDRESS?.trim() ||
    process.env.USER_ADDRESS?.trim() ||
    "";
  const page = parseInt(process.argv[3] || "1", 10) || 1;
  const limit = parseInt(process.argv[4] || "20", 10) || 20;

  if (!userAddress) {
    console.error(
      "Falta userAddress (argumento o TEST_USER_ADDRESS / USER_ADDRESS en .env)"
    );
    process.exit(1);
  }

  const token = process.env.API_TOKEN?.trim() || "";
  if (!token) {
    console.error("API_TOKEN no configurado.");
    process.exit(1);
  }

  const companyId =
    process.env.TEST_COMPANY_ID?.trim() || process.env.COMPANY_ID?.trim() || "";

  const apiUrl = getApiUrl();
  const url = new URL(`${apiUrl}/user-loans`);
  url.searchParams.set("userAddress", userAddress);
  url.searchParams.set("page", String(page));
  url.searchParams.set("limit", String(limit));
  if (companyId) {
    url.searchParams.set("company_id", companyId);
  }

  const { ok, status, data, text } = await apiJson<UserLoansRes>(
    url.toString(),
    { method: "GET", token }
  );

  if (!ok) {
    console.error(`HTTP ${status}:`, data?.error || text);
    process.exit(1);
  }

  console.log(JSON.stringify(data, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

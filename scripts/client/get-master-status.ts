#!/usr/bin/env ts-node
/**
 * GET /get-master-status — JWT compañía o admin (API RWA).
 * Variables: API_URL, API_TOKEN
 */

import { loadRootEnv, getApiUrl, apiJson } from "./common-rwa";

loadRootEnv();

interface MasterRes {
  success?: boolean;
  status?: boolean;
  data?: {
    status: boolean;
    authority: string;
    upgradeAuthority: string;
    version: number;
    rolesState?: string;
    owner?: string;
  };
  error?: string;
}

async function main(): Promise<void> {
  const token = process.env.API_TOKEN?.trim() || "";
  if (!token) {
    console.error(
      "API_TOKEN no configurado. Ejecuta: npx ts-node scripts/client/get-company-token.ts"
    );
    process.exit(1);
  }

  const apiUrl = getApiUrl();
  const { ok, status, data, text } = await apiJson<MasterRes>(
    `${apiUrl}/get-master-status`,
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

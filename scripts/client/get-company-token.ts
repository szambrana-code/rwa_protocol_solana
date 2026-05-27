#!/usr/bin/env ts-node
/**
 * Obtiene JWT de compañía vía POST /auth (company_id + api_key) y opcionalmente guarda API_TOKEN en .env raíz.
 *
 * Variables: API_URL, TEST_COMPANY_ID (o COMPANY_ID), TEST_API_KEY (o API_KEY).
 * Uso: npx ts-node scripts/client/get-company-token.ts
 */

import * as fs from "fs";
import * as path from "path";
import { loadRootEnv, getApiUrl, apiJson } from "./common-rwa";

loadRootEnv();

const ROOT = path.join(__dirname, "../..");

interface AuthBody {
  success?: boolean;
  authResult?: { token: string; expires_at?: string };
  error?: string;
}

async function main(): Promise<void> {
  const apiUrl = getApiUrl();
  const companyId =
    process.env.TEST_COMPANY_ID?.trim() || process.env.COMPANY_ID?.trim() || "";
  const apiKey =
    process.env.TEST_API_KEY?.trim() || process.env.API_KEY?.trim() || "";

  if (!companyId || !apiKey) {
    console.error(
      "Faltan TEST_COMPANY_ID/COMPANY_ID o TEST_API_KEY/API_KEY en .env"
    );
    process.exit(1);
  }

  console.log(`POST ${apiUrl}/auth (company_id=…)`);
  const { ok, status, data, text } = await apiJson<AuthBody>(`${apiUrl}/auth`, {
    method: "POST",
    body: JSON.stringify({ company_id: companyId, api_key: apiKey }),
  });

  if (!ok || !data?.authResult?.token) {
    console.error(`Error HTTP ${status}:`, data?.error || text);
    process.exit(1);
  }

  const token = data.authResult.token;
  console.log("Token (Bearer):", token.slice(0, 24) + "…");
  if (data.authResult.expires_at) {
    console.log("Expira:", data.authResult.expires_at);
  }

  const envPath = path.join(ROOT, ".env");
  if (fs.existsSync(envPath)) {
    let content = fs.readFileSync(envPath, "utf-8");
    if (/^API_TOKEN=/m.test(content)) {
      content = content.replace(/^API_TOKEN=.*$/m, `API_TOKEN=${token}`);
    } else {
      if (content && !content.endsWith("\n")) content += "\n";
      content += `API_TOKEN=${token}\n`;
    }
    fs.writeFileSync(envPath, content, "utf-8");
    console.log("Guardado API_TOKEN en", envPath);
  } else {
    console.log("No existe .env en raíz; copia manualmente API_TOKEN=", token);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

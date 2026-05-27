#!/usr/bin/env ts-node
/**
 * GET /api-docs.json (por defecto) o GET /api-docs (HTML Swagger UI).
 * Si el despliegue exige JWT, define `API_TOKEN` (JWT compañía o admin).
 *
 * Uso:
 *   npx ts-node scripts/client/get-api-docs.ts
 *   npx ts-node scripts/client/get-api-docs.ts json
 *   npx ts-node scripts/client/get-api-docs.ts html
 *   npx ts-node scripts/client/get-api-docs.ts html --save /tmp/api-docs.html
 */

import * as fs from "fs";
import { loadRootEnv, getApiUrl } from "./common-rwa";

loadRootEnv();

function apiAuthHeaders(): Record<string, string> {
  const token = process.env.API_TOKEN?.trim() || "";
  if (!token) {
    return {};
  }
  return { Authorization: `Bearer ${token}` };
}

async function main(): Promise<void> {
  const mode = (process.argv[2] || "json").toLowerCase();
  const saveIdx = process.argv.indexOf("--save");
  const savePath = saveIdx >= 0 ? process.argv[saveIdx + 1]?.trim() : "";

  const apiUrl = getApiUrl();
  const path = mode === "html" ? "/api-docs" : "/api-docs.json";
  const url = `${apiUrl}${path}`;

  const res = await fetch(url, { method: "GET", headers: apiAuthHeaders() });
  const text = await res.text();

  if (!res.ok) {
    console.error(`HTTP ${res.status} ${path}:`, text.slice(0, 500));
    if (res.status === 401 && !process.env.API_TOKEN?.trim()) {
      console.error(
        "Configura API_TOKEN en .env (JWT) o: npx ts-node scripts/client/get-company-token.ts"
      );
    }
    process.exit(1);
  }

  if (savePath) {
    fs.writeFileSync(savePath, text, "utf-8");
    console.log(`Guardado (${text.length} bytes): ${savePath}`);
    return;
  }

  if (mode === "html") {
    console.log(
      `HTML (${text.length} bytes). Abre en el navegador:\n  ${url}\n` +
        "(primeros 200 caracteres)\n" +
        text.slice(0, 200).replace(/\s+/g, " ") +
        "…"
    );
    return;
  }

  try {
    console.log(JSON.stringify(JSON.parse(text), null, 2));
  } catch {
    console.log(text);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Copia los IDLs generados por Anchor (target/idl/) al directorio de la API (api/idls/).
 * Ejecutar después de `anchor build` para que la API y scripts offline usen las mismas definiciones.
 *
 * Uso: npm run idl:sync-api
 */

const fs = require("fs");
const path = require("path");

const TARGET_IDL_DIR = path.join(process.cwd(), "target", "idl");
const API_IDLS_DIR = path.join(process.cwd(), "api", "idls");

if (!fs.existsSync(TARGET_IDL_DIR)) {
  console.error("No se encontró target/idl. Ejecuta primero: anchor build");
  process.exit(1);
}

if (!fs.existsSync(API_IDLS_DIR)) {
  fs.mkdirSync(API_IDLS_DIR, { recursive: true });
  console.log(`Creado directorio: ${API_IDLS_DIR}`);
}

const files = fs.readdirSync(TARGET_IDL_DIR).filter((f) => f.endsWith(".json"));
if (files.length === 0) {
  console.warn("No hay archivos .json en target/idl.");
  process.exit(0);
}

let copied = 0;
for (const file of files) {
  const src = path.join(TARGET_IDL_DIR, file);
  const dest = path.join(API_IDLS_DIR, file);
  fs.copyFileSync(src, dest);
  console.log(`  ${file}`);
  copied++;
}

console.log(`\nListo: ${copied} IDL(s) copiados a api/idls/`);

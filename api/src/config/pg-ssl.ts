/**
 * SSL para el cliente `pg`: muchos hosts cloud rechazan conexiones sin cifrado
 * ("no pg_hba.conf entry … no encryption") si no se pasa `ssl`.
 *
 * - DATABASE_SSL=true  → SSL (rejectUnauthorized: false, típico Heroku/Neon)
 * - DATABASE_SSL=false → sin SSL explícito
 * - DATABASE_URL con sslmode=require|verify-*|prefer o ssl=true → SSL
 */

export type PgSslConfig = boolean | { rejectUnauthorized: boolean } | undefined;

export function resolvePgSsl(connectionString?: string): PgSslConfig {
  const explicit = process.env.DATABASE_SSL?.trim().toLowerCase();
  if (explicit === "false" || explicit === "0" || explicit === "no") {
    return undefined;
  }
  if (explicit === "true" || explicit === "1" || explicit === "yes") {
    return { rejectUnauthorized: false };
  }

  const url = connectionString?.trim();
  if (!url) return undefined;

  try {
    const u = new URL(url);
    const mode = u.searchParams.get("sslmode")?.toLowerCase();
    if (
      mode === "require" ||
      mode === "verify-ca" ||
      mode === "verify-full" ||
      mode === "prefer"
    ) {
      return { rejectUnauthorized: false };
    }
    if (u.searchParams.get("ssl") === "true") {
      return { rejectUnauthorized: false };
    }
  } catch {
    /* URL inválida: sin SSL automático */
  }

  return undefined;
}

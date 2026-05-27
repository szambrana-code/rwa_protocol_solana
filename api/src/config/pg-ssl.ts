/**
 * SSL para el cliente `pg`: muchos hosts cloud rechazan conexiones sin cifrado
 * ("no pg_hba.conf entry … no encryption") si no se pasa `ssl`.
 *
 * - DATABASE_SSL=true  → SSL (rejectUnauthorized: false, típico Heroku/Neon)
 * - DATABASE_SSL=false → sin SSL explícito
 * - DATABASE_URL con sslmode=require|verify-*|prefer o ssl=true → SSL
 */

export type PgSslConfig = boolean | { rejectUnauthorized: boolean } | undefined;

const SSL_QUERY_KEYS = new Set(["sslmode", "ssl", "uselibpqcompat"]);

/**
 * `pg` + `pg-connection-string` recientes tratan `sslmode=require` (y aliases) como
 * verificación estricta tipo verify-full. En dynos (Heroku) contra AWS RDS eso suele
 * fallar con "unable to get local issuer certificate" si no instalas el CA bundle de AWS.
 *
 * Si el pool ya usa `ssl: { rejectUnauthorized: false }` vía `resolvePgSsl`, hay que
 * quitar estos query params del URL para que no pisen la opción del Pool.
 */
export function stripPgUrlSslQueryParams(connectionString: string): string {
  try {
    const u = new URL(connectionString);
    for (const key of [...u.searchParams.keys()]) {
      if (SSL_QUERY_KEYS.has(key.toLowerCase())) {
        u.searchParams.delete(key);
      }
    }
    // No usar u.origin: con esquema postgres:// es null; u.href conserva user/pass/host/path/query.
    return u.href;
  } catch {
    return connectionString;
  }
}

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

/** `connectionString` + `ssl` listos para `pg` Pool/Client (Heroku + RDS). */
export function parsePgConnectionString(connectionString: string): {
  connectionString: string;
  ssl: PgSslConfig;
} {
  const ssl = resolvePgSsl(connectionString);
  const cs =
    ssl !== undefined && typeof ssl === "object"
      ? stripPgUrlSslQueryParams(connectionString)
      : connectionString;
  return { connectionString: cs, ssl };
}

import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

let pool: Pool | null = null;
let database: NodePgDatabase | null = null;

function sslFor(target: string | undefined) {
  const flag = (process.env.PGSSL ?? "").toLowerCase();
  if (flag === "disable" || flag === "false") return undefined;
  if (flag === "require" || flag === "true") return { rejectUnauthorized: false };
  const host = target ?? process.env.PGHOST ?? "";
  if (!host) return undefined;
  if (/localhost|127\.0\.0\.1/.test(host)) return undefined;
  return { rejectUnauthorized: false };
}

export function getPool(): Pool | null {
  if (pool) return pool;
  const connectionString = process.env.DATABASE_URL;
  if (connectionString) {
    pool = new Pool({ connectionString, max: 5, ssl: sslFor(connectionString) });
  } else if (process.env.PGHOST) {
    // Standard libpq variables (PGHOST, PGPORT, PGUSER, PGPASSWORD, PGDATABASE),
    // read by pg itself. Useful when the password contains characters that would
    // need escaping inside a connection URL.
    pool = new Pool({ max: 5, ssl: sslFor(undefined) });
  } else {
    return null;
  }
  pool.on("error", (error) => console.error("[db] idle client error:", error.message));
  return pool;
}

export function getDb(): NodePgDatabase | null {
  const active = getPool();
  if (!active) return null;
  if (!database) database = drizzle(active);
  return database;
}

export async function pingDb(): Promise<boolean> {
  const active = getPool();
  if (!active) return false;
  const result = await active.query("select 1");
  return result.rowCount === 1;
}

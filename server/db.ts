import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

let pool: Pool | null = null;
let database: NodePgDatabase | null = null;

function sslFor(connectionString: string) {
  if (process.env.PGSSL === "disable") return undefined;
  if (/@?localhost|@?127\.0\.0\.1/.test(connectionString)) return undefined;
  return { rejectUnauthorized: false };
}

export function getPool(): Pool | null {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return null;
  if (!pool) {
    pool = new Pool({ connectionString, max: 5, ssl: sslFor(connectionString) });
    pool.on("error", (error) => console.error("[db] idle client error:", error.message));
  }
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

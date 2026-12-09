// Applies the SQL files in drizzle/ in filename order, once each, tracked in
// app_migrations. The files are generated from drizzle/schema.ts by
// `pnpm db:generate`, so the schema file stays the single source of truth.
import fs from "node:fs";
import path from "node:path";
import type { Pool } from "pg";

function migrationsDir(): string {
  return path.resolve(process.cwd(), "drizzle");
}

export async function runMigrations(pool: Pool): Promise<void> {
  const dir = migrationsDir();
  if (!fs.existsSync(dir)) {
    console.warn(`[migrate] no migrations directory at ${dir}, skipping`);
    return;
  }
  const files = fs.readdirSync(dir).filter((file) => file.endsWith(".sql")).sort();
  await pool.query("create table if not exists app_migrations (name text primary key, applied_at timestamptz not null default now())");
  const { rows } = await pool.query<{ name: string }>("select name from app_migrations");
  const applied = new Set(rows.map((row) => row.name));
  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(dir, file), "utf8");
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(sql);
      await client.query("insert into app_migrations (name) values ($1)", [file]);
      await client.query("commit");
      console.log(`[migrate] applied ${file}`);
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }
}

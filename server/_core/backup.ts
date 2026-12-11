// Backups and the human-readable Excel export.
//
// Supabase's free plan keeps no backups, and the Render free filesystem is
// ephemeral, so the only place that survives a redeploy is the database itself.
// Every dump is written into `system_backups` (bytea, gzipped SQL), the last 30
// are kept, and the app serves the newest one for download. Uploaded files live
// in `attachments` for the same reason: a file written to the Render disk would
// vanish on the next deploy.
//
// A dump is generated in-process (there is no pg_dump binary on the free
// runtime): table DDL plus INSERTs, one statement per marker, which is what the
// restore check replays into a throwaway schema.
import crypto from "crypto";
import zlib from "zlib";
import type { Pool } from "pg";

type Queryable = Pick<Pool, "query">;
import { buildWorkbook, type Cell, type Sheet } from "./xlsx";

const STATEMENT_SEPARATOR = "\n-- @@statement@@\n";
const RETENTION = 30;
const STALE_AFTER_HOURS = 20;

export type BackupMeta = {
  id: number;
  createdAt: string;
  kind: string;
  sizeBytes: number;
  tableCount: number;
  rowCount: number;
  sha256: string;
  restoreCheckedAt: string | null;
  restoreOk: boolean | null;
  restoreNote: string | null;
};

type Column = { name: string; type: string; notNull: boolean };

/** Creates the two system tables the app needs but drizzle does not describe. */
export async function ensureSystemTables(pool: Pool): Promise<void> {
  await pool.query(`CREATE TABLE IF NOT EXISTS system_backups (
    id serial PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    kind text NOT NULL DEFAULT 'nightly',
    app text,
    size_bytes integer NOT NULL,
    table_count integer NOT NULL,
    row_count integer NOT NULL,
    sha256 text NOT NULL,
    payload bytea NOT NULL,
    restore_checked_at timestamptz,
    restore_ok boolean,
    restore_note text
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS attachments (
    id text PRIMARY KEY,
    kind text NOT NULL,
    ref_id text,
    filename text NOT NULL,
    mime_type text NOT NULL,
    byte_size integer NOT NULL,
    sha256 text NOT NULL,
    data bytea NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS attachments_ref_idx ON attachments (kind, ref_id)`);
}

function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

function quoteLiteral(text: string): string {
  return `'${text.replace(/'/g, "''")}'`;
}

export function sqlLiteral(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "NULL";
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "boolean") return value ? "true" : "false";
  if (value instanceof Date) return quoteLiteral(value.toISOString());
  if (Buffer.isBuffer(value)) return `'\\x${value.toString("hex")}'`;
  if (Array.isArray(value)) return `ARRAY[${value.map(sqlLiteral).join(", ")}]`;
  if (typeof value === "object") return quoteLiteral(JSON.stringify(value));
  return quoteLiteral(String(value));
}

async function listTables(pool: Queryable): Promise<string[]> {
  const { rows } = await pool.query<{ tablename: string }>(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`,
  );
  return rows.map((row) => row.tablename);
}

async function tableColumns(pool: Queryable, table: string): Promise<Column[]> {
  const { rows } = await pool.query<{
    column_name: string;
    data_type: string;
    udt_name: string;
    character_maximum_length: number | null;
    numeric_precision: number | null;
    numeric_scale: number | null;
    is_nullable: string;
  }>(
    `SELECT column_name, data_type, udt_name, character_maximum_length, numeric_precision, numeric_scale, is_nullable
       FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = $1
      ORDER BY ordinal_position`,
    [table],
  );
  return rows.map((row) => {
    let type = row.data_type;
    if (type === "character varying" && row.character_maximum_length) type = `varchar(${row.character_maximum_length})`;
    if (type === "numeric" && row.numeric_precision) type = `numeric(${row.numeric_precision},${row.numeric_scale ?? 0})`;
    if (type === "timestamp with time zone") type = "timestamptz";
    if (type === "timestamp without time zone") type = "timestamp";
    if (type === "ARRAY") type = `${row.udt_name.replace(/^_/, "")}[]`;
    if (type === "USER-DEFINED") type = row.udt_name;
    return { name: row.column_name, type, notNull: row.is_nullable === "NO" };
  });
}

async function primaryKey(pool: Queryable, table: string): Promise<string[]> {
  const { rows } = await pool.query<{ column_name: string }>(
    `SELECT kcu.column_name
       FROM information_schema.table_constraints tc
       JOIN information_schema.key_column_usage kcu
         ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
      WHERE tc.table_schema = 'public' AND tc.table_name = $1 AND tc.constraint_type = 'PRIMARY KEY'
      ORDER BY kcu.ordinal_position`,
    [table],
  );
  return rows.map((row) => row.column_name);
}

/**
 * A complete SQL dump of the public schema, as text.
 *
 * Every business table is dumped with its rows. `system_backups` holds the
 * dumps themselves, so only its metadata is written here: restoring a database
 * from this file gets the record of which backups existed, without embedding a
 * backup inside a backup.
 */
export async function dumpDatabase(pool: Pool, appName = "ERP"): Promise<{ sql: string; tableCount: number; rowCount: number }> {
  // The delivery log is created lazily; make sure it exists so the dump always
  // carries it, even on a database that has never sent a copy.
  await ensureOffsiteTable(pool);
  const tables = (await listTables(pool)).filter((table) => table !== "system_backups");
  const statements: string[] = [];
  let rowCount = 0;

  for (const table of tables) {
    const columns = await tableColumns(pool, table);
    if (!columns.length) continue;
    const key = await primaryKey(pool, table);
    const columnSql = columns.map((column) => `${quoteIdent(column.name)} ${column.type}${column.notNull ? " NOT NULL" : ""}`).join(", ");
    const keySql = key.length ? `, PRIMARY KEY (${key.map(quoteIdent).join(", ")})` : "";
    statements.push(`CREATE TABLE ${quoteIdent(table)} (${columnSql}${keySql})`);

    const { rows } = await pool.query(`SELECT * FROM ${quoteIdent(table)}`);
    rowCount += rows.length;
    const columnList = columns.map((column) => quoteIdent(column.name)).join(", ");
    const batchSize = 100;
    for (let start = 0; start < rows.length; start += batchSize) {
      const batch = rows.slice(start, start + batchSize);
      const values = batch
        .map((row) => `(${columns.map((column) => sqlLiteral((row as Record<string, unknown>)[column.name])).join(", ")})`)
        .join(",\n  ");
      statements.push(`INSERT INTO ${quoteIdent(table)} (${columnList}) VALUES\n  ${values}`);
    }
  }

  // Metadata-only record of the in-database backups (no payload column).
  const backupMeta = await pool.query(
    `SELECT id, created_at, kind, app, size_bytes, table_count, row_count, sha256, restore_checked_at, restore_ok, restore_note
       FROM system_backups ORDER BY id`,
  );
  const metaColumns = [
    { name: "id", type: "integer", notNull: true },
    { name: "created_at", type: "timestamptz", notNull: true },
    { name: "kind", type: "text", notNull: true },
    { name: "app", type: "text", notNull: true },
    { name: "size_bytes", type: "integer", notNull: true },
    { name: "table_count", type: "integer", notNull: true },
    { name: "row_count", type: "integer", notNull: true },
    { name: "sha256", type: "text", notNull: true },
    { name: "restore_checked_at", type: "timestamptz", notNull: false },
    { name: "restore_ok", type: "boolean", notNull: false },
    { name: "restore_note", type: "text", notNull: false },
  ];
  statements.push(
    `CREATE TABLE ${quoteIdent("system_backups")} (${metaColumns
      .map((column) => `${quoteIdent(column.name)} ${column.type}${column.notNull ? " NOT NULL" : ""}`)
      .join(", ")}, PRIMARY KEY ("id"))`,
  );
  rowCount += backupMeta.rows.length;
  if (backupMeta.rows.length) {
    const columnList = metaColumns.map((column) => quoteIdent(column.name)).join(", ");
    for (let start = 0; start < backupMeta.rows.length; start += 100) {
      const batch = backupMeta.rows.slice(start, start + 100);
      const values = batch
        .map((row) => `(${metaColumns.map((column) => sqlLiteral((row as Record<string, unknown>)[column.name])).join(", ")})`)
        .join(",\n  ");
      statements.push(`INSERT INTO ${quoteIdent("system_backups")} (${columnList}) VALUES\n  ${values}`);
    }
  }
  const totalTables = tables.length + 1;

  const header = [
    `-- ${appName} database backup`,
    `-- created: ${new Date().toISOString()}`,
    `-- tables: ${totalTables}, rows: ${rowCount}`,
    `-- system_backups carries its record only (no dump payload); the copies themselves live on the owner's email`,
    `-- generated in-process by the app (no pg_dump on the free runtime)`,
    `SET client_encoding = 'UTF8';`,
  ].join("\n");

  return { sql: `${header}${STATEMENT_SEPARATOR}${statements.join(STATEMENT_SEPARATOR)}`, tableCount: totalTables, rowCount };
}

function mapMeta(row: Record<string, unknown>): BackupMeta {
  return {
    id: Number(row.id),
    createdAt: new Date(row.created_at as string).toISOString(),
    kind: String(row.kind),
    sizeBytes: Number(row.size_bytes),
    tableCount: Number(row.table_count),
    rowCount: Number(row.row_count),
    sha256: String(row.sha256),
    restoreCheckedAt: row.restore_checked_at ? new Date(row.restore_checked_at as string).toISOString() : null,
    restoreOk: row.restore_ok === null || row.restore_ok === undefined ? null : Boolean(row.restore_ok),
    restoreNote: (row.restore_note as string | null) ?? null,
  };
}

export async function runBackup(pool: Pool, kind: "nightly" | "manual" = "nightly", appName = "ERP"): Promise<BackupMeta> {
  await ensureSystemTables(pool);
  const { sql, tableCount, rowCount } = await dumpDatabase(pool, appName);
  const payload = zlib.gzipSync(Buffer.from(sql, "utf8"));
  const digest = crypto.createHash("sha256").update(payload).digest("hex");
  const { rows } = await pool.query(
    `INSERT INTO system_backups (kind, app, size_bytes, table_count, row_count, sha256, payload)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, created_at, kind, size_bytes, table_count, row_count, sha256, restore_checked_at, restore_ok, restore_note`,
    [kind, appName, payload.length, tableCount, rowCount, digest, payload],
  );
  await pool.query(
    `DELETE FROM system_backups WHERE id NOT IN (SELECT id FROM system_backups ORDER BY created_at DESC, id DESC LIMIT $1)`,
    [RETENTION],
  );
  const meta = mapMeta(rows[0] as Record<string, unknown>);
  console.log(`[backup] wrote ${kind} backup #${meta.id}: ${tableCount} tables, ${rowCount} rows, ${meta.sizeBytes} bytes gzipped`);
  return meta;
}

export async function latestBackup(pool: Pool): Promise<BackupMeta | null> {
  await ensureSystemTables(pool);
  const { rows } = await pool.query(
    `SELECT id, created_at, kind, size_bytes, table_count, row_count, sha256, restore_checked_at, restore_ok, restore_note
       FROM system_backups ORDER BY created_at DESC, id DESC LIMIT 1`,
  );
  return rows.length ? mapMeta(rows[0] as Record<string, unknown>) : null;
}

export async function recentBackups(pool: Pool, limit = 10): Promise<BackupMeta[]> {
  await ensureSystemTables(pool);
  const { rows } = await pool.query(
    `SELECT id, created_at, kind, size_bytes, table_count, row_count, sha256, restore_checked_at, restore_ok, restore_note
       FROM system_backups ORDER BY created_at DESC, id DESC LIMIT $1`,
    [limit],
  );
  return rows.map((row) => mapMeta(row as Record<string, unknown>));
}

export async function backupPayload(pool: Pool, id?: number): Promise<{ meta: BackupMeta; payload: Buffer } | null> {
  await ensureSystemTables(pool);
  const { rows } = await pool.query(
    `SELECT id, created_at, kind, size_bytes, table_count, row_count, sha256, restore_checked_at, restore_ok, restore_note, payload
       FROM system_backups ${id ? "WHERE id = $1" : ""} ORDER BY created_at DESC, id DESC LIMIT 1`,
    id ? [id] : [],
  );
  if (!rows.length) return null;
  const row = rows[0] as Record<string, unknown>;
  return { meta: mapMeta(row), payload: row.payload as Buffer };
}

/**
 * Replays a stored dump into a throwaway schema and compares row counts with
 * the live tables. It runs inside one transaction that is always rolled back,
 * so the schema disappears and nothing in `public` is touched.
 */
export async function runRestoreCheck(pool: Pool, backupId?: number): Promise<{ ok: boolean; note: string }> {
  const stored = await backupPayload(pool, backupId);
  if (!stored) return { ok: false, note: "no backup to check" };
  const sql = zlib.gunzipSync(stored.payload).toString("utf8");
  const statements = sql
    .split(STATEMENT_SEPARATOR)
    .map((statement) => statement.trim())
    .filter((statement) => statement && !statement.startsWith("--") && !/^SET\b/i.test(statement) && !/^DROP\b/i.test(statement));

  const client = await pool.connect();
  let note = "";
  let ok = false;
  try {
    await client.query("BEGIN");
    await client.query("CREATE SCHEMA restore_check");
    await client.query("SET LOCAL search_path TO restore_check");
    for (const statement of statements) {
      await client.query(statement);
    }
    const tables = await listTables(client);
    const mismatches: string[] = [];
    for (const table of tables) {
      const live = await client.query(`SELECT count(*)::int AS count FROM public.${quoteIdent(table)}`);
      const restored = await client.query(`SELECT count(*)::int AS count FROM restore_check.${quoteIdent(table)}`);
      const liveCount = Number(live.rows[0].count);
      const restoredCount = Number(restored.rows[0].count);
      if (liveCount !== restoredCount) mismatches.push(`${table}: live ${liveCount} vs restored ${restoredCount}`);
    }
    ok = mismatches.length === 0;
    note = ok
      ? `restored ${tables.length} tables and matched every row count`
      : `row counts differ: ${mismatches.join("; ")}`;
  } catch (error) {
    ok = false;
    note = `restore failed: ${(error as Error).message}`;
  } finally {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The rollback only matters for tidiness; the schema is scratch either way.
    }
    client.release();
  }

  await pool.query(`UPDATE system_backups SET restore_checked_at = now(), restore_ok = $1, restore_note = $2 WHERE id = $3`, [
    ok,
    note,
    stored.meta.id,
  ]);
  console.log(`[backup] restore check on backup #${stored.meta.id}: ${ok ? "ok" : "FAILED"} (${note})`);
  return { ok, note };
}

/** Runs once per boot: a nightly dump if the newest is old, then a restore check. */
export async function backupOnBoot(pool: Pool, appName = "ERP"): Promise<void> {
  await ensureSystemTables(pool);
  const latest = await latestBackup(pool);
  const ageHours = latest ? (Date.now() - new Date(latest.createdAt).getTime()) / 3_600_000 : Infinity;
  if (ageHours >= STALE_AFTER_HOURS) {
    await runBackup(pool, "nightly", appName);
  }
  const { rows } = await pool.query<{ id: number }>(
    `SELECT id FROM system_backups WHERE restore_checked_at IS NULL ORDER BY created_at DESC, id DESC LIMIT 1`,
  );
  if (rows.length) await runRestoreCheck(pool, Number(rows[0].id));
}

const NUMERIC_TYPE = /^(numeric|int|integer|smallint|bigint|real|double|decimal)/i;

function exportCell(value: unknown, type: string): Cell {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) return value.toISOString();
  if (Buffer.isBuffer(value)) return `<binary ${value.length} bytes>`;
  if (Array.isArray(value)) return value.join(", ");
  if (typeof value === "object") return JSON.stringify(value);
  if (NUMERIC_TYPE.test(type)) {
    const numeric = Number(value);
    return Number.isFinite(numeric) ? numeric : String(value);
  }
  if (typeof value === "boolean") return value ? "yes" : "no";
  return String(value);
}

/** One sheet per table: the human-readable copy of everything the app stores. */
export async function buildExportWorkbook(pool: Pool): Promise<Buffer> {
  const preferred = ["orders", "expenses", "products"];
  const tables = (await listTables(pool)).sort((left, right) => {
    const leftIndex = preferred.indexOf(left);
    const rightIndex = preferred.indexOf(right);
    if (leftIndex === -1 && rightIndex === -1) return left.localeCompare(right);
    if (leftIndex === -1) return 1;
    if (rightIndex === -1) return -1;
    return leftIndex - rightIndex;
  });

  const sheets: Sheet[] = [];
  for (const table of tables.filter((name) => name !== "system_backups")) {
    const columns = await tableColumns(pool, table);
    const { rows } = await pool.query(`SELECT * FROM ${quoteIdent(table)}`);
    sheets.push({
      name: table,
      header: columns.map((column) => column.name),
      rows: rows.map((row) =>
        columns.map((column) => exportCell((row as Record<string, unknown>)[column.name], column.type)),
      ),
    });
  }

  // The SQL dump includes a metadata-only system_backups table (without its
  // large payload column). Mirror that exact table definition and row set in
  // the workbook so the two recoverable copies have matching table coverage,
  // without copying backup payloads into the human-readable export.
  const backupMetaColumns: Column[] = [
    { name: "id", type: "integer", notNull: true },
    { name: "created_at", type: "timestamptz", notNull: true },
    { name: "kind", type: "text", notNull: true },
    { name: "app", type: "text", notNull: false },
    { name: "size_bytes", type: "integer", notNull: true },
    { name: "table_count", type: "integer", notNull: true },
    { name: "row_count", type: "integer", notNull: true },
    { name: "sha256", type: "text", notNull: true },
    { name: "restore_checked_at", type: "timestamptz", notNull: false },
    { name: "restore_ok", type: "boolean", notNull: false },
    { name: "restore_note", type: "text", notNull: false },
  ];
  const backupMeta = await pool.query(
    `SELECT id, created_at, kind, app, size_bytes, table_count, row_count, sha256, restore_checked_at, restore_ok, restore_note
       FROM system_backups ORDER BY id`,
  );
  sheets.push({
    name: "system_backups",
    header: backupMetaColumns.map((column) => column.name),
    rows: backupMeta.rows.map((row) =>
      backupMetaColumns.map((column) => exportCell((row as Record<string, unknown>)[column.name], column.type)),
    ),
  });
  if (!sheets.length) sheets.push({ name: "empty", header: ["no tables"], rows: [] });
  return buildWorkbook(sheets);
}

// ---------------------------------------------------------------------------
// Off-database copies.
//
// A dump stored in the same database shares its fate. The nightly job pulls the
// dump and the Excel export through the token routes in dataRoutes, mails them
// to the owner's own inbox, then writes down what actually landed here. The
// Backups screen reads this row so it can state the truth about the safety net
// instead of implying one exists.
export type OffsiteDelivery = {
  id: number;
  createdAt: string;
  channel: string;
  recipient: string;
  sentBy: string | null;
  dumpFilename: string | null;
  exportFilename: string | null;
  dumpBytes: number | null;
  exportBytes: number | null;
  messageId: string | null;
  tableCount: number | null;
  rowCount: number | null;
  note: string | null;
};

export async function ensureOffsiteTable(pool: Pool): Promise<void> {
  await pool.query(`CREATE TABLE IF NOT EXISTS offsite_deliveries (
    id serial PRIMARY KEY,
    created_at timestamptz NOT NULL DEFAULT now(),
    channel text NOT NULL,
    recipient text NOT NULL,
    sent_by text,
    dump_filename text,
    export_filename text,
    dump_bytes integer,
    export_bytes integer,
    message_id text,
    table_count integer,
    row_count integer,
    note text
  )`);
}

export async function lastOffsiteDelivery(pool: Pool): Promise<OffsiteDelivery | null> {
  await ensureOffsiteTable(pool);
  const { rows } = await pool.query(
    `SELECT id, created_at, channel, recipient, sent_by, dump_filename, export_filename,
            dump_bytes, export_bytes, message_id, table_count, row_count, note
       FROM offsite_deliveries ORDER BY created_at DESC LIMIT 1`,
  );
  if (!rows.length) return null;
  const row = rows[0] as Record<string, unknown>;
  return {
    id: Number(row.id),
    createdAt: new Date(row.created_at as string).toISOString(),
    channel: String(row.channel),
    recipient: String(row.recipient),
    sentBy: (row.sent_by as string) ?? null,
    dumpFilename: (row.dump_filename as string) ?? null,
    exportFilename: (row.export_filename as string) ?? null,
    dumpBytes: row.dump_bytes === null ? null : Number(row.dump_bytes),
    exportBytes: row.export_bytes === null ? null : Number(row.export_bytes),
    messageId: (row.message_id as string) ?? null,
    tableCount: row.table_count === null ? null : Number(row.table_count),
    rowCount: row.row_count === null ? null : Number(row.row_count),
    note: (row.note as string) ?? null,
  };
}

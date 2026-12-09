// Data-safety routes: the backup download, a manual backup, the Excel export,
// and upload storage. Everything here needs the team session cookie; nothing is
// public, because a dump or an upload is the whole business in one file.
import crypto from "crypto";
import zlib from "zlib";
import express, { type Express, type Request, type Response } from "express";
import { sessionFromRequest } from "./auth";
import { ENV } from "./env";
import { buildExportWorkbook, backupPayload, dumpDatabase, runBackup, ensureSystemTables } from "./backup";
import { buildOwnerReport, ownerPrintHtml, ownerWorkbook } from "./ownerReport";
import { getPool } from "../db";

function slug(text: string): string {
  return (text || "erp").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "erp";
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
}

function requireSession(req: Request, res: Response): boolean {
  if (sessionFromRequest(req)) return true;
  res.status(401).json({ error: "Sign in first." });
  return false;
}

export function registerDataRoutes(app: Express): void {
  app.get("/api/backup/latest", async (req, res) => {
    if (!requireSession(req, res)) return;
    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: "Database is not configured." });
      return;
    }
    try {
      const stored = await backupPayload(pool);
      if (!stored) {
        res.status(404).json({ error: "No backup has run yet." });
        return;
      }
      const filename = `${slug(ENV.appName)}-backup-${stored.meta.createdAt.slice(0, 10)}.sql.gz`;
      res.setHeader("Content-Type", "application/gzip");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.setHeader("X-Backup-Id", String(stored.meta.id));
      res.send(stored.payload);
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  app.post("/api/backup/run", async (req, res) => {
    if (!requireSession(req, res)) return;
    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: "Database is not configured." });
      return;
    }
    try {
      const meta = await runBackup(pool, "manual", ENV.appName);
      res.json(meta);
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  app.get("/api/export.xlsx", async (req, res) => {
    if (!requireSession(req, res)) return;
    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: "Database is not configured." });
      return;
    }
    try {
      const workbook = await buildExportWorkbook(pool);
      const filename = `${slug(ENV.appName)}-export-${stamp()}.xlsx`;
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(workbook);
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  // The owner's report, read from the app's own tables. Two files (Arabic and
  // English) and a print-ready page, so it can be filed or handed over.
  app.get("/api/report/owner.xlsx", async (req, res) => {
    if (!requireSession(req, res)) return;
    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: "Database is not configured." });
      return;
    }
    try {
      const lang = req.query.lang === "en" ? "en" : "ar";
      const report = await buildOwnerReport(pool, typeof req.query.month === "string" ? req.query.month : undefined);
      const filename = `${slug(ENV.appName)}-owner-${report.month}-${lang}.xlsx`;
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(ownerWorkbook(report, lang));
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  app.get("/api/report/owner.html", async (req, res) => {
    if (!requireSession(req, res)) return;
    const pool = getPool();
    if (!pool) {
      res.status(503).send("Database is not configured.");
      return;
    }
    try {
      const lang = req.query.lang === "en" ? "en" : "ar";
      const report = await buildOwnerReport(pool, typeof req.query.month === "string" ? req.query.month : undefined);
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.send(ownerPrintHtml(report, lang, ENV.appName));
    } catch (error) {
      res.status(500).send((error as Error).message);
    }
  });

  // Uploads go into Postgres, never onto the Render disk: the free filesystem is
  // wiped on every deploy. Body is JSON with a base64 payload so a screenshot
  // from a phone can post it directly.
  app.post("/api/attachments", express.json({ limit: "12mb" }), async (req, res) => {
    if (!requireSession(req, res)) return;
    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: "Database is not configured." });
      return;
    }
    const body = req.body as { kind?: unknown; refId?: unknown; filename?: unknown; mimeType?: unknown; dataBase64?: unknown };
    const kind = typeof body.kind === "string" ? body.kind.trim() : "";
    const filename = typeof body.filename === "string" ? body.filename.trim() : "";
    const mimeType = typeof body.mimeType === "string" ? body.mimeType.trim() : "application/octet-stream";
    const dataBase64 = typeof body.dataBase64 === "string" ? body.dataBase64 : "";
    if (!kind || !filename || !dataBase64) {
      res.status(400).json({ error: "kind, filename and dataBase64 are required." });
      return;
    }
    try {
      const data = Buffer.from(dataBase64, "base64");
      if (!data.length) {
        res.status(400).json({ error: "The file was empty." });
        return;
      }
      await ensureSystemTables(pool);
      const id = `att-${crypto.randomBytes(8).toString("hex")}`;
      const digest = crypto.createHash("sha256").update(data).digest("hex");
      await pool.query(
        `INSERT INTO attachments (id, kind, ref_id, filename, mime_type, byte_size, sha256, data)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, kind, typeof body.refId === "string" ? body.refId : null, filename, mimeType, data.length, digest, data],
      );
      res.json({ id, byteSize: data.length, sha256: digest });
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  app.get("/api/attachments/:id", async (req, res) => {
    if (!requireSession(req, res)) return;
    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: "Database is not configured." });
      return;
    }
    try {
      const { rows } = await pool.query(`SELECT filename, mime_type, data FROM attachments WHERE id = $1`, [req.params.id]);
      if (!rows.length) {
        res.status(404).json({ error: "No such attachment." });
        return;
      }
      const row = rows[0] as { filename: string; mime_type: string; data: Buffer };
      res.setHeader("Content-Type", row.mime_type);
      res.setHeader("Content-Disposition", `inline; filename="${row.filename.replace(/"/g, "")}"`);
      res.send(row.data);
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  // ---- Off-database copies -------------------------------------------------
  // A dump that lives in the same database shares its fate. These routes let a
  // scheduled job pull the nightly dump and the Excel export out of the app with
  // OFFSITE_TOKEN (no human password), mail them to the owner's own inbox, and
  // post back what actually landed so the Backups screen can state the truth
  // instead of implying it.
  const offsiteToken = (process.env.OFFSITE_TOKEN ?? "").trim();

  function requireOffsiteToken(req: Request, res: Response): boolean {
    if (!offsiteToken) {
      res.status(503).json({ error: "OFFSITE_TOKEN is not set on the server." });
      return false;
    }
    const given = (typeof req.query.token === "string" ? req.query.token : "") || req.get("x-offsite-token") || "";
    const a = Buffer.from(given);
    const b = Buffer.from(offsiteToken);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(401).json({ error: "Bad token." });
      return false;
    }
    return true;
  }

  async function ensureOffsiteTable(pool: NonNullable<ReturnType<typeof getPool>>): Promise<void> {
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

  app.get("/api/offsite/manifest", async (req, res) => {
    if (!requireOffsiteToken(req, res)) return;
    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: "Database is not configured." });
      return;
    }
    try {
      const { sql, tableCount, rowCount } = await dumpDatabase(pool, ENV.appName);
      const gz = zlib.gzipSync(Buffer.from(sql, "utf8"));
      const workbook = await buildExportWorkbook(pool);
      res.json({
        app: ENV.appName,
        generatedAt: new Date().toISOString(),
        tableCount,
        rowCount,
        dumpBytes: gz.length,
        exportBytes: workbook.length,
        dumpSha256: crypto.createHash("sha256").update(gz).digest("hex"),
        exportSha256: crypto.createHash("sha256").update(workbook).digest("hex"),
      });
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  app.get("/api/offsite/dump.sql.gz", async (req, res) => {
    if (!requireOffsiteToken(req, res)) return;
    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: "Database is not configured." });
      return;
    }
    try {
      const { sql } = await dumpDatabase(pool, ENV.appName);
      const gz = zlib.gzipSync(Buffer.from(sql, "utf8"));
      const filename = `${slug(ENV.appName)}-backup-${stamp()}.sql.gz`;
      res.setHeader("Content-Type", "application/gzip");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(gz);
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  app.get("/api/offsite/export.xlsx", async (req, res) => {
    if (!requireOffsiteToken(req, res)) return;
    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: "Database is not configured." });
      return;
    }
    try {
      const workbook = await buildExportWorkbook(pool);
      const filename = `${slug(ENV.appName)}-export-${stamp()}.xlsx`;
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
      res.send(workbook);
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  app.post("/api/offsite/record", express.json({ limit: "64kb" }), async (req, res) => {
    if (!requireOffsiteToken(req, res)) return;
    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: "Database is not configured." });
      return;
    }
    const body = req.body as Record<string, unknown>;
    const str = (key: string): string | null => (typeof body[key] === "string" && (body[key] as string).trim() ? (body[key] as string).trim() : null);
    const num = (key: string): number | null => (typeof body[key] === "number" && Number.isFinite(body[key] as number) ? (body[key] as number) : null);
    try {
      await ensureOffsiteTable(pool);
      const { rows } = await pool.query(
        `INSERT INTO offsite_deliveries (channel, recipient, sent_by, dump_filename, export_filename,
           dump_bytes, export_bytes, message_id, table_count, row_count, note)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, created_at`,
        [str("channel") ?? "email", str("recipient") ?? "", str("sentBy"), str("dumpFilename"), str("exportFilename"),
         num("dumpBytes"), num("exportBytes"), str("messageId"), num("tableCount"), num("rowCount"), str("note")],
      );
      res.json({ id: rows[0].id, createdAt: rows[0].created_at });
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

  app.get("/api/offsite/last", async (req, res) => {
    if (!requireOffsiteToken(req, res)) return;
    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: "Database is not configured." });
      return;
    }
    try {
      await ensureOffsiteTable(pool);
      const { rows } = await pool.query(
        `SELECT id, created_at, channel, recipient, sent_by, dump_filename, export_filename,
                dump_bytes, export_bytes, message_id, table_count, row_count, note
           FROM offsite_deliveries ORDER BY created_at DESC LIMIT 1`,
      );
      res.json({ delivery: rows[0] ?? null });
    } catch (error) {
      res.status(500).json({ error: (error as Error).message });
    }
  });

}

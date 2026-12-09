// One shared password for the whole team. No per-person accounts, so the app
// cannot record who entered what: that tradeoff is deliberate and documented.
import crypto from "crypto";
import type { Express, Request, Response } from "express";
import { COOKIE_NAME } from "@shared/const";
import { getPool } from "../db";
import { ENV } from "./env";

const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days
const ATTEMPT_LIMIT = 8;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000;

export type SessionUser = {
  id: number;
  openId: string;
  name: string;
  email: string | null;
  role: "admin";
};

export const SHARED_USER: SessionUser = {
  id: 1,
  openId: "shared",
  name: `${ENV.appName} team`,
  email: null,
  role: "admin",
};

const attempts = new Map<string, { count: number; firstAt: number }>();

function secret(): string {
  return ENV.sessionSecret || (ENV.isProduction ? "" : "dev-only-insecure-secret");
}

// The password the team signs in with lives in the database once someone
// changes it, so the hash is cached here for the synchronous token check. The
// cookie is signed with a key derived from that hash, which means changing the
// password invalidates every session issued under the old one.
let cachedHash: string | null = null;
let cachedSigningKey: string | null = null;

function deriveSigningKey(): string {
  const base = secret();
  return cachedHash ? crypto.createHmac("sha256", base).update(cachedHash).digest("base64url") : base;
}

function signingKey(): string {
  if (!cachedSigningKey) cachedSigningKey = deriveSigningKey();
  return cachedSigningKey;
}

function refreshSigningKey(): void {
  cachedSigningKey = deriveSigningKey();
}

/** Loads the team password hash (if any) and prepares the signing key. */
export async function initAuth(): Promise<void> {
  const pool = getPool();
  if (!pool) {
    refreshSigningKey();
    return;
  }
  await pool.query(
    "create table if not exists app_settings (key text primary key, value text not null, updated_at timestamptz not null default now())",
  );
  const { rows } = await pool.query<{ value: string }>("select value from app_settings where key = 'team_password_hash'");
  cachedHash = rows.length ? rows[0].value : null;
  // A password that lives only in an environment variable cannot be changed or
  // seen by the team, and a change made anywhere else would be silently
  // ignored. So the environment value is used once, at first boot, to seed the
  // row; after that the database row is the only thing sign-in reads.
  if (!cachedHash && ENV.appPassword) {
    const seeded = hashPassword(ENV.appPassword);
    await pool.query(
      `insert into app_settings (key, value, updated_at) values ('team_password_hash', $1, now())
       on conflict (key) do nothing`,
      [seeded],
    );
    const confirm = await pool.query<{ value: string }>("select value from app_settings where key = 'team_password_hash'");
    cachedHash = confirm.rows.length ? confirm.rows[0].value : seeded;
    console.log("[auth] seeded team_password_hash from APP_PASSWORD; sign-in now reads only the database");
  }
  refreshSigningKey();
  console.log(
    cachedHash
      ? "[auth] the team password is the one set inside the app"
      : "[auth] NO team password is set: sign-in is refused until one is set in the database",
  );
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, salt, expected] = stored.split(":");
  if (scheme !== "scrypt" || !salt || !expected) return false;
  const derived = crypto.scryptSync(password, salt, 64);
  const saved = Buffer.from(expected, "hex");
  if (saved.length !== derived.length) return false;
  return crypto.timingSafeEqual(saved, derived);
}

function sign(value: string): string {
  return crypto.createHmac("sha256", signingKey()).update(value).digest("base64url");
}

export function issueToken(): string {
  const payload = Buffer.from(JSON.stringify({ iat: Date.now(), sub: "shared" })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

function tokenIsValid(token: string | null): boolean {
  if (!token) return false;
  const [payload, mac] = token.split(".");
  if (!payload || !mac) return false;
  const expected = sign(payload);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  if (!crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { iat?: number };
    return Date.now() - Number(data.iat ?? 0) < SESSION_MAX_AGE_SECONDS * 1000;
  } catch {
    return false;
  }
}

export function readCookie(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export function sessionFromRequest(req: Request): SessionUser | null {
  return tokenIsValid(readCookie(req, COOKIE_NAME)) ? SHARED_USER : null;
}

export function setSessionCookie(res: Response): void {
  res.cookie(COOKIE_NAME, issueToken(), {
    httpOnly: true,
    sameSite: "lax",
    secure: ENV.isProduction,
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS * 1000,
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(COOKIE_NAME, { httpOnly: true, sameSite: "lax", secure: ENV.isProduction, path: "/" });
}

async function passwordMatches(candidate: string): Promise<boolean> {
  // Only the database row counts. There is no quiet fallback: a workspace with
  // no password set refuses every sign-in rather than accepting a value the
  // team cannot see or change.
  //
  // The row is read on every attempt. The copy loaded at boot is used only when
  // the database cannot be reached, because a cached hash meant a password
  // changed anywhere except inside this running process was silently ignored
  // until the next restart.
  const pool = getPool();
  let stored: string | null = cachedHash;
  if (pool) {
    try {
      const { rows } = await pool.query<{ value: string }>("select value from app_settings where key = 'team_password_hash'");
      stored = rows.length ? rows[0].value : null;
      if (stored && stored !== cachedHash) {
        cachedHash = stored;
        refreshSigningKey();
        console.log("[auth] team password hash changed in the database; sign-in now uses the new one");
      }
    } catch (error) {
      console.error("[auth] could not read the password hash, using the copy loaded at boot:", (error as Error).message);
    }
  }
  if (!stored) return false;
  return verifyPassword(candidate, stored);
}

export function passwordSource(): "database" | "environment" {
  return cachedHash ? "database" : "environment";
}

function clientKey(req: Request): string {
  return req.ip || req.socket.remoteAddress || "unknown";
}

function tooManyAttempts(key: string): boolean {
  const entry = attempts.get(key);
  if (!entry) return false;
  if (Date.now() - entry.firstAt > ATTEMPT_WINDOW_MS) {
    attempts.delete(key);
    return false;
  }
  return entry.count >= ATTEMPT_LIMIT;
}

function recordFailure(key: string): void {
  const entry = attempts.get(key);
  if (!entry || Date.now() - entry.firstAt > ATTEMPT_WINDOW_MS) {
    attempts.set(key, { count: 1, firstAt: Date.now() });
    return;
  }
  entry.count += 1;
}

export function registerAuthRoutes(app: Express): void {
  app.post("/api/auth/login", async (req, res) => {
    const key = clientKey(req);
    if (tooManyAttempts(key)) {
      res.status(429).json({ error: "Too many attempts. Wait a few minutes and try again." });
      return;
    }
    if (passwordSource() === "environment") {
      // No team password row exists. Refuse clearly instead of accepting an
      // environment value the team cannot see or change.
      res.status(503).json({
        error: "This workspace has no team password set. An administrator must set one in the database (app_settings key team_password_hash).",
      });
      return;
    }
    const body = req.body as { password?: unknown } | undefined;
    const password = typeof body?.password === "string" ? body.password : "";
    if (!(await passwordMatches(password))) {
      recordFailure(key);
      res.status(401).json({ error: "Wrong password." });
      return;
    }
    attempts.delete(key);
    setSessionCookie(res);
    res.json({ ok: true });
  });

  // Change the team password. Signed-in only, no email reset: if the password
  // is lost, it is reset on the server by clearing the stored hash.
  app.post("/api/auth/password", async (req, res) => {
    if (!sessionFromRequest(req)) {
      res.status(401).json({ error: "Sign in first." });
      return;
    }
    const body = req.body as { current?: unknown; next?: unknown } | undefined;
    const current = typeof body?.current === "string" ? body.current : "";
    const next = typeof body?.next === "string" ? body.next : "";
    if (!(await passwordMatches(current))) {
      res.status(403).json({ error: "The current password is wrong." });
      return;
    }
    if (next.trim().length < 8) {
      res.status(400).json({ error: "Use at least 8 characters." });
      return;
    }
    if (next === current) {
      res.status(400).json({ error: "The new password has to be different." });
      return;
    }
    const pool = getPool();
    if (!pool) {
      res.status(503).json({ error: "The database is not configured." });
      return;
    }
    const hash = hashPassword(next);
    await pool.query(
      `insert into app_settings (key, value, updated_at) values ('team_password_hash', $1, now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [hash],
    );
    cachedHash = hash;
    refreshSigningKey();
    // A fresh cookie for this device; every other session is now invalid.
    setSessionCookie(res);
    console.log("[auth] team password changed from inside the app");
    res.json({ ok: true, signedOutOtherDevices: true });
  });

  app.post("/api/auth/logout", (_req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });
}

// One shared password for the whole team. No per-person accounts, so the app
// cannot record who entered what: that tradeoff is deliberate and documented.
import crypto from "crypto";
import type { Express, Request, Response } from "express";
import { COOKIE_NAME } from "@shared/const";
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

function sign(value: string): string {
  return crypto.createHmac("sha256", secret()).update(value).digest("base64url");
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

function passwordMatches(candidate: string): boolean {
  const expected = ENV.appPassword;
  if (!expected) return false;
  const a = Buffer.from(String(candidate));
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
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
  app.post("/api/auth/login", (req, res) => {
    const key = clientKey(req);
    if (tooManyAttempts(key)) {
      res.status(429).json({ error: "Too many attempts. Wait a few minutes and try again." });
      return;
    }
    if (!ENV.appPassword) {
      res.status(500).json({ error: "APP_PASSWORD is not set on the server." });
      return;
    }
    const body = req.body as { password?: unknown } | undefined;
    const password = typeof body?.password === "string" ? body.password : "";
    if (!passwordMatches(password)) {
      recordFailure(key);
      res.status(401).json({ error: "Wrong password." });
      return;
    }
    attempts.delete(key);
    setSessionCookie(res);
    res.json({ ok: true });
  });

  app.post("/api/auth/logout", (_req, res) => {
    clearSessionCookie(res);
    res.json({ ok: true });
  });
}

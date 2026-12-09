// Values are read at use time so a missing variable surfaces where it is used.
export const ENV = {
  get databaseUrl() { return process.env.DATABASE_URL ?? ""; },
  get appPassword() { return process.env.APP_PASSWORD ?? ""; },
  get sessionSecret() { return process.env.SESSION_SECRET ?? ""; },
  /** A permanent admin token, if one was ever pasted. The app below is the preferred path. */
  get shopifyToken() { return (process.env.SHOPIFY_ADMIN_API_TOKEN ?? "").trim(); },
  /** The Dev Dashboard app that issues short-lived tokens on demand. */
  get shopifyClientId() { return (process.env.SHOPIFY_CLIENT_ID ?? "").trim(); },
  get shopifyClientSecret() { return (process.env.SHOPIFY_CLIENT_SECRET ?? "").trim(); },
  get runMigrations() { return process.env.RUN_MIGRATIONS !== "false"; },
  get isProduction() { return process.env.NODE_ENV === "production"; },
  // Branding: one build serves every workspace, so the name lives in the env.
  get appName() { return (process.env.APP_NAME ?? "").trim() || "Be Native"; },
  get appSubtitle() { return (process.env.APP_SUBTITLE ?? "").trim() || "Operations ERP"; },
  get storeDomain() { return (process.env.STORE_DOMAIN ?? "").trim(); },
  get currency() { return (process.env.CURRENCY ?? "").trim() || "EGP"; },
  get geminiKey() { return (process.env.GEMINI_API_KEY ?? "").trim(); },
  get geminiModel() { return (process.env.GEMINI_MODEL ?? "").trim() || "gemini-3.5-flash-lite"; },
  get shopifyWebhookSecret() { return (process.env.SHOPIFY_WEBHOOK_SECRET ?? "").trim(); },
  get shopifyStore() { return (process.env.SHOPIFY_STORE ?? "").trim() || "31b1d6-2.myshopify.com"; },
};

function initialsOf(name: string) {
  const words = name.split(/\s+/).filter(Boolean);
  if (words.length === 0) return "ERP";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

/** The object the client reads from window.__BRAND__. */
export function brandPayload() {
  return {
    name: ENV.appName,
    subtitle: ENV.appSubtitle,
    storeDomain: ENV.storeDomain,
    currency: ENV.currency,
    initials: initialsOf(ENV.appName),
  };
}

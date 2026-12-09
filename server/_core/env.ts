// Values are read at use time so a missing variable surfaces where it is used.
export const ENV = {
  get databaseUrl() { return process.env.DATABASE_URL ?? ""; },
  get appPassword() { return process.env.APP_PASSWORD ?? ""; },
  get sessionSecret() { return process.env.SESSION_SECRET ?? ""; },
  get shopifyToken() { return process.env.SHOPIFY_ADMIN_API_TOKEN ?? ""; },
  get runMigrations() { return process.env.RUN_MIGRATIONS !== "false"; },
  get isProduction() { return process.env.NODE_ENV === "production"; },
};

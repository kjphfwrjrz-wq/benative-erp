import "dotenv/config";
import { getPool } from "../server/db";
import { runMigrations } from "../server/_core/migrate";

const pool = getPool();
if (!pool) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}
try {
  await runMigrations(pool);
  console.log("migrations up to date");
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  await pool.end();
}

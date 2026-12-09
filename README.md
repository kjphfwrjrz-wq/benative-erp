# Be Native ERP

The Be Native operations workspace: orders, expenses, the tracker inventory, and
a read-only Shopify sync. Rebuilt from the recovered Manus project so it runs on
free hosting with a plain Postgres database.

## What changed from the Manus version

| Manus | Here |
| --- | --- |
| Manus OAuth login (`/api/oauth/callback`, `sdk.authenticateRequest`) | One shared team password (`/api/auth/login`), signed HttpOnly cookie, 30 days |
| MySQL + `drizzle-orm/mysql2` | Postgres + `drizzle-orm/node-postgres` |
| Orders and expenses in browser `localStorage` | Rows in Postgres through tRPC |
| Manus hosted LLM assistant (`gpt-6-astra`) | Removed. It needs a paid model API; the free stack has none |
| Manus storage proxy and S3 helpers | Removed. Nothing uploaded files |
| Manus notification / heartbeat / map / voice helpers | Removed. Unused template code |
| `/api/platform/config.js` and `window.__MANUS_CONFIG__` | Removed |

## Layout

- `client/` React 19 + Vite 7 + Tailwind 4 front end (`src/pages/Home.tsx` is the workspace, `src/pages/Login.tsx` the sign-in screen).
- `server/_core/` server plumbing: `auth.ts` (shared password), `context.ts`, `trpc.ts`, `migrate.ts`, `index.ts` (Express entry), `vite.ts`.
- `server/routers.ts` the tRPC API: `orders`, `expenses`, `shopify.sync`, `auth`.
- `drizzle/schema.ts` the Postgres schema. `drizzle/*.sql` are generated from it and applied on boot.

## Scripts

```
pnpm dev            # Vite + Express in watch mode
pnpm build          # client bundle + server bundle into dist/
pnpm start          # run the built server
pnpm check          # tsc --noEmit
pnpm db:generate    # regenerate drizzle/*.sql from drizzle/schema.ts
pnpm db:migrate     # apply pending SQL files by hand
```

Migrations also run automatically at server start unless `RUN_MIGRATIONS=false`.

## Environment

Copy `.env.example` to `.env`:

- `DATABASE_URL` Postgres connection string.
- `APP_PASSWORD` the shared team password. Without it nobody can sign in.
- `SESSION_SECRET` signs the session cookie.
- `SHOPIFY_ADMIN_API_TOKEN` optional, only for the Shopify sync button.

Deployment steps are in `DEPLOY.md`.

## Connecting to the database from a shell

The direct host (`db.<project-ref>.supabase.co`) resolves to IPv6 only, which
many sandboxes and CI runners cannot reach. Use the Supavisor pooler instead,
which has IPv4 addresses:

```
host=aws-0-eu-central-1.pooler.supabase.com port=5432 dbname=postgres \
user=postgres.<project-ref> sslmode=require
```

The region prefix must match the project's region (the Benative project is in
`eu-central-1`, Frankfurt). The password is the project's database password,
kept in the vault; never commit it.

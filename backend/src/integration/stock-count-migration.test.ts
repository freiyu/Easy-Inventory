// Counts made by the first design (one open session, approve or cancel) become named live counts.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { clientFor, dropAllTables } from "./global-setup";

const url = process.env.RESTORE_DATABASE_URL!;
const dir = path.join(process.env.DATA_DIR!, "upgrade-counts");
const BEFORE = "20261203010000_stock_counts";
let db: ReturnType<typeof clientFor>;
const deploy = (...args: string[]) =>
  execFileSync("npx", ["prisma", "migrate", "deploy", ...args], { env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: "1" }, stdio: "pipe" });

beforeAll(async () => {
  await dropAllTables(url);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(path.join(dir, "migrations"), { recursive: true });
  for (const name of readdirSync("prisma/migrations")) {
    if (name <= BEFORE || name === "migration_lock.toml") cpSync(`prisma/migrations/${name}`, path.join(dir, "migrations", name), { recursive: true });
  }
  cpSync("prisma/schema.prisma", path.join(dir, "schema.prisma"));
  writeFileSync(path.join(dir, "prisma.config.ts"),
    'import { defineConfig, env } from "prisma/config";\nexport default defineConfig({ schema: "schema.prisma", migrations: { path: "migrations" }, datasource: { url: env("DATABASE_URL") } });\n');
  deploy("--config", path.join(dir, "prisma.config.ts"));

  db = clientFor(url);
  const run = (sql: string) => db.$executeRawUnsafe(sql);
  await run("INSERT INTO users (id, name, email, password_hash, role_id, updated_at) VALUES (1, 'Admin', 'a@test.example', 'x', 1, NOW())");
  await run("INSERT INTO categories (id, name, code, description, updated_at) VALUES (1, 'Area', 'ARE', '', NOW())");
  await run("INSERT INTO items (id, code, name, category_id, unit, notes, updated_at) VALUES (1, 'ARE-1', 'A', 1, 'pcs', '', NOW()), (2, 'ARE-2', 'B', 1, 'pcs', '', NOW())");
  await run(`INSERT INTO stock_counts (id, count_number, status, open_guard, scope, scope_label, created_by, closed_by, closed_at) VALUES
    (1, 'SO-1', 'Approved', NULL, 'all', '', 1, 1, '2026-12-01 10:00:00'), (2, 'SO-2', 'Open', 1, 'category', 'Area', 1, NULL, NULL), (3, 'SO-3', 'Cancelled', NULL, 'all', '', 1, 1, '2026-12-02 10:00:00')`);
  await run(`INSERT INTO stock_count_items (count_id, item_id, system_stock, counted, counted_at) VALUES
    (1, 1, 5, 4, NOW()), (1, 2, NULL, NULL, NULL), (2, 1, 3, 7, NOW()), (3, 2, 1, 2, NOW())`);
  deploy();
}, 120_000);

afterAll(async () => {
  await db?.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

test("an approved session keeps its result as one save; only the open one keeps its typed counts", async () => {
  const counts = await db.stockCount.findMany({ orderBy: { id: "asc" }, include: { lines: { orderBy: { itemId: "asc" } }, saves: { include: { lines: true } } } });
  expect(counts.map((c) => [c.name, c.lines.map((l) => l.counted)])).toEqual([["SO-1", [null, null]], ["SO-2", [7]], ["SO-3", [null]]]);
  expect(counts.map((c) => c.saves.length)).toEqual([1, 0, 0]);
  expect(counts[0].saves[0].lines.map((l) => [l.itemId, l.systemStock, l.counted])).toEqual([[1, 5, 4]]);
});

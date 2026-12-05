// v1.3 phase 13: a database built by 1.3.1 (its migrations only) upgraded to the current schema keeps its data;
// no item becomes serialized and no purchase request gets a supplier.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { clientFor, dropAllTables } from "./global-setup";

const url = process.env.RESTORE_DATABASE_URL!;
const dir = path.join(process.env.DATA_DIR!, "upgrade-1.3.1");
const LAST_OF_1_3_1 = "20261203020000_live_stock_counts";
let db: ReturnType<typeof clientFor>;
const deploy = (...args: string[]) =>
  execFileSync("npx", ["prisma", "migrate", "deploy", ...args], { env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: "1" }, stdio: "pipe" });

beforeAll(async () => {
  await dropAllTables(url);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(path.join(dir, "migrations"), { recursive: true });
  for (const name of readdirSync("prisma/migrations")) {
    if (name <= LAST_OF_1_3_1 || name === "migration_lock.toml") cpSync(`prisma/migrations/${name}`, path.join(dir, "migrations", name), { recursive: true });
  }
  cpSync("prisma/schema.prisma", path.join(dir, "schema.prisma"));
  writeFileSync(path.join(dir, "prisma.config.ts"),
    'import { defineConfig, env } from "prisma/config";\nexport default defineConfig({ schema: "schema.prisma", migrations: { path: "migrations" }, datasource: { url: env("DATABASE_URL") } });\n');
  deploy("--config", path.join(dir, "prisma.config.ts"));

  db = clientFor(url);
  const run = (sql: string) => db.$executeRawUnsafe(sql);
  await run("INSERT INTO users (id, name, email, password_hash, role_id, updated_at) VALUES (1, 'Admin', 'a@test.example', 'x', 1, NOW())");
  await run("INSERT INTO categories (id, name, code, description, updated_at) VALUES (1, 'Area', 'ARE', '', NOW())");
  await run("INSERT INTO items (id, code, name, category_id, unit, notes, current_stock, updated_at) VALUES (1, 'ARE-1', 'A', 1, 'pcs', '', 7, NOW())");
  await run("INSERT INTO purchase_requests (id, request_number, requester_id, status, needed_by, reason, notes, reject_reason, updated_at) VALUES (1, 'PR-1', 1, 'Draft', '2026-12-10', 'r', '', '', NOW())");
  deploy();
}, 120_000);

afterAll(async () => {
  await db?.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

test("stock and purchases survive; nothing becomes serialized", async () => {
  const item = await db.item.findUniqueOrThrow({ where: { id: 1 } });
  expect([item.currentStock, item.serialized, item.serializedAfter]).toEqual([7, false, null]);
  const request = await db.purchaseRequest.findUniqueOrThrow({ where: { id: 1 } });
  expect([request.number, request.status, request.supplierId]).toEqual(["PR-1", "Draft", null]);
  expect([await db.asset.count(), await db.attachment.count()]).toEqual([0, 0]);
});

// P4-T2: a database built by 1.2.1 (its migrations only), with a loan in every status, upgraded to the current schema.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { clientFor, dropAllTables } from "./global-setup";

const url = process.env.RESTORE_DATABASE_URL!;
const dir = path.join(process.env.DATA_DIR!, "upgrade-1.2.1");
const LAST_121 = "20261122000000_item_photo";
const STATUSES = ["Draft", "Pending Approval", "Approved", "Borrowed", "Completed", "Rejected", "Cancelled"];
let db: ReturnType<typeof clientFor>;

const deploy = (...args: string[]) =>
  execFileSync("npx", ["prisma", "migrate", "deploy", ...args], { env: { ...process.env, DATABASE_URL: url, PRISMA_HIDE_UPDATE_MESSAGE: "1" }, stdio: "pipe" });

beforeAll(async () => {
  await dropAllTables(url);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(path.join(dir, "migrations"), { recursive: true });
  for (const name of readdirSync("prisma/migrations")) {
    if (name <= LAST_121 || name === "migration_lock.toml") cpSync(`prisma/migrations/${name}`, path.join(dir, "migrations", name), { recursive: true });
  }
  cpSync("prisma/schema.prisma", path.join(dir, "schema.prisma"));
  writeFileSync(path.join(dir, "prisma.config.ts"),
    'import { defineConfig, env } from "prisma/config";\nexport default defineConfig({ schema: "schema.prisma", migrations: { path: "migrations" }, datasource: { url: env("DATABASE_URL") } });\n');
  deploy("--config", path.join(dir, "prisma.config.ts"));

  db = clientFor(url);
  const run = (sql: string) => db.$executeRawUnsafe(sql);
  await run("INSERT INTO users (id, name, email, password_hash, role_id, created_at, updated_at) VALUES (1, 'Admin', 'a@test.example', 'x', 1, NOW(), NOW())");
  await run("INSERT INTO categories (id, name, code, description, updated_at) VALUES (1, 'Area', 'ARE', '', NOW())");
  await run("INSERT INTO items (id, code, name, category_id, unit, notes, updated_at) VALUES (1, 'ARE-1', 'Projector', 1, 'unit', '', NOW()), (2, 'ARE-2', 'Cable', 1, 'pcs', '', NOW())");
  for (const [i, status] of STATUSES.entries()) {
    const id = i + 1;
    const done = status === "Completed";
    await run(`INSERT INTO loans (id, loan_number, borrower_id, status, loan_date, expected_return_date, purpose, notes, reject_reason, returned_at, received_by, return_notes, updated_at)
      VALUES (${id}, 'LN-${id}', 1, '${status}', '2026-11-01', '2026-11-08', 'p', '', '', ${done ? "'2026-11-07'" : "NULL"}, ${done ? 1 : "NULL"}, '${done ? "all fine" : ""}', NOW())`);
    await run(`INSERT INTO loan_items (loan_id, item_id, quantity) VALUES (${id}, 1, 1), (${id}, 2, 4)`);
  }
  deploy();
}, 120_000);

afterAll(async () => {
  await db?.$disconnect();
  rmSync(dir, { recursive: true, force: true });
});

test("a Completed loan from 1.2.1 gets one all-good return record; the others get none", async () => {
  const returns = await db.$queryRaw<{ loan: string; date: string; receivedBy: number; notes: string }[]>`
    SELECT l.loan_number AS loan, DATE_FORMAT(r.return_date, '%Y-%m-%d') AS date, r.received_by AS receivedBy, r.notes
    FROM loan_returns r JOIN loans l ON l.id = r.loan_id`;
  expect(returns).toEqual([{ loan: "LN-5", date: "2026-11-07", receivedBy: 1, notes: "all fine" }]);

  const lines = await db.$queryRaw<{ item: number; good: number; damaged: number; lost: number }[]>`
    SELECT i.item_id AS item, x.good_qty AS good, x.damaged_qty AS damaged, x.lost_qty AS lost
    FROM loan_return_items x JOIN loan_items i ON i.id = x.loan_item_id ORDER BY i.item_id`;
  expect(lines).toEqual([{ item: 1, good: 1, damaged: 0, lost: 0 }, { item: 2, good: 4, damaged: 0, lost: 0 }]);
});

test("every loan keeps its status and lines", async () => {
  const loans = await db.loan.findMany({ orderBy: { id: "asc" }, include: { lines: true } });
  expect(loans.map((l) => l.status)).toEqual(STATUSES);
  expect(loans.every((l) => l.lines.length === 2)).toBe(true);
});

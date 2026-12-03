// Manual trial from a phone or another PC: the built app on 0.0.0.0:4000 with fake data in ezi_test.
// Run from backend/: npx tsx src/integration/demo-server.ts   (empties ezi_test first; never ezi_dev)
import { execFileSync } from "node:child_process";
import { rmSync } from "node:fs";
import path from "node:path";
import { dropAllTables } from "./global-setup";
import { assertTestDatabase, testEnv } from "./test-env";

const { databaseUrl } = testEnv();
assertTestDatabase(databaseUrl);
const dataDir = path.resolve("data/demo");
rmSync(dataDir, { recursive: true, force: true });
await dropAllTables(databaseUrl);
execFileSync("npx", ["prisma", "migrate", "deploy"], { env: { ...process.env, DATABASE_URL: databaseUrl, PRISMA_HIDE_UPDATE_MESSAGE: "1" }, stdio: "inherit" });
Object.assign(process.env, { DATABASE_URL: databaseUrl, DATA_DIR: dataDir, PORT: "4000", HOST: "0.0.0.0", SESSION_SECRET: "demo-only-secret" });
await import("../main");

const { setupAccounts, masterData, PASSWORD, TODAY } = await import("./helpers");
const { admin, staff, staffId } = await setupAccounts("http://127.0.0.1:4000");
const { itemIds } = await masterData(admin, [
  { name: "Proyektor", stock: 4 }, { name: "Kabel HDMI 2 m", stock: 10 }, { name: "Speaker rapat", stock: 3 },
  { name: "Kertas A4", stock: 1 }, { name: "Spidol", stock: 0 },
]);
const inDays = (n: number) => new Date(Date.parse(TODAY) + n * 86_400_000).toISOString().slice(0, 10);
const loan = (itemId: number, quantity: number, due: number) => staff.ok("POST", "/loans", {
  borrowerId: staffId, lines: [{ itemId, quantity }], loanDate: TODAY, expectedReturnDate: inDays(due), purpose: "Contoh", notes: "", submit: true,
});
const borrowed = await loan(itemIds[0], 2, 2); // due soon
await admin.ok("POST", `/loans/${borrowed.id}/approve`);
await admin.ok("POST", `/loans/${borrowed.id}/issue`);
await loan(itemIds[1], 3, 7); // waiting for approval

console.log(`\nData contoh siap. Buka http://localhost:4000\n  Admin: admin@test.example\n  Staff: staff@test.example\n  Sandi keduanya: ${PASSWORD}\nCtrl+C untuk berhenti.`);

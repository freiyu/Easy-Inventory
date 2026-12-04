// Requirement 6.3: up to 3 attachments (photo or PDF receipt) on a purchase request or an incoming stock, Admin only.
import { readdir, rm } from "node:fs/promises";
import { afterAll, beforeAll, expect, test } from "vitest";
import { prisma } from "../db";
import { ATTACHMENT_MAX_BYTES, attachmentDir } from "../services/attachments";
import { Client, masterData, resetData, setupAccounts, startServer, TODAY, type Body } from "./helpers";

let server: Awaited<ReturnType<typeof startServer>>;
let admin: Client;
let staff: Client;
let purchase: string;
let incoming: string;
let outgoing: string;

const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(32, 1)]);
const PDF = Buffer.from("%PDF-1.7\n<script>alert(1)</script>\n%%EOF\n");

const upload = async (who: Client, parent: string, bytes: Buffer, type = "image/jpeg") => {
  const res = await fetch(`${server.base}/api${parent}/attachments`, { method: "POST", headers: { Cookie: who.cookie, "Content-Type": type }, body: bytes });
  return { status: res.status, body: (await res.json()) as Body };
};
const download = (who: Client, id: number | string) => fetch(`${server.base}/api/attachments/${id}`, { headers: { Cookie: who.cookie } });
const files = async () => (await readdir(attachmentDir()).catch(() => [] as string[])).length;
const listOf = async (parent: string) => (await admin.ok("GET", parent)).attachments as Body[];

beforeAll(async () => {
  await resetData();
  await rm(attachmentDir(), { recursive: true, force: true });
  server = await startServer();
  let staffId: number;
  ({ admin, staff, staffId } = await setupAccounts(server.base));
  const data = await masterData(admin, [{ name: "Kertas", stock: 5 }]);
  const [item] = data.itemIds;
  const p = await staff.ok("POST", "/purchase-requests", { requesterId: staffId, lines: [{ itemId: item, quantity: 1 }], reason: "x", neededBy: TODAY, notes: "", submit: true });
  purchase = `/purchase-requests/${p.id}`;
  const tx = await admin.ok("POST", "/stock/in", { date: TODAY, supplierId: data.supplierId, notes: "", lines: [{ itemId: item, quantity: 1, unitPrice: 500 }] });
  incoming = `/stock/transactions/${tx.id}`;
  const out = await admin.ok("POST", "/stock/out", { date: TODAY, destination: "x", notes: "", lines: [{ itemId: item, quantity: 1 }] });
  outgoing = `/stock/transactions/${out.id}`;
});
afterAll(async () => {
  await server.close();
  await prisma.$disconnect();
});

test("an Admin adds a photo and a PDF to a purchase request and gets the same bytes back as a download", async () => {
  expect((await upload(admin, purchase, JPEG)).status).toBe(201);
  expect((await upload(admin, purchase, PDF, "application/pdf")).status).toBe(201);

  const [photo, pdf] = await listOf(purchase);
  expect([photo.type, photo.size, pdf.type, pdf.size]).toEqual(["jpg", JPEG.length, "pdf", PDF.length]);
  for (const [a, bytes, mime] of [[photo, JPEG, "image/jpeg"], [pdf, PDF, "application/pdf"]] as const) {
    const res = await download(admin, a.id);
    expect(res.headers.get("content-type")).toBe(mime);
    // Never rendered as a page of this site: a download, sandboxed, and the type is not guessed.
    expect(res.headers.get("content-disposition")).toMatch(new RegExp(`^attachment; filename="lampiran-${a.id}\\.${a.type}"$`));
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await res.arrayBuffer()).equals(bytes)).toBe(true);
  }
});

test("the type comes from the bytes, and empty, oversize and unknown files are refused", async () => {
  const before = await files();
  const big = Buffer.concat([JPEG, Buffer.alloc(ATTACHMENT_MAX_BYTES)]);
  for (const [bytes, status] of [[Buffer.from("<html><script>1</script>"), 422], [Buffer.alloc(0), 422], [big, 422], [Buffer.alloc(7 * 1024 * 1024, 1), 400]] as const) {
    const r = await upload(admin, purchase, bytes, "image/jpeg");
    expect([r.status, r.body.error.code]).toEqual([status, "VALIDATION_ERROR"]); // 400: past the body limit, never read
  }
  // Declared as text, but the bytes are a PDF: the bytes decide.
  expect((await upload(admin, incoming, PDF, "text/html")).status).toBe(201);
  expect((await listOf(incoming))[0].type).toBe("pdf");
  expect(await files()).toBe(before + 1);
});

test("a record holds at most 3, also when uploads race", async () => {
  const results = await Promise.all([1, 2, 3, 4].map(() => upload(admin, incoming, JPEG)));
  expect(results.map((r) => r.status).sort()).toEqual([201, 201, 422, 422]);
  expect(await listOf(incoming)).toHaveLength(3);
  expect(await files()).toBe(5); // two on the purchase, three here: refused uploads leave nothing
});

test("only purchase requests and incoming stock take attachments", async () => {
  expect((await upload(admin, outgoing, JPEG)).status).toBe(422);
  expect((await upload(admin, "/purchase-requests/999999", JPEG)).status).toBe(404);
  expect((await upload(admin, "/stock/transactions/999999", JPEG)).status).toBe(404);
});

test("Staff are refused and see no attachment on their own request", async () => {
  const [a] = await listOf(purchase);
  expect((await upload(staff, purchase, JPEG)).status).toBe(403);
  expect((await download(staff, a.id)).status).toBe(403);
  expect((await staff.del(`/attachments/${a.id}`)).status).toBe(403);
  expect(await staff.ok("GET", purchase)).not.toHaveProperty("attachments");
});

test("a path in place of an id finds nothing", async () => {
  for (const id of ["..%2F..%2F.env", "%2Fetc%2Fpasswd", "0", "999999"]) expect((await download(admin, id)).status).toBe(404);
});

test("two removals at once give one success and one not found, and a lost file is not found", async () => {
  const [a, b] = await listOf(incoming);
  const results = await Promise.all([admin.del(`/attachments/${a.id}`), admin.del(`/attachments/${a.id}`)]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 404]);

  const row = await prisma.attachment.findUniqueOrThrow({ where: { id: b.id } });
  await rm(`${attachmentDir()}/${row.fileName}`);
  expect((await download(admin, b.id)).status).toBe(404);
});

test("removing deletes the file and both actions are in the activity log", async () => {
  const [a] = await listOf(purchase);
  const before = await files();
  expect((await admin.del(`/attachments/${a.id}`)).status).toBe(200);
  expect(await files()).toBe(before - 1);
  expect(await listOf(purchase)).toHaveLength(1);
  expect((await download(admin, a.id)).status).toBe(404);

  const number = (await admin.ok("GET", purchase)).number;
  const log = await prisma.activityLog.findMany({ where: { reference: number, action: { startsWith: "Attachment" } }, orderBy: { id: "asc" } });
  expect(log.map((l) => [l.action, l.module])).toEqual([["Attachment added", "Purchases"], ["Attachment added", "Purchases"], ["Attachment removed", "Purchases"]]);
});

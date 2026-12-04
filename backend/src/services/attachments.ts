// Attachments (requirement 6.3): up to 3 photos or PDF receipts on a purchase request or an incoming stock, Admin only.
// Same rules as item photos: the server makes the file name, the type comes from the file's own bytes.
import { randomBytes } from "node:crypto";
import { access, mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "../env";
import { fail, notFound } from "../http";
import { t } from "../shared";
import { iso, lockRow, log, write, type Ctx, type SessionUser } from "./core";
import { restoreStored, sniffImage, storedLines, type Store } from "./photos";

export const ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;
const MAX_PER_RECORD = 3;
const NAME = /^[0-9a-f]{32}\.(jpg|png|webp|pdf)$/;
const MIME = { jpg: "image/jpeg", png: "image/png", webp: "image/webp", pdf: "application/pdf" } as const;
export type AttachmentType = keyof typeof MIME;

export const attachmentDir = () => path.join(env.dataDir, "attachments");
export const attachmentPath = (name: string) => (NAME.test(name) ? path.join(attachmentDir(), name) : null);
export const sniffAttachment = (b: Buffer): AttachmentType | null => (b.toString("latin1", 0, 5) === "%PDF-" ? "pdf" : sniffImage(b));

/** For the record's DTO (Admin only). The file name stays on the server. */
export const attachmentDto = (a: { id: number; fileName: string; size: number; createdAt: Date }) =>
  ({ id: a.id, type: a.fileName.split(".").pop() as AttachmentType, size: a.size, createdAt: iso(a.createdAt) });

export type AttachmentParent = "purchase" | "transaction";

/** The parent record, locked so two uploads cannot both take the last place. */
async function lockedParent(c: Ctx, parent: AttachmentParent, id: number) {
  if (parent === "purchase") {
    await lockRow(c.tx, "purchase_requests", id);
    const p = await c.tx.purchaseRequest.findUniqueOrThrow({ where: { id }, select: { number: true } });
    return { where: { purchaseRequestId: id }, number: p.number, module: "Purchases" };
  }
  await lockRow(c.tx, "stock_transactions", id);
  const x = await c.tx.stockTransaction.findUniqueOrThrow({ where: { id }, select: { number: true, type: true } });
  if (x.type !== "IN") throw fail("BUSINESS_RULE_VIOLATION", t.errors.attachmentOnlyIncoming);
  return { where: { transactionId: id }, number: x.number, module: "Stock" };
}

export async function addAttachment(actor: SessionUser, parent: AttachmentParent, parentId: number, bytes: Buffer) {
  const e = t.errors;
  const refuse = (message: string) => fail("VALIDATION_ERROR", message, { attachment: message });
  if (bytes.length === 0) throw refuse(e.attachmentEmpty);
  if (bytes.length > ATTACHMENT_MAX_BYTES) throw refuse(e.attachmentTooBig);
  const type = sniffAttachment(bytes);
  if (!type) throw refuse(e.attachmentType);

  const fileName = `${randomBytes(16).toString("hex")}.${type}`;
  await mkdir(attachmentDir(), { recursive: true });
  try {
    await writeFile(path.join(attachmentDir(), fileName), bytes, { flag: "wx" });
    // The file is written outside the transaction (it can be retried); any failure removes it again.
    return await write(actor, async (c) => {
      const p = await lockedParent(c, parent, parentId);
      if ((await c.tx.attachment.count({ where: p.where })) >= MAX_PER_RECORD) throw fail("BUSINESS_RULE_VIOLATION", t.errors.attachmentLimit);
      const a = await c.tx.attachment.create({ data: { ...p.where, fileName, size: bytes.length } });
      await log(c, "Attachment added", p.module, p.number);
      return attachmentDto(a);
    });
  } catch (err) {
    await rm(path.join(attachmentDir(), fileName), { force: true });
    throw err;
  }
}

export async function removeAttachment(actor: SessionUser, id: number) {
  const fileName = await write(actor, async (c) => {
    const a = await c.tx.attachment.findUnique({ where: { id }, include: { purchaseRequest: { select: { number: true } }, transaction: { select: { number: true } } } });
    if (!a) throw notFound();
    if ((await c.tx.attachment.deleteMany({ where: { id } })).count === 0) throw notFound(); // removed by another Admin just now
    await log(c, "Attachment removed", a.purchaseRequest ? "Purchases" : "Stock", (a.purchaseRequest ?? a.transaction)!.number);
    return a.fileName;
  });
  const file = attachmentPath(fileName);
  // shortcut: a failed delete leaves an orphan file and is ignored, like item photos.
  if (file) await rm(file, { force: true }).catch(() => undefined);
  return null;
}

export async function attachmentFile(c: Ctx, id: number) {
  const a = await c.tx.attachment.findUnique({ where: { id } });
  const file = a && attachmentPath(a.fileName);
  if (!file) throw notFound();
  await access(file).catch(() => { throw notFound(); });
  const { type } = attachmentDto(a);
  return { file, mime: MIME[type], downloadName: `lampiran-${id}.${type}` };
}

// Backup and restore: attachments travel inside the backup file the same way item photos do.
const STORE: Store = { mark: "-- EZI-ATTACHMENT ", dir: attachmentDir, file: attachmentPath, valid: sniffAttachment };
export const attachmentLines = () => storedLines(STORE);
export const restoreAttachmentsFrom = (backup: string) => restoreStored(backup, STORE);

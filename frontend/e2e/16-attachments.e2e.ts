// Receipts and photos on a purchase request and an incoming stock transaction (requirement 6.3).
import { expect, test } from "@playwright/test";
import { ADMIN, ADMIN_STATE, STAFF, STAFF_STATE, apiAs, inDays, ok } from "./helpers";

const PDF = { name: "nota.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7\n%%EOF\n") };
let purchase: number;
let incoming: number;

test.beforeAll(async ({ baseURL }) => {
  const admin = await apiAs(baseURL!, ADMIN);
  const [item] = await ok(admin, "get", "/items?pageSize=1");
  const [supplier] = await ok(admin, "get", "/suppliers?status=Active&pageSize=1");
  const staff = await ok(await apiAs(baseURL!, STAFF), "get", "/auth/me");
  purchase = (await ok(admin, "post", "/purchase-requests", { requesterId: staff.id, lines: [{ itemId: item.id, quantity: 1 }], reason: "Lampiran", neededBy: inDays(7), notes: "", submit: false })).id;
  incoming = (await ok(admin, "post", "/stock/in", { date: inDays(0), supplierId: supplier.id, notes: "", lines: [{ itemId: item.id, quantity: 1, unitPrice: 100 }] })).id;
});

test.describe("Admin", () => {
  test.use({ storageState: ADMIN_STATE });

  test("adds, downloads and removes a receipt on a purchase request", async ({ page }) => {
    await page.goto(`/purchases/view?id=${purchase}`);
    await expect(page.getByText("No attachments yet.")).toBeVisible();
    await page.getByLabel("Add file").setInputFiles(PDF);
    await expect(page.getByText("Attachment 1 (PDF)", { exact: true })).toBeVisible();

    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download Attachment 1 (PDF)" }).click();
    expect((await download).suggestedFilename()).toMatch(/^lampiran-\d+\.pdf$/);

    await page.getByRole("button", { name: "Remove Attachment 1 (PDF)" }).click();
    await expect(page.getByRole("alertdialog")).toContainText("Attachment 1 (PDF)");
    await page.getByRole("alertdialog").getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByText("No attachments yet.")).toBeVisible();
  });

  test("refuses a file that is not a picture or PDF, and stops offering more at three", async ({ page }) => {
    await page.goto(`/stock/view?id=${incoming}`);
    await page.getByLabel("Add file").setInputFiles({ name: "x.pdf", mimeType: "application/pdf", buffer: Buffer.from("<html>") });
    await expect(page.getByRole("alert").filter({ hasText: "JPEG, PNG or WebP image, or a PDF" })).toBeVisible();
    for (const n of [1, 2, 3]) {
      await page.getByLabel("Add file").setInputFiles(PDF);
      await expect(page.getByText(`Attachment ${n} (PDF)`, { exact: true })).toBeVisible();
    }
    await expect(page.getByText("This record has 3 attachments.")).toBeVisible();
    await expect(page.getByLabel("Add file")).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Attachments" })).toBeFocused(); // the input is gone: focus is not lost
  });
});

test.describe("Staff", () => {
  test.use({ storageState: STAFF_STATE });

  test("sees no attachment area on their own purchase request", async ({ page }) => {
    await page.goto(`/purchases/view?id=${purchase}`);
    await expect(page.getByRole("heading", { level: 1, name: /^PR-/ })).toBeVisible();
    await expect(page.getByText("Attachments", { exact: true })).toHaveCount(0);
  });
});

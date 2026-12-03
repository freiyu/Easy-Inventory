// REQUIREMENT 5.4: scanning a QR label from a photo, in the browser.
import { expect, test, type Browser } from "./fixtures";
import { ADMIN_STATE, STAFF_STATE } from "./helpers";

const as = async (browser: Browser, state: string) => (await browser.newContext({ storageState: state, acceptDownloads: true })).newPage();
const BLANK = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==", "base64");

test("a photo of an EZI label opens the item's actions, without any outside request", async ({ browser, baseURL }) => {
  const admin = await as(browser, ADMIN_STATE);
  const outside: string[] = [];
  admin.on("request", (r) => { if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== new URL(baseURL!).origin) outside.push(r.url()); });

  // The label is the one EZI itself prints.
  await admin.goto("/items");
  await admin.getByRole("link", { name: "Kursi Lipat Uji" }).first().click();
  const download = admin.waitForEvent("download");
  await admin.getByRole("button", { name: "Download PNG: Kursi Lipat Uji" }).click();
  const label = await (await download).path();

  await admin.goto("/items");
  await admin.getByRole("button", { name: "Scan", exact: true }).first().click();
  const dialog = admin.getByRole("dialog");
  await dialog.locator("input[type=file]").setInputFiles({ name: "not-a-label.png", mimeType: "image/png", buffer: BLANK });
  await expect(dialog.getByText(/No QR code was found/)).toBeVisible();
  await dialog.locator("input[type=file]").setInputFiles(label);
  await expect(dialog.getByRole("heading", { name: "Kursi Lipat Uji" })).toBeVisible();
  await expect(dialog.getByText("In stock")).toBeVisible();
  await expect(dialog.getByRole("link", { name: "Outgoing stock" })).toBeVisible();

  await dialog.getByRole("button", { name: "Scan another" }).click();
  await dialog.getByRole("textbox", { name: "Or type the code on the label" }).fill("ZZZ-ZZZ-0000");
  await dialog.getByRole("textbox", { name: "Or type the code on the label" }).press("Enter");
  await expect(dialog.getByText("No item has this code.")).toBeVisible();
  expect(outside).toEqual([]);
});

test("Staff see availability only and can start a loan request", async ({ browser, baseURL }) => {
  const admin = await as(browser, ADMIN_STATE);
  const code = (await (await admin.request.get(`${baseURL}/api/items?search=Kursi%20Lipat%20Uji`)).json()).data[0].code as string;
  const staff = await as(browser, STAFF_STATE);
  await staff.goto("/items");
  await staff.getByRole("button", { name: "Scan", exact: true }).first().click();
  const dialog = staff.getByRole("dialog");
  await dialog.getByRole("textbox", { name: "Or type the code on the label" }).fill(code);
  await dialog.getByRole("button", { name: "Find" }).click();
  await expect(dialog.getByRole("heading", { name: "Kursi Lipat Uji" })).toBeVisible();
  await expect(dialog.getByText("In stock")).toHaveCount(0);
  await expect(dialog.getByRole("link", { name: "Outgoing stock" })).toHaveCount(0);
  await dialog.getByRole("link", { name: "Request a loan" }).click();
  await expect(staff).toHaveURL(/\/loans\/new\?item=\d+/);
});

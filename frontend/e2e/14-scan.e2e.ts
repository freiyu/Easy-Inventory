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
  await expect(dialog.getByText("Current stock")).toBeVisible();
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
  await expect(dialog.getByText("Current stock")).toHaveCount(0);
  await expect(dialog.getByRole("link", { name: "Outgoing stock" })).toHaveCount(0);
  await dialog.getByRole("link", { name: "Request a loan" }).click();
  await expect(staff).toHaveURL(/\/loans\/new\?item=\d+/);
});

test("scanning fills the loan form from the sheet, adds a line in outgoing stock and finds the row in a count", async ({ browser }) => {
  const admin = await as(browser, ADMIN_STATE);
  await admin.goto("/items");
  await admin.getByRole("link", { name: "Kursi Lipat Uji" }).first().click();
  const download = admin.waitForEvent("download");
  await admin.getByRole("button", { name: "Download PNG: Kursi Lipat Uji" }).click();
  const label = await (await download).path();
  const scan = async () => {
    await admin.getByRole("button", { name: "Scan", exact: true }).first().click();
    await admin.getByRole("dialog").locator("input[type=file]").setInputFiles(label);
  };
  const itemBox = admin.getByRole("combobox", { name: "Item", exact: true });
  const qty = admin.getByRole("textbox", { name: "Quantity", exact: true });

  await admin.goto("/items");
  await scan();
  await admin.getByRole("dialog").getByRole("link", { name: "New loan" }).click();
  await expect(itemBox).toHaveValue(/Kursi Lipat Uji/);
  await expect(qty).toHaveValue("1");

  await admin.goto("/stock/out");
  await scan();
  await expect(admin.getByText("Added: Kursi Lipat Uji")).toBeVisible();
  await expect(admin.getByRole("dialog")).toBeHidden();
  await expect(itemBox).toHaveCount(1); // the empty first line was used
  await expect(itemBox).toHaveValue(/Kursi Lipat Uji/);
  await scan();
  await expect(admin.getByText("Kursi Lipat Uji is already on the list.")).toBeVisible();
  await expect(itemBox).toHaveCount(1);

  await admin.goto("/stock-count");
  await admin.getByRole("button", { name: "New count" }).first().click();
  await admin.getByRole("dialog").getByRole("textbox", { name: "Count name" }).fill("Scan");
  await admin.getByRole("dialog").getByRole("button", { name: "Create" }).click();
  await expect(admin).toHaveURL(/\/stock-count\/view\?id=\d+/);
  await scan();
  await expect(admin.getByRole("textbox", { name: "Counted: Kursi Lipat Uji" })).toBeFocused();
  await admin.getByRole("button", { name: "Delete" }).click();
  await admin.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
});

test("on a phone, a form has only its own Scan button", async ({ browser }) => {
  const admin = await (await browser.newContext({ storageState: ADMIN_STATE, viewport: { width: 390, height: 844 } })).newPage();
  await admin.goto("/items");
  await expect(admin.getByRole("button", { name: "Scan", exact: true })).toHaveCount(1); // the top bar's
  for (const form of ["/stock/out", "/loans/new"]) {
    await admin.goto(form);
    await expect(admin.getByRole("button", { name: "Scan", exact: true })).toHaveCount(1); // the form's
    await expect(admin.getByRole("button", { name: "Add another item" })).toBeVisible();
  }
  await admin.goto("/purchases/new");
  await expect(admin.getByRole("button", { name: "Scan", exact: true })).toHaveCount(0);
});

// A simulated phone photo of a label shown on a screen (tilted, soft, with the screen's pixel pattern). It carries
// OFF-ELK-0005, which no test item has: "no item" means the code was read.
for (const [what, photo] of [["on a screen", "label-photo-of-a-screen.jpg"], ["with an edge cut off", "label-photo-cut-off.jpg"], ["that is blurred", "label-photo-blurred.jpg"]]) test(`a photo of a label ${what} is read`, async ({ browser, baseURL }) => {
  const admin = await as(browser, ADMIN_STATE);
  const outside: string[] = [];
  const wasm: number[] = [];
  admin.on("request", (r) => { if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== new URL(baseURL!).origin) outside.push(r.url()); });
  admin.on("response", (r) => { if (r.url().endsWith(".wasm")) wasm.push(r.status()); });
  await admin.goto("/items");
  await admin.getByRole("button", { name: "Scan", exact: true }).first().click();
  const dialog = admin.getByRole("dialog");
  await dialog.locator("input[type=file]").setInputFiles(`e2e/data/${photo}`);
  await expect(dialog.getByText("No item has this code.")).toBeVisible();
  expect(wasm).toEqual([200]); // the reader came from EZI itself
  expect(outside).toEqual([]);
});

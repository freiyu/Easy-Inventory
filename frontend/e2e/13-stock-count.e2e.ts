// Live stock counts (REQUIREMENT 5.3, changed 2026-12-03): named lists counted and saved again and again.
import { expect, test, type Browser, type Page } from "./fixtures";
import { ADMIN, ADMIN_STATE, STAFF_STATE, apiAs, choose, ok } from "./helpers";

test.describe.configure({ mode: "serial" });

const as = async (browser: Browser, state: string) => (await browser.newContext({ storageState: state })).newPage();

async function pick(page: Page, name: string) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "Add item" }).fill(name.slice(0, 6));
  await page.getByRole("option", { name: new RegExp(name) }).click();
}

test("a named count is saved, reopened, counted and saved again", async ({ browser, baseURL }) => {
  const api = await apiAs(baseURL!, ADMIN);
  const stock = async (name: string) => (await ok(api, "get", `/items?search=${encodeURIComponent(name)}`))[0].currentStock as number;
  const chairs = await stock("Kursi Lipat Uji");
  const speakers = await stock("Speaker Uji");

  const admin = await as(browser, ADMIN_STATE);
  await admin.goto("/stock-count");
  await admin.getByRole("button", { name: "New count" }).first().click();
  const dialog = admin.getByRole("dialog");
  await choose(admin, "Start with", "Chosen items", dialog);
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog.getByText("Count name is required.").first()).toBeVisible();
  await dialog.getByRole("textbox", { name: "Count name" }).fill("Barang sekali pakai");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog.getByText("Choose at least one item.").first()).toBeVisible();
  await pick(admin, "Kursi Lipat Uji");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(admin).toHaveURL(/\/stock-count\/view\?id=\d+/);
  await expect(admin.getByRole("heading", { name: "Barang sekali pakai" })).toBeVisible();
  const url = admin.url();

  // An item added later.
  await admin.getByRole("button", { name: "Add items" }).click();
  await pick(admin, "Speaker Uji");
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  await expect(admin.getByRole("textbox", { name: /^Counted: / })).toHaveCount(2);

  const box = admin.getByRole("textbox", { name: "Counted: Kursi Lipat Uji" });
  const save = admin.getByRole("button", { name: "Save", exact: true }).first();
  await box.fill("2,5");
  await save.click();
  await expect(admin.getByText(/Check these entries first: Kursi Lipat Uji/)).toBeVisible();
  await box.fill(String(chairs + 1));
  await box.press("Enter");
  await expect(admin.getByText("1 difference so far")).toBeVisible();

  // Typed numbers wait for Save, also after leaving the page.
  expect(await stock("Kursi Lipat Uji")).toBe(chairs);
  await admin.goto("/stock-count");
  await expect(admin.getByText("1 counted, not saved").first()).toBeVisible();
  await admin.getByRole("link", { name: "Barang sekali pakai" }).first().click();
  await expect(box).toHaveValue(String(chairs + 1));

  // Goods go out after the counting; Enter on a field that is already filled must not take the stock again.
  const [chair] = await ok(api, "get", "/items?search=Kursi%20Lipat%20Uji");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  const out = () => ok(api, "post", "/stock/out", { date: today, destination: "e2e", lines: [{ itemId: chair.id, quantity: 1 }], notes: "" });
  await out();
  await box.focus();
  await box.press("Enter");
  await expect(admin.getByText(`System had ${chairs} `)).toBeVisible();

  const confirm = admin.getByRole("alertdialog").getByRole("button", { name: "Save and update stock" });
  await save.click();
  await expect(admin.getByRole("alertdialog").getByText(`System ${chairs}, counted ${chairs + 1}`)).toBeVisible();
  await confirm.click();
  await expect(admin.getByText("Saved. Stock is up to date.")).toBeVisible();
  await expect(box).toHaveValue("");
  await expect(admin.getByRole("link", { name: /^ADJ-/ })).toBeVisible();
  expect(await stock("Kursi Lipat Uji")).toBe(chairs); // +1 found, 1 gone out since
  expect(await stock("Speaker Uji")).toBe(speakers); // not counted

  // Opened again later: count and save once more.
  await admin.goto(url);
  await box.fill(String(chairs - 1));
  await box.press("Enter");
  await expect(admin.getByText(`System had ${chairs} `)).toBeVisible();
  // Counted again with the same figure, typed again: the stock of this moment is taken.
  await out();
  await box.focus();
  await box.pressSequentially(String(chairs - 1));
  await box.blur();
  await expect(admin.getByText(`System had ${chairs - 1} `)).toBeVisible();
  await box.fill(String(chairs));
  await box.blur();
  await expect(admin.getByText("1 difference so far")).toBeVisible();
  await save.click();
  await confirm.click();
  await expect(admin.getByRole("link", { name: /^ADJ-/ })).toHaveCount(2);
  expect(await stock("Kursi Lipat Uji")).toBe(chairs);

  const download = admin.waitForEvent("download");
  await admin.getByRole("button", { name: "Export Excel" }).click();
  expect((await download).suggestedFilename()).toMatch(/^ezi-stock-count-\d{8}\.xlsx$/);
});

test("rename, remove an item and delete; Staff cannot open the page", async ({ browser }) => {
  const admin = await as(browser, ADMIN_STATE);
  await admin.goto("/stock-count");
  await admin.getByRole("link", { name: "Barang sekali pakai" }).first().click();
  await admin.getByRole("button", { name: "Rename" }).click();
  await admin.getByRole("dialog").getByRole("textbox", { name: "Count name" }).fill("Elektronik");
  await admin.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(admin.getByRole("heading", { name: "Elektronik" })).toBeVisible();
  // A number shown for an item that was removed and added again is gone.
  const speaker = admin.getByRole("textbox", { name: "Counted: Speaker Uji" });
  await speaker.fill("5");
  await speaker.blur();
  await expect(admin.getByText("1 difference so far")).toBeVisible();
  await admin.getByRole("button", { name: "Remove Speaker Uji" }).click();
  await admin.getByRole("alertdialog").getByRole("button", { name: "Remove Speaker Uji" }).click();
  await expect(admin.getByRole("textbox", { name: /^Counted: / })).toHaveCount(1);
  await admin.getByRole("button", { name: "Add items" }).click();
  await pick(admin, "Speaker Uji");
  await admin.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
  await expect(speaker).toHaveValue("");
  await admin.getByRole("button", { name: "Remove Speaker Uji" }).click();
  await admin.getByRole("alertdialog").getByRole("button", { name: "Remove Speaker Uji" }).click();
  await expect(admin.getByRole("textbox", { name: /^Counted: / })).toHaveCount(1);
  await admin.getByRole("button", { name: "Delete" }).click();
  await admin.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(admin).toHaveURL(/\/stock-count$/);
  await expect(admin.getByRole("link", { name: "Elektronik" })).toHaveCount(0);

  const staff = await as(browser, STAFF_STATE);
  await staff.goto("/stock-count");
  await expect(staff.getByText("You do not have access to this page")).toBeVisible();
  await expect(staff.getByRole("button", { name: "New count" })).toHaveCount(0);
});

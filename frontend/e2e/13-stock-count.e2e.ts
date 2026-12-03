// REQUIREMENT 5.3: one stock count from start to approval, a cancelled one, and the Excel export.
import { expect, test, type Browser } from "./fixtures";
import { ADMIN, ADMIN_STATE, STAFF_STATE, apiAs, choose, ok } from "./helpers";

test.describe.configure({ mode: "serial" });

const as = async (browser: Browser, state: string) => (await browser.newContext({ storageState: state })).newPage();

test("count, review and approve adjusts only the counted differences", async ({ browser, baseURL }) => {
  const api = await apiAs(baseURL!, ADMIN);
  const stock = async (name: string) => (await ok(api, "get", `/items?search=${encodeURIComponent(name)}`))[0].currentStock as number;
  const chairs = await stock("Kursi Lipat Uji");
  const speakers = await stock("Speaker Uji");

  const admin = await as(browser, ADMIN_STATE);
  await admin.goto("/stock-count");
  await admin.getByRole("button", { name: "New count" }).first().click();
  const dialog = admin.getByRole("dialog");
  await dialog.getByRole("button", { name: "Start count" }).click();
  await expect(admin).toHaveURL(/\/stock-count\/view\?id=\d+/);

  const box = admin.getByRole("textbox", { name: "Counted: Kursi Lipat Uji" });
  await box.fill("2,5");
  await box.blur();
  await expect(admin.getByText("Enter a whole number.")).toBeVisible();
  // An entry that cannot be saved is never dropped silently.
  await admin.getByRole("button", { name: "Review differences" }).first().click();
  await expect(admin.getByText(/Not saved yet: Kursi Lipat Uji/)).toBeVisible();
  await expect(box).toHaveValue("2,5");
  await box.fill(String(chairs + 1));
  await box.press("Enter");
  await expect(admin.getByText("1 difference so far")).toBeVisible();
  await expect(box).not.toBeFocused(); // Enter moves on to the next item
  // Counting again with the same figure takes the stock of now.
  const [chair] = await ok(api, "get", "/items?search=Kursi%20Lipat%20Uji");
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  await ok(api, "post", "/stock/adjustment", { date: today, itemId: chair.id, physical: chairs + 3, reason: "e2e" });
  await box.press("Enter");
  await expect(admin.getByText(`System had ${chairs + 3} `)).toBeVisible();
  await ok(api, "post", "/stock/adjustment", { date: today, itemId: chair.id, physical: chairs, reason: "e2e" });
  await box.press("Enter");
  await expect(admin.getByText(`System had ${chairs} `)).toBeVisible();

  await admin.getByRole("button", { name: "Review differences" }).first().click();
  await expect(admin.getByRole("cell", { name: "Kursi Lipat Uji" })).toBeVisible();
  const download = admin.waitForEvent("download");
  await admin.getByRole("button", { name: "Export Excel" }).click();
  expect((await download).suggestedFilename()).toMatch(/^ezi-stock-count-\d{8}\.xlsx$/);
  await admin.getByRole("button", { name: "Approve and adjust" }).click();
  await admin.getByRole("alertdialog").getByRole("button", { name: "Approve and adjust" }).click();
  await expect(admin.getByText("Approved", { exact: true }).first()).toBeVisible();
  await expect(admin.getByRole("link", { name: /^ADJ-/ })).toBeVisible();

  expect(await stock("Kursi Lipat Uji")).toBe(chairs + 1);
  expect(await stock("Speaker Uji")).toBe(speakers); // not counted
});

test("a cancelled count changes nothing, and Staff cannot open the page", async ({ browser }) => {
  const admin = await as(browser, ADMIN_STATE);
  await admin.goto("/stock-count");
  await admin.getByRole("button", { name: "New count" }).first().click();
  const dialog = admin.getByRole("dialog");
  await choose(admin, "Scope", "One category", dialog);
  await dialog.getByRole("button", { name: "Start count" }).click();
  await expect(dialog.getByText("Select a category.").first()).toBeVisible();
  await choose(admin, "Scope", "All active items", dialog);
  await dialog.getByRole("button", { name: "Start count" }).click();
  await expect(admin).toHaveURL(/\/stock-count\/view\?id=\d+/);
  await admin.getByRole("button", { name: "Cancel count" }).click();
  await admin.getByRole("alertdialog").getByRole("button", { name: "Cancel count" }).click();
  await expect(admin.getByText("Stock was not changed.")).toBeVisible();

  const staff = await as(browser, STAFF_STATE);
  await staff.goto("/stock-count");
  await expect(staff.getByText("You do not have access to this page")).toBeVisible();
  await expect(staff.getByRole("link", { name: "Stock count" })).toHaveCount(0);
  await expect(staff.getByRole("button", { name: "New count" })).toHaveCount(0);
});

test("a count of chosen items only holds those items", async ({ browser }) => {
  const admin = await as(browser, ADMIN_STATE);
  await admin.goto("/stock-count");
  await admin.getByRole("button", { name: "New count" }).first().click();
  const dialog = admin.getByRole("dialog");
  await choose(admin, "Scope", "Chosen items", dialog);
  await dialog.getByRole("button", { name: "Start count" }).click();
  await expect(dialog.getByText("Choose at least one item.").first()).toBeVisible();
  for (const name of ["Kursi Lipat Uji", "Speaker Uji"]) {
    await dialog.getByRole("combobox", { name: "Add item" }).fill(name.slice(0, 6));
    await admin.getByRole("option", { name: new RegExp(name) }).click();
  }
  await expect(dialog.getByRole("listitem")).toHaveCount(2);
  await dialog.getByRole("button", { name: "Start count" }).click();
  await expect(admin).toHaveURL(/\/stock-count\/view\?id=\d+/);
  await expect(admin.getByRole("textbox", { name: /^Counted: / })).toHaveCount(2);
  await admin.getByRole("button", { name: "Cancel count" }).click();
  await admin.getByRole("alertdialog").getByRole("button", { name: "Cancel count" }).click();
});

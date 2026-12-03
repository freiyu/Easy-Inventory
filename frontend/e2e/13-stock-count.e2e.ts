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
  await box.fill(String(chairs + 1));
  await box.blur();
  await expect(admin.getByText("1 difference so far")).toBeVisible();

  await admin.getByRole("button", { name: "Review differences" }).click();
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
  await choose(admin, "Scope", "One area", dialog);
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
  await expect(staff.getByRole("link", { name: "Stock count" })).toHaveCount(0);
  await expect(staff.getByRole("button", { name: "New count" })).toHaveCount(0);
});

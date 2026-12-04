// Serialized items (requirement 6.4): mark, receive, lend and return by serial; warranty marks; Staff rules.
import { expect, test, type Page } from "./fixtures";
import { ADMIN, ADMIN_STATE, STAFF, STAFF_STATE, apiAs, choose, inDays, ok, textbox } from "./helpers";

test.describe.configure({ mode: "serial" });

let item: { id: number; name: string };
let loan: number;

test.beforeAll(async ({ baseURL }) => {
  const admin = await apiAs(baseURL!, ADMIN);
  const [category] = await ok(admin, "get", "/categories?status=Active&pageSize=1");
  const [sub] = await ok(admin, "get", "/subcategories?status=Active&pageSize=1");
  item = await ok(admin, "post", "/items", { name: "Laptop Seri Uji", categoryId: category.id, subcategoryId: sub.id, unit: "pcs", minimumStock: 0, lastPurchasePrice: 0, supplierId: null, location: "", status: "Active", notes: "", openingStock: 2 });
});

const row = (page: Page, serial: string) => page.getByRole("list", { name: "Units and serial numbers" }).getByRole("listitem").filter({ hasText: serial });

test.describe("Admin", () => {
  test.use({ storageState: ADMIN_STATE });

  test("tracks an item by serial, then receives a unit with a warranty that ends soon", async ({ page }) => {
    await page.goto(`/items/view?id=${item.id}`);
    await page.getByRole("button", { name: "Track by serial number" }).click();
    const dialog = page.getByRole("dialog");
    await textbox(page, "Serial numbers").fill("SN-1");
    await dialog.getByRole("button", { name: "Track by serial number" }).click();
    await expect(dialog.getByRole("alert").first()).toContainText("exactly 2");
    await textbox(page, "Serial numbers").fill("SN-1\nSN-2");
    await dialog.getByRole("button", { name: "Track by serial number" }).click();
    await expect(row(page, "SN-2")).toContainText("Available");

    await page.goto(`/stock/in`);
    await choose(page, "Supplier", /./);
    await page.getByRole("combobox", { name: "Item", exact: true }).fill("Laptop Seri");
    await page.getByRole("option", { name: /Laptop Seri Uji/ }).click();
    await textbox(page, "Quantity").fill("1");
    await textbox(page, "Unit price (IDR)").fill("5000");
    await textbox(page, "Serial numbers").fill("SN-3");
    await page.getByLabel("Warranty ends").fill(inDays(10));
    await page.getByRole("button", { name: "Save incoming stock" }).click();
    await expect(page).toHaveURL(/\/stock$/);

    await page.goto(`/items/view?id=${item.id}`);
    await expect(row(page, "SN-3")).toContainText("Warranty ends soon");
    // Something has happened to a unit, so tracking can no longer be removed.
    await expect(page.getByRole("button", { name: "Stop tracking" })).toHaveCount(0);

    await page.getByRole("button", { name: "Change status SN-2" }).click();
    await choose(page, "New status", "Damaged", dialog);
    await textbox(page, "Reason").fill("Layar retak");
    await dialog.getByRole("button", { name: "Change status" }).click();
    await expect(row(page, "SN-2")).toContainText("Damaged");

    await page.goto("/stock/adjustment");
    await page.getByRole("combobox", { name: "Item", exact: true }).fill("Laptop Seri");
    await page.getByRole("option", { name: /Laptop Seri Uji/ }).click();
    await expect(page.getByRole("link", { name: "Change a unit on the item page." })).toBeVisible();
  });

  test("picks units when issuing and gives each its condition on return", async ({ page, baseURL }) => {
    const admin = await apiAs(baseURL!, ADMIN);
    const staff = await ok(await apiAs(baseURL!, STAFF), "get", "/auth/me");
    loan = (await ok(admin, "post", "/loans", { borrowerId: staff.id, lines: [{ itemId: item.id, quantity: 2 }], loanDate: inDays(0), expectedReturnDate: inDays(5), purpose: "Seri", notes: "", submit: true })).id;
    await ok(admin, "post", `/loans/${loan}/approve`);

    await page.goto(`/loans/view?id=${loan}`);
    await page.getByRole("button", { name: "Issue items", exact: true }).click();
    const confirm = page.getByRole("alertdialog");
    await confirm.getByRole("button").last().click();
    await expect(confirm.getByRole("alert")).toContainText("exactly 2");
    await confirm.getByRole("checkbox", { name: "SN-1" }).check();
    await confirm.getByRole("checkbox", { name: "SN-3" }).check();
    await confirm.getByRole("button").last().click();
    await expect(confirm).toBeHidden();
    await expect(page.getByRole("cell", { name: /SN-1, SN-3/ })).toBeVisible();

    await page.getByRole("button", { name: "Record return", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await choose(page, "SN-3", "Still out", dialog);
    await dialog.getByRole("button", { name: "Record return" }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText("1 of 2 units are still out.")).toBeVisible();
  });
});

test.describe("Staff", () => {
  test.use({ storageState: STAFF_STATE });

  test("sees the serial held on their own loan and no unit list on the item", async ({ page }) => {
    await page.goto(`/loans/view?id=${loan}`);
    await expect(page.getByRole("cell", { name: /SN-3/ })).toBeVisible();
    await page.goto(`/items/view?id=${item.id}`);
    await expect(page.getByRole("heading", { name: item.name })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Units and serial numbers" })).toHaveCount(0);
  });
});

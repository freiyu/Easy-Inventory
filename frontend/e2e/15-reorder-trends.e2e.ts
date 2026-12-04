// Requirement 6.1 and 6.2 (v1.3 Patch 2): drafts from low stock, and the Trends page.
import { expect, test, type Browser } from "./fixtures";
import { ADMIN, ADMIN_STATE, STAFF, STAFF_STATE, apiAs, choose, inDays, ok, textbox } from "./helpers";

test.describe.configure({ mode: "serial" });

const as = async (browser: Browser, state: string) => (await browser.newContext({ storageState: state })).newPage();
const NAME = "Toner Tren Uji";

test("setup: one item that is below its minimum after going out", async ({ baseURL }) => {
  const api = await apiAs(baseURL!, ADMIN);
  const [category] = await ok(api, "get", "/categories?status=Active");
  const [subcategory] = await ok(api, "get", "/subcategories?status=Active");
  const item = await ok(api, "post", "/items", { name: NAME, categoryId: category.id, subcategoryId: subcategory.id, unit: "pcs", openingStock: 10, minimumStock: 5, lastPurchasePrice: 0, supplierId: null });
  await ok(api, "post", "/stock/out", { date: inDays(0), destination: "Ruang Uji", notes: "", lines: [{ itemId: item.id, quantity: 7 }] });
});

test("an Admin turns low stock into drafts with an edited quantity, for a Staff member", async ({ browser }) => {
  const admin = await as(browser, ADMIN_STATE);
  await admin.goto("/purchases");
  await admin.getByRole("link", { name: "Drafts from low stock" }).click();
  const quantity = textbox(admin, `Quantity of ${NAME}`);
  await expect(quantity).toHaveValue("7"); // 2 x 5 - 3
  await quantity.fill("0");
  await textbox(admin, "Reason").fill("Isi ulang uji");
  await admin.getByRole("button", { name: "Create drafts" }).click();
  await expect(quantity).toHaveAttribute("aria-invalid", "true");
  await quantity.fill("12");
  await choose(admin, "Requested for", new RegExp(STAFF.name));
  await admin.getByRole("button", { name: "Create drafts" }).click();
  await expect(admin).toHaveURL(/\/purchases\?status=Draft/);
  await expect(admin.getByRole("button", { name: "Draft", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(admin.getByText(`${NAME} x12`).first()).toBeVisible();

  await admin.goto("/purchases/reorder");
  await expect(admin.getByRole("textbox", { name: `Quantity of ${NAME}` })).toHaveCount(0); // now on an open request
});

test("the Trends page shows the figures of an item", async ({ browser }) => {
  const admin = await as(browser, ADMIN_STATE);
  await admin.goto("/trends");
  await admin.getByRole("button", { name: NAME }).click();
  await expect(admin.getByRole("img", { name: /^Out per month \(pcs\)/ })).toHaveAttribute("aria-label", / 7$/); // the current month is last
  await expect(admin.getByRole("definition").filter({ hasText: "About 38 days" })).toBeVisible(); // 3 x 90 / 7
});

test("Staff see neither page", async ({ browser }) => {
  const staff = await as(browser, STAFF_STATE);
  await staff.goto("/purchases");
  await expect(staff.getByRole("link", { name: "New purchase request" }).first()).toBeVisible();
  await expect(staff.getByRole("link", { name: "Drafts from low stock" })).toHaveCount(0);
  await expect(staff.getByRole("link", { name: "Trends" })).toHaveCount(0);
  await staff.goto("/trends");
  await expect(staff.getByText(/do not have access|no access|permission/i).first()).toBeVisible();
});

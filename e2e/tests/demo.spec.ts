import { expect, test } from "@playwright/test";

test("a visitor opens the demo and looks around", async ({ page }) => {
  await page.goto("/login");
  // A sleeping free server needs about a minute.
  await page
    .getByRole("button", { name: "Open the demo workspace" })
    .click({ timeout: 100_000 });
  await page.getByRole("link", { name: "Shipments", exact: true }).click();
  await expect(page.getByRole("row").nth(1)).toBeVisible();
  await page.goto("/insights/stuck");
  await expect(
    page.getByRole("heading", { name: "Stuck shipments" }),
  ).toBeVisible();
  await page.goto("/insights/carriers");
  await expect(page.getByRole("table").first()).toBeVisible();
});

test("pages of a workspace ask a stranger to sign in", async ({ page }) => {
  await page.goto("/shipments");
  await expect(page).toHaveURL(/\/login/);
});

test("an unknown tracking page reveals nothing", async ({ page }) => {
  await page.goto("/t/does-not-exist-000000");
  await expect(page.getByText("We cannot find this parcel")).toBeVisible({
    timeout: 100_000,
  });
});

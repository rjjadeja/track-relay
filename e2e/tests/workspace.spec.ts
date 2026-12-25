import { expect, test, type Page } from "@playwright/test";

const SCENARIOS = [
  "Normal delivery",
  "Delayed in transit",
  "Two failed attempts, then return",
  "Stuck without updates",
  "Duplicate and late events",
];

async function closeSecret(page: Page) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox").check();
  await dialog.getByRole("button").last().click();
  await expect(dialog).toBeHidden();
}

test("a new workspace follows simulated parcels and receives webhooks", async ({
  page,
  request,
}) => {
  // The fastest normal journey takes about two and a half minutes.
  test.setTimeout(420_000);
  const tag = Date.now().toString(36);
  let key = "";

  await test.step("create a workspace", async () => {
    await page.goto("/signup");
    await page.getByLabel("Workspace name").fill(`Harbour Goods ${tag}`);
    await page.getByLabel("Your name").fill("Test Owner");
    await page.getByLabel("Email").fill(`owner-${tag}@example.com`);
    await page.getByLabel("Password").fill("a-long-test-password");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(
      page.getByRole("link", { name: "Simulator" }).first(),
    ).toBeVisible();
  });

  await test.step("create an API key that works", async () => {
    await page.goto("/settings/api-keys");
    await page.getByRole("button", { name: "Create API key" }).first().click();
    await page.getByLabel("Name", { exact: true }).fill("Order system");
    await page.getByRole("button", { name: "Create key" }).click();
    const shown = page.getByRole("dialog", { name: "Save your API key" });
    key = (await shown.locator(".secret code").first().innerText()).trim();
    await closeSecret(page);
    const api = process.env.API_URL ?? "http://localhost:8082";
    const authorization = `Bearer ${key}`;
    const list = await request.get(`${api}/api/v1/shipments`, {
      headers: { authorization },
    });
    expect(list.status()).toBe(200);
    const wrong = await request.get(`${api}/api/v1/shipments`, {
      headers: { authorization: `${authorization}x` },
    });
    expect(wrong.status()).toBe(401);
  });

  await test.step("send webhooks to the test receiver", async () => {
    await page.goto("/webhooks");
    await page.getByRole("button", { name: "Add endpoint" }).first().click();
    await page.getByRole("button", { name: "Use the test receiver" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Add endpoint" })
      .click();
    await expect(
      page.getByRole("dialog", { name: "Save the signing secret" }),
    ).toBeVisible();
    await closeSecret(page);
  });

  await test.step("send one parcel for every scenario", async () => {
    await page.goto("/simulator");
    await page.getByLabel("Speed").selectOption("1440");
    for (const scenario of SCENARIOS) {
      await page.getByRole("radio", { name: scenario }).check();
      await page.getByLabel("Reference").fill(scenario);
      await page.getByRole("button", { name: "Send the parcel" }).click();
      await expect(
        page.getByRole("row").filter({ hasText: scenario }),
      ).toBeVisible();
    }
  });

  await test.step("watch the normal parcel arrive", async () => {
    const row = page.getByRole("row").filter({ hasText: "Normal delivery" });
    await row.getByRole("link").first().click();
    const timeline = page.getByRole("region", { name: "Timeline" });
    await expect(timeline).toContainText("Picked up", { timeout: 120_000 });
    await expect(timeline).toContainText("Out for delivery", {
      timeout: 200_000,
    });
    await expect(
      page.getByRole("heading", { level: 1 }).locator(".."),
    ).toBeVisible();
    await expect(timeline).toContainText("Delivered", { timeout: 120_000 });
  });

  await test.step("open the page for the recipient", async () => {
    const link = page
      .getByRole("region", { name: "Page for the recipient" })
      .getByRole("link");
    await page.goto((await link.getAttribute("href")) ?? "");
    await expect(page.getByText("What happened so far")).toBeVisible();
    await expect(page.getByRole("main")).toContainText("Delivered");
  });

  await test.step("see the deliveries and send one again", async () => {
    await page.goto("/webhooks/deliveries");
    await expect(
      page.getByRole("row").filter({ hasText: "200" }).first(),
    ).toBeVisible();
    await page.getByRole("table").getByRole("link").first().click();
    await page.getByRole("button", { name: "Send again" }).click();
    await expect(page.getByText("Replay of")).toBeVisible();
    await page.goto("/webhooks");
    await expect(
      page.getByRole("region", { name: "Test receiver" }),
    ).toContainText(/signature/i);
  });

  await test.step("correct what a phrase means", async () => {
    await page.goto("/status-mappings");
    await page
      .getByRole("group", { name: "Phrases to show" })
      .getByRole("button")
      .last()
      .click();
    const row = page.getByRole("row").nth(1);
    await row.getByRole("combobox").selectOption("EXCEPTION");
    await row.getByRole("button", { name: "Save" }).click();
    await expect(row.getByRole("button", { name: "Confirmed" })).toBeVisible();
  });
});

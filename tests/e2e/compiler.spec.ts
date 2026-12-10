import { expect, test } from "@playwright/test";

test.describe("Velora compiler E2E", () => {
  test("loads workspace, runs JavaScript in-browser, and switches themes", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      sessionStorage.setItem("velora-startup-seen", "1");
    });

    await page.goto("/javascript");
    await expect(page.getByText("index.js")).toBeVisible();

    await page.getByRole("button", { name: "Run" }).click();
    await expect(page.getByLabel("Execution output")).toContainText(
      "Fibonacci(8):",
    );

    // Switch theme to Paper Light and verify data-theme attribute
    await page.getByRole("button", { name: /Theme:/i }).click();
    await page.getByRole("button", { name: /Paper Light/i }).click();
    await expect(page.locator("html")).toHaveAttribute(
      "data-theme",
      "paper-light",
    );
  });

  test("opens Command Palette via Ctrl+K and toggles Zen mode", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      sessionStorage.setItem("velora-startup-seen", "1");
    });

    await page.goto("/python");
    await expect(page.getByText("main.py")).toBeVisible();

    await page.keyboard.press("Control+k");
    await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();

    await page.getByPlaceholder(/Type a command/i).fill("Zen");
    await page.getByRole("option", { name: /Enter Zen Mode/i }).click();
    await expect(page.getByRole("button", { name: /Exit Zen/i })).toBeVisible();
  });

  test("renders Terms of Use page", async ({ page }) => {
    await page.goto("/terms");
    await expect(
      page.getByRole("heading", { name: /Terms of Use/i }),
    ).toBeVisible();
  });
});

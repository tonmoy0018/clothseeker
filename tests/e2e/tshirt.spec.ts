import { expect, test } from "@playwright/test";

import { openDesignTab, signUpFreshCustomer } from "./helpers";

// @supabase — needs the local Supabase stack with seed data (the made-to-measure T-shirt).

test.describe("@supabase design your own T-shirt", () => {
  test("customer fills in a blueprint, is told about impossible values, saves and reloads it", async ({ page }) => {
    test.setTimeout(90_000);
    await signUpFreshCustomer(page);

    await page.goto("/products?for=men");
    await page.getByTestId("tshirt-entry").getByRole("link", { name: "Start your blueprint" }).click();
    await expect(page).toHaveURL(/\/design\/tshirt\?for=men/);

    const drawing = page.getByTestId("live-drawing");
    const before = await drawing.innerHTML();

    await page.getByRole("group", { name: "Fit" }).getByRole("button", { name: /Oversized/ }).click();
    await page.getByRole("group", { name: "Neckline" }).getByRole("button", { name: /V-neck/ }).click();
    await page.getByRole("group", { name: "Sleeves" }).getByRole("button", { name: /Long/ }).click();
    await page.getByRole("group", { name: "Hem" }).getByRole("button", { name: /Curved/ }).click();
    await page.getByRole("group", { name: "Size" }).getByRole("button", { name: "L", exact: true }).click();
    await expect.poll(() => drawing.innerHTML()).not.toBe(before);

    // An impossible value is explained in plain words and blocks saving.
    const chest = page.getByLabel("Chest", { exact: true });
    await chest.fill("40");
    await expect(page.locator("#measure-chestCm-error")).toContainText("The chest must be");
    await expect(page.getByRole("button", { name: "Continue to design" })).toBeDisabled();

    // A value that doesn't fit the others is flagged too.
    await chest.fill("140");
    await page.getByLabel("Shoulder width", { exact: true }).fill("40");
    await expect(page.locator("#measure-shoulderCm-error")).toContainText("too narrow for the chest");
    await page.getByRole("button", { name: "Reset to the size chart" }).click();
    await expect(page.locator("[id^=measure-][id$=-error]")).toHaveCount(0);

    await page.getByLabel("Chest", { exact: true }).fill("128.5");
    await page.getByRole("button", { name: "Continue to design" }).click();
    await expect(page).toHaveURL(/\/customize\/[0-9a-f-]{36}\?design=[0-9a-f-]{36}/);
    await expect(page.getByText(/made to your measurements/)).toBeVisible();
    await expect(page.getByTestId("design-canvas").locator("canvas").first()).toBeVisible();
    // The print areas are drawn for this T-shirt: its sleeves too.
    await openDesignTab(page, "Personalise");
    const areas = page.getByRole("group", { name: "Print area" });
    await areas.getByRole("button", { name: /Left sleeve/ }).click();
    await expect(areas.getByRole("button", { name: /Left sleeve/ })).toHaveAttribute("aria-pressed", "true");
    await expect(areas.getByRole("button", { name: /^Back/ })).toBeVisible();

    // The saved design reloads with the same blueprint.
    await page.getByRole("link", { name: "Edit blueprint" }).first().click();
    await expect(page).toHaveURL(/\/design\/tshirt\?.*design=/);
    await expect(page.getByRole("group", { name: "Fit" }).getByRole("button", { name: /Oversized/ })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "Neckline" }).getByRole("button", { name: /V-neck/ })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "Sleeves" }).getByRole("button", { name: /Long/ })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "Hem" }).getByRole("button", { name: /Curved/ })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByRole("group", { name: "Size" }).getByRole("button", { name: "L", exact: true })).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByLabel("Chest", { exact: true })).toHaveValue("128.5");
  });

  test("the form asks visitors to sign in", async ({ page }) => {
    await page.goto("/design/tshirt?for=women");
    await expect(page).toHaveURL(/\/login\?next=/);
  });
});

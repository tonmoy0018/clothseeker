import { expect, test } from "@playwright/test";

import { signUpFreshCustomer } from "./helpers";

// @supabase — needs the local Supabase stack with seed data.
// The 3D view was taken off the shop on 2026-12-15 (the viewer and its jobs remain in the code, unused).

test.describe("@supabase 3D view", () => {
  test("isn't offered on a product page or the design screen", async ({ page }) => {
    await signUpFreshCustomer(page);
    await page.goto("/products/linen-wrap-dress");
    await expect(page.getByRole("button", { name: "Live mirror" })).toBeVisible();
    await expect(page.getByTestId("open-3d-view")).toHaveCount(0);

    await page.getByRole("link", { name: "Customize this dress" }).click();
    await expect(page.getByTestId("design-total")).toBeVisible();
    await expect(page.getByRole("button", { name: "3D view" })).toHaveCount(0);
  });
});

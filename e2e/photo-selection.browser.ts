import { test, expect } from "@playwright/test";

const token = "d2863a41-6151-4705-9f49-ab6758220506";
const thumbnail = "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="gray"/></svg>');

async function gallery(page: import("@playwright/test").Page, finalized = false, currentRound = 1) {
  const photos = Array.from({ length: 8 }, (_, i) => ({
    id: `photo-${i}`, session_id: "session", file_name: `Photo ${i + 1}.jpg`,
    status: i < 5 ? "selected" : "not_selected", selection_round: i < 5 ? currentRound : 1, display_order: i,
  }));
  await page.route("**/rest/v1/rpc/**", async route => {
    const fn = route.request().url().split("/").pop();
    let data: unknown = [];
    if (fn === "get_photo_session_by_token") data = {
      id: "session", name: "Photo gallery", client_name: "Client", photo_limit: 6,
      extra_photo_price: 40, charge_every_photo: false, current_round: currentRound,
      max_rounds: 3, multi_round_enabled: true, finalized_at: finalized ? "2026-12-16T12:00:00Z" : null,
    };
    if (fn === "get_session_photos_by_token") data = photos;
    if (fn === "set_client_photo_selection") {
      const body = route.request().postDataJSON();
      photos.find(p => p.id === body.p_photo_id)!.status = body.p_selected ? "selected" : "not_selected";
      data = body.p_selected ? "selected" : "not_selected";
    }
    await route.fulfill({ json: data });
  });
  await page.route("**/functions/v1/get-photo-urls", route => route.fulfill({ json: {
    urls: photos.map(p => ({ photo_id: p.id, signed_url: thumbnail })),
  } }));
  await page.goto(`/share/${token}`);
}

test("allows extras in round one and updates their cost when deselected", async ({ page }) => {
  await gallery(page);
  await expect(page.getByText("6 photos", { exact: true })).toBeVisible();
  const available = page.getByRole("button", { name: "Tap to select", exact: true });
  await available.first().click({ force: true });
  await expect(page.getByText("6 / 6 selected", { exact: true })).toBeVisible();
  await available.first().click({ force: true });
  await expect(page.getByText("7 / 6 selected", { exact: true })).toBeVisible();
  await expect(page.getByText("+1 extra · $40.00", { exact: true })).toBeVisible();
  await available.first().click({ force: true });
  await expect(page.getByText("+2 extra · $80.00", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Selected — tap to remove", exact: true }).last().click();
  await expect(page.getByText("+1 extra · $40.00", { exact: true })).toBeVisible();
});

test("later rounds keep earlier unselected photos available", async ({ page }) => {
  await gallery(page, false, 3);
  await expect(page.getByRole("button", { name: "View full size" })).toHaveCount(8);
  await page.getByRole("button", { name: "Tap to select", exact: true }).first().click({ force: true });
  await expect(page.getByText("6 / 6 selected", { exact: true })).toBeVisible();
});

test("finalized galleries allow confirmed additions without reopening or finalizing again", async ({ page }) => {
  let finalizations = 0;
  await page.route("**/functions/v1/finalize-session", route => { finalizations++; return route.fulfill({ json: {} }); });
  await gallery(page, true, 3);
  await expect(page.getByText("Selection received — thank you!")).toBeVisible();
  await expect(page.getByRole("button", { name: "Selected", exact: true }).first()).toBeDisabled();
  await expect(page.getByRole("button", { name: "View full size" })).toHaveCount(8);
  for (const amount of ["0.00", "40.00"]) {
    await page.getByRole("button", { name: "Tap to select", exact: true }).first().click({ force: true });
    await expect(page.getByText(`Additional charge: $${amount}.`, { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Confirm additional photo", exact: true }).click();
    await expect(page.getByRole("button", { name: "Confirm additional photo", exact: true })).toHaveCount(0);
  }
  await expect(page.getByText("+1 extra · $40.00", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Selected", exact: true })).toHaveCount(7);
  expect(finalizations).toBe(0);
});

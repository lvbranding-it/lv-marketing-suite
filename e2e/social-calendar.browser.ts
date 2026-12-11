import { test, expect, type Page } from "@playwright/test";
import { loadEnv } from "vite";
const backend = loadEnv("development", process.cwd(), "VITE_").VITE_SUPABASE_URL;
const orgId = "00000000-0000-4000-8000-000000000001";
const user = { id: "00000000-0000-4000-8000-000000000002", email: "preview@example.com", user_metadata: { full_name: "Preview" }, app_metadata: {}, aud: "authenticated", created_at: "2026-01-01T00:00:00Z" };
const account = (platform: string) => ({ id: platform, org_id: orgId, platform, display_name: "Preview", status: "active", is_selected: true, capabilities: {} });
const makePost = (id: string, status = "scheduled") => ({ id, title: id === "post1" ? "Winter tips" : "Client win", category: id === "post1" ? "educational" : "social_proof", workflow_status: status, scheduled_timezone: "America/Chicago", created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-09T12:00:00Z", internal_notes: null,
  social_post_variants: ["facebook", "instagram"].map((platform) => ({ id: `${id}-${platform}`, platform, format: "text", caption: "Hello", scheduled_for_utc: "2026-12-16T03:30:00Z", publication_status: status, provider_post_id: status === "published" ? "published-id" : null, social_account_id: platform, social_accounts: account(platform), social_post_assets: [], social_publish_jobs: [{ id: platform, status: status === "published" ? "published" : "queued", attempt_count: 0 }] })) });

async function setup(page: Page, failMove = false, missingQueue = false, contentCount = 0) {
  const posts = [makePost("post1"), makePost("post2", "published")];
  if (contentCount) posts.splice(0, posts.length, ...Array.from({ length: contentCount }, (_, index) => ({ ...makePost(`content-${index}`, index % 2 ? "published" : "draft"), title: `Content post ${index + 1}` })));
  if (missingQueue) posts[0].social_post_variants.forEach((variant) => { variant.social_publish_jobs = []; });
  const calls: Record<string, unknown>[] = [];
  await page.clock.setFixedTime(new Date("2026-12-10T18:00:00Z"));
  await page.route(`${backend}/**`, async (route) => {
    const path = new URL(route.request().url()).pathname;
    let data: unknown = [];
    if (path.endsWith("/auth/v1/user")) data = user;
    if (path.endsWith("/rpc/portal_account_restricted")) data = false;
    if (path.endsWith("/rpc/portal_workspaces")) data = [{ org_id: orgId, name: "LV Branding", role: "ambassador" }];
    if (path.endsWith("/team_members")) data = { org_id: orgId, role: "owner", feature_access: null };
    if (path.endsWith("/organizations")) data = { id: orgId, name: "LV Branding", owner_id: user.id };
    if (path.endsWith("/social_accounts")) data = [account("facebook"), account("instagram")];
    if (path.endsWith("/social_publisher_settings")) data = { org_id: orgId, timezone: "America/Chicago", approval_required: true };
    if (path.endsWith("/social_posts")) {
      if (route.request().method() === "PATCH") {
        const id = new URL(route.request().url()).searchParams.get("id")?.replace("eq.", "");
        const post = posts.find((post) => post.id === id)!;
        Object.assign(post, route.request().postDataJSON()); data = { id };
      } else data = posts;
    }
    if (path.endsWith("/rpc/social_reschedule_post")) {
      const payload = route.request().postDataJSON(); calls.push(payload);
      if (failMove) return route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ message: "POST_NOT_MOVABLE" }) });
      const post = posts.find((post) => post.id === payload.p_post_id)!;
      // Test date remains within CST; the actual SQL/DST behavior is tested in PGlite.
      for (const variant of post.social_post_variants) {
        const date = new Date(`${payload.p_target_date}T21:30:00-06:00`);
        variant.scheduled_for_utc = date.toISOString();
      }
      data = 2;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
  });
  const expires = 4102444800;
  const token = `${Buffer.from('{"alg":"HS256","typ":"JWT"}').toString("base64url")}.${Buffer.from(JSON.stringify({ sub: user.id, exp: expires })).toString("base64url")}.test-signature`;
  await page.addInitScript(({ key, user, token, expires }) => {
    localStorage.setItem("lv-marketing-suite-language", "en");
    localStorage.setItem(key, JSON.stringify({ access_token: token, refresh_token: "test-refresh", token_type: "bearer", expires_at: expires, expires_in: 3600, user }));
  }, { key: `sb-${new URL(backend).hostname.split(".")[0]}-auth-token`, user, token, expires });
  await page.goto("/social-publisher");
  await page.getByRole("tab", { name: "Calendar", exact: true }).click();
  return { posts, calls };
}

test.use({ timezoneId: "Asia/Tokyo" });
test("drag moves all channels, categories persist, and calendar uses workspace dates", async ({ page }) => {
  const { posts, calls } = await setup(page);
  const original = page.locator('[data-calendar-day="2026-12-15"]');
  await expect(original.locator('[data-calendar-entry]')).toHaveCount(3); // fourth hidden behind Show more
  await expect(page.getByText("2 unique posts", { exact: false })).toBeVisible();
  await original.locator('[data-calendar-entry="post1-facebook"]').dragTo(page.locator('[data-calendar-day="2026-12-18"]'));
  await expect(page.locator('[data-calendar-day="2026-12-18"] [data-calendar-entry]')).toHaveCount(2);
  expect(calls[0]).toMatchObject({ p_post_id: "post1", p_anchor_variant_id: "post1-facebook", p_target_date: "2026-12-18", p_timezone: "America/Chicago" });
  await page.getByRole("button", { name: "Post options: Winter tips (facebook)", exact: true }).click();
  await page.getByRole("combobox", { name: "Content category" }).click();
  await page.getByRole("option", { name: "Community / Engagement", exact: true }).click();
  await page.getByRole("button", { name: "Save category", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(posts[0].category).toBe("community");
  expect(posts[0].workflow_status).toBe("scheduled");
  await page.reload();
  await page.getByRole("tab", { name: "Calendar", exact: true }).click();
  await expect(page.locator('[data-calendar-day="2026-12-18"]').getByText("Community / Engagement", { exact: true })).toHaveCount(2);
  await expect(page.locator('[data-calendar-entry="post2-facebook"]')).toHaveAttribute("draggable", "false");
  await page.locator('[data-calendar-entry="post1-facebook"]').scrollIntoViewIfNeeded();
  await page.screenshot({ path: "/private/tmp/lv-social-calendar-desktop.png", fullPage: true });
});

test("failed move leaves the post on its original day", async ({ page }) => {
  await setup(page, true);
  await page.locator('[data-calendar-entry="post1-facebook"]').dragTo(page.locator('[data-calendar-day="2026-12-18"]'));
  await expect(page.getByText("Post was not moved", { exact: true })).toBeVisible();
  await expect(page.locator('[data-calendar-day="2026-12-15"] [data-calendar-entry="post1-facebook"]')).toBeVisible();
  await expect(page.locator('[data-calendar-day="2026-12-18"] [data-calendar-entry]')).toHaveCount(0);
});

test("scheduled posts with missing client queue details can request a move", async ({ page }) => {
  const { calls } = await setup(page, false, true);
  const entry = page.locator('[data-calendar-entry="post1-facebook"]');
  await expect(entry).toHaveAttribute("draggable", "true");
  await entry.dragTo(page.locator('[data-calendar-day="2026-12-18"]'));
  await expect(page.locator('[data-calendar-day="2026-12-18"] [data-calendar-entry]')).toHaveCount(2);
  expect(calls).toHaveLength(1);
});

test("server refusal is visible when client queue details are missing", async ({ page }) => {
  const { calls } = await setup(page, true, true);
  await page.getByRole("button", { name: "Post options: Winter tips (facebook)", exact: true }).click();
  await page.getByLabel("Move to date", { exact: true }).fill("2026-12-22");
  await page.getByRole("button", { name: "Move post", exact: true }).click();
  await expect(page.getByText("Post was not moved", { exact: true })).toBeVisible();
  await expect(page.getByText("The publishing schedule is not ready to move.", { exact: false })).toBeVisible();
  expect(calls).toHaveLength(1);
  await expect(page.locator('[data-calendar-day="2026-12-22"] [data-calendar-entry]')).toHaveCount(0);
});

test("a blocked published post explains why it cannot move", async ({ page }) => {
  await setup(page);
  await page.getByRole("button", { name: "Post options: Client win (facebook)", exact: true }).click();
  await expect(page.getByText("A channel has already published this post. Duplicate it to schedule another copy.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Move post", exact: true })).toHaveCount(0);
});

test("mobile date picker moves posts without drag and category filter works", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await setup(page);
  await page.getByRole("button", { name: "Post options: Winter tips (facebook)", exact: true }).click();
  await page.getByLabel("Move to date", { exact: true }).fill("2026-12-22");
  await page.getByRole("button", { name: "Move post", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator('[data-calendar-day="2026-12-22"] [data-calendar-entry]')).toHaveCount(2);
  await page.getByRole("combobox", { name: "Filter by category" }).click();
  await page.getByRole("option", { name: "Educational / Value", exact: true }).click();
  await expect(page.locator('[data-calendar-entry="post2-facebook"]')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/private/tmp/lv-social-calendar-mobile.png", fullPage: true });
});


test("content cards paginate, resize pages, and reset when filtered", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await setup(page, false, false, 25);
  await page.getByRole("tab", { name: "Content", exact: true }).click();
  const cards = page.getByRole("button", { name: /^Duplicate Content post/ });
  await expect(cards).toHaveCount(12);
  await expect(page.getByRole("button", { name: "Previous page" }).first()).toBeDisabled();
  await page.getByRole("button", { name: "Next page" }).first().click();
  await expect(page.getByText("13–24 of 25 posts").first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Duplicate Content post 13", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Next page" }).first().click();
  await expect(cards).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Next page" }).first()).toBeDisabled();
  await page.getByRole("combobox").filter({ hasText: "All statuses" }).click();
  await page.getByRole("option", { name: "Draft", exact: true }).click();
  await expect(page.getByText("1–12 of 13 posts").first()).toBeVisible();
  await page.getByRole("combobox", { name: "Posts per page" }).first().click();
  await page.getByRole("option", { name: "24 per page", exact: true }).click();
  await expect(cards).toHaveCount(13);
  await expect(page.getByText("Page 1 of 1", { exact: true })).toBeVisible();
  await page.screenshot({ path: "/private/tmp/lv-social-content-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "/private/tmp/lv-social-content-mobile.png", fullPage: true });
});

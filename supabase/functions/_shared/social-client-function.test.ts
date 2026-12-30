import { beforeEach, describe, expect, it, vi } from "vitest";
import * as password from "./client-password";
import * as feed from "./instagram-feed";
import * as client from "./social-client";
import { loadSource } from "./test-source";

// Runs the real function over tables in memory. Only the database, Meta and
// the sign-in are stood in for.
const org = "11111111-1111-4111-8111-111111111111";
const brand_key = "page:15";
type Row = Record<string, any>;
let tables: Record<string, Row[]>;
let role: string | null;
let tries: number;
let handler: (request: Request) => Promise<Response>;
const graph = vi.fn();

function query(table: string) {
  let rows = tables[table];
  let change: Row | null = null;
  const run = () => { if (change) rows.forEach((row) => Object.assign(row, change)); return { data: change ? null : rows, error: null }; };
  const self: any = {
    select: () => self, order: () => self, limit: () => self, or: () => self,
    eq: (column: string, value: unknown) => { if (!column.includes(".")) rows = rows.filter((row) => row[column] === value); return self; },
    in: (column: string, values: unknown[]) => { if (!column.includes(".")) rows = rows.filter((row) => values.includes(row[column])); return self; },
    update: (row: Row) => { change = row; return self; },
    upsert: async (row: Row) => { const old = tables[table].find((item) => item.org_id === row.org_id && item.brand_key === row.brand_key); if (old) Object.assign(old, row); else tables[table].push({ tries: 0, feed: null, feed_at: null, ...row }); return { data: null, error: null }; },
    maybeSingle: async () => ({ data: run().data?.[0] ?? null, error: null }),
    single: async () => ({ data: run().data?.[0] ?? null, error: null }),
    then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
  };
  return self;
}
const db = {
  from: query,
  auth: { getUser: async (token: string) => ({ data: { user: token === "session" ? { id: "alice" } : null } }) },
  rpc: async () => { tries += 1; return { data: tries <= 10, error: null }; },
};
const call = async (body: Row, session = "") => {
  const response = await handler(new Request("https://x.test", { method: "POST", headers: { Authorization: `Bearer ${session || "public-key"}` }, body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
};
const team = (action: string, more: Row = {}) => call({ action, org_id: org, brand_key, ...more }, "session");
const send = (more: Row = {}) => team("update", { months: ["2027-01"], language: "es", ...more });

beforeEach(() => {
  role = "owner"; tries = 0;
  graph.mockReset().mockImplementation(async (path: string) => (path.includes("/media") ? { data: { data: [], paging: { next: "https://graph.test?access_token=TOKEN" } } } : { data: { username: "demo" } }));
  tables = {
    get team_members() { return role ? [{ org_id: org, user_id: "alice", role }] : []; },
    social_accounts: [{ id: "ig", org_id: org, page_id: "15", platform: "instagram", display_name: "Demo ", profile_image_url: null, status: "active", provider_account_id: "99", instagram_business_account_id: null }],
    social_account_credentials: [{ social_account_id: "ig", encrypted_access_token: "x" }],
    social_posts: [{ id: "one", org_id: org, workflow_status: "scheduled", title: "INTERNAL", social_post_variants: [{ id: "v", social_account_id: "ig", platform: "instagram", format: "reel", caption: "Hello", scheduled_for_utc: "2027-01-05T13:30:00Z", published_at: null, publication_status: "scheduled", provider_permalink: null, social_post_assets: [] }] },
      { id: "two", org_id: org, workflow_status: "draft", title: "DRAFT", social_post_variants: [] }],
    social_plan_items: [], social_plans: [{ id: "g", org_id: org, brand_key, level: "goal", name: "Goal", objective: "Why", starts_on: "2027-01-01", ends_on: "2027-03-31" }],
    social_publisher_settings: [], social_client_pages: [],
  } as Record<string, Row[]>;
  loadSource("../social-client/index.ts", {
    "http/server": { serve: (fn: typeof handler) => { handler = fn; } }, "supabase-js": { createClient: () => db }, "client-password": password, "instagram-feed": feed, "_shared/social-client": client,
    "social-meta": { graphRequest: graph, decryptSocialToken: async () => "TOKEN", classifyMetaFailure: () => "other" },
  });
});

describe("the team's side", () => {
  it("is for owners and admins", async () => {
    for (const other of ["member", "manager", null]) {
      role = other;
      expect((await send()).status).toBe(403);
      expect((await team("status")).status).toBe(403);
      expect((await team("close")).status).toBe(403);
    }
    expect((await call({ action: "status", org_id: org, brand_key })).status).toBe(401);
    expect(tables.social_client_pages).toEqual([]);
  });
  it("makes a page, keeps its link when it is sent again, and says what is new", async () => {
    expect((await team("status")).body).toEqual({ page: null, waiting: 0, changed: false, months: [{ month: "2027-01", posts: 1 }] });
    const { body } = await send();
    expect(body.page).toMatchObject({ language: "es", months: ["2027-01"], hasPassword: false });
    tables.social_posts[1].workflow_status = "scheduled";
    tables.social_posts[1].social_post_variants = [{ ...tables.social_posts[0].social_post_variants[0], id: "w" }];
    expect((await team("status")).body).toMatchObject({ waiting: 1, changed: true });
    const again = await send({ language: "en" });
    expect(again.body).toMatchObject({ waiting: 0, changed: false, page: { token: body.page.token, language: "en" } });
  });
  it("keeps, changes and removes the password, and never gives it back", async () => {
    const first = await send({ password: "peace" });
    expect(first.body.page.hasPassword).toBe(true);
    expect(JSON.stringify(first.body)).not.toContain(tables.social_client_pages[0].password_hash);
    const { password_hash } = tables.social_client_pages[0];
    await send();
    expect(tables.social_client_pages[0].password_hash).toBe(password_hash);
    expect((await send({ password: null })).body.page.hasPassword).toBe(false);
  });
  it("ends a link for good when it is turned off", async () => {
    const { token } = (await send()).body.page;
    expect((await team("close")).body.page.token).toBeNull();
    expect((await call({ action: "open", token })).body).toEqual({ state: "gone" });
    const next = (await send()).body.page.token;
    expect(next).not.toBe(token);
    expect((await call({ action: "open", token })).body).toEqual({ state: "gone" });
  });
});

describe("the client's side", () => {
  it("opens with the link and nothing internal in it", async () => {
    const { token } = (await send()).body.page;
    const { status, body } = await call({ action: "open", token });
    expect(status).toBe(200);
    expect(body).toMatchObject({ state: "open", pass: null, plan: { brand: { name: "Demo" }, language: "es", instagram: true, timezone: "America/Chicago", goals: [{ name: "Goal" }], posts: [{ title: "Hello", day: "2027-01-05" }] } });
    for (const word of ["INTERNAL", "DRAFT", org, "org_id", "password", "token"]) expect(JSON.stringify(body)).not.toContain(word);
    expect((await call({ action: "open", token: org })).body).toEqual({ state: "gone" });
    expect((await call({ action: "open", token: "nope" })).status).toBe(400);
  });
  it("tells nothing but the language until the password is right", async () => {
    const { token } = (await send({ password: "peace" })).body.page;
    expect((await call({ action: "open", token })).body).toEqual({ state: "password", language: "es" });
    expect((await call({ action: "feed", token })).body).toEqual({ state: "password", language: "es" });
    expect((await call({ action: "open", token, password: "guess" })).body).toEqual({ state: "wrong", language: "es" });
    const { body } = await call({ action: "open", token, password: "peace" });
    expect(body.state).toBe("open");
    expect((await call({ action: "open", token, pass: body.pass })).body.state).toBe("open");
    expect((await call({ action: "feed", token, pass: body.pass })).body.feed.profile.username).toBe("demo");
    await send({ password: "other" });
    expect((await call({ action: "open", token, pass: body.pass })).body.state).toBe("password");
  });
  it("stops guessing, even with the right one, until the wait is over", async () => {
    const { token } = (await send({ password: "peace" })).body.page;
    for (let index = 0; index < 10; index += 1) expect((await call({ action: "open", token, password: `guess${index}` })).body.state).toBe("wrong");
    expect((await call({ action: "open", token, password: "peace" })).body.state).toBe("wait");
  });
  it("asks Meta once for many visits, without giving its token away", async () => {
    const { token } = (await send()).body.page;
    const { body } = await call({ action: "feed", token });
    expect(body).toEqual({ feed: { profile: expect.objectContaining({ username: "demo" }), media: [] } });
    await call({ action: "feed", token });
    expect(graph).toHaveBeenCalledTimes(2); // The profile and the posts, once each.
    expect(JSON.stringify(body)).not.toContain("TOKEN");
  });
  it("keeps the last Instagram it read when Meta fails", async () => {
    const { token } = (await send()).body.page;
    await call({ action: "feed", token });
    tables.social_client_pages[0].feed_at = "2020-01-01T00:00:00Z";
    graph.mockRejectedValue(new Error("down"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await call({ action: "feed", token })).body.feed.profile.username).toBe("demo");
    graph.mockClear();
    await call({ action: "feed", token });
    expect(graph).not.toHaveBeenCalled();
    quiet.mockRestore();
  });
});

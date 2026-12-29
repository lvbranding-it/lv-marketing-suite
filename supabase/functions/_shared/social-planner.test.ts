import { describe, expect, it, vi } from "vitest";
import * as authorization from "./ai-authorization";
import * as bossFiles from "./boss-files";
import * as bossModel from "./boss-model";
import { SOCIAL_CATEGORIES } from "../../../src/lib/socialCategories";
import * as planner from "./social-planner";
import { daysBetween, isDay, monthsOf, PLAN_CATEGORIES, weekday, weeksOf } from "./social-plan-rules";
import { loadSource } from "./test-source";

const id = (n: number) => `${String(n).repeat(8)}-1111-4111-8111-111111111111`;
const [org, goalId, themeId, batchId, sunday, monday, account, elsewhere] = [1, 2, 3, 4, 5, 6, 7, 8].map(id);
const columns = [{ id: "c_anchor", label: "Liturgical anchor", hint: "Feast or saint of the day" }];

const row = (fields: object) => ({
  org_id: org, brand_key: "page:15", parent_id: null, name: "", objective: "", audience: "", message: "", success: "", notes: "",
  networks: ["instagram", "facebook", "youtube"], starts_on: "2027-01-03", ends_on: "2027-01-11", ...fields,
});
const plans = [
  row({ id: goalId, level: "goal", name: "A year of prayer", objective: "Make daily prayer a habit", ends_on: "2027-03-31", starts_on: "2027-01-01" }),
  row({ id: themeId, level: "theme", name: "Begin again", parent_id: goalId, starts_on: "2027-01-01", ends_on: "2027-01-31", objective: "Start the year calmly" }),
  row({ id: batchId, level: "batch", name: "Jan 3 to Jan 11", parent_id: themeId, objective: "Offer the first week" }),
  row({ id: elsewhere, level: "batch", name: "SECRET PLAN", org_id: elsewhere }),
];
const piece = (fields: object) => ({
  org_id: org, plan_id: batchId, day: "2027-01-03", at: "07:30:00", type: "Prayer", theme: "Morning Offering", category: null, format: "reel", cover: "Good Shepherd",
  needs_art: true, extras: { c_anchor: "First Sunday of 2027" }, on_screen_text: "", instagram_caption: "", facebook_caption: "", linkedin_caption: "",
  youtube_title: "", youtube_description: "", youtube_tags: "", youtube_playlist: "", tiktok_caption: "", tiktok_cover: "", ...fields,
});
const pieces = [
  piece({ id: sunday }),
  piece({ id: monday, day: "2027-01-04", at: null, type: "Scripture", theme: "Jeremiah 29:11", extras: {}, instagram_caption: "First Mondays bring quiet pressure.\nMore below." }),
];
const body = { org_id: org, brand_key: "page:15", plan_id: batchId, task: "pieces", count: 5, brief: "" };
const reply = (fields: object, stop_reason = "end_turn") => ({
  stop_reason, content: [{ type: "thinking" }, { type: "text", text: JSON.stringify({ note: "", ...fields }) }], usage: { input_tokens: 1_000, output_tokens: 1_000 },
});
const read = (change: object = {}) => planner.readPlannerRequest({ ...body, ...change }) as planner.PlannerRequest;
const context = (change: Partial<planner.PlannerContext> = {}) => ({
  brand: { name: "Catholic and Apostolic", accounts: [], project: null, recent: [] },
  setup: { purpose: "Daily prayer", rules: "End with a blessing.", columns }, usual_times: ["07:30 (6 posts)"],
  plan: plans[2], above: [plans[1], plans[0]], inside: [], pieces, ...change,
}) as unknown as planner.PlannerContext;
const asked = (change: object = {}, about: Partial<planner.PlannerContext> = {}) => {
  const message = planner.plannerMessage(read(change), context(about), new Date("2026-12-29T18:00:00Z"));
  return { message, content: message.messages[0].content as any[], schema: message.output_config.format.schema as any };
};

describe("days, months and weeks", () => {
  it("does not depend on anyone's time zone", () => {
    expect([weekday("2027-01-03"), weekday("2027-01-11")]).toEqual(["Sunday", "Monday"]);
    expect(daysBetween("2027-02-27", "2027-03-02")).toEqual(["2027-02-27", "2027-02-28", "2027-03-01", "2027-03-02"]);
    expect([isDay("2027-02-28"), isDay("2027-02-30"), isDay("Jan 3")]).toEqual([true, false, false]);
  });

  it("cuts a period into its months", () => {
    expect(monthsOf({ starts_on: "2026-12-29", ends_on: "2027-02-10" })).toEqual([
      { starts_on: "2026-12-29", ends_on: "2026-12-31" }, { starts_on: "2027-01-01", ends_on: "2027-01-31" }, { starts_on: "2027-02-01", ends_on: "2027-02-10" },
    ]);
  });

  it("cuts a month into weeks, without leaving a week of one or two days", () => {
    const weeks = weeksOf({ starts_on: "2027-01-01", ends_on: "2027-01-31" });
    expect(weeks[0]).toEqual({ starts_on: "2027-01-01", ends_on: "2027-01-03" });
    expect(weeks.at(-1)).toEqual({ starts_on: "2027-01-25", ends_on: "2027-01-31" });
    // February 2027 starts on a Monday; March's last three days are Monday to Wednesday.
    expect(weeksOf({ starts_on: "2027-02-06", ends_on: "2027-02-23" })).toEqual([
      { starts_on: "2027-02-06", ends_on: "2027-02-14" }, { starts_on: "2027-02-15", ends_on: "2027-02-23" },
    ]);
    expect(weeksOf({ starts_on: "2027-01-03", ends_on: "2027-01-03" })).toEqual([{ starts_on: "2027-01-03", ends_on: "2027-01-03" }]);
  });

  it("offers the same categories as the composer", () => {
    expect([...PLAN_CATEGORIES].sort()).toEqual(SOCIAL_CATEGORIES.map((category) => category.id).sort());
  });
});

describe("what the planner sends", () => {
  it.each([
    ["no workspace", { org_id: "x" }, "Invalid workspace"],
    ["no brand", { brand_key: "page:1,org_id.neq.0" }, "Choose a brand first."],
    ["no plan", { plan_id: null }, "Choose a plan first."],
    ["help it does not give", { task: "publish" }, "BOSS cannot do that here."],
    ["copy for no pieces", { task: "copy", parts: ["instagram"], item_ids: [] }, "Choose the pieces to write first."],
    ["copy for too many pieces at once", { task: "copy", parts: ["instagram"], item_ids: [sunday, monday, account, elsewhere] }, "Choose the pieces to write first."],
    ["a brief that would be cut", { brief: "a".repeat(20_001) }, "That text is too long. Paste the part this plan is about."],
    ["references that are not ids", { reference_ids: ["../x"] }, "The saved references could not be read."],
  ])("refuses %s", (_name, change, message) => expect(planner.readPlannerRequest({ ...body, ...change })).toBe(message));

  it("keeps the number of pieces within reach", () => {
    expect([read({ count: 500 }).count, read({ count: "x" }).count, read({ count: -2 }).count]).toEqual([31, 7, 1]);
  });
});

describe("what Claude is asked", () => {
  it("carries the brand's rules and every level above", () => {
    const { message, content } = asked();
    for (const part of ["Your name is BOSS", "December 29, 2026", "Never use an em dash"]) expect(message.system).toContain(part);
    const plan = content.at(-2).text;
    for (const part of ["End with a blessing.", "The goal above: A year of prayer", "The monthly theme above: Begin again", "This batch: Jan 3 to Jan 11", "07:30 (6 posts)", "Liturgical anchor: First Sunday of 2027"]) expect(plan).toContain(part);
    expect(plan.indexOf("The goal above")).toBeLessThan(plan.indexOf("The monthly theme above"));
  });

  it("plans pieces only on the batch's days, with the brand's own columns", () => {
    const { schema, content } = asked();
    const fields = schema.properties.pieces.items.properties;
    expect(fields.day.enum).toEqual(daysBetween("2027-01-03", "2027-01-11"));
    expect(fields.columns.required).toEqual(["c_anchor"]);
    expect(content.at(-1).text).toContain("Tuesday 2027-01-05");
    expect(asked({}, { setup: { purpose: "", rules: "", columns: [] } }).schema.properties.pieces.items.properties).not.toHaveProperty("columns");
  });

  it("asks a goal for the months it still lacks, and says when there are none", () => {
    const inside = [{ name: "Begin again", starts_on: "2027-01-01", ends_on: "2027-01-31" }];
    const goal = { plan: plans[0] as any, above: [], pieces: [] };
    expect(asked({ task: "themes" }, { ...goal, inside }).schema.properties.plans.items.properties.starts_on.enum).toEqual(["2027-02-01", "2027-03-01"]);
    expect(() => asked({ task: "themes" }, { ...goal, inside: [{ name: "All", starts_on: "2027-01-01", ends_on: "2027-03-31" }] })).toThrow("Every month in this goal already has a theme.");
  });

  it("writes copy for the networks chosen, and shows how the other pieces open", () => {
    const { schema, content } = asked({ task: "copy", item_ids: [sunday], parts: ["youtube", "screen", "nonsense"] });
    expect(schema.properties.pieces.items.required).toEqual(["piece", "on_screen_text", "youtube_title", "youtube_description", "youtube_tags"]);
    const text = content.at(-1).text;
    expect(text).toContain("- First Mondays bring quiet pressure.");
    expect(text).not.toContain("More below.");
    expect(text).not.toContain("linkedin_caption");
  });

  it("changes the copy that is there, the team's edits included", () => {
    const text = asked({ task: "copy", item_ids: [monday], parts: ["instagram"], change: "End with a blessing" }).content.at(-1).text;
    expect(text).toContain("<instagram_caption>\nFirst Mondays bring quiet pressure.\nMore below.\n</instagram_caption>");
    expect(text).toContain("End with a blessing");
  });

  it("keeps everything before the task the same from one group of pieces to the next, so it is read from the cache", () => {
    const [first, second] = [sunday, monday].map((item) => asked({ task: "copy", item_ids: [item], parts: ["instagram"] }));
    expect(first.content.slice(0, -1)).toEqual(second.content.slice(0, -1));
    expect(first.content.at(-2)).toHaveProperty("cache_control");
    expect(first.schema).toEqual(second.schema);
  });
});

describe("what comes back", () => {
  const result = (fields: object, change: object = {}, about: Partial<planner.PlannerContext> = {}) => planner.readPlannerReply(reply(fields), read(change), context(about)) as any;
  const good = { day: "2027-01-05", at: "19:30", type: "Prayer", theme: "Peace — and guidance", category: "inspirational", format: "reel", cover: "St. Gabriel", needs_art: true, columns: { c_anchor: "St. John Neumann", other: "x" } };

  it("keeps pieces inside the batch, in order, without em dashes", () => {
    const { pieces: found } = result({ pieces: [good, { ...good, day: "2027-01-04", at: "25:00", category: "none", format: "opera" }, { ...good, day: "2027-02-01" }, { ...good, theme: " " }] });
    expect(found).toEqual([
      expect.objectContaining({ day: "2027-01-04", at: null, category: null, format: "reel" }),
      { day: "2027-01-05", at: "19:30", type: "Prayer", theme: "Peace, and guidance", category: "inspirational", format: "reel", cover: "St. Gabriel", needs_art: true, extras: { c_anchor: "St. John Neumann" } },
    ]);
  });

  it("gives each piece its own copy, by its number", () => {
    const change = { task: "copy", item_ids: [monday, sunday], parts: ["instagram"] };
    expect(result({ pieces: [{ piece: "2", instagram_caption: "Sunday" }, { piece: "1", instagram_caption: "Monday" }] }, change).copy)
      .toEqual([{ id: monday, text: { instagram_caption: "Monday" } }, { id: sunday, text: { instagram_caption: "Sunday" } }]);
    // One piece left out does not lose the other.
    expect(result({ pieces: [{ piece: "2", instagram_caption: "Sunday" }] }, change).copy).toHaveLength(1);
  });

  it("takes the dates of a month from the calendar, not from the answer", () => {
    const { plans: found } = result({ plans: [{ starts_on: "2027-02-01", ends_on: "2030-01-01", name: "Lent", objective: "Pray", message: "Return" }] }, { task: "themes" }, { plan: plans[0] as any });
    expect(found).toEqual([{ starts_on: "2027-02-01", ends_on: "2027-02-28", name: "Lent", objective: "Pray", message: "Return" }]);
  });

  it.each([
    ["stopped halfway", reply({ pieces: [good] }, "max_tokens")],
    ["empty", reply({ pieces: [] })],
    ["not JSON", { stop_reason: "end_turn", content: [{ type: "text", text: "Sure!" }] }],
  ])("refuses an answer that is %s", (_name, answer) => expect(() => planner.readPlannerReply(answer, read(), context())).toThrow(planner.PLANNER_FAILED));
});

describe("the endpoint", () => {
  /** The real handler, over tables that apply its filters. */
  function endpoint({ session = true, member = true, claude = () => Response.json(reply({ pieces: [{ day: "2027-01-05", at: "19:30", theme: "Peace" }] })) } = {}) {
    const usage: Record<string, unknown>[] = [];
    const tables: Record<string, Record<string, unknown>[]> = {
      team_members: member ? [{ org_id: org, user_id: "alice" }] : [],
      social_accounts: [
        { id: account, org_id: org, platform: "facebook", display_name: "Catholic and Apostolic", status: "active", page_id: "15", project_id: null },
        { id: elsewhere, org_id: elsewhere, platform: "facebook", display_name: "ANOTHER WORKSPACE", status: "active", page_id: "15", project_id: null },
      ],
      social_plan_brands: [{ org_id: org, brand_key: "page:15", purpose: "Daily prayer", rules: "End with a blessing.", columns }, { org_id: elsewhere, brand_key: "page:15", rules: "SECRET RULES", columns: [] }],
      social_plans: plans, social_plan_items: [...pieces, piece({ id: elsewhere, org_id: elsewhere, theme: "SECRET PIECE" })],
      social_post_variants: [
        { org_id: org, social_account_id: account, platform: "facebook", caption: "Pray slowly today.", publication_status: "published", scheduled_for_utc: "2026-12-20T13:30:00Z" },
        { org_id: elsewhere, social_account_id: elsewhere, platform: "facebook", caption: "SECRET CAPTION", publication_status: "published", scheduled_for_utc: "2026-12-20T18:00:00Z" },
      ],
      social_publisher_settings: [{ org_id: org, timezone: "America/Chicago" }],
    };
    const db = {
      auth: { getUser: async () => ({ data: { user: session ? { id: "alice" } : null }, error: null }) },
      from: (table: string) => {
        let rows = tables[table] ?? [];
        const query: any = {
          insert: async (values: Record<string, unknown>) => { usage.push(values); return { error: null }; },
          eq: (column: string, value: unknown) => { rows = rows.filter((item) => item[column] === value); return query; },
          in: (column: string, values: unknown[]) => { rows = rows.filter((item) => values.includes(item[column])); return query; },
          maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
          then: (done: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(done),
        };
        for (const step of ["select", "order", "limit", "not"]) query[step] = () => query;
        return query;
      },
    };
    const provider = vi.fn(async (_url: string, _init: RequestInit) => claude());
    let handler!: (request: Request) => Promise<Response>;
    const modules: Record<string, unknown> = {
      "http/server": { serve: (fn: typeof handler) => { handler = fn; } }, "supabase-js": { createClient: () => db },
      "ai-authorization": authorization, "boss-files": bossFiles, "boss-model": bossModel, "social-planner": planner, "social-writer": {},
      "social-meta": { decryptSocialToken: async () => "token", graphRequest: async () => ({ data: { data: [] } }) },
    };
    modules["social-brand"] = loadSource("./social-brand.ts", modules);
    loadSource("../social-planner/index.ts", modules, provider);
    const call = async (change: object = {}) => {
      const response = await handler(new Request("https://example.test", { method: "POST", headers: { Authorization: "Bearer token" }, body: JSON.stringify({ ...body, ...change }) }));
      return { status: response.status, data: await response.json() };
    };
    return { call, provider, usage };
  }

  it("plans from this workspace's brand and plan, and records the cost", async () => {
    const app = endpoint();
    const { status, data } = await app.call();
    expect(status).toBe(200);
    expect(data).toMatchObject({ task: "pieces", cents: 3, pieces: [{ day: "2027-01-05", theme: "Peace" }] });
    const sent = String(app.provider.mock.calls[0][1].body);
    for (const part of ["A year of prayer", "Begin again", "End with a blessing.", "Pray slowly today.", "Jeremiah 29:11", "07:30 (1 post)"]) expect(sent).toContain(part);
    expect(sent).not.toMatch(/SECRET|ANOTHER WORKSPACE/);
    expect(app.usage).toEqual([expect.objectContaining({ org_id: org, user_id: "alice", source_type: "social_planner", estimated_cost_cents: 3 })]);
  });

  it("sets up a brand that has no plan yet", async () => {
    const app = endpoint({ claude: () => Response.json(reply({ purpose: "Pray", rules: "Bless", columns: [{ label: "Liturgical anchor", hint: "Feast" }, { label: " " }] })) });
    expect((await app.call({ task: "brand", plan_id: undefined })).data.brand).toEqual({ purpose: "Pray", rules: "Bless", columns: [{ label: "Liturgical anchor", hint: "Feast" }] });
  });

  it.each([
    ["signed out", { session: false }, {}, 401],
    ["not in the workspace", { member: false }, {}, 403],
    ["asking for another workspace's plan", {}, { plan_id: elsewhere }, 404],
    ["asking about a brand that is not connected", {}, { brand_key: "page:99" }, 404],
    ["asking for copy of another workspace's piece", {}, { task: "copy", item_ids: [elsewhere], parts: ["instagram"] }, 400],
  ])("never reaches Claude for someone %s", async (_name, setup, change, status) => {
    const app = endpoint(setup);
    expect((await app.call(change)).status).toBe(status);
    expect(app.provider).not.toHaveBeenCalled();
  });

  it.each([
    ["is busy", () => new Response("", { status: 529 }), "BOSS is busy. Try again in a minute."],
    ["declines", () => Response.json(reply({}, "refusal")), bossModel.BOSS_DECLINED],
    ["stops halfway", () => Response.json(reply({}, "max_tokens")), planner.PLANNER_FAILED],
  ])("says so when Claude %s", async (_name, claude, message) => expect((await endpoint({ claude }).call()).data.error).toBe(message));
});

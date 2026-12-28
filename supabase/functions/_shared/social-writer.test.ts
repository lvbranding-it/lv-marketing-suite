import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import * as authorization from "./ai-authorization";
import * as bossFiles from "./boss-files";
import * as bossModel from "./boss-model";
import * as writer from "./social-writer";

const org = "11111111-1111-4111-8111-111111111111";
const page = "22222222-2222-4222-8222-222222222222";
const profile = "33333333-3333-4333-8333-333333333333";
const other = "44444444-4444-4444-8444-444444444444";
const project = "55555555-5555-4555-8555-555555555555";
const picture = "data:image/jpeg;base64,AAAA";
const body = {
  org_id: org, account_ids: [profile], brief: "Why a logo is not a brand", goal: "engagement", language: "es",
  formats: { facebook: "image", instagram: "carousel" }, images: [picture, picture], video: false,
};
const read = (change: object = {}) => writer.readWriterRequest({ ...body, ...change });
const brand: writer.WriterBrand = {
  name: "LV Branding", accounts: [{ platform: "facebook", name: "LV Branding" }],
  project: { name: "LV Campaign", strategy: "We build brand systems." }, recent: [{ platform: "instagram", caption: "Strategy first." }],
};
const answer = (fields: object, stop_reason = "end_turn") => ({
  stop_reason, content: [{ type: "thinking" }, { type: "text", text: JSON.stringify(fields) }],
  usage: { input_tokens: 1_000, cache_creation_input_tokens: 10_000, output_tokens: 2_000 },
});
const good = { facebook: "Un logo no es una marca — es la puerta.", instagram: "Tu marca empieza antes.\n\n#marca", title: "Logo vs marca", note: "" };

describe("what the composer sends", () => {
  it("keeps the fields it knows, and falls back on ones it does not", () => {
    expect(read()).toMatchObject({ brief: body.brief, goal: "engagement", language: "es", formats: body.formats, change: undefined });
    expect(read({ goal: "toString", language: 7 })).toMatchObject({ goal: "awareness", language: "brand" });
  });

  it.each([
    ["no destination", { account_ids: [] }, "Choose a destination first."],
    ["no format", { formats: {} }, "Choose a destination first."],
    ["a workspace that is not an id", { org_id: "x" }, "Invalid workspace"],
    ["a picture that is a link", { images: ["https://example.test/a.jpg"] }, "The pictures could not be read."],
    ["references that are not ids", { reference_ids: ["../other"] }, "The saved references could not be read."],
    ["too many pictures", { images: Array(11).fill(picture) }, "The pictures could not be read."],
    ["nothing to write from", { brief: " ", images: [] }, "Tell BOSS what the post is about, or add its pictures first."],
    ["a brief that would be cut", { brief: "a".repeat(20_001) }, "That text is too long. Paste the part this post is about."],
  ])("refuses %s", (_name, change, message) => {
    expect(read(change)).toBe(message);
  });

  it("takes a change without a brief when there are captions to change", () => {
    expect(read({ brief: "", images: [], change: { instruction: "Shorter", current: { instagram: "Hola", other: "x" } } }))
      .toMatchObject({ change: { instruction: "Shorter", current: { instagram: "Hola" } } });
  });
});

describe("what Claude is asked", () => {
  const ask = (change: object = {}) => writer.writerMessage(read(change) as writer.WriterRequest, brand, new Date("2026-12-28T18:00:00Z"));

  it("carries BOSS, the date, the strategy, the voice, the pictures and the brief", () => {
    const message = ask();
    expect(message).toMatchObject({ model: bossModel.BOSS_MODEL, fallbacks: "default", output_config: { effort: "medium", format: { type: "json_schema" } } });
    for (const part of ["Your name is BOSS", "December 28, 2026", "Never use an em dash"]) expect(message.system).toContain(part);
    const [about, first, second, post] = message.messages[0].content as any[];
    expect(about.text).toContain("We build brand systems.");
    expect(about.text).toContain('<caption platform="instagram">\nStrategy first.');
    expect([first, second].map((item) => item.source)).toEqual(Array(2).fill({ type: "base64", media_type: "image/jpeg", data: "AAAA" }));
    for (const part of ["Instagram: carousel", "2 pictures above", "Spanish", "Why a logo is not a brand"]) expect(post.text).toContain(part);
  });

  it("asks only for the destinations chosen", () => {
    const { schema } = ask({ formats: { instagram: "reel" } }).output_config.format;
    expect(schema.required.sort()).toEqual(["instagram", "note", "title"]);
    expect(schema.additionalProperties).toBe(false);
  });

  it("sends a change after the cached part, which stays the same", () => {
    const first = ask().messages[0].content;
    const next = ask({ change: { instruction: "Shorter", current: { facebook: "My own words" } } }).messages[0].content;
    expect(next.slice(0, first.length)).toEqual(first);
    expect(first.at(-1)).toHaveProperty("cache_control");
    expect(next).toHaveLength(first.length + 1);
    expect(JSON.stringify(next.at(-1))).toContain("My own words");
  });

  it("says when there is a video it cannot see", () => {
    expect(JSON.stringify(ask({ video: true, images: [] }))).toContain("which you cannot see");
    expect(JSON.stringify(ask({ video: true, images: [picture] }))).toContain("You see its cover, not the video");
  });

  it("has no em dashes of its own", () => {
    expect(ask().system.replace("(the — character)", "")).not.toContain("—");
  });
});

describe("what comes back", () => {
  it("is cleaned of em dashes", () => {
    expect(writer.readWriterReply(answer(good), ["facebook", "instagram"])).toEqual({ ...good, facebook: "Un logo no es una marca, es la puerta." });
  });

  it.each([
    ["cut short", answer(good, "max_tokens")],
    ["not in the agreed shape", answer(good, "schema_enforcement_failed")],
    ["missing a caption", answer({ ...good, instagram: " " })],
    ["not readable", { stop_reason: "end_turn", content: [{ type: "text", text: "Sure!" }] }],
  ])("is refused when it is %s", (_name, reply) => {
    expect(() => writer.readWriterReply(reply, ["facebook", "instagram"])).toThrow(writer.WRITER_FAILED);
  });

  it("is priced with the cache", () => {
    // 1,000 + 12,500 at $4 a million and 2,000 at $20: 9.4 cents.
    expect(bossModel.bossUsage(answer(good).usage)).toEqual({ tokens: 13_000, cents: 10 });
    expect(bossModel.bossUsage({ cache_read_input_tokens: 10_000, output_tokens: 500 }).cents).toBe(2);
  });
});

describe("the endpoint", () => {
  const accounts = [
    { id: page, platform: "facebook", display_name: "LV Branding", status: "active", page_id: "p1", project_id: project, provider_account_id: "p1" },
    { id: profile, platform: "instagram", display_name: "LV Branding | Strategy", status: "active", page_id: "p1", project_id: null, provider_account_id: "i1" },
    { id: other, platform: "instagram", display_name: "Another client", status: "active", page_id: "p2", project_id: null, provider_account_id: "i2" },
  ];

  /** The real handler, with the database, Meta and Claude standing in. */
  function endpoint({ references = [] as object[], session = true, member = true, claude = () => Response.json(answer(good)), graph = async (_path: string): Promise<unknown> => ({ data: { data: [{ caption: "Posted from a phone" }, {}] } }) } = {}) {
    const usage: Record<string, unknown>[] = [];
    const filters: string[] = [];
    const tables: Record<string, unknown> = {
      team_members: member ? { user_id: "alice" } : null, social_accounts: accounts, social_account_credentials: { encrypted_access_token: "x" },
      projects: { name: "LV Campaign", marketing_context: { raw_markdown: "THE STRATEGY" }, brand_snapshot: {} },
      project_references: references,
      social_post_variants: [{ platform: "facebook", caption: "Sent from here" }],
    };
    const opened: string[] = [];
    const db = {
      storage: { from: () => ({ download: async (path: string) => { opened.push(path); return { data: new Blob(["saved"]), error: null }; } }) },
      auth: { getUser: async () => ({ data: { user: session ? { id: "alice" } : null }, error: null }) },
      from: (table: string) => {
        const query: any = {
          insert: async (row: Record<string, unknown>) => { usage.push(row); return { error: null }; },
          maybeSingle: async () => ({ data: tables[table], error: null }),
          then: (done: (value: unknown) => unknown) => Promise.resolve({ data: tables[table], error: null }).then(done),
        };
        for (const step of ["select", "order", "limit"]) query[step] = () => query;
        for (const step of ["eq", "in"]) query[step] = (column: string, value: unknown) => { filters.push(`${table}.${column}=${value}`); return query; };
        return query;
      },
    };
    const provider = vi.fn(async (_url: string, _init: RequestInit) => claude());
    let handler!: (request: Request) => Promise<Response>;
    const source = readFileSync(new URL("../social-writer/index.ts", import.meta.url), "utf8");
    const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
    const modules: Record<string, unknown> = {
      "http/server": { serve: (fn: typeof handler) => { handler = fn; } }, "supabase-js": { createClient: () => db },
      "ai-authorization": authorization, "boss-files": bossFiles, "boss-model": bossModel, "social-writer": writer,
      "social-meta": { decryptSocialToken: async () => "token", graphRequest: graph },
    };
    new Function("require", "exports", "Deno", "fetch", outputText)(
      (id: string) => modules[Object.keys(modules).find((name) => id.includes(name))!], {}, { env: { get: () => "configured" } }, provider,
    );
    const call = async (payload: object = body) => {
      const response = await handler(new Request("https://example.test", { method: "POST", headers: { Authorization: "Bearer token" }, body: JSON.stringify(payload) }));
      return { status: response.status, data: await response.json() };
    };
    return { call, provider, usage, filters, opened };
  }

  it("writes from the brand's project and captions, and records the cost", async () => {
    const app = endpoint();
    expect(await app.call()).toEqual({ status: 200, data: { ...good, facebook: "Un logo no es una marca, es la puerta." } });
    const sent = String(app.provider.mock.calls[0][1].body);
    for (const part of ["THE STRATEGY", "Posted from a phone", "Sent from here"]) expect(sent).toContain(part);
    expect(sent).not.toContain("Another client");
    expect(app.filters).toContain(`projects.org_id=${org}`);
    expect(app.filters).toContain(`social_accounts.org_id=${org}`);
    expect(app.usage).toEqual([expect.objectContaining({ org_id: org, user_id: "alice", source_type: "social_writer", estimated_cost_cents: 10 })]);
  });

  it("shows Claude the project's saved references, apart from the post's pictures", async () => {
    const app = endpoint({ references: [{ id: other, kind: "competitor", title: "Their ad", note: "", mime_type: "image/jpeg" }] });
    expect((await app.call({ ...body, reference_ids: [other] })).status).toBe(200);
    const { content } = JSON.parse(String(app.provider.mock.calls[0][1].body)).messages[0];
    expect(content.filter((block: { type: string }) => block.type === "image")).toHaveLength(3);
    expect(content[1].text).toContain("Never present it as the client's");
    expect(app.opened).toEqual([`${project}/${other}`]);
    expect(app.filters).toEqual(expect.arrayContaining([`project_references.project_id=${project}`, `project_references.projects.org_id=${org}`]));
  });

  it("still writes when Instagram does not answer", async () => {
    const app = endpoint({ graph: async () => { throw new Error("down"); } });
    expect((await app.call()).status).toBe(200);
  });

  it.each([
    ["signed out", { session: false }, body, 401],
    ["not a member of the workspace", { member: false }, body, 403],
    ["sent nothing to write from", {}, { ...body, brief: "", images: [] }, 400],
    ["choosing an account that is gone", {}, { ...body, account_ids: [org] }, 404],
  ])("never reaches Claude for someone %s", async (_name, setup, payload, status) => {
    const app = endpoint(setup);
    expect((await app.call(payload)).status).toBe(status);
    expect(app.provider).not.toHaveBeenCalled();
  });

  it.each([
    ["is busy", () => new Response("overloaded", { status: 529 }), "BOSS is busy. Try again in a minute."],
    ["declines", () => Response.json(answer({}, "refusal")), bossModel.BOSS_DECLINED],
    ["stops halfway", () => Response.json(answer(good, "max_tokens")), writer.WRITER_FAILED],
  ])("says so when Claude %s", async (_name, claude, message) => {
    const { status, data } = await endpoint({ claude }).call();
    expect(status).toBeGreaterThanOrEqual(400);
    expect(data.error).toBe(message);
  });
});

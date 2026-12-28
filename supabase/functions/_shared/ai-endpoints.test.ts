import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import * as portalAdvisor from "./portal-advisor";
import * as authorization from "./ai-authorization";
import * as brandIdentity from "./lv-brand-identity";
import * as bossIdentity from "./boss-identity";
import * as bossModel from "./boss-model";
import * as emDash from "./em-dash";

// Execute the real endpoint handlers with only network/database boundaries mocked.
function endpoint(
  name: string,
  validSession = true,
  member = false,
  advisorAllowed = false,
  /** Claude's answer for a member's run; without it the provider must not be reached. */
  reply?: () => Response,
) {
  let handler!: (request: Request) => Promise<Response>;
  const calls: string[] = [];
  const updates: Record<string, unknown>[] = [];
  const db = {
    auth: {
      getUser: async () => ({
        data: { user: validSession ? { id: "alice" } : null },
        error: null,
      }),
    },
    rpc: async (name: string) => {
      calls.push(name);
      return {
        data: advisorAllowed ? { role: "ambassador", first_name: "Ana" } : null,
        error: null,
      };
    },
    from: (table: string) => {
      calls.push(table);
      const query = {
        select: () => query,
        eq: () => query,
        insert: () => query,
        update: (values: Record<string, unknown>) => {
          updates.push(values);
          return query;
        },
        single: async () => ({ data: { id: "run-1" }, error: null }),
        maybeSingle: async () => ({
          data:
            table === "team_members" && member
              ? { user_id: "alice" }
              : table === "projects" && reply
                ? { name: "Casa Melilla", marketing_context: { raw_markdown: `${"x".repeat(20_000)} END OF STRATEGY` }, brand_snapshot: {} }
                : null,
          error: null,
        }),
      };
      return query;
    },
  };
  const source = readFileSync(
    new URL(`../${name}/index.ts`, import.meta.url),
    "utf8",
  );
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  const provider = vi.fn(async (_url: string, _options: RequestInit) => {
    if (reply) return reply();
    if (!advisorAllowed) throw new Error("Provider must not be called");
    return new Response(
      'data: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Start with discovery."}}\n\ndata: {"type":"message_stop"}\n\n',
    );
  });
  const requireModule = (id: string) => {
    if (id.includes("http/server"))
      return {
        serve: (fn: typeof handler) => {
          handler = fn;
        },
      };
    if (id.includes("supabase-js")) return { createClient: () => db };
    if (id.includes("portal-advisor")) return portalAdvisor;
    if (id.includes("ai-authorization")) return authorization;
    if (id.includes("lv-brand-identity")) return brandIdentity;
    if (id.includes("boss-identity")) return bossIdentity;
    if (id.includes("boss-model")) return bossModel;
    if (id.includes("em-dash")) return emDash;
    throw new Error(`Unexpected import ${id}`);
  };
  new Function("require", "exports", "Deno", "fetch", compiled)(
    requireModule,
    {},
    { env: { get: () => "configured" } },
    provider,
  );
  return { handler, calls, provider, updates };
}

const orgId = "11111111-1111-4111-8111-111111111111";
const projectId = "22222222-2222-4222-8222-222222222222";
const body = {
  orgId,
  projectId,
  agentId: "lead_intel_v1",
  input: "Help",
  skillSystemPrompt: "Help",
  userMessage: "Help",
};
function request(payload: object = body) {
  return new Request("https://example.test", {
    method: "POST",
    headers: {
      Authorization: "Bearer forged-or-valid",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
}

it("injects the shared LV Branding identity distinction into the primary agent endpoint", () => {
  const source = readFileSync(new URL("../agent-run/index.ts", import.meta.url), "utf8");
  expect(source).toContain('import { LV_BRAND_IDENTITY_GUARDRAIL }');
  expect(source).toMatch(/const systemPrompt = \[\s*LV_BRAND_IDENTITY_GUARDRAIL,/);
});

it("speaks as BOSS in every agent, right after the brand distinction", () => {
  const source = readFileSync(new URL("../agent-run/index.ts", import.meta.url), "utf8");
  expect(source).toContain('import { BOSS_IDENTITY }');
  expect(source).toMatch(/const systemPrompt = \[\s*LV_BRAND_IDENTITY_GUARDRAIL,\s*`\\n\\n\$\{BOSS_IDENTITY\}\\n\\n`,\s*agent\.systemPrompt,/);
});

it("speaks as BOSS for the Skills page and the portal only, not for other features using skill-run", () => {
  const source = readFileSync(new URL("../skill-run/index.ts", import.meta.url), "utf8");
  expect(source).toContain('const asBoss = !!advisor || sourceType === "ai_skill";');
  expect(source).toContain('${asBoss ? `${BOSS_IDENTITY}\\n\\n` : ""}');
});

describe.each(["agent-run", "skill-run"])("%s request boundary", (name) => {
  it("rejects an unverified session before any database or provider access", async () => {
    const app = endpoint(name, false);
    expect((await app.handler(request())).status).toBe(401);
    expect(app.calls).toEqual([]);
    expect(app.provider).not.toHaveBeenCalled();
  });
  it("rejects nonmembers before context lookup, writes or provider spending", async () => {
    const app = endpoint(name);
    expect((await app.handler(request())).status).toBe(403);
    expect(app.calls).toEqual(["team_members"]);
    expect(app.provider).not.toHaveBeenCalled();
  });
  it("rejects missing organization scope", async () => {
    const app = endpoint(name, true, true);
    expect(
      (await app.handler(request({ ...body, orgId: undefined }))).status,
    ).toBe(400);
    expect(app.calls).toEqual([]);
    expect(app.provider).not.toHaveBeenCalled();
  });
});

it("agent-run rejects an unavailable project before run insertion or provider access", async () => {
  const app = endpoint("agent-run", true, true);
  expect((await app.handler(request())).status).toBe(403);
  expect(app.calls).toEqual(["team_members", "projects"]);
  expect(app.provider).not.toHaveBeenCalled();
});

it("standalone advisor uses only portal membership and no lead tables", async () => {
  const app = endpoint("skill-run", true, false, true);
  const response = await app.handler(
    request({ mode: "portal_advisor", orgId, userMessage: "Help me prepare" }),
  );
  expect(response.status).toBe(200);
  expect(await response.text()).toContain(
    "Remember, Ana, we are Strategy First. Always.",
  );
  expect(app.calls).toEqual(["portal_advisor_session"]);
  expect(app.provider).toHaveBeenCalledOnce();
});
it("standalone advisor rejects attached context before provider access", async () => {
  const app = endpoint("skill-run", true, false, true);
  expect(
    (
      await app.handler(
        request({
          mode: "portal_advisor",
          orgId,
          userMessage: "Help",
          leadId: projectId,
        }),
      )
    ).status,
  ).toBe(400);
  expect(app.provider).not.toHaveBeenCalled();
});
it("standalone advisor denies inactive or missing portal access", async () => {
  const app = endpoint("skill-run");
  expect(
    (
      await app.handler(
        request({ mode: "portal_advisor", orgId, userMessage: "Help" }),
      )
    ).status,
  ).toBe(403);
  expect(app.provider).not.toHaveBeenCalled();
});


it("grounds advisor requests in reviewed website content without internal deliverable instructions", async () => {
 const app = endpoint("skill-run", true, false, true);
 const response = await app.handler(request({mode:"portal_advisor",orgId,userMessage:"What services do we offer?",language:"es"}));
 await response.text();
 const payload = JSON.parse(app.provider.mock.calls[0][1].body as string);
 expect(payload.system).toContain(portalAdvisor.ADVISOR_BRAND_CONTEXT);
 expect(payload.system).toContain(brandIdentity.LV_BRAND_IDENTITY_GUARDRAIL);
 expect(payload.system).toContain(bossIdentity.BOSS_IDENTITY);
 expect(payload.system.indexOf(bossIdentity.BOSS_IDENTITY)).toBeLessThan(payload.system.indexOf(portalAdvisor.ADVISOR_RULES));
 expect(payload.system).toContain(portalAdvisor.AMBASSADOR_TRAINING_CONTEXT);
 expect(payload.system).toContain(portalAdvisor.AMBASSADOR_COMMISSION_CONTEXT);
 expect(payload.system).toContain("Respond in Spanish");
 expect(payload.system).not.toContain("will be used directly in client-facing deliverables");
 expect(app.calls).toEqual(["portal_advisor_session"]);
});

describe("BOSS's model and date", () => {
  const sent = (app: ReturnType<typeof endpoint>) => JSON.parse(app.provider.mock.calls[0][1].body as string);
  const claude = (text: string, stop_reason = "end_turn") => () =>
    Response.json({ content: [{ type: "thinking", thinking: "" }, { type: "text", text }], stop_reason, usage: { input_tokens: 10, output_tokens: 20 } });

  it("states the day in Houston, where it can still be yesterday", () => {
    expect(bossModel.todayContext(new Date("2027-01-01T03:00:00Z"))).toContain("Today is Thursday, December 31, 2026");
    expect(bossModel.todayContext()).not.toContain("—");
  });

  it("gives every agent the date, the current model and the whole strategy document", async () => {
    const app = endpoint("agent-run", true, true, false, claude("A) Snapshot"));
    const response = await app.handler(request());
    const text = await response.text();
    expect(text.startsWith(" ")).toBe(true);
    expect(JSON.parse(text)).toMatchObject({ status: "completed", outputFullText: "A) Snapshot" });
    expect(sent(app)).toMatchObject({ model: bossModel.BOSS_MODEL, output_config: { effort: "medium" } });
    expect(sent(app).system).toContain("## Today's date");
    expect(sent(app).system).toContain("END OF STRATEGY");
  });

  it.each([
    ["Claude fails", () => new Response("overloaded", { status: 529 }), "529"],
    ["the request is declined", claude("", "refusal"), bossModel.BOSS_DECLINED],
    ["the reply is empty", claude(""), "empty reply"],
  ])("reports it in the body and saves the run as failed when %s", async (_name, reply, message) => {
    const app = endpoint("agent-run", true, true, false, reply);
    const result = await (await app.handler(request())).json();
    expect(result.error).toContain(message);
    expect(app.updates).toEqual([{ status: "error", error: expect.stringContaining(message) }]);
  });

  it("says so when a report is cut short, without leaving half of its data block in the text", async () => {
    const app = endpoint("agent-run", true, true, false, claude('Plan\n<SNAPSHOT_JSON>{"a":', "max_tokens"));
    const { outputFullText } = await (await app.handler(request())).json();
    expect(outputFullText).toMatch(/^Plan\n\n_BOSS reached the length limit/);
  });

  const stream = (...events: object[]) => () => new Response(events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(""));

  it("gives every skill the date, and keeps the page connected while BOSS thinks", async () => {
    const app = endpoint("skill-run", true, true, false, stream(
      { type: "content_block_delta", delta: { type: "thinking_delta", thinking: "" } },
      { type: "content_block_delta", delta: { type: "text_delta", text: "Caption" } },
      { type: "message_stop" },
    ));
    const text = await (await app.handler(request())).text();
    expect(text).toBe(': thinking\n\ndata: {"text":"Caption"}\n\ndata: [DONE]\n\n');
    expect(sent(app).model).toBe(bossModel.BOSS_MODEL);
    expect(sent(app).system).toContain("## Today's date");
  });

  it("never lets an em dash through, in an agent, a skill or the advisor", async () => {
    const line = "A brand is not a logo — it's a system.";
    const fixed = "A brand is not a logo. It's a system.";
    const agent = endpoint("agent-run", true, true, false, claude(`${line}\n<SNAPSHOT_JSON>{"tone":"calm — sure"}</SNAPSHOT_JSON>`));
    expect(await (await agent.handler(request())).json()).toMatchObject({ outputFullText: fixed, snapshotDelta: { tone: "calm, sure" } });

    const words = line.split(/(?<= )/).map((text) => ({ type: "content_block_delta", delta: { type: "text_delta", text } }));
    const skill = endpoint("skill-run", true, true, false, stream(...words, { type: "message_stop" }));
    const pieces = (await (await skill.handler(request())).text()).match(/\{"text".*\}/g)!.map((piece) => JSON.parse(piece).text);
    expect(pieces.join("")).toBe(fixed);

    const advisor = endpoint("skill-run", true, false, true, stream(...words, { type: "message_stop" }));
    expect(await (await advisor.handler(request({ mode: "portal_advisor", orgId, userMessage: "Help" }))).text()).toContain(fixed);

    for (const app of [agent, skill, advisor]) expect(sent(app).system.endsWith(emDash.NO_EM_DASHES)).toBe(true);
  });

  it("tells the page when a skill's reply was declined or broke off", async () => {
    for (const [event, message] of [
      [{ type: "message_delta", delta: { stop_reason: "refusal" } }, bossModel.BOSS_DECLINED],
      [{ type: "error", error: { type: "overloaded_error" } }, "Stream interrupted"],
    ] as const) {
      const app = endpoint("skill-run", true, true, false, stream(event));
      expect(await (await app.handler(request())).text()).toContain(JSON.stringify({ error: message }));
    }
  });
});

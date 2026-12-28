import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import * as bounce from "./email/bounce";
import * as template from "./email/template";
import * as intakeLink from "./intake-link";
import * as teamAccess from "./team-access";

// Runs the real handlers, with only the database and the network stood in for.
const agency = teamAccess.AGENCY_ORG_ID;
const contactId = "11111111-1111-4111-8111-111111111111";
const link = (host = "https://marketing.lvbranding.com", org = agency) => `${host}/intake/${org}?cid=${contactId}&n=Ana`;

interface Options { signedIn?: boolean; team?: string | null; branch?: string | null; lookupFails?: boolean; owner?: string; missing?: boolean }

function endpoint(name: string, { signedIn = true, team = agency, branch = null, lookupFails = false, owner = agency, missing = false }: Options = {}) {
  let handler!: (request: Request) => Promise<Response>;
  const updates: string[] = [];
  const campaign = { id: "campaign-1", org_id: owner, branch_id: "branch-1", status: "draft", subject: "Hi {{first_name}}", body_html: "<p>Hello</p>", from_email: null, from_name: null };
  const db = {
    auth: { getUser: async () => ({ data: { user: signedIn ? { id: "alice" } : null }, error: null }) },
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const rows = table === "email_campaign_recipients" ? [{ id: "r1", email: "guest@example.test", first_name: "Guest" }] : [];
      const query = {
        select: () => query,
        update: () => { updates.push(table); return query; },
        eq: (column: string, value: unknown) => { filters[column] = value; return query; },
        single: async () => (missing ? { data: null, error: { message: "none" } } : { data: campaign, error: null }),
        maybeSingle: async () => {
          if (table === "contacts") return { data: missing || filters.id !== contactId ? null : { org_id: owner, branch_id: "branch-1" }, error: null };
          if (lookupFails) return { data: null, error: { message: "down" } };
          const listed = table === "team_members"
            ? filters.org_id === team
            : table === "branch_team_members" && filters.org_id === agency && filters.branch_id === branch;
          return { data: listed && filters.user_id === "alice" ? { user_id: "alice" } : null, error: null };
        },
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: rows, error: null }).then(resolve),
      };
      return query;
    },
  };
  const network = vi.fn(async (url: string, _options?: RequestInit) =>
    url.includes("sendgrid") ? new Response(null, { status: 202 }) : new Response(JSON.stringify({ people: [] })));
  const compiled = ts.transpileModule(readFileSync(new URL(`../${name}/index.ts`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const requireModule = (id: string) => {
    if (id.includes("http/server")) return { serve: (fn: typeof handler) => { handler = fn; } };
    if (id.includes("supabase-js")) return { createClient: () => db };
    if (id.includes("team-access")) return teamAccess;
    if (id.includes("intake-link")) return intakeLink;
    if (id.includes("email/template")) return template;
    if (id.includes("email/bounce")) return bounce;
    throw new Error(`Unexpected import ${id}`);
  };
  new Function("require", "exports", "Deno", "fetch", "console", compiled)(
    requireModule, {}, { env: { get: (key: string) => (key === "APP_URL" ? undefined : "configured") } }, network, { log: () => {}, error: () => {} },
  );
  const call = (body: unknown = bodies[name]) => handler(new Request("https://example.test", { method: "POST", headers: { Authorization: "Bearer token" }, body: JSON.stringify(body) }));
  return { call, network, updates };
}

const bodies: Record<string, unknown> = {
  "send-campaign": { campaign_id: "campaign-1" },
  "send-intake-invite": { to_email: "ana@example.test", subject: "Your brief", message: "Hi Ana", sender_name: "LV", intake_link: link() },
  "apollo-proxy": { action: "people_search" },
  "vibe-proxy": { action: "search" },
};

describe.each(Object.keys(bodies))("%s", (name) => {
  it.each<[string, number, Options]>([
    ["someone who is not signed in", 401, { signedIn: false }],
    ["a signed-in account on no team", 403, { team: null }],
    ["the owner of another workspace", 403, { team: "org-2" }],
    ["everyone when the team cannot be checked", 500, { lookupFails: true }],
  ])("refuses %s, before anything is sent or saved", async (_label, status, options) => {
    const { call, network, updates } = endpoint(name, options);
    expect((await call()).status).toBe(status);
    expect(network).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it("still works for the team", async () => {
    const { call, network } = endpoint(name);
    expect((await call()).status).toBe(200);
    expect(network).toHaveBeenCalledOnce();
  });
});

describe.each(["send-campaign", "send-intake-invite"])("%s", (name) => {
  it("still works for the members of the record's branch", async () => {
    const { call, network } = endpoint(name, { team: null, branch: "branch-1" });
    expect((await call()).status).toBe(200);
    expect(network).toHaveBeenCalledOnce();
  });

  it.each<[string, Options]>([
    ["the members of another branch", { team: null, branch: "branch-2" }],
    ["a stranger using a record in a workspace of their own", { team: "org-2", owner: "org-2" }],
  ])("refuses %s", async (_label, options) => {
    const { call, network, updates } = endpoint(name, options);
    expect((await call()).status).toBe(403);
    expect(network).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });
});

describe("the link in a brief invitation", () => {
  const sent = async (intake_link: string, options: Options = {}) => {
    const { call, network } = endpoint("send-intake-invite", options);
    const response = await call({ ...(bodies["send-intake-invite"] as object), intake_link });
    const message = network.mock.calls[0]?.[1]?.body as string | undefined;
    return { status: response.status, html: message ? JSON.parse(message).content[0].value as string : null };
  };

  it("always opens on our own address, whatever host was asked for", async () => {
    const { status, html } = await sent(link("https://evil.test"));
    expect(status).toBe(200);
    expect(html).toContain(`href="${link()}"`);
    expect(html).not.toContain("evil.test");
  });

  it.each([
    ["another page", `https://marketing.lvbranding.com/portal?cid=${contactId}`],
    ["another workspace's brief", link(undefined, "22222222-2222-4222-8222-222222222222")],
    ["no contact", `https://marketing.lvbranding.com/intake/${agency}`],
    ["something that is not a link", "javascript:alert(1)"],
  ])("refuses %s", async (_label, url) => {
    expect(await sent(url)).toEqual({ status: 400, html: null });
  });

  it("refuses a contact that does not exist", async () => {
    expect(await sent(link(), { missing: true })).toEqual({ status: 403, html: null });
  });

  it("cannot break out of the button it is placed in", async () => {
    const { html } = await sent(`${link()}&c="><b>x</b>`);
    expect(html).not.toContain('"><b>x');
  });
});

import { readFileSync } from "node:fs";
import ts from "typescript";
import { describe, expect, it, vi } from "vitest";
import * as photoPricing from "./photo-pricing";
import * as teamAccess from "./team-access";

// Runs the real handlers, with only the database and the network stood in for.
const agency = teamAccess.AGENCY_ORG_ID;
const session = {
  id: "session-1", org_id: agency, branch_id: "branch-1", name: "Smith Wedding", client_name: "Ana Smith", client_email: "ana@example.test",
  session_fee: 500, session_invoice_id: "wave-1", session_invoice_url: null, wave_invoice_id: null, wave_invoice_url: null,
  photo_limit: 1, extra_photo_price: 25, charge_every_photo: false, finalized_at: "2026-12-01T00:00:00Z", share_token: "share",
  deliverables_ready_at: null, allow_zip_download: false,
};

function endpoint(name: string, { signedIn = true, team = agency as string | null, branch = null as string | null, lookupFails = false, row = {} as Record<string, unknown> } = {}) {
  let handler!: (request: Request) => Promise<Response>;
  const updates: string[] = [];
  const db = {
    auth: { getUser: async () => ({ data: { user: signedIn ? { id: "alice" } : null }, error: null }) },
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      const query = {
        select: () => query,
        update: () => { updates.push(table); return query; },
        eq: (column: string, value: unknown) => { filters[column] = value; return query; },
        in: async () => ({ data: [{ id: "a" }, { id: "b" }, { id: "c" }], error: null }),
        single: async () => ({ data: { ...session, ...row }, error: null }),
        maybeSingle: async () => {
          if (lookupFails) return { data: null, error: { message: "down" } };
          const listed = table === "team_members"
            ? filters.org_id === team
            : table === "branch_team_members" && filters.org_id === agency && filters.branch_id === branch;
          return { data: listed && filters.user_id === "alice" ? { user_id: "alice" } : null, error: null };
        },
      };
      return query;
    },
  };
  const network = vi.fn(async (_url: string, _options?: RequestInit) => new Response(JSON.stringify({ data: {
    business: { accounts: { edges: [{ node: { id: "income" } }] } },
    productCreate: { product: { id: "product" } }, customerCreate: { customer: { id: "customer" } },
    invoiceCreate: { invoice: { id: "wave-2", viewUrl: "https://wave.test/2" } }, invoiceSend: { didSucceed: true },
  } })));
  const compiled = ts.transpileModule(readFileSync(new URL(`../${name}/index.ts`, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const requireModule = (id: string) => {
    if (id.includes("supabase-js")) return { createClient: () => db };
    if (id.includes("team-access")) return teamAccess;
    if (id.includes("photo-pricing")) return photoPricing;
    throw new Error(`Unexpected import ${id}`);
  };
  const quiet = { log: () => {}, error: () => {} };
  new Function("require", "exports", "Deno", "fetch", "console", compiled)(
    requireModule, {}, { env: { get: () => "configured" }, serve: (fn: typeof handler) => { handler = fn; } }, network, quiet,
  );
  const call = () => handler(new Request("https://example.test", { method: "POST", headers: { Authorization: "Bearer token" }, body: JSON.stringify({ session_id: session.id }) }));
  return { call, network, updates };
}

const functions: [name: string, row?: Record<string, unknown>][] = [
  ["create-session-invoice"],
  ["send-session-invoice"],
  ["create-topup-invoice"],
  ["send-topup-invoice", { wave_invoice_id: "wave-1" }],
  ["publish-deliverables"],
];

describe.each(functions)("%s", (name, row) => {
  it("reads the team and branch the rule depends on", () => {
    const source = readFileSync(new URL(`../${name}/index.ts`, import.meta.url), "utf8");
    const columns = source.slice(source.indexOf('.from("photo_sessions")')).match(/\.select\(\s*"([^"]*)"/)![1];
    if (columns !== "*") expect(columns.split(",").map((column) => column.trim())).toEqual(expect.arrayContaining(["org_id", "branch_id"]));
  });

  it("refuses someone who is not signed in", async () => {
    const { call, network, updates } = endpoint(name, { signedIn: false, row });
    expect((await call()).status).toBe(401);
    expect(network).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it.each([["no team", null, null], ["another team", "org-2", null], ["another branch", null, "branch-2"]])("refuses a signed-in account on %s, before anything is sent or saved", async (_label, team, branch) => {
    const { call, network, updates } = endpoint(name, { team, branch, row });
    const response = await call();
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: teamAccess.NOT_ON_TEAM });
    expect(network).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it("does nothing when the team cannot be checked", async () => {
    const { call, network, updates } = endpoint(name, { lookupFails: true, row });
    expect((await call()).status).toBe(500);
    expect(network).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it("refuses someone whose own workspace owns the session, since anyone can sign up for one", async () => {
    const { call, network, updates } = endpoint(name, { team: "org-2", row: { ...row, org_id: "org-2" } });
    expect((await call()).status).toBe(403);
    expect(network).not.toHaveBeenCalled();
    expect(updates).toEqual([]);
  });

  it("refuses a branch member when the session belongs to no branch", async () => {
    const { call, network } = endpoint(name, { team: null, branch: "branch-1", row: { ...row, branch_id: null } });
    expect((await call()).status).toBe(403);
    expect(network).not.toHaveBeenCalled();
  });

  it.each([["the team that owns the session", agency, null], ["the members of its branch", null, "branch-1"]])("still works for %s", async (_label, team, branch) => {
    const { call, network, updates } = endpoint(name, { team, branch, row });
    const response = await call();
    expect(await response.json()).toMatchObject({ ok: true });
    expect(network).toHaveBeenCalled();
    expect(updates).toContain("photo_sessions");
  });
});

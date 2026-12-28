import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import ts from "typescript";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const agency = "0122121e-5dec-446e-92b3-4e85b145910a";
const otherOrg = "00000000-0000-4000-8000-000000000002";
const admin = "00000000-0000-4000-8000-000000000010";
const tables = ["invitations", "branch_invitations", "portal_invitations"];
let db: PGlite;

const count = async (sql: string) => Number(Object.values((await db.query<Record<string, unknown>>(`select count(*) ${sql}`)).rows[0])[0]);
const as = async (role: string, user = "") => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  await db.exec(`set role ${role}`);
};
const invite = (table: string, email: string, { org = agency, extra = "" } = {}) =>
  db.query(`insert into ${table}(org_id, invited_email, expires_at) values ($1, $2, now() + interval '7 days')`, [org, email])
    .then(() => (extra ? db.exec(`update ${table} set ${extra}`) : undefined));
// Supabase creates accounts as this role, which owns nothing in public.
const signUp = async (email: string | null, meta = {}) => {
  await as("supabase_auth_admin");
  try {
    await db.query("insert into auth.users(id, email, raw_user_meta_data) values (gen_random_uuid(), $1, $2)", [email, JSON.stringify(meta)]);
  } finally {
    await db.exec("reset role");
  }
};

beforeAll(async () => {
  db = new PGlite();
  // As in production: open grants, and the two policies that exposed invitations.
  await db.exec(`
    create role anon; create role authenticated; create role supabase_auth_admin; create schema auth;
    create table auth.users(id uuid primary key, email text, raw_user_meta_data jsonb);
    grant usage on schema auth to supabase_auth_admin; grant insert on auth.users to supabase_auth_admin;
    create table organizations(id uuid primary key default gen_random_uuid(), name text not null, owner_user_id uuid);
    create table profiles(id uuid primary key references auth.users(id), full_name text);
    create table team_members(org_id uuid, user_id uuid, role text, primary key(org_id, user_id));
    create function org_role(o uuid) returns text language sql stable security definer as $$
      select role from public.team_members where org_id = o and user_id = nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    ${tables.map((table) => `create table ${table}(id uuid primary key default gen_random_uuid(), org_id uuid not null, invited_email text not null,
      token text default 'secret', accepted_at timestamptz, cancelled_at timestamptz, expires_at timestamptz not null);
      alter table ${table} enable row level security;
      grant all on ${table} to anon, authenticated;
      create policy admins on ${table} for all using (org_role(org_id) in ('owner', 'admin'));`).join("\n")}
    create policy "public_can_read_invitation_by_token" on invitations for select using (true);
    create policy "public_can_read_branch_invitation_by_token" on branch_invitations for select using (true);
    insert into organizations(id, name) values ('${agency}', 'LV Branding'), ('${otherOrg}', 'Someone else');
    insert into team_members values ('${agency}', '${admin}', 'owner');
  `);
  await db.exec(readFileSync(new URL("../migrations/003_signup_trigger.sql", import.meta.url), "utf8").split("-- Updated-at trigger function")[0]);
  await db.exec(readFileSync(new URL("../migrations/20261228200000_invitation_only_accounts.sql", import.meta.url), "utf8"));
});
beforeEach(async () => {
  await db.exec(`reset role; delete from profiles; delete from auth.users; ${tables.map((table) => `delete from ${table};`).join("")}`);
});
afterAll(() => db.close());

describe("creating an account", () => {
  it.each(["stranger@example.test", null])("refuses someone who was not invited (%s), and leaves nothing behind", async (email) => {
    await expect(signUp(email)).rejects.toMatchObject({ code: "42501", message: "ACCOUNTS_ARE_BY_INVITATION_ONLY" });
    expect(await count("from auth.users")).toBe(0);
    expect(await count("from profiles")).toBe(0);
  });

  it.each(tables)("lets in someone with an open invitation (%s), without a workspace of their own", async (table) => {
    await invite(table, "ana@example.test");
    await signUp("Ana@example.test", { full_name: "Ana" });
    expect((await db.query("select full_name from profiles")).rows).toEqual([{ full_name: "Ana" }]);
    expect(await count("from organizations")).toBe(2);
    expect(await count("from team_members")).toBe(1);
  });

  it.each(tables.flatMap((table) => [
    [table, "used", "accepted_at = now()"],
    [table, "cancelled", "cancelled_at = now()"],
    [table, "expired", "expires_at = now() - interval '1 minute'"],
  ]))("refuses an invitation in %s that was %s", async (table, _label, extra) => {
    await invite(table, "ana@example.test", { extra });
    await expect(signUp("ana@example.test")).rejects.toMatchObject({ code: "42501" });
  });

  it.each(tables)("ignores an invitation from another workspace (%s)", async (table) => {
    await invite(table, "ana@example.test", { org: otherOrg });
    await expect(signUp("ana@example.test")).rejects.toMatchObject({ code: "42501" });
  });
});

describe("reading invitations", () => {
  it.each(["invitations", "branch_invitations"])("is closed to visitors and to accounts outside the team (%s)", async (table) => {
    await invite(table, "ana@example.test");
    await as("anon");
    await expect(db.query(`select token from ${table}`)).rejects.toMatchObject({ code: "42501" });
    await as("authenticated", otherOrg);
    expect((await db.query(`select token from ${table}`)).rows).toEqual([]);
  });

  it.each(["invitations", "branch_invitations"])("still works for administrators, who can also cancel (%s)", async (table) => {
    await invite(table, "ana@example.test");
    await as("authenticated", admin);
    expect((await db.query(`select invited_email from ${table}`)).rows).toHaveLength(1);
    await db.exec(`update ${table} set cancelled_at = now()`);
    await db.exec("reset role");
    expect(await count(`from ${table} where cancelled_at is not null`)).toBe(1);
  });
});

describe("accepting an invitation as a new person", () => {
  // The real handler, with only the database stood in for.
  function acceptance(kind: "team" | "branch") {
    let handler!: (request: Request) => Promise<Response>;
    const steps: string[] = [];
    const invitation = { id: "i", org_id: agency, branch_id: "b", invited_email: "ana@example.test", role: "member", accepted_at: null, cancelled_at: null, expires_at: new Date(Date.now() + 1e7).toISOString() };
    const client = {
      auth: { admin: { createUser: async ({ email }: { email: string }) => { steps.push(`create ${email}`); return { data: { user: { id: "new" } }, error: null }; } } },
      from: (table: string) => {
        const mine = table === (kind === "team" ? "invitations" : "branch_invitations");
        const query: Record<string, unknown> = {
          maybeSingle: async () => ({ data: mine ? invitation : null, error: null }),
          update: () => { steps.push(`close ${table}`); return query; },
          upsert: async () => { steps.push(`join ${table}`); return { error: null }; },
          then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
        };
        for (const method of ["select", "eq", "neq", "gte"]) query[method] = () => query;
        return query;
      },
    };
    const source = ts.transpileModule(readFileSync(new URL("../functions/accept-invitation/index.ts", import.meta.url), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    new Function("require", "exports", "Deno", "console", source)(
      (id: string) => (id.includes("http/server") ? { serve: (fn: typeof handler) => { handler = fn; } } : { createClient: () => client }),
      {}, { env: { get: () => "configured" } }, { log: () => {}, error: () => {} },
    );
    const accept = (email: string) => handler(new Request("https://example.test", { method: "POST", body: JSON.stringify({ token: "t", email, password: "a password", full_name: "Ana" }) }));
    return { accept, steps };
  }

  it.each(["team", "branch"] as const)("creates the account while the %s invitation is still open, which the rule above depends on", async (kind) => {
    const { accept, steps } = acceptance(kind);
    expect((await accept("ana@example.test")).status).toBe(200);
    expect(steps[0]).toBe("create ana@example.test");
    expect(steps.some((step) => step.startsWith("close"))).toBe(true);
    expect(steps.some((step) => step.startsWith("join"))).toBe(true);
  });

  it.each(["team", "branch"] as const)("refuses a different email than the one invited (%s)", async (kind) => {
    const { accept, steps } = acceptance(kind);
    expect((await accept("someone-else@example.test")).status).toBe(403);
    expect(steps).toEqual([]);
  });
});

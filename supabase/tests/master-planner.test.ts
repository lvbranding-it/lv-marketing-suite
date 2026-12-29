import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [org, other, member, stranger, goal, theme, batch, theirs, post, theirPost] = Array.from({ length: 10 }, (_, n) => id(n + 1));
let db: PGlite;

const as = async (role: string, user = "") => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  await db.exec(`set role ${role}`);
};
const plan = (row: { id?: string; org_id?: string; brand_key?: string; level?: string; parent_id?: string | null; starts_on?: string; ends_on?: string }) =>
  db.query("insert into social_plans(id, org_id, brand_key, level, parent_id, name, starts_on, ends_on) values (coalesce($1, gen_random_uuid()), $2, $3, $4, $5, 'Plan', $6, $7)",
    [row.id ?? null, row.org_id ?? org, row.brand_key ?? "page:1", row.level ?? "batch", row.parent_id ?? null, row.starts_on ?? "2027-01-03", row.ends_on ?? "2027-01-11"]);
const piece = (fields: Record<string, unknown> = {}) => {
  const row = { org_id: org, plan_id: batch, day: "2027-01-03", ...fields };
  const names = Object.keys(row);
  return db.query<{ id: string; written: string[] }>(`insert into social_plan_items(${names.join(",")}) values (${names.map((_, n) => `$${n + 1}`).join(",")}) returning id, written`, Object.values(row));
};
const count = async (table: string) => Number((await db.query<{ n: number }>(`select count(*) as n from ${table}`)).rows[0].n);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table organizations(id uuid primary key);
    create table team_members(org_id uuid, user_id uuid);
    create function is_org_member(o uuid) returns boolean language sql stable security definer as $$ select exists(select 1 from public.team_members where org_id = o and user_id = auth.uid()) $$;
    create function update_updated_at_column() returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end $$;
    create table social_posts(id uuid primary key, org_id uuid not null);
    alter table social_posts enable row level security;
    create policy posts on social_posts for all to authenticated using (is_org_member(org_id));
    grant usage on schema auth to anon, authenticated, service_role;
    grant select, delete on social_posts to authenticated;
    -- What Supabase gives every new table.
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    insert into auth.users values ('${member}'), ('${stranger}');
    insert into organizations values ('${org}'), ('${other}');
    insert into team_members values ('${org}', '${member}'), ('${other}', '${stranger}');
  `);
  const migration = readFileSync(new URL("../migrations/20261229180000_master_planner.sql", import.meta.url), "utf8");
  await db.exec(migration);
  await db.exec(migration); // Running it twice by mistake changes nothing.
});
beforeEach(async () => {
  await db.exec(`reset role; delete from social_plans; delete from social_plan_brands; delete from social_posts;
    insert into social_posts values ('${post}', '${org}'), ('${theirPost}', '${other}');`);
  await plan({ id: goal, level: "goal", ends_on: "2027-03-31" });
  await plan({ id: theme, level: "theme", parent_id: goal, ends_on: "2027-01-31" });
  await plan({ id: batch, parent_id: theme });
  await plan({ id: theirs, org_id: other });
});
afterAll(() => db.close());

describe("who can plan", () => {
  it("shows each team its own plans, and visitors none", async () => {
    await piece();
    await as("authenticated", member);
    expect([await count("social_plans"), await count("social_plan_items")]).toEqual([3, 1]);
    await as("authenticated", stranger);
    expect([await count("social_plans"), await count("social_plan_items")]).toEqual([1, 0]);
    await as("anon");
    await expect(count("social_plans")).rejects.toThrow(/permission denied/);
    await expect(count("social_plan_items")).rejects.toThrow(/permission denied/);
    await expect(count("social_plan_brands")).rejects.toThrow(/permission denied/);
  });

  it("refuses to write in another workspace", async () => {
    await as("authenticated", member);
    await expect(plan({ org_id: other })).rejects.toThrow(/row-level security/);
    await expect(piece({ org_id: other, plan_id: theirs })).rejects.toThrow(/row-level security/);
    await expect(piece({ plan_id: theirs })).rejects.toThrow(/foreign key/);
    await expect(db.query("insert into social_plan_brands(org_id, brand_key) values ($1, 'page:1')", [other])).rejects.toThrow(/row-level security/);
  });

  it("links a piece only to a post of the same workspace, and to one piece at a time", async () => {
    await as("authenticated", member);
    await expect(piece({ post_id: theirPost })).rejects.toThrow(/row-level security/);
    await piece({ post_id: post });
    await expect(piece({ post_id: post })).rejects.toThrow(/duplicate key/);
  });
});

describe("goals, themes and batches", () => {
  it("stay inside the same brand", async () => {
    await expect(plan({ parent_id: goal, brand_key: "page:2" })).rejects.toThrow(/foreign key/);
    await expect(plan({ parent_id: theirs })).rejects.toThrow(/foreign key/);
  });

  it("keep the ones below when the one above is removed", async () => {
    await db.query("delete from social_plans where id = $1", [goal]);
    expect((await db.query("select id, parent_id from social_plans where org_id = $1 order by id", [org])).rows).toEqual([
      { id: theme, parent_id: null }, { id: batch, parent_id: theme },
    ]);
  });

  it("refuse dates that end before they start", async () => {
    await expect(plan({ ends_on: "2027-01-02" })).rejects.toThrow(/check constraint/);
  });
});

describe("pieces", () => {
  it("know which networks have their copy", async () => {
    const written = async (fields: object) => (await piece(fields as Record<string, unknown>)).rows[0].written;
    expect(await written({})).toEqual([]);
    expect(await written({ instagram_caption: "Hi", facebook_caption: "  " })).toEqual(["instagram"]);
    expect(await written({ youtube_title: "Only a title" })).toEqual([]);
    expect(await written({ youtube_title: "A title", youtube_description: "And words", linkedin_caption: "Hi", tiktok_caption: "Hi" })).toEqual(["linkedin", "youtube", "tiktok"]);
  });

  it("go with their batch, and come back to the plan when their post is deleted", async () => {
    await piece({ post_id: post });
    await as("authenticated", member);
    await db.query("delete from social_posts where id = $1", [post]);
    expect((await db.query("select post_id from social_plan_items")).rows).toEqual([{ post_id: null }]);
    await db.query("delete from social_plans where id = $1", [batch]);
    expect(await count("social_plan_items")).toBe(0);
  });

  it("are marked by hand only on networks the app does not publish to", async () => {
    await piece({ posted_on: ["youtube", "linkedin"] });
    await expect(piece({ posted_on: ["instagram"] })).rejects.toThrow(/check constraint/);
  });
});

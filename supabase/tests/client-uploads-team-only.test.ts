import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [org, other, member, stranger, ambassador, request, theirRequest] = [1, 2, 3, 4, 5, 6, 7].map(id);
const read = (file: string) => readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8");
const ours = `${org}/${request}/1-logo.pdf`;
const theirs = `${other}/${theirRequest}/1-contract.pdf`;
let db: PGlite;

const as = async (role: string, user = "") => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  await db.exec(`set role ${role}`);
};
const names = async () => (await db.query<{ name: string }>("select name from storage.objects order by name")).rows.map((row) => row.name);

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema storage;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table team_members(org_id uuid, user_id uuid);
    create function is_org_member(o uuid) returns boolean language sql stable security definer as $$ select exists(select 1 from public.team_members where org_id = o and user_id = auth.uid()) $$;
    alter table team_members enable row level security;
    create policy "Members can view membership" on team_members for select using (is_org_member(org_id));
    create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text);
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
    alter table storage.objects enable row level security;
    grant usage on schema auth, storage to anon, authenticated, service_role;
    grant all on storage.objects to anon, authenticated, service_role; grant select on team_members to anon, authenticated;
    insert into team_members values ('${org}', '${member}'), ('${other}', '${stranger}');
    create policy authenticated_read_client_uploads on storage.objects for select to authenticated using (bucket_id = 'client-uploads');
  `);
  // The team's rule for deleting these files, as it is today.
  const deleting = read("20261001140000_file_requests_logo_flag_and_delete.sql");
  await db.exec(deleting.slice(deleting.indexOf('drop policy if exists "org members can delete client uploads"')));
  const migration = read("20261228220000_client_uploads_team_only.sql");
  await db.exec(migration);
  await db.exec(migration); // Running it twice by mistake changes nothing.
});
beforeEach(async () => {
  await db.exec("reset role; delete from storage.objects;");
  await db.query("insert into storage.objects(bucket_id, name) values ('client-uploads', $1), ('client-uploads', $2), ('client-uploads', 'loose.txt'), ('legal-documents', $1)", [ours, theirs]);
});
afterAll(() => db.close());

describe("files clients send", () => {
  it("open for the team that received them, and only theirs", async () => {
    await as("authenticated", member);
    expect(await names()).toEqual([ours]);
    await as("authenticated", stranger);
    expect(await names()).toEqual([theirs]);
  });

  it("stay closed to an account outside the team, such as a portal ambassador, and to visitors", async () => {
    await as("authenticated", ambassador);
    expect(await names()).toEqual([]);
    await as("anon");
    expect(await names()).toEqual([]);
  });

  it("can still be deleted by that team, not by others", async () => {
    await as("authenticated", stranger);
    expect((await db.query("delete from storage.objects where name = $1 returning name", [ours])).rows).toEqual([]);
    await as("authenticated", member);
    expect((await db.query("delete from storage.objects where name = $1 returning name", [ours])).rows).toEqual([{ name: ours }]);
  });

  it("still reach the server, which receives the uploads", async () => {
    await as("service_role");
    expect(await names()).toHaveLength(4);
  });
});

import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const [org, other, member, stranger, project, theirs] = [1, 2, 3, 4, 5, 6].map(id);
let db: PGlite;

const as = async (role: string, user = "") => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  await db.exec(`set role ${role}`);
};
const save = (projectId: string, values = "'logo', 'Main logo', 'image/jpeg', 1000") =>
  db.query(`insert into project_references(project_id, kind, title, mime_type, file_size) values ('${projectId}', ${values}) returning id, created_by, use_by_default`);
const upload = (name: string, bucket = "project-references") => db.query("insert into storage.objects(bucket_id, name) values ($1, $2)", [bucket, name]);

beforeAll(async () => {
  db = new PGlite();
  // As in production: new tables are open to every role until a rule says otherwise.
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls; create schema auth; create schema storage;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create table team_members(org_id uuid, user_id uuid);
    create function is_org_member(o uuid) returns boolean language sql stable security definer as $$ select exists(select 1 from public.team_members where org_id = o and user_id = auth.uid()) $$;
    create table projects(id uuid primary key, org_id uuid not null, name text not null);
    alter table projects enable row level security;
    create policy members on projects for all using (is_org_member(org_id));
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text);
    create function storage.foldername(name text) returns text[] language sql immutable as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
    alter table storage.objects enable row level security;
    grant usage on schema auth, storage to anon, authenticated, service_role; grant all on storage.objects to anon, authenticated;
    insert into auth.users values ('${member}'), ('${stranger}');
    insert into team_members values ('${org}', '${member}'), ('${other}', '${stranger}');
    insert into projects values ('${project}', '${org}', 'Casa Melilla'), ('${theirs}', '${other}', '${project}/x');
  `);
  const migration = readFileSync(new URL("../migrations/20261228210000_project_references.sql", import.meta.url), "utf8");
  await db.exec(migration);
  await db.exec(migration); // Running it twice by mistake changes nothing.
});
beforeEach(() => db.exec("reset role; delete from project_references; delete from storage.objects;"));
afterAll(() => db.close());

describe("saved references", () => {
  it("lets the client's team save, describe, switch off and delete one", async () => {
    await as("authenticated", member);
    const { rows: [saved] } = await save(project) as { rows: { id: string }[] };
    expect(saved).toMatchObject({ created_by: member, use_by_default: true });
    await db.query("update project_references set note = 'Never on red', kind = 'style', use_by_default = false where id = $1", [saved.id]);
    expect((await db.query("select note, kind, use_by_default from project_references")).rows).toEqual([{ note: "Never on red", kind: "style", use_by_default: false }]);
    expect((await db.query("delete from project_references returning id")).rows).toHaveLength(1);
  });

  it("hides them from other workspaces and from visitors", async () => {
    await as("authenticated", member);
    await save(project);
    await as("authenticated", stranger);
    expect((await db.query("select id from project_references")).rows).toEqual([]);
    expect((await db.query("delete from project_references returning id")).rows).toEqual([]);
    await expect(save(project)).rejects.toMatchObject({ code: "42501" });
    await as("anon");
    await expect(db.query("select id from project_references")).rejects.toMatchObject({ code: "42501" });
  });

  it("never lets a reference move to another project or change its file", async () => {
    await as("authenticated", member);
    await save(project);
    for (const change of [`project_id = '${theirs}'`, "id = gen_random_uuid()", "mime_type = 'text/plain'"]) await expect(db.exec(`update project_references set ${change}`)).rejects.toMatchObject({ code: "42501" });
  });

  it.each(["'logo', '', 'image/jpeg', 1000", "'poster', 'A', 'image/jpeg', 1000", "'logo', 'A', 'image/svg+xml', 1000", "'logo', 'A', 'image/jpeg', 0"])("refuses a row BOSS could not use (%s)", async (values) => {
    await as("authenticated", member);
    await expect(save(project, values)).rejects.toMatchObject({ code: "23514" });
  });

  it("goes with the project when that is deleted, and is readable by BOSS", async () => {
    await db.exec(`insert into projects values ('${id(7)}', '${org}', 'Temporary')`);
    await save(id(7));
    await as("service_role");
    expect((await db.query("select r.id from project_references r")).rows).toHaveLength(1);
    await db.exec(`reset role; delete from projects where id = '${id(7)}'`);
    expect((await db.query("select id from project_references")).rows).toEqual([]);
  });
});

describe("their files", () => {
  it("opens only the folders of projects the person can open", async () => {
    await as("authenticated", member);
    await upload(`${project}/a`);
    for (const path of [`${theirs}/a`, "a", `x/${project}/a`]) await expect(upload(path)).rejects.toMatchObject({ code: "42501" });
    await expect(upload(`${project}/a`, "legal-documents")).rejects.toMatchObject({ code: "42501" });
    expect((await db.query("select name from storage.objects")).rows).toEqual([{ name: `${project}/a` }]);
    await as("authenticated", stranger);
    expect((await db.query("select name from storage.objects")).rows).toEqual([]);
    expect((await db.query("delete from storage.objects returning name")).rows).toEqual([]);
    await as("authenticated", member);
    expect((await db.query("delete from storage.objects returning name")).rows).toHaveLength(1);
  });

  it("keeps the folder private", async () => {
    expect((await db.query("select public, file_size_limit::int as size from storage.buckets")).rows).toEqual([{ public: false, size: 15728640 }]);
  });
});

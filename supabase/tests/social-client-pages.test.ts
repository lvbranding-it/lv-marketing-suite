import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const org = "00000000-0000-4000-8000-000000000001";
const token = "00000000-0000-4000-8000-000000000002";
let db: PGlite;
const as = (role: string) => db.exec(`reset role; set role ${role}`);
const attempt = async () => (await db.query<{ ok: boolean }>("select public.social_client_try($1) as ok", [token])).rows[0].ok;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls; create schema auth;
    create table auth.users(id uuid primary key);
    create table organizations(id uuid primary key);
    insert into organizations values ('${org}');
    -- What Supabase gives every new table and function.
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `);
  const migration = readFileSync(new URL("../migrations/20261229230000_social_client_pages.sql", import.meta.url), "utf8");
  await db.exec(migration);
  await db.exec(migration); // Running it twice by mistake changes nothing.
});
beforeEach(() => db.exec(`reset role; delete from social_client_pages; insert into social_client_pages(org_id, brand_key, token, language, content) values ('${org}', 'page:15', '${token}', 'es', '{}')`));
afterAll(() => db.close());

describe("a client's page in the database", () => {
  it("is closed to visitors and to the team: only the server reads it", async () => {
    for (const role of ["anon", "authenticated"]) {
      await as(role);
      for (const sql of ["select * from social_client_pages", "update social_client_pages set token = null", "delete from social_client_pages", `insert into social_client_pages(org_id, brand_key, language, content) values ('${org}', 'page:16', 'en', '{}')`]) await expect(db.exec(sql)).rejects.toThrow(/permission denied/);
      await expect(attempt()).rejects.toThrow(/permission denied/);
    }
    await as("service_role");
    expect((await db.query("select * from social_client_pages")).rows).toHaveLength(1);
  });
  it("lets ten passwords through in fifteen minutes, then starts over", async () => {
    await as("service_role");
    for (let index = 0; index < 10; index += 1) expect(await attempt()).toBe(true);
    expect(await attempt()).toBe(false);
    await db.exec("update social_client_pages set tries_from = now() - interval '16 minutes'");
    expect(await attempt()).toBe(true);
    expect((await db.query<{ tries: number }>("select tries from social_client_pages")).rows[0].tries).toBe(1);
  });
  it("counts nothing for a link that is off", async () => {
    await as("service_role");
    await db.exec("update social_client_pages set token = null");
    expect(await attempt()).toBe(false);
  });
  it("takes the two languages only, and goes with its workspace", async () => {
    await expect(db.exec("update social_client_pages set language = 'fr'")).rejects.toThrow(/check/);
    await db.exec(`delete from organizations; insert into organizations values ('${org}')`);
    expect((await db.query("select * from social_client_pages")).rows).toHaveLength(0);
  });
});

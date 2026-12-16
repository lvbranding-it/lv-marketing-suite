import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";

const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const org = uid(1);
const otherOrg = uid(2);
const admin = uid(10);
const outsider = uid(11);
let db: PGlite;

const as = async (user: string, role = "authenticated") => {
  await db.exec("reset role");
  await db.query("select set_config('request.jwt.claim.sub', $1, false)", [user]);
  await db.exec(`set role ${role}`);
};
const scalar = async (sql: string, args: unknown[] = []) =>
  Object.values((await db.query<Record<string, unknown>>(sql, args)).rows[0])[0];

beforeAll(async () => {
  db = new PGlite();
  await db.exec("set timezone = 'UTC'");
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key, email text);
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select current_user::text $$;
    create table public.organizations(id uuid primary key, name text not null);
    create table public.team_members(
      org_id uuid references public.organizations(id), user_id uuid references auth.users(id),
      role text, primary key(org_id, user_id)
    );
    create function public.is_org_member(_org_id uuid)
    returns boolean language sql stable security definer set search_path = public
    as $$ select exists(select 1 from team_members where org_id = _org_id and user_id = auth.uid()) $$;
    create function public.org_role(_org_id uuid)
    returns text language sql stable security definer set search_path = public
    as $$ select role from team_members where org_id = _org_id and user_id = auth.uid() limit 1 $$;
    create function public.update_updated_at_column()
    returns trigger language plpgsql set search_path = public
    as $$ begin new.updated_at = now(); return new; end $$;
    grant usage on schema auth, public to anon, authenticated, service_role;
    grant execute on function auth.uid(), auth.role() to anon, authenticated, service_role;
  `);
  const migration = readFileSync(new URL("../migrations/20260922120000_social_publisher.sql", import.meta.url), "utf8");
  // Storage and pg_cron are Supabase-hosted extensions. The complete relational
  // schema and all workflow functions are exercised in portable Postgres here.
  await db.exec(migration.slice(0, migration.indexOf("insert into storage.buckets")));
  await db.exec(readFileSync(new URL("../migrations/20261210175136_social_calendar_categories.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../migrations/20261007120000_social_post_editing.sql", import.meta.url), "utf8"));
  await db.exec(readFileSync(new URL("../migrations/20261216193000_social_atomic_post_edit.sql", import.meta.url), "utf8"));
}, 30_000);

afterAll(async () => db?.close());

beforeEach(async () => {
  await db.exec(`
    reset role;
    truncate public.social_activity_log, public.social_publish_attempts, public.social_publish_jobs,
      public.social_approvals, public.social_post_assets, public.social_post_variants, public.social_posts,
      public.social_campaigns, public.social_account_credentials, public.social_accounts,
      public.social_oauth_states, public.social_connections, public.social_publisher_settings,
      public.team_members, public.organizations, auth.users cascade;
  `);
  await db.query("insert into auth.users values($1,'admin@example.test'),($2,'outside@example.test')", [admin, outsider]);
  await db.query("insert into public.organizations values($1,'LV'),($2,'Other')", [org, otherOrg]);
  await db.query("insert into public.team_members values($1,$2,'owner'),($3,$4,'owner')", [org, admin, otherOrg, outsider]);
});

async function seedAccount(targetOrg = org, platform = "facebook") {
  await as("", "service_role");
  let connection = (await db.query<{ id: string }>("select id from social_connections where org_id=$1", [targetOrg])).rows[0]?.id;
  if (!connection) connection = await scalar(
    "insert into social_connections(org_id,encrypted_access_token,granted_scopes) values($1,'encrypted',array['pages_manage_posts','instagram_content_publish']) returning id",
    [targetOrg],
  ) as string;
  return scalar(
    `insert into social_accounts(org_id,connection_id,platform,provider_account_id,page_id,instagram_business_account_id,display_name)
     values($1,$2,$3,$4,$5,$6,'Destination') returning id`,
    [targetOrg, connection, platform, `${platform}-${targetOrg}`, "page-1", platform === "instagram" ? "ig-1" : null],
  ) as Promise<string>;
}

describe("social publisher database boundary", () => {
  it("keeps encrypted connections inaccessible and exposes only redacted status", async () => {
    await seedAccount();
    await as(admin);
    await expect(db.query("select encrypted_access_token from social_connections")).rejects.toMatchObject({ code: "42501" });
    const status = await db.query("select * from social_connection_status($1)", [org]);
    expect(status.rows).toHaveLength(1);
    expect(Object.keys(status.rows[0])).not.toContain("encrypted_access_token");
  });

  it("rejects cross-tenant account links even for a user who belongs to both organizations", async () => {
    const foreignAccount = await seedAccount(otherOrg);
    await db.exec("reset role");
    await db.query("insert into team_members values($1,$2,'owner')", [otherOrg, admin]);
    await as(admin);
    const post = await scalar("insert into social_posts(org_id,title) values($1,'Launch') returning id", [org]);
    await expect(db.query(
      "insert into social_post_variants(org_id,social_post_id,social_account_id,platform,caption) values($1,$2,$3,'facebook','Hello')",
      [org, post, foreignAccount],
    )).rejects.toThrow(/SOCIAL_ACCOUNT_SCOPE_MISMATCH/);
  });

  it("atomically creates one idempotent job per valid channel", async () => {
    const facebook = await seedAccount(org, "facebook");
    const instagram = await seedAccount(org, "instagram");
    await as(admin);
    const post = await scalar("insert into social_posts(org_id,title) values($1,'Launch') returning id", [org]) as string;
    const variants = await db.query<{ id: string }>(
      `insert into social_post_variants(org_id,social_post_id,social_account_id,platform,format,caption,scheduled_for_utc)
       values($1,$2,$3,'facebook','image','Facebook copy',now()+interval '1 hour'),
             ($1,$2,$4,'instagram','image','Instagram copy',now()+interval '1 hour') returning id`,
      [org, post, facebook, instagram],
    );
    for (const variant of variants.rows) {
      await db.query("insert into social_post_assets(org_id,post_variant_id,public_url,media_type) values($1,$2,'https://example.test/image.jpg','image')", [org, variant.id]);
    }
    expect(await scalar("select social_schedule_post($1)", [post])).toBe(2);
    expect(await scalar("select count(*) from social_publish_jobs where org_id=$1", [org])).toBe(2);
    expect(await scalar("select workflow_status from social_posts where id=$1", [post])).toBe("scheduled");
  });

  it("enforces optional approval before scheduling", async () => {
    const account = await seedAccount();
    await as(admin);
    await db.query("insert into social_publisher_settings(org_id,approval_required) values($1,true)", [org]);
    const post = await scalar("insert into social_posts(org_id,title) values($1,'Approval test') returning id", [org]) as string;
    const variant = await scalar(
      "insert into social_post_variants(org_id,social_post_id,social_account_id,platform,format,caption,scheduled_for_utc) values($1,$2,$3,'facebook','text','Approved copy',now()+interval '1 hour') returning id",
      [org, post, account],
    );
    await expect(db.query("select social_schedule_post($1)", [post])).rejects.toThrow(/APPROVAL_REQUIRED/);
    await db.query("select social_transition_post($1,'submit')", [post]);
    await db.query("select social_transition_post($1,'approve')", [post]);
    expect(await scalar("select social_schedule_post($1)", [post])).toBe(1);
    expect(variant).toEqual(expect.any(String));
  });
});


async function scheduledPost(at = "2030-03-08T15:00:00Z") {
  const account = await seedAccount();
  await as(admin);
  const post = await scalar("insert into social_posts(org_id,title,category) values($1,'Calendar post','educational') returning id", [org]) as string;
  const variant = await scalar(`insert into social_post_variants(org_id,social_post_id,social_account_id,platform,format,caption,scheduled_for_utc)
    values($1,$2,$3,'facebook','text','Hello',$4) returning id`, [org, post, account, at]) as string;
  await db.query("select social_schedule_post($1)", [post]);
  const updated = await scalar("select updated_at::text from social_posts where id=$1", [post]);
  return { post, variant, updated };
}
const movePost = (p: Awaited<ReturnType<typeof scheduledPost>>, date: string, updated = p.updated) =>
  db.query("select social_reschedule_post($1,$2,$3,'America/Chicago',$4)", [p.post, p.variant, date, updated]);

describe("calendar persistence and atomic rescheduling", () => {
  it("keeps local time across DST and replaces the queued job", async () => {
    const p = await scheduledPost(); // March 8: 9 AM CST; March 12: 9 AM CDT.
    const oldJob = await scalar("select id from social_publish_jobs where post_variant_id=$1", [p.variant]);
    await movePost(p, "2030-03-12");
    expect(await scalar("select scheduled_for_utc::text from social_post_variants where id=$1", [p.variant])).toBe("2030-03-12 14:00:00+00");
    expect(await scalar("select scheduled_for_utc::text from social_publish_jobs where post_variant_id=$1", [p.variant])).toBe("2030-03-12 14:00:00+00");
    expect(await scalar("select count(*) from social_publish_jobs where id=$1", [oldJob])).toBe(0);
    expect(await scalar("select category from social_posts where id=$1", [p.post])).toBe("educational");
    expect(await scalar("select count(*) from social_activity_log where entity_id=$1 and action='rescheduled'", [p.post])).toBe(1);
  });
  it("shifts every channel together while preserving different local times", async () => {
    const facebook = await seedAccount(org, "facebook");
    const instagram = await seedAccount(org, "instagram");
    await as(admin);
    const post = await scalar("insert into social_posts(org_id,title) values($1,'Both channels') returning id", [org]) as string;
    const rows = (await db.query<{ id: string }>(`insert into social_post_variants(org_id,social_post_id,social_account_id,platform,format,caption,scheduled_for_utc)
      values($1,$2,$3,'facebook','image','FB','2030-03-08T15:00:00Z'),
            ($1,$2,$4,'instagram','image','IG','2030-03-08T17:00:00Z') returning id`, [org, post, facebook, instagram])).rows;
    for (const row of rows) await db.query("insert into social_post_assets(org_id,post_variant_id,public_url,media_type) values($1,$2,'https://example.test/a.jpg','image')", [org, row.id]);
    await db.query("select social_schedule_post($1)", [post]);
    const updated = await scalar("select updated_at::text from social_posts where id=$1", [post]);
    await movePost({ post, variant: rows[0].id, updated }, "2030-03-12");
    const dates = (await db.query<{ at: string }>("select scheduled_for_utc::text as at from social_post_variants where social_post_id=$1 order by scheduled_for_utc", [post])).rows;
    expect(dates.map((row) => row.at)).toEqual(["2030-03-12 14:00:00+00", "2030-03-12 16:00:00+00"]);
    expect(await scalar("select count(*) from social_publish_jobs j join social_post_variants v on v.id=j.post_variant_id where v.social_post_id=$1 and j.scheduled_for_utc=v.scheduled_for_utc", [post])).toBe(2);
  });

  it("preserves approval when moving approved content already in the queue", async () => {
    const p = await scheduledPost();
    await db.query("insert into social_publisher_settings(org_id,approval_required) values($1,true)", [org]);
    await movePost(p, "2030-03-12");
    expect(await scalar("select workflow_status from social_posts where id=$1", [p.post])).toBe("scheduled");
  });
  it("rolls back the original dates and jobs on an invalid past date", async () => {
    const p = await scheduledPost();
    const before = (await db.query("select * from social_publish_jobs where post_variant_id=$1", [p.variant])).rows;
    await expect(movePost(p, "2020-01-01")).rejects.toThrow(/POST_VALIDATION_FAILED/);
    expect((await db.query("select * from social_publish_jobs where post_variant_id=$1", [p.variant])).rows).toEqual(before);
    expect(await scalar("select scheduled_for_utc::text from social_post_variants where id=$1", [p.variant])).toBe("2030-03-08 15:00:00+00");
    expect(await scalar("select workflow_status from social_posts where id=$1", [p.post])).toBe("scheduled");
  });
  it("rejects outsiders, ordinary members, anonymous callers, and stale edits", async () => {
    const p = await scheduledPost();
    await as(outsider);
    await expect(movePost(p, "2030-03-12")).rejects.toThrow(/NOT_AUTHORIZED/);
    await as("", "anon");
    await expect(movePost(p, "2030-03-12")).rejects.toMatchObject({ code: "42501" });
    await db.exec("reset role");
    await db.query("update team_members set role='member' where user_id=$1", [admin]);
    await as(admin);
    await expect(movePost(p, "2030-03-12")).rejects.toThrow(/NOT_AUTHORIZED/);
    await db.exec("reset role");
    await db.query("update team_members set role='owner' where user_id=$1", [admin]);
    await as(admin);
    await expect(movePost(p, "2030-03-12", "2000-01-01T00:00:00Z")).rejects.toThrow(/POST_CHANGED/);
  });
  it("rejects a job claimed by the publisher without changing it", async () => {
    const p = await scheduledPost();
    await as("", "service_role");
    await db.query("update social_publish_jobs set status='processing',attempt_count=1 where post_variant_id=$1", [p.variant]);
    await as(admin);
    await expect(movePost(p, "2030-03-12")).rejects.toThrow(/POST_NOT_MOVABLE/);
    expect(await scalar("select status from social_publish_jobs where post_variant_id=$1", [p.variant])).toBe("processing");
  });
  it("rejects a nonexistent spring-forward clock time", async () => {
    const p = await scheduledPost("2030-03-08T08:30:00Z");
    await expect(movePost(p, "2030-03-10")).rejects.toThrow(/INVALID_CALENDAR_TIME/);
  });
  it("saves categories without changing schedule and protects tenant rows", async () => {
    const p = await scheduledPost();
    await db.query("update social_posts set category='community' where id=$1", [p.post]);
    expect(await scalar("select workflow_status from social_posts where id=$1", [p.post])).toBe("scheduled");
    await expect(db.query("update social_posts set category='invalid' where id=$1", [p.post])).rejects.toMatchObject({ code: "23514" });
    await as(outsider);
    expect((await db.query("update social_posts set category='promotional' where id=$1 returning id", [p.post])).rows).toHaveLength(0);
    await as(admin);
    expect(await scalar("select category from social_posts where id=$1", [p.post])).toBe("community");
  });
});


describe("atomic post editing", () => {
  async function fixture() {
    const account = await seedAccount();
    await as(admin);
    const post = await scalar("insert into social_posts(org_id,title) values($1,'Original') returning id", [org]);
    await db.query(`insert into social_post_variants(org_id,social_post_id,social_account_id,platform,format,caption,scheduled_for_utc)
      values($1,$2,$3,'facebook','text','Original caption',now()+interval '2 hours')`, [org, post, account]);
    await db.query("select social_schedule_post($1)", [post]);
    const variants = [{ id: uid(90), social_account_id: account, platform: "facebook", format: "text",
      caption: "Edited caption", scheduled_for_utc: new Date(Date.now() + 86400000).toISOString() }];
    const fields = { title: "Edited", category: null, internal_notes: null, scheduled_timezone: "America/Chicago" };
    return { post, variants, fields };
  }

  it("replaces the same account and reschedules with exactly one new job", async () => {
    const { post, variants, fields } = await fixture();
    await db.query("select social_save_post_edit($1,$2,$3,$4,true)", [post, JSON.stringify(fields), JSON.stringify(variants), "[]"]);
    expect(await scalar("select workflow_status from social_posts where id=$1", [post])).toBe("scheduled");
    expect(await scalar("select caption from social_post_variants where social_post_id=$1", [post])).toBe("Edited caption");
    expect(await scalar("select count(*) from social_publish_jobs")).toBe(1);
    expect(await scalar("select post_variant_id from social_publish_jobs")).toBe(uid(90));
  });

  it("recovers a draft with existing Facebook and Instagram variants", async () => {
    const { post, variants, fields } = await fixture();
    const instagram = await seedAccount(org, "instagram");
    await as(admin);
    await db.query("select social_reopen_post($1)", [post]);
    await db.query(`insert into social_post_variants(org_id,social_post_id,social_account_id,platform,format,caption)
      values($1,$2,$3,'instagram','image','Old Instagram caption')`, [org, post, instagram]);
    const replacements = [...variants, { ...variants[0], id: uid(91), social_account_id: instagram,
      platform: "instagram", format: "image" }];
    const assets = [{ post_variant_id: uid(91), public_url: "https://example.test/new.jpg", position: 0, media_type: "image" }];
    await db.query("select social_save_post_edit($1,$2,$3,$4,true)", [post, JSON.stringify(fields), JSON.stringify(replacements), JSON.stringify(assets)]);
    expect(await scalar("select workflow_status from social_posts where id=$1", [post])).toBe("scheduled");
    expect(await scalar("select count(*) from social_post_variants where social_post_id=$1", [post])).toBe(2);
    expect(await scalar("select count(*) from social_publish_jobs")).toBe(2);
  });

  it("rolls back content, status and queued jobs when scheduling fails", async () => {
    const { post, variants, fields } = await fixture();
    variants[0].scheduled_for_utc = "2020-01-01T00:00:00Z";
    await expect(db.query("select social_save_post_edit($1,$2,$3,$4,true)", [post, JSON.stringify(fields), JSON.stringify(variants), "[]"]))
      .rejects.toThrow(/POST_VALIDATION_FAILED/);
    expect(await scalar("select title from social_posts where id=$1", [post])).toBe("Original");
    expect(await scalar("select workflow_status from social_posts where id=$1", [post])).toBe("scheduled");
    expect(await scalar("select caption from social_post_variants where social_post_id=$1", [post])).toBe("Original caption");
    expect(await scalar("select count(*) from social_publish_jobs")).toBe(1);
  });

  it("preserves the scheduled version when media insertion fails", async () => {
    const { post, variants, fields } = await fixture();
    const assets = [{ post_variant_id: uid(90), public_url: "invalid", position: 0, media_type: "image" }];
    await expect(db.query("select social_save_post_edit($1,$2,$3,$4,false)", [post, JSON.stringify(fields), JSON.stringify(variants), JSON.stringify(assets)]))
      .rejects.toThrow();
    expect(await scalar("select workflow_status from social_posts where id=$1", [post])).toBe("scheduled");
    expect(await scalar("select count(*) from social_publish_jobs")).toBe(1);
  });

  it("rejects edits from another workspace", async () => {
    const { post, variants, fields } = await fixture();
    await as(outsider);
    await expect(db.query("select social_save_post_edit($1,$2,$3,$4,false)", [post, JSON.stringify(fields), JSON.stringify(variants), "[]"]))
      .rejects.toThrow(/NOT_AUTHORIZED/);
  });

  it("saves an intentional draft and removes its old queued jobs", async () => {
    const { post, variants, fields } = await fixture();
    await db.query("select social_save_post_edit($1,$2,$3,$4,false)", [post, JSON.stringify(fields), JSON.stringify(variants), "[]"]);
    expect(await scalar("select workflow_status from social_posts where id=$1", [post])).toBe("draft");
    expect(await scalar("select count(*) from social_publish_jobs")).toBe(0);
  });
});

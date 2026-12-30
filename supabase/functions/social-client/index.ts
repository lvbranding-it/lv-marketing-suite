// A client's page for their plan. The team decides what is on it and sends it;
// the client opens it with a private link, and a password if it has one.
//
// Anyone can call this function, because clients have no account here. Owners
// and admins are checked for what the team does, and a client's request gives
// only what _shared/social-client.ts lets out for that link.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { hashPassword, isPass, isPassword, passFor } from "../_shared/client-password.ts";
import { FEED_PAGE, instagramMedia, instagramProfile, MEDIA_FIELDS, PROFILE_FIELDS } from "../_shared/instagram-feed.ts";
import {
  CLIENT_WORKFLOWS, clientChanges, clientContent, clientMonths, clientView, localTime, PIECE_COLUMNS, PLAN_COLUMNS, POST_COLUMNS, readClientRequest,
  type ClientAnswer, type ClientPageStatus, type ClientRows,
} from "../_shared/social-client.ts";
import { classifyMetaFailure, decryptSocialToken, graphRequest } from "../_shared/social-meta.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const PAGE = "org_id,brand_key,token,language,password_hash,content,updated_at,feed,feed_at";
const FEED_MINUTES = 15;

/** A result, or an error that says which reading failed. */
function read<T>(name: string, result: { data: T; error: unknown }): T {
  if (result.error) throw Object.assign(new Error(`Could not read ${name}`), { cause: result.error });
  return result.data;
}

async function brandAccounts(db: any, orgId: string, brandKey: string) {
  const split = brandKey.indexOf(":");
  return read("accounts", await db.from("social_accounts").select("id,platform,display_name,profile_image_url,status")
    .eq("org_id", orgId).eq(brandKey.slice(0, split) === "page" ? "page_id" : "id", brandKey.slice(split + 1)).order("platform")) as
    { id: string; platform: string; display_name: string; profile_image_url: string | null; status: string }[];
}

async function brandRows(db: any, orgId: string, brandKey: string, accountIds: string[]): Promise<ClientRows> {
  const [posts, pieces, plans, settings] = await Promise.all([
    db.from("social_posts").select(POST_COLUMNS).eq("org_id", orgId).in("workflow_status", CLIENT_WORKFLOWS)
      .in("social_post_variants.social_account_id", accountIds).order("created_at", { ascending: false }).limit(1_000),
    db.from("social_plan_items").select(PIECE_COLUMNS).eq("org_id", orgId).eq("social_plans.brand_key", brandKey)
      .or("post_id.not.is.null,posted_on.neq.{}").order("day", { ascending: false }).limit(1_000),
    db.from("social_plans").select(PLAN_COLUMNS).eq("org_id", orgId).eq("brand_key", brandKey).limit(1_000),
    db.from("social_publisher_settings").select("timezone").eq("org_id", orgId).maybeSingle(),
  ]);
  return {
    posts: read("posts", posts) ?? [], pieces: read("plan posts", pieces) ?? [], plans: read("plans", plans) ?? [],
    accountIds, timezone: (read("settings", settings) as { timezone?: string } | null)?.timezone || "America/Chicago",
  };
}

/** The brand's Instagram, at most every few minutes from Meta however many people look. */
async function instagramFeed(db: any, page: any) {
  if (page.feed_at && Date.now() - Date.parse(page.feed_at) < FEED_MINUTES * 60_000) return page.feed;
  const account = (await brandAccounts(db, page.org_id, page.brand_key)).find((item) => item.platform === "instagram" && item.status === "active");
  const save = (feed: unknown, at: number) => db.from("social_client_pages").update({ feed, feed_at: new Date(at).toISOString() }).eq("org_id", page.org_id).eq("brand_key", page.brand_key);
  try {
    if (!account) return null;
    const [{ data: ids }, { data: credential }] = await Promise.all([
      db.from("social_accounts").select("provider_account_id,instagram_business_account_id").eq("id", account.id).single(),
      db.from("social_account_credentials").select("encrypted_access_token").eq("social_account_id", account.id).maybeSingle(),
    ]);
    if (!credential) return page.feed;
    const access = await decryptSocialToken(credential.encrypted_access_token);
    const id = ids.instagram_business_account_id || ids.provider_account_id;
    const [profile, media] = await Promise.all([
      graphRequest(`/${id}?fields=${PROFILE_FIELDS}`, access),
      graphRequest(`/${id}/media?fields=${MEDIA_FIELDS}&limit=${FEED_PAGE}`, access),
    ]);
    const feed = { profile: instagramProfile(profile.data), media: instagramMedia(media.data.data) };
    await save(feed, Date.now());
    return feed;
  } catch (error) {
    console.error("Client page: Instagram could not be read", { brand: page.brand_key, category: classifyMetaFailure(error) });
    // What was read last still helps. Meta is asked again in two minutes.
    await save(page.feed, Date.now() - (FEED_MINUTES - 2) * 60_000);
    return page.feed;
  }
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const request = readClientRequest(await req.json().catch(() => null));
  if (typeof request === "string") return json({ error: request }, 400);
  const db: any = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });

  try {
    if (request.action === "open" || request.action === "feed") {
      const answer = (body: ClientAnswer) => json(body);
      const page = read("the page", await db.from("social_client_pages").select(PAGE).eq("token", request.token).maybeSingle()) as any;
      if (!page) return answer({ state: "gone" });
      const { language } = page;
      let pass: string | null = null;
      if (page.password_hash) {
        if (request.pass && await isPass(request.pass, request.token, page.password_hash)) pass = request.pass;
        else if (request.action === "feed" || !request.password) return answer({ state: "password", language });
        else {
          if (!read("the tries", await db.rpc("social_client_try", { p_token: request.token }))) return answer({ state: "wait", language });
          if (!await isPassword(request.password, page.password_hash)) return answer({ state: "wrong", language });
          await db.from("social_client_pages").update({ tries: 0 }).eq("token", request.token);
          pass = await passFor(request.token, page.password_hash);
        }
      }
      if (request.action === "feed") return json({ feed: await instagramFeed(db, page) });

      const accounts = await brandAccounts(db, page.org_id, page.brand_key);
      if (!accounts.length) return answer({ state: "gone" });
      const rows = await brandRows(db, page.org_id, page.brand_key, accounts.map((account) => account.id));
      return answer({
        state: "open", pass,
        plan: {
          brand: { name: accounts[0].display_name.trim(), imageUrl: accounts.find((account) => account.profile_image_url)?.profile_image_url ?? null },
          language, updatedAt: page.updated_at, today: localTime(new Date().toISOString(), rows.timezone).day, timezone: rows.timezone,
          ...clientView(page.content, rows),
          instagram: accounts.some((account) => account.platform === "instagram" && account.status === "active"),
        },
      });
    }

    // From here on it is the team: owners and admins, who also approve the posts.
    const { data: { user } } = await db.auth.getUser((req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, ""));
    if (!user) return json({ error: "Sign in to continue." }, 401);
    const { org_id, brand_key } = request;
    const member = read("the team", await db.from("team_members").select("role").eq("org_id", org_id).eq("user_id", user.id).maybeSingle()) as { role: string } | null;
    if (!member || !["owner", "admin"].includes(member.role)) return json({ error: "Only owners and admins can share a plan with a client." }, 403);
    const accounts = await brandAccounts(db, org_id, brand_key);
    if (!accounts.length) return json({ error: "That brand is no longer connected." }, 404);
    const mine = (query: any) => query.eq("org_id", org_id).eq("brand_key", brand_key);
    const readPage = async () => read("the page", await mine(db.from("social_client_pages").select(PAGE)).maybeSingle()) as any;
    let page = await readPage();

    if (request.action === "close" && page) {
      read("the page", await mine(db.from("social_client_pages").update({ token: null })));
      page = await readPage();
    }
    const rows = await brandRows(db, org_id, brand_key, accounts.map((account) => account.id));
    if (request.action === "update") {
      const password_hash = request.password === undefined ? page?.password_hash ?? null : request.password === null ? null : await hashPassword(request.password);
      read("the page", await db.from("social_client_pages").upsert({
        org_id, brand_key, password_hash, language: request.language, content: clientContent(rows, request.months),
        // A link that was turned off does not come back: it may have been shared.
        token: page?.token ?? crypto.randomUUID(),
        updated_at: new Date().toISOString(), updated_by: user.id,
      }, { onConflict: "org_id,brand_key" }));
      page = await readPage();
    }
    const status: ClientPageStatus = {
      page: page && { token: page.token, language: page.language, months: page.content.months.map((item: { month: string }) => item.month), hasPassword: Boolean(page.password_hash), updatedAt: page.updated_at },
      ...(page ? clientChanges(page.content, rows) : { waiting: 0, changed: false }),
      months: clientMonths(rows),
    };
    return json(status);
  } catch (error) {
    const cause = (error as { cause?: { code?: string } }).cause;
    console.error("Client page failed", { action: request.action, message: error instanceof Error ? error.message : "unknown", code: cause?.code });
    if (["42P01", "PGRST205"].includes(cause?.code ?? "")) return json({ error: "The client page's table is not in the database yet. Run its migration first." }, 503);
    return json({ error: "The page could not be loaded. Try again in a minute." }, 502);
  }
});

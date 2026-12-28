// Reads a connected Instagram account's profile and posts for the Creative
// Board in Social Publisher. Read-only: it changes nothing at Meta or here.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { classifyMetaFailure, decryptSocialToken, graphRequest } from "../_shared/social-meta.ts";
import { FEED_PAGE, instagramMedia, instagramProfile, MEDIA_FIELDS, nextCursor, PROFILE_FIELDS } from "../_shared/instagram-feed.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json" },
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  const { data: { user } } = await db.auth.getUser(token);
  if (!user) return json({ error: "Authentication required" }, 401);

  const input = await req.json().catch(() => ({}));
  if (!UUID.test(String(input.account_id || ""))) return json({ error: "Choose an Instagram account" }, 400);
  if (input.cursor != null && (typeof input.cursor !== "string" || input.cursor.length > 500)) return json({ error: "Invalid page" }, 400);

  const { data: account } = await db.from("social_accounts").select("id,org_id,platform,status,provider_account_id,instagram_business_account_id")
    .eq("id", input.account_id).maybeSingle();
  const { data: member } = account
    ? await db.from("team_members").select("role").eq("org_id", account.org_id).eq("user_id", user.id).maybeSingle()
    : { data: null };
  // One answer for both, so an account in another workspace is not confirmed to exist.
  if (!account || !member || account.platform !== "instagram") return json({ error: "Instagram account not found" }, 404);

  const { data: credential } = await db.from("social_account_credentials").select("encrypted_access_token").eq("social_account_id", account.id).maybeSingle();
  if (account.status !== "active" || !credential) return json({ error: "Reconnect Meta to see this account's posts." }, 409);

  try {
    const access = await decryptSocialToken(credential.encrypted_access_token);
    const id = account.instagram_business_account_id || account.provider_account_id;
    const after = input.cursor ? `&after=${encodeURIComponent(input.cursor)}` : "";
    const [profile, media] = await Promise.all([
      input.cursor ? null : graphRequest(`/${id}?fields=${PROFILE_FIELDS}`, access),
      graphRequest(`/${id}/media?fields=${MEDIA_FIELDS}&limit=${FEED_PAGE}${after}`, access),
    ]);
    return json({
      profile: profile ? instagramProfile(profile.data) : null,
      media: instagramMedia(media.data.data),
      cursor: nextCursor(media.data.paging),
    });
  } catch (error) {
    const category = classifyMetaFailure(error);
    console.error("Instagram feed failed", { account: account.id, category });
    return json({
      error: category === "authentication" ? "Reconnect Meta to see this account's posts."
        : category === "temporary" ? "Instagram is busy. Try again in a minute."
          : "Instagram did not return this account's posts.",
    }, category === "authentication" ? 409 : 502);
  }
});

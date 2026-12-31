// LV Branding's latest Instagram posts, for the Instagram block on
// lvbranding.com. Read-only and public: it returns what anyone sees on the two
// profiles, and only for the accounts in WEBSITE_ACCOUNTS. The Meta token is
// used here and never sent.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { classifyMetaFailure, decryptSocialToken, graphRequest } from "../_shared/social-meta.ts";
import { FEED_PAGE, instagramMedia, MEDIA_FIELDS } from "../_shared/instagram-feed.ts";
import { websiteAccount, websitePosts, type WebsiteAccount, type WebsitePost } from "../_shared/website-instagram.ts";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "Content-Type": "application/json",
    "Cache-Control": status === 200 ? "public, max-age=300" : "no-store",
  },
});

// Anyone can call this, so repeated calls are answered from memory and do not
// spend the Meta quota that publishing also uses.
const FRESH_MS = 10 * 60 * 1000;
const RETRY_MS = 60 * 1000;
const recent = new Map<WebsiteAccount, { posts: WebsitePost[] | null; until: number }>();

async function readPosts(account: WebsiteAccount): Promise<WebsitePost[]> {
  const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
  const { data: row, error } = await db.from("social_accounts")
    .select("id,provider_account_id,instagram_business_account_id")
    .eq("platform", "instagram").eq("username", account).eq("status", "active")
    .order("last_synced_at", { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
  if (error) throw new Error("Account lookup failed");
  if (!row) throw new Error("Account is not connected");

  const { data: credential } = await db.from("social_account_credentials")
    .select("encrypted_access_token").eq("social_account_id", row.id).maybeSingle();
  if (!credential) throw new Error("Account has no credential");

  const access = await decryptSocialToken(credential.encrypted_access_token);
  const id = row.instagram_business_account_id || row.provider_account_id;
  const media = await graphRequest(`/${id}/media?fields=${MEDIA_FIELDS}&limit=${FEED_PAGE}`, access);
  return websitePosts(instagramMedia(media.data.data));
}

serve(async (req) => {
  if (req.method !== "GET") return json({ error: "Method not allowed" }, 405);

  const account = websiteAccount(new URL(req.url).searchParams.get("account"));
  if (!account) return json({ error: "Unknown account" }, 404);

  const known = recent.get(account);
  if (known && known.until > Date.now()) {
    return known.posts ? json({ username: account, posts: known.posts }) : json({ error: "Instagram is unavailable" }, 502);
  }

  try {
    const posts = await readPosts(account);
    recent.set(account, { posts, until: Date.now() + FRESH_MS });
    return json({ username: account, posts });
  } catch (error) {
    console.error("Website Instagram feed failed", { account, category: classifyMetaFailure(error) });
    // The last posts are better than none, so keep them through an outage.
    const posts = known?.posts ?? null;
    recent.set(account, { posts, until: Date.now() + RETRY_MS });
    return posts ? json({ username: account, posts }) : json({ error: "Instagram is unavailable" }, 502);
  }
});

// BOSS writes a post's captions inside the Social Publisher composer. It reads
// the brand's linked strategy document and recent captions, and saves nothing:
// the captions go back to the composer, where the team decides.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { AiAccessError, requireAiOrganization, requireAiUser } from "../_shared/ai-authorization.ts";
import { checkSize, readReferences } from "../_shared/boss-files.ts";
import { BOSS_DECLINED, BOSS_MODEL, bossHeaders, bossUsage } from "../_shared/boss-model.ts";
import { decryptSocialToken, graphRequest } from "../_shared/social-meta.ts";
import {
  readWriterReply, readWriterRequest, WRITER_FAILED, writerMessage,
  type WriterBrand, type WriterPlatform,
} from "../_shared/social-writer.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json" },
});

/** How many captions BOSS learns the voice from, per platform. */
const RECENT = 8;

interface Account {
  id: string; platform: WriterPlatform; display_name: string; status: string; page_id: string | null; project_id: string | null;
  provider_account_id: string; instagram_business_account_id: string | null;
}

/** The profile's newest captions, posted from here or not. Without them BOSS still has those sent from here. */
async function instagramCaptions(db: any, account: Account | undefined): Promise<string[]> {
  if (!account || account.status !== "active") return [];
  try {
    const { data: credential } = await db.from("social_account_credentials").select("encrypted_access_token").eq("social_account_id", account.id).maybeSingle();
    if (!credential) return [];
    const { data } = await graphRequest(
      `/${account.instagram_business_account_id || account.provider_account_id}/media?fields=caption&limit=${RECENT * 2}`,
      await decryptSocialToken(credential.encrypted_access_token), { signal: AbortSignal.timeout(8_000) },
    );
    return (data.data ?? []).map((post: { caption?: unknown }) => post.caption).filter((caption: unknown) => typeof caption === "string");
  } catch (error) {
    console.error("Recent Instagram captions unavailable", { account: account.id, reason: error instanceof Error ? error.name : "unknown" });
    return [];
  }
}

async function readBrand(db: any, orgId: string, accountIds: string[], referenceIds: string[]): Promise<WriterBrand | null> {
  const { data } = await db.from("social_accounts")
    .select("id,platform,display_name,status,page_id,project_id,provider_account_id,instagram_business_account_id").eq("org_id", orgId);
  const accounts = (data ?? []) as Account[];
  const lead = accounts.find((account) => account.id === accountIds[0]);
  if (!lead) return null;
  // A Facebook Page and the Instagram account linked to it are one brand, as in the calendar.
  const members = lead.page_id ? accounts.filter((account) => account.page_id === lead.page_id) : [lead];
  const projectId = members.find((account) => account.project_id)?.project_id;

  const [references, project, sent, live] = await Promise.all([
    readReferences(db, orgId, projectId, referenceIds),
    projectId
      ? db.from("projects").select("name,description,marketing_context,brand_snapshot").eq("org_id", orgId).eq("id", projectId).maybeSingle()
      : { data: null },
    db.from("social_post_variants").select("platform,caption").eq("org_id", orgId).in("social_account_id", members.map((account) => account.id))
      .eq("publication_status", "published").order("published_at", { ascending: false }).limit(RECENT * 2),
    instagramCaptions(db, members.find((account) => account.platform === "instagram")),
  ]);

  const recent: WriterBrand["recent"] = [];
  const add = (platform: WriterPlatform, caption: string) => {
    const words = caption.trim().slice(0, 1_500);
    // The same caption often goes to both places; one copy teaches the voice.
    if (words && recent.filter((post) => post.platform === platform).length < RECENT && !recent.some((post) => post.caption === words)) recent.push({ platform, caption: words });
  };
  live.forEach((caption) => add("instagram", caption));
  for (const post of sent.data ?? []) add(post.platform, post.caption ?? "");

  const client = project.data;
  const snapshot = client?.brand_snapshot && Object.keys(client.brand_snapshot).length ? JSON.stringify(client.brand_snapshot) : "";
  return {
    name: (members.find((account) => account.platform === "facebook") ?? lead).display_name,
    accounts: members.map((account) => ({ platform: account.platform, name: account.display_name })),
    project: client ? { name: client.name, strategy: client.marketing_context?.raw_markdown || [client.description, snapshot].filter(Boolean).join("\n\n") } : null,
    recent,
    references,
  };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const userId = await requireAiUser(db, req.headers.get("Authorization"));
    const request = readWriterRequest(await req.json().catch(() => null));
    if (typeof request === "string") return json({ error: request }, 400);
    await requireAiOrganization(db as any, userId, request.org_id);
    const apiKey = Deno.env.get("CLAUDE_API_KEY") || Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) return json({ error: "BOSS is not set up yet." }, 503);

    const brand = await readBrand(db, request.org_id, request.account_ids, request.reference_ids);
    if (!brand) return json({ error: "That account is no longer connected." }, 404);

    checkSize(brand.references ?? []);

    // Supabase drops a request that has sent nothing for 150 seconds.
    const answer = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: bossHeaders(apiKey), body: JSON.stringify(writerMessage(request, brand)), signal: AbortSignal.timeout(130_000),
    });
    if (!answer.ok) {
      console.error("social-writer: Claude refused the request", answer.status, (await answer.text()).slice(0, 500));
      return json({ error: [429, 529].includes(answer.status) ? "BOSS is busy. Try again in a minute." : "BOSS is not available right now." }, 502);
    }
    const message = await answer.json();

    const { tokens, cents } = bossUsage(message.usage);
    const { error: usageError } = await db.from("branch_usage_events").insert({
      org_id: request.org_id, user_id: userId, source_type: "social_writer", units: tokens, unit_type: "tokens",
      estimated_cost_cents: cents, metadata: { model: BOSS_MODEL, change: Boolean(request.change), pictures: request.images.length, references: brand.references?.length ?? 0 },
    });
    if (usageError) console.error("social-writer: usage not recorded", usageError.message);

    if (message.stop_reason === "refusal") return json({ error: BOSS_DECLINED }, 422);
    try {
      return json(readWriterReply(message, Object.keys(request.formats) as WriterPlatform[]));
    } catch (error) {
      console.error("social-writer: unusable answer", message.stop_reason);
      return json({ error: error instanceof Error ? error.message : WRITER_FAILED }, 502);
    }
  } catch (error) {
    if (error instanceof AiAccessError) return json({ error: error.message }, error.status);
    const late = error instanceof DOMException && error.name === "TimeoutError";
    console.error("social-writer failed", error instanceof Error ? error.name : "unknown");
    return json({ error: late ? "BOSS took too long. Try again." : WRITER_FAILED }, late ? 504 : 500);
  }
});

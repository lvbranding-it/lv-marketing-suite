// What BOSS knows about a brand in the Social Publisher: its linked client
// project, the references chosen and its recent captions. The composer's writer
// and the Master Planner read it the same way.

import { readReferences } from "./boss-files.ts";
import { decryptSocialToken, graphRequest } from "./social-meta.ts";
import type { WriterBrand, WriterPlatform } from "./social-writer.ts";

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

/** What BOSS reads about the brand these accounts belong to; null when the first one is gone. */
export async function readBrand(db: any, orgId: string, accountIds: string[], referenceIds: string[]): Promise<WriterBrand | null> {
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

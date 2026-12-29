// BOSS plans and writes inside the Master Planner. It reads the plan from the
// database, with the brand's strategy and recent captions, and saves nothing:
// the answer goes back to the planner, where the team keeps, changes or undoes it.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { AiAccessError, requireAiOrganization, requireAiUser } from "../_shared/ai-authorization.ts";
import { checkSize } from "../_shared/boss-files.ts";
import { BOSS_DECLINED, BOSS_MODEL, bossHeaders, bossUsage } from "../_shared/boss-model.ts";
import { readBrand } from "../_shared/social-brand.ts";
import {
  PLANNER_FAILED, plannerMessage, PlannerProblem, readPlannerReply, readPlannerRequest,
  type PlannerContext, type PlannerRequest, type PlanRow,
} from "../_shared/social-planner.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { ...cors, "Content-Type": "application/json" },
});

/** The times of day the brand's last posts went out, the most used first. */
async function usualTimes(db: any, orgId: string, accountIds: string[]): Promise<string[]> {
  const [{ data: posts }, { data: settings }] = await Promise.all([
    db.from("social_post_variants").select("scheduled_for_utc").eq("org_id", orgId).in("social_account_id", accountIds)
      .not("scheduled_for_utc", "is", null).order("scheduled_for_utc", { ascending: false }).limit(40),
    db.from("social_publisher_settings").select("timezone").eq("org_id", orgId).maybeSingle(),
  ]);
  const counts = new Map<string, number>();
  for (const post of posts ?? []) {
    const time = new Date(post.scheduled_for_utc).toLocaleTimeString("en-GB", { timeZone: settings?.timezone || "America/Chicago", hour: "2-digit", minute: "2-digit" });
    counts.set(time, (counts.get(time) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([time, count]) => `${time} (${count} ${count === 1 ? "post" : "posts"})`);
}

/** The brand and the plan, always within the workspace the person was checked against. */
async function readContext(db: any, request: PlannerRequest): Promise<PlannerContext> {
  const { org_id, brand_key } = request;
  const [kind, value] = [brand_key.slice(0, brand_key.indexOf(":")), brand_key.slice(brand_key.indexOf(":") + 1)];
  const { data: accounts } = await db.from("social_accounts").select("id").eq("org_id", org_id).eq(kind === "page" ? "page_id" : "id", value);
  const accountIds: string[] = (accounts ?? []).map((account: { id: string }) => account.id);
  if (!accountIds.length) throw new AiAccessError(404, "That brand is no longer connected.");

  const planById = async (id: string | null): Promise<(PlanRow & { parent_id: string | null }) | null> => {
    if (!id) return null;
    const { data } = await db.from("social_plans").select("id,parent_id,level,name,objective,audience,message,success,notes,networks,starts_on,ends_on")
      .eq("org_id", org_id).eq("brand_key", brand_key).eq("id", id).maybeSingle();
    return data;
  };
  const plan = await planById(request.plan_id);
  if (request.plan_id && !plan) throw new AiAccessError(404, "That plan is no longer here.");

  const [brand, usual_times, setup, parent, inside, pieces] = await Promise.all([
    readBrand(db, org_id, accountIds, request.reference_ids),
    usualTimes(db, org_id, accountIds),
    db.from("social_plan_brands").select("purpose,rules,columns").eq("org_id", org_id).eq("brand_key", brand_key).maybeSingle(),
    planById(plan?.parent_id ?? null),
    plan ? db.from("social_plans").select("name,starts_on,ends_on").eq("org_id", org_id).eq("parent_id", plan.id).order("starts_on") : { data: [] },
    plan ? db.from("social_plan_items").select("*").eq("org_id", org_id).eq("plan_id", plan.id).order("day").order("at") : { data: [] },
  ]);
  if (!brand) throw new AiAccessError(404, "That brand is no longer connected.");
  const grandparent = await planById(parent?.parent_id ?? null);
  return {
    brand, usual_times, plan,
    setup: { purpose: setup.data?.purpose ?? "", rules: setup.data?.rules ?? "", columns: setup.data?.columns ?? [] },
    above: [parent, grandparent].filter((row): row is NonNullable<typeof row> => Boolean(row)),
    inside: inside.data ?? [],
    pieces: pieces.data ?? [],
  };
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  try {
    const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
    const userId = await requireAiUser(db, req.headers.get("Authorization"));
    const request = readPlannerRequest(await req.json().catch(() => null));
    if (typeof request === "string") return json({ error: request }, 400);
    await requireAiOrganization(db as any, userId, request.org_id);
    const apiKey = Deno.env.get("CLAUDE_API_KEY") || Deno.env.get("ANTHROPIC_API_KEY");
    if (!apiKey) return json({ error: "BOSS is not set up yet." }, 503);

    const context = await readContext(db, request);
    checkSize(context.brand.references ?? []);
    const asked = plannerMessage(request, context);

    // Supabase drops a request that has sent nothing for 150 seconds.
    const answer = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST", headers: bossHeaders(apiKey), body: JSON.stringify(asked), signal: AbortSignal.timeout(130_000),
    });
    if (!answer.ok) {
      console.error("social-planner: Claude refused the request", answer.status, (await answer.text()).slice(0, 500));
      return json({ error: [429, 529].includes(answer.status) ? "BOSS is busy. Try again in a minute." : "BOSS is not available right now." }, 502);
    }
    const message = await answer.json();

    const { tokens, cents } = bossUsage(message.usage);
    const { error: usageError } = await db.from("branch_usage_events").insert({
      org_id: request.org_id, user_id: userId, source_type: "social_planner", units: tokens, unit_type: "tokens",
      estimated_cost_cents: cents, metadata: { model: BOSS_MODEL, task: request.task, pieces: request.item_ids.length, change: Boolean(request.change), references: context.brand.references?.length ?? 0 },
    });
    if (usageError) console.error("social-planner: usage not recorded", usageError.message);

    if (message.stop_reason === "refusal") return json({ error: BOSS_DECLINED }, 422);
    try {
      return json({ ...readPlannerReply(message, request, context), cents });
    } catch (error) {
      console.error("social-planner: unusable answer", request.task, message.stop_reason);
      return json({ error: error instanceof Error ? error.message : PLANNER_FAILED }, 502);
    }
  } catch (error) {
    if (error instanceof AiAccessError) return json({ error: error.message }, error.status);
    if (error instanceof PlannerProblem) return json({ error: error.message }, 400);
    const late = error instanceof DOMException && error.name === "TimeoutError";
    console.error("social-planner failed", error instanceof Error ? error.name : "unknown");
    return json({ error: late ? "BOSS took too long. Try again, with fewer pieces at once." : PLANNER_FAILED }, late ? 504 : 500);
  }
});

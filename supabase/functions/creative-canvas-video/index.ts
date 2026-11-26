// Animates a picture on a canvas into a video clip, through fal.
//
// A clip takes minutes, so nothing waits for it. `submit` checks the budget,
// queues the job at fal and returns. fal calls this function back when the
// job ends, and the page asks (`check`) every so often while a clip is
// pending, in case a callback is lost. Either way the call is only a nudge:
// the function asks fal itself, with the key, whether the job is done and
// downloads the clip from the result fal gives it, so a forged callback
// cannot plant a file. The clip is copied into the private Canvas bucket,
// registered as an asset made from the picture, and charged to the ledger.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { readCreativeCanvasConfig } from "../_shared/creative-canvas/config.ts";
import { MAX_VIDEO_SECONDS, estimateVideoCost, hasAudio, shotPrompt, videoCatalog, videoModel, videoRequestProblem, type VideoResolution } from "../_shared/creative-canvas/video-models.ts";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Content-Type": "application/json" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BUCKET = "creative-canvas-assets";
const FAL_QUEUE = "https://queue.fal.run/";
/** fal keeps its copy of the clip this long, so a clip that failed to store here can still be fetched. */
const FAL_KEEP_SECONDS = 30 * 24 * 3600;
/** The picture's link has to outlast fal's queue, not just the request. */
const SOURCE_LINK_SECONDS = 3 * 3600;
/** A finisher that died holding a job lets go of it after this. */
const CLAIM_MS = 5 * 60_000;
/** The page's checks ask fal about a job at most this often. */
const CHECK_EVERY_MS = 15_000;
const GIVE_UP_MS = 3 * 3600_000;
const MAX_ATTEMPTS = 6;
const MAX_VIDEO_BYTES = 314_572_800;
const GENERATION_FIELDS = "id,provider,model,operation,status,original_instruction,output_text,output_asset_id,estimated_cost_usd,duration_ms,error_message,created_at";

function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: CORS }); }

function scheduleBackground(promise: Promise<unknown>): void {
  const edgeRuntime = (globalThis as typeof globalThis & { EdgeRuntime?: { waitUntil(promise: Promise<unknown>): void } }).EdgeRuntime;
  if (edgeRuntime?.waitUntil) edgeRuntime.waitUntil(promise);
  else promise.catch((error) => console.error("Creative Canvas video background task failed", error));
}

async function webhookSignature(secret: string, generationId: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`creative-canvas-video:${generationId}`));
  return Array.from(new Uint8Array(signature), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function sameText(a: string, b: string) {
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let index = 0; index < a.length; index++) difference |= a.charCodeAt(index) ^ b.charCodeAt(index);
  return difference === 0;
}

const onFalQueue = (url: unknown): url is string => typeof url === "string" && url.startsWith(FAL_QUEUE);

async function falRequest(url: string, falKey: string, init: { method?: string; body?: string; headers?: Record<string, string> } = {}) {
  const response = await fetch(url, {
    method: init.method ?? "GET",
    body: init.body,
    headers: { Authorization: `Key ${falKey}`, "Content-Type": "application/json", ...init.headers },
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  let body: any = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = { detail: text.slice(0, 300) }; }
  return { ok: response.ok, status: response.status, body };
}

/** fal's reason for a refusal: a sentence, or the messages of a validation error. */
function falMessage(body: any, fallback: string) {
  const detail = body?.detail ?? body?.error ?? body?.message;
  if (typeof detail === "string" && detail.trim()) return detail.trim().slice(0, 400);
  if (Array.isArray(detail)) return detail.map((item) => item?.msg).filter((msg) => typeof msg === "string").join("; ").slice(0, 400) || fallback;
  return fallback;
}

/** An MP4 names its brand in a `ftyp` box at byte 4. */
const isMp4 = (bytes: Uint8Array) => bytes.byteLength > 12 && String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp";

async function failJob(db: any, generationId: string, code: string, message: string) {
  await db.from("ai_generations")
    .update({ status: "failed", error_code: code.slice(0, 80), error_message: message.slice(0, 500), job_claimed_at: null })
    .eq("id", generationId).in("status", ["queued", "processing"]);
}

async function chargeJob(db: any, job: any) {
  // unique (generation_id, usage_type) keeps a second finisher from charging twice.
  await db.from("ai_usage_ledger").insert({
    organization_id: job.org_id, project_id: job.project_id, user_id: job.user_id, generation_id: job.id,
    provider: "fal", model: job.model, usage_type: "video_generation",
    quantity: Number(job.normalized_request?.durationSeconds ?? 1), estimated_cost_usd: Number(job.estimated_cost_usd ?? 0),
  });
}

/**
 * Finishes a fal job if it is done: claims it, asks fal, stores the clip.
 * Safe to call from several places at once; the claim lets one through.
 */
async function finishJob(db: any, falKey: string, generationId: string) {
  const now = new Date();
  const { data: job } = await db.from("ai_generations")
    .update({ job_claimed_at: now.toISOString(), job_checked_at: now.toISOString() })
    .eq("id", generationId).eq("provider", "fal").eq("status", "processing")
    .or(`job_claimed_at.is.null,job_claimed_at.lt.${new Date(now.getTime() - CLAIM_MS).toISOString()}`)
    .select("*").maybeSingle();
  if (!job) return;
  const release = (fields: Record<string, unknown> = {}) =>
    db.from("ai_generations").update({ job_claimed_at: null, ...fields }).eq("id", job.id).eq("status", "processing");
  const providerJob = job.provider_job ?? {};
  let videoUrl: string | undefined = typeof providerJob.videoUrl === "string" ? providerJob.videoUrl : undefined;
  try {
    if (!videoUrl) {
      if (!onFalQueue(providerJob.statusUrl) || !onFalQueue(providerJob.responseUrl)) {
        return await failJob(db, job.id, "JOB_MISSING", "The clip's job at fal could not be found");
      }
      const status = await falRequest(providerJob.statusUrl, falKey);
      if (!status.ok) throw Object.assign(new Error(falMessage(status.body, `fal did not answer about the clip (${status.status})`)), { code: "STATUS_FAILED" });
      if (status.body?.status !== "COMPLETED") {
        if (now.getTime() - Date.parse(job.created_at) > GIVE_UP_MS) {
          if (onFalQueue(providerJob.cancelUrl)) await falRequest(providerJob.cancelUrl, falKey, { method: "PUT" }).catch(() => null);
          return await failJob(db, job.id, "JOB_TIMED_OUT", "fal did not finish the clip within three hours");
        }
        return await release();
      }
      const result = await falRequest(providerJob.responseUrl, falKey);
      if (result.status >= 500 || result.status === 429) throw Object.assign(new Error(falMessage(result.body, `fal could not return the clip (${result.status})`)), { code: "RESULT_FAILED" });
      // Finished without a clip: the model refused the shot or failed. fal does not charge for these.
      if (!result.ok || status.body?.error) {
        return await failJob(db, job.id, String(status.body?.error_type ?? result.body?.error_type ?? "PROVIDER_FAILED"), falMessage(result.body, String(status.body?.error ?? "fal could not make this clip")));
      }
      const url = result.body?.video?.url;
      if (typeof url !== "string" || !url.startsWith("https://")) return await failJob(db, job.id, "NO_VIDEO", "fal finished without a clip");
      videoUrl = url;
      // fal keeps a result for an hour but the clip itself for 30 days: with the
      // clip's address saved, a failed copy can be retried after the result is gone.
      await db.from("ai_generations").update({ provider_job: { ...providerJob, videoUrl } }).eq("id", job.id);
    }

    const download = await fetch(videoUrl, { signal: AbortSignal.timeout(120_000) });
    if (!download.ok) throw Object.assign(new Error(`The clip could not be downloaded from fal (${download.status})`), { code: "DOWNLOAD_FAILED" });
    if (Number(download.headers.get("content-length") ?? 0) > MAX_VIDEO_BYTES) throw Object.assign(new Error("The clip is larger than 300 MB"), { code: "VIDEO_TOO_LARGE", final: true });
    const bytes = new Uint8Array(await download.arrayBuffer());
    if (bytes.byteLength > MAX_VIDEO_BYTES) throw Object.assign(new Error("The clip is larger than 300 MB"), { code: "VIDEO_TOO_LARGE", final: true });
    if (!isMp4(bytes)) throw Object.assign(new Error("fal returned a file that is not an MP4 video"), { code: "NOT_MP4", final: true });

    // Named after the generation, so a retry overwrites rather than leaving a second copy.
    const path = `${job.org_id}/${job.project_id}/generated/${job.id}.mp4`;
    const { error: uploadError } = await db.storage.from(BUCKET).upload(path, bytes, { contentType: "video/mp4", upsert: true });
    if (uploadError) {
      const tooLarge = /size|large|413/i.test(String(uploadError.message ?? ""));
      const megabytes = Math.ceil(bytes.byteLength / 1_048_576);
      throw Object.assign(
        new Error(tooLarge ? `The clip (${megabytes} MB) is over the Storage upload limit. Raise it in Supabase under Storage, Settings.` : "The clip could not be stored"),
        { code: tooLarge ? "STORAGE_LIMIT" : "ASSET_STORAGE_FAILED" },
      );
    }

    const request = job.normalized_request ?? {};
    let { data: asset } = await db.from("creative_assets").select("id").eq("storage_path", path).maybeSingle();
    if (!asset) {
      const { data: inserted, error: assetError } = await db.from("creative_assets").insert({
        project_id: job.project_id, org_id: job.org_id, storage_path: path,
        original_filename: `creative-canvas-clip-${String(request.model ?? "video")}.mp4`,
        mime_type: "video/mp4", file_size: bytes.byteLength, source_type: "generated",
        parent_asset_id: job.reference_asset_ids?.[0] ?? null, generation_id: job.id,
        metadata: { kind: "video", provider: "fal", model: request.model ?? null, endpoint: job.model, durationSeconds: request.durationSeconds ?? null, resolution: request.resolution ?? null, audio: request.audio ?? null, requestId: job.provider_request_id },
        created_by: job.user_id,
      }).select("id").single();
      if (assetError) throw Object.assign(new Error("The clip could not be registered"), { code: "ASSET_RECORD_FAILED" });
      asset = inserted;
      await db.from("asset_versions").insert({ asset_id: asset.id, storage_path: path, version_number: 1, provider: "fal", model: job.model, created_by: job.user_id });
    }

    const { data: completed } = await db.from("ai_generations").update({
      status: "completed", output_asset_id: asset.id, duration_ms: Date.now() - Date.parse(job.created_at),
      job_claimed_at: null, error_code: null, error_message: null,
    }).eq("id", job.id).eq("status", "processing").select("id").maybeSingle();
    if (completed) await chargeJob(db, job);
  } catch (error) {
    const attempts = Number(job.job_attempts ?? 0) + 1;
    const message = error instanceof Error ? error.message : "The clip could not be saved";
    const code = String((error as any)?.code ?? "JOB_FAILED");
    console.error("Creative Canvas video job step failed", { generationId: job.id, attempts, code });
    if ((error as any)?.final || attempts >= MAX_ATTEMPTS) {
      await failJob(db, job.id, code, message);
      // fal made the clip, so it charged for it, even though it never reached the canvas.
      if (videoUrl) await chargeJob(db, job);
    } else {
      await release({ job_attempts: attempts, error_message: message.slice(0, 500) });
    }
  }
}

async function monthSpend(db: any, orgId: string) {
  const monthStart = new Date(); monthStart.setUTCDate(1); monthStart.setUTCHours(0, 0, 0, 0);
  const [{ data: ledger }, { data: open }] = await Promise.all([
    db.from("ai_usage_ledger").select("estimated_cost_usd").eq("organization_id", orgId).gte("created_at", monthStart.toISOString()),
    // Clips still rendering are not in the ledger yet, but their cost is committed.
    db.from("ai_generations").select("estimated_cost_usd").eq("org_id", orgId).eq("provider", "fal").in("status", ["queued", "processing"]),
  ]);
  const sum = (rows: any[] | null) => (rows ?? []).reduce((total, row) => total + Number(row.estimated_cost_usd ?? 0), 0);
  return { spentUsd: sum(ledger), pendingUsd: sum(open) };
}

const text = (value: unknown, max: number) => typeof value === "string" && value.length <= max;

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const falKey = Deno.env.get("FAL_KEY") ?? "";
  if (!supabaseUrl || !serviceKey) return json({ error: "Canvas video service unavailable" }, 500);
  const db = createClient(supabaseUrl, serviceKey);

  // fal's callback. It carries no session, only the signed generation id this
  // function put in the callback address when it queued the job.
  const webhook = new URL(req.url).searchParams.get("webhook");
  if (webhook) {
    const [generationId, signature] = webhook.split(".");
    if (!UUID.test(generationId ?? "") || !signature || !sameText(signature, await webhookSignature(serviceKey, generationId))) return json({ error: "Unknown job" }, 404);
    if (falKey) scheduleBackground(finishJob(db, falKey, generationId));
    return json({ ok: true });
  }

  let generationId: string | undefined;
  try {
    const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Unauthorized" }, 401);
    const { data: auth, error: authError } = await db.auth.getUser(token);
    if (authError || !auth.user) return json({ error: "Unauthorized" }, 401);
    // Evaluated as the caller: the Canvas role functions read auth.uid().
    const asUser = createClient(supabaseUrl, serviceKey, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const body = await req.json().catch(() => null);
    if (!body || !UUID.test(body.projectId) || !UUID.test(body.orgId)) return json({ error: "Invalid project scope" }, 400);
    const { data: project } = await db.from("projects").select("id").eq("id", body.projectId).eq("org_id", body.orgId).maybeSingle();
    if (!project) return json({ error: "Project not found" }, 404);
    const config = readCreativeCanvasConfig((key) => Deno.env.get(key));

    if (body.action === "models") {
      const { data: canView } = await asUser.rpc("can_view_creative_project", { target_project_id: body.projectId });
      if (canView !== true) return json({ error: "Forbidden" }, 403);
      const spend = await monthSpend(db, body.orgId);
      return json({ enabled: Boolean(falKey), maxSeconds: MAX_VIDEO_SECONDS, models: videoCatalog(), budget: { ...spend, softLimitUsd: config.monthlyBudgetUsd } });
    }

    if (body.action === "check") {
      if (!UUID.test(body.canvasId)) return json({ error: "Invalid canvas" }, 400);
      const { data: canView } = await asUser.rpc("can_view_creative_project", { target_project_id: body.projectId });
      if (canView !== true) return json({ error: "Forbidden" }, 403);
      // A job whose function died between saving it and handing it to fal never started.
      await db.from("ai_generations")
        .update({ status: "failed", error_code: "NOT_STARTED", error_message: "The clip was never started. Try again." })
        .eq("canvas_id", body.canvasId).eq("provider", "fal").eq("status", "queued").is("provider_job", null)
        .lt("created_at", new Date(Date.now() - 10 * 60_000).toISOString());
      if (!falKey) return json({ checked: 0 });
      const { data: open } = await db.from("ai_generations").select("id")
        .eq("canvas_id", body.canvasId).eq("project_id", body.projectId).eq("provider", "fal").eq("status", "processing")
        .or(`job_checked_at.is.null,job_checked_at.lt.${new Date(Date.now() - CHECK_EVERY_MS).toISOString()}`)
        .order("created_at").limit(6);
      for (const job of open ?? []) scheduleBackground(finishJob(db, falKey, job.id));
      return json({ checked: open?.length ?? 0 });
    }

    if (body.action !== "submit") return json({ error: "Unknown action" }, 400);
    if (!UUID.test(body.canvasId) || !UUID.test(body.sourceAssetId)) return json({ error: "Choose a picture on the canvas to animate" }, 400);
    if (!text(body.idempotencyKey, 160) || body.idempotencyKey.length < 8) return json({ error: "Invalid idempotency key" }, 400);
    if (!text(body.shot, 2000) || !body.shot.trim()) return json({ error: "Describe what happens in the shot, in under 2,000 characters" }, 400);
    if ((body.dialogue != null && !text(body.dialogue, 500)) || (body.speaker != null && !text(body.speaker, 80))) return json({ error: "Keep the spoken line under 500 characters" }, 400);
    const { data: canEdit } = await asUser.rpc("can_edit_creative_project", { target_project_id: body.projectId });
    if (canEdit !== true) return json({ error: "Forbidden" }, 403);
    const { data: canvas } = await db.from("creative_canvases").select("id").eq("id", body.canvasId).eq("project_id", body.projectId).eq("org_id", body.orgId).maybeSingle();
    if (!canvas) return json({ error: "Canvas not found" }, 404);

    const { data: existing } = await db.from("ai_generations").select(GENERATION_FIELDS).eq("user_id", auth.user.id).eq("idempotency_key", body.idempotencyKey).maybeSingle();
    if (existing) return json({ generation: existing, replayed: true });
    if (!falKey) return json({ error: "Video is not connected yet. Add the FAL_KEY secret to the Supabase project.", code: "PROVIDER_UNAVAILABLE" }, 503);

    const model = videoModel(String(body.model ?? ""));
    const audio = model ? hasAudio(model, body.audio === true) : false;
    const dialogue = typeof body.dialogue === "string" ? body.dialogue.trim() : "";
    if (dialogue && !audio) return json({ error: "Turn sound on to hear the line" }, 400);
    const prompt = shotPrompt(String(body.shot ?? ""), dialogue, typeof body.speaker === "string" ? body.speaker : undefined);
    const resolution = body.resolution as VideoResolution;
    const durationSeconds = Number(body.durationSeconds);
    const problem = videoRequestProblem(model, { prompt, durationSeconds, resolution, audio });
    if (problem || !model) return json({ error: problem ?? "Choose a video model" }, 400);

    const { data: source } = await db.from("creative_assets").select("id, storage_path, mime_type")
      .eq("id", body.sourceAssetId).eq("project_id", body.projectId).is("deleted_at", null).maybeSingle();
    if (!source || !String(source.mime_type).startsWith("image/")) return json({ error: "That picture is no longer available" }, 404);

    const minuteAgo = new Date(Date.now() - 60_000).toISOString();
    const { count: recent } = await db.from("ai_generations").select("id", { count: "exact", head: true }).eq("user_id", auth.user.id).gte("created_at", minuteAgo);
    if ((recent ?? 0) >= config.maxRequestsPerMinute) return json({ error: "Creative Canvas request limit reached. Try again in a minute.", code: "RATE_LIMITED" }, 429);
    const maxJobs = Number(Deno.env.get("CREATIVE_CANVAS_MAX_VIDEO_JOBS")) > 0 ? Number(Deno.env.get("CREATIVE_CANVAS_MAX_VIDEO_JOBS")) : 4;
    const { count: rendering } = await db.from("ai_generations").select("id", { count: "exact", head: true })
      .eq("org_id", body.orgId).eq("provider", "fal").in("status", ["queued", "processing"]);
    if ((rendering ?? 0) >= maxJobs) return json({ error: `${rendering} clips are already rendering. Wait for one to finish.`, code: "RATE_LIMITED" }, 429);

    const estimateUsd = estimateVideoCost(model, durationSeconds, resolution, audio);
    const spend = await monthSpend(db, body.orgId);
    if (spend.spentUsd + spend.pendingUsd + estimateUsd > config.monthlyBudgetUsd) {
      const used = (spend.spentUsd + spend.pendingUsd).toFixed(2);
      return json({ error: `This clip (about $${estimateUsd.toFixed(2)}) would pass this month's Canvas budget: $${used} of $${config.monthlyBudgetUsd.toFixed(2)} is used or rendering.`, code: "BUDGET_REACHED" }, 402);
    }

    const { data: generation, error: insertError } = await db.from("ai_generations").insert({
      project_id: body.projectId, canvas_id: body.canvasId, org_id: body.orgId, user_id: auth.user.id,
      provider: "fal", model: model.endpoint, operation: "generate_video", status: "queued",
      original_instruction: String(body.shot).trim(), enhanced_prompt: prompt,
      normalized_request: { operation: "generate_video", model: model.id, durationSeconds, resolution, audio, dialogue: dialogue || null, speaker: body.speaker ?? null, sourceAssetId: source.id },
      reference_asset_ids: [source.id], estimated_cost_usd: estimateUsd, idempotency_key: body.idempotencyKey,
    }).select("id").single();
    if (insertError?.code === "23505") {
      const { data: replay } = await db.from("ai_generations").select(GENERATION_FIELDS).eq("user_id", auth.user.id).eq("idempotency_key", body.idempotencyKey).single();
      return json({ generation: replay, replayed: true });
    }
    if (insertError) throw insertError;
    generationId = generation.id;

    const { data: signed } = await db.storage.from(BUCKET).createSignedUrl(source.storage_path, SOURCE_LINK_SECONDS);
    if (!signed?.signedUrl) throw Object.assign(new Error("The picture could not be shared with fal"), { code: "SOURCE_LINK_FAILED" });
    const callback = `${supabaseUrl}/functions/v1/creative-canvas-video?webhook=${generation.id}.${await webhookSignature(serviceKey, generation.id)}`;
    const submitted = await falRequest(`${FAL_QUEUE}${model.endpoint}?fal_webhook=${encodeURIComponent(callback)}`, falKey, {
      method: "POST",
      body: JSON.stringify(model.input({ imageUrl: signed.signedUrl, prompt, durationSeconds, resolution, audio })),
      headers: { "X-Fal-Object-Lifecycle-Preference": JSON.stringify({ expiration_duration_seconds: FAL_KEEP_SECONDS }) },
    });
    if (!submitted.ok) {
      throw Object.assign(new Error(`fal refused the clip: ${falMessage(submitted.body, `error ${submitted.status}`)}`), { code: "PROVIDER_REJECTED", status: 502 });
    }
    const { request_id: requestId, status_url: statusUrl, response_url: responseUrl, cancel_url: cancelUrl } = submitted.body ?? {};
    if (typeof requestId !== "string" || !onFalQueue(statusUrl) || !onFalQueue(responseUrl)) {
      throw Object.assign(new Error("fal accepted the clip but did not say where to find it"), { code: "PROVIDER_RESPONSE_INVALID", status: 502 });
    }
    const { data: started } = await db.from("ai_generations").update({
      status: "processing", provider_request_id: requestId, job_checked_at: new Date().toISOString(),
      provider_job: { endpoint: model.endpoint, requestId, statusUrl, responseUrl, cancelUrl: onFalQueue(cancelUrl) ? cancelUrl : null },
    }).eq("id", generation.id).select(GENERATION_FIELDS).single();
    return json({ generation: started, estimateUsd });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The clip could not be started";
    console.error("Creative Canvas video request failed", { generationId, code: (error as any)?.code });
    if (generationId) await failJob(db, generationId, String((error as any)?.code ?? "SUBMIT_FAILED"), message).catch(() => null);
    return json({ error: message, code: (error as any)?.code ?? "SUBMIT_FAILED" }, (error as any)?.status ?? 500);
  }
});

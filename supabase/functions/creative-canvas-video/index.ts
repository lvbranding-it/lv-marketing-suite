// Animates a picture on a canvas into a video clip, through fal; or, for a
// model that can, makes a clip around characters from their sheets alone.
//
// A clip takes minutes, so nothing waits for it. `submit` checks the budget,
// queues the job at fal and returns. fal calls this function back when the
// job ends, and the page asks (`check`) every so often while a clip is
// pending, in case a callback is lost. Either way the call is only a nudge:
// the function asks fal itself, with the key, whether the job is done and
// downloads the clip from the result fal gives it, so a forged callback
// cannot plant a file. The clip is copied into the private Canvas bucket,
// registered as an asset made from the picture (or the first sheet), and
// charged to the ledger.

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { estimateCost, readCreativeCanvasConfig, routeProvider } from "../_shared/creative-canvas/config.ts";
import { createProvider } from "../_shared/creative-canvas/providers.ts";
import { MAX_CHARACTERS, MAX_KEYFRAMES, MAX_SHOTS, MAX_VIDEO_SECONDS, VIDEO_ASPECTS, estimateVideoCost, hasAudio, introduceCharacters, shotPrompt, videoCatalog, videoEndpoint, videoModel, videoRequestProblem, withCharacterElements, type VideoAspect, type VideoResolution, type VideoShot } from "../_shared/creative-canvas/video-models.ts";
import { APPROACH_GUIDES, DIRECTION_SYSTEM, MAX_FRAMES, VIDEO_APPROACHES, directionPrompt, parseDirection, type DirectionInput, type ShotMode, type VideoApproach } from "../_shared/creative-canvas/video-direction.ts";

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

/** The browser sends each picture shrunk to about 1024 px as a data URL; the shot writer only reads them. */
const IMAGE_DATA_URL = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
const MAX_DIRECTION_IMAGE = 2_000_000;
const SHOT_MODES: ShotMode[] = ["single", "frames", "multishot", "keyframes"];

/** What the shot writer was asked for, checked; or why it cannot be written. */
function readDirectionRequest(body: any): string | { input: Omit<DirectionInput, "brand">; images: string[]; modelId: string } {
  if (!VIDEO_APPROACHES.includes(body.approach)) return "Choose an approach";
  if (!SHOT_MODES.includes(body.mode)) return "Choose how the shots are made";
  const model = videoModel(String(body.model ?? ""));
  if (!model) return "Choose a video model";
  const durationSeconds = Number(body.durationSeconds);
  if (!model.durations.includes(durationSeconds)) return `${model.label} makes clips of ${model.durations.join(", ")} seconds here`;
  if (body.mode === "multishot" && !model.multiShot) return `${model.label} makes one shot per clip`;
  const frames: any[] = Array.isArray(body.frames) ? body.frames : [];
  const most = body.mode === "keyframes" ? MAX_KEYFRAMES : MAX_FRAMES;
  if (frames.length > most || frames.some((frame) => !text(frame?.title ?? "", 200) || !text(frame?.notes ?? "", 2000))) return `Choose 1 to ${most} pictures`;
  const characters: any[] = Array.isArray(body.characters) ? body.characters : [];
  if (characters.length > MAX_CHARACTERS + 1 || characters.some((character) => !text(character?.name, 80) || !character.name.trim() || !text(character?.notes ?? "", 2000))) return "Name each character, up to four";
  const sheets = characters.filter((character) => character.hasSheet === true).length;
  if (sheets > MAX_CHARACTERS) return `Use up to ${MAX_CHARACTERS} character sheets`;
  // No picture: the clip starts from the character sheets alone.
  if (!frames.length) {
    if (!sheets) return `Choose 1 to ${MAX_FRAMES} pictures, or a character sheet`;
    if (!model.fromCharacters) return `${model.label} needs a picture to start from`;
    if (body.mode === "frames" || body.mode === "keyframes") return "A storyboard needs at least two frames";
  } else if (body.mode === "keyframes") {
    if (frames.length < 2) return "A clip through several pictures needs at least two";
    if (frames.length > model.keyframes) return model.keyframes > 1 ? `${model.label} passes through up to ${model.keyframes} pictures in one clip` : `${model.label} starts a clip from one picture`;
  } else if (body.mode === "frames" ? frames.length < 2 : frames.length !== 1) return body.mode === "frames" ? "A storyboard needs at least two frames" : "Choose one picture";
  const notes: any[] = Array.isArray(body.notes) ? body.notes : [];
  if (notes.length > 12 || notes.some((note) => !text(note?.type, 40) || !text(note?.title ?? "", 200) || !text(note?.text, 3000))) return "Too many canvas notes";
  const images: any[] = Array.isArray(body.images) ? body.images : [];
  if (images.length !== frames.length + sheets || images.some((image) => typeof image !== "string" || image.length > MAX_DIRECTION_IMAGE || !IMAGE_DATA_URL.test(image))) return "The pictures could not be read";
  return {
    modelId: model.id,
    images,
    input: {
      approach: body.approach, mode: body.mode, modelLabel: model.label,
      // Room left in a multi-shot shot for its spoken line, which is merged into it.
      // A clip through several pictures describes every move between them.
      shotLimit: body.mode === "multishot" ? model.shotPromptLimit - 150 : body.mode === "keyframes" ? 1400 : 900,
      durationSeconds, audio: hasAudio(model, body.audio === true), language: body.language === "es" ? "es" : "en",
      frames: frames.map((frame) => ({ title: String(frame.title ?? ""), notes: String(frame.notes ?? "") })),
      characters: characters.map((character) => ({ name: character.name.trim(), notes: String(character.notes ?? ""), hasSheet: character.hasSheet === true })),
      notes: notes.map((note) => ({ type: note.type, title: String(note.title ?? ""), text: note.text })),
    },
  };
}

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

    if (!["submit", "direct"].includes(body.action)) return json({ error: "Unknown action" }, 400);
    if (!UUID.test(body.canvasId)) return json({ error: "Invalid canvas" }, 400);
    if (!text(body.idempotencyKey, 160) || body.idempotencyKey.length < 8) return json({ error: "Invalid idempotency key" }, 400);
    const { data: canEdit } = await asUser.rpc("can_edit_creative_project", { target_project_id: body.projectId });
    if (canEdit !== true) return json({ error: "Forbidden" }, 403);
    const { data: canvas } = await db.from("creative_canvases").select("id").eq("id", body.canvasId).eq("project_id", body.projectId).eq("org_id", body.orgId).maybeSingle();
    if (!canvas) return json({ error: "Canvas not found" }, 404);
    const minuteAgo = new Date(Date.now() - 60_000).toISOString();
    const { count: recent } = await db.from("ai_generations").select("id", { count: "exact", head: true }).eq("user_id", auth.user.id).gte("created_at", minuteAgo);

    if (body.action === "direct") {
      const { data: earlier } = await db.from("ai_generations").select("status, output_text").eq("user_id", auth.user.id).eq("idempotency_key", body.idempotencyKey).maybeSingle();
      if (earlier?.status === "completed" && earlier.output_text) return json({ direction: JSON.parse(earlier.output_text), replayed: true });
      if ((recent ?? 0) >= config.maxRequestsPerMinute) return json({ error: "Creative Canvas request limit reached. Try again in a minute.", code: "RATE_LIMITED" }, 429);
      const request = readDirectionRequest(body);
      if (typeof request === "string") return json({ error: request }, 400);
      const spend = await monthSpend(db, body.orgId);
      if (spend.spentUsd + spend.pendingUsd >= config.monthlyBudgetUsd) return json({ error: "This month's Canvas budget is used up.", code: "BUDGET_REACHED" }, 402);
      const providerConfig = routeProvider(config, "visual_critique");
      const { data: brandRecord } = await db.from("brand_contexts").select("content").eq("project_id", body.projectId).maybeSingle();
      const brand = Object.fromEntries(Object.entries((brandRecord?.content ?? {}) as Record<string, unknown>).filter(([, value]) => typeof value === "string" && value.trim())) as Record<string, string>;
      const input: DirectionInput = { ...request.input, brand };
      const prompt = directionPrompt(input);
      const { data: generation, error: insertError } = await db.from("ai_generations").insert({
        project_id: body.projectId, canvas_id: body.canvasId, org_id: body.orgId, user_id: auth.user.id,
        provider: providerConfig.id, model: providerConfig.textModel, operation: "direct_video", status: "processing",
        original_instruction: `${APPROACH_GUIDES[input.approach].label} · ${input.mode} · ${input.frames.length ? `${input.frames.length} picture${input.frames.length === 1 ? "" : "s"}` : "from character sheets"}`,
        system_instructions: DIRECTION_SYSTEM, enhanced_prompt: prompt,
        normalized_request: { operation: "direct_video", approach: input.approach, mode: input.mode, model: request.modelId, durationSeconds: input.durationSeconds, audio: input.audio, language: input.language },
        context_manifest: { frames: input.frames.length, characters: input.characters.length, notes: input.notes.map((note) => note.title), brandFields: Object.keys(brand) },
        idempotency_key: body.idempotencyKey,
      }).select("id").single();
      if (insertError) throw insertError;
      generationId = generation.id;
      const provider = createProvider(providerConfig.id, providerConfig, (key) => Deno.env.get(key));
      const result = await provider.generateText({ system: DIRECTION_SYSTEM, prompt, images: request.images, signal: AbortSignal.timeout(config.timeoutMs) });
      const direction = parseDirection(result.outputText ?? "", input);
      const cost = estimateCost(result.provider, "visual_critique", result.inputTokens, result.outputTokens);
      await db.from("ai_generations").update({
        status: "completed", output_text: JSON.stringify(direction), input_tokens: result.inputTokens ?? null, output_tokens: result.outputTokens ?? null,
        estimated_cost_usd: cost, duration_ms: result.durationMs, provider_request_id: result.providerRequestId ?? null,
      }).eq("id", generation.id);
      await db.from("ai_usage_ledger").insert({ organization_id: body.orgId, project_id: body.projectId, user_id: auth.user.id, generation_id: generation.id, provider: result.provider, model: result.model, usage_type: "vision", quantity: 1, estimated_cost_usd: cost });
      return json({ direction, costUsd: cost });
    }

    // No picture means the clip starts from the character sheets alone.
    if (body.sourceAssetId != null && !UUID.test(body.sourceAssetId)) return json({ error: "Choose a picture on the canvas to animate" }, 400);
    const { data: existing } = await db.from("ai_generations").select(GENERATION_FIELDS).eq("user_id", auth.user.id).eq("idempotency_key", body.idempotencyKey).maybeSingle();
    if (existing) return json({ generation: existing, replayed: true });
    if (!falKey) return json({ error: "Video is not connected yet. Add the FAL_KEY secret to the Supabase project.", code: "PROVIDER_UNAVAILABLE" }, 503);

    const model = videoModel(String(body.model ?? ""));
    const audio = model ? hasAudio(model, body.audio === true) : false;
    const resolution = body.resolution as VideoResolution;
    const durationSeconds = Number(body.durationSeconds);
    const fromPicture = body.sourceAssetId != null;
    const aspectRatio = !fromPicture && VIDEO_ASPECTS.includes(body.aspectRatio) ? body.aspectRatio as VideoAspect : undefined;
    const approach = VIDEO_APPROACHES.includes(body.approach) ? body.approach as VideoApproach : null;
    const sequence = body.sequence && text(body.sequence.id, 80) && Number.isInteger(body.sequence.step) && Number.isInteger(body.sequence.total) && body.sequence.step >= 1 && body.sequence.step <= body.sequence.total && body.sequence.total <= MAX_FRAMES
      ? { id: body.sequence.id, step: body.sequence.step, total: body.sequence.total } : null;

    // Characters are held from their sheets only by a model that can; for the
    // others the shot writer already described them in the directions.
    if (body.characters != null && (!Array.isArray(body.characters) || body.characters.length > MAX_CHARACTERS || body.characters.some((item: any) => !UUID.test(item?.assetId) || !text(item?.name, 80)))) {
      return json({ error: `Choose up to ${MAX_CHARACTERS} characters` }, 400);
    }
    const characters: Array<{ assetId: string; name: string }> = model?.characterLock ? body.characters ?? [] : [];
    // The pictures a clip passes through after the first, in order, the last being where it ends.
    if (body.keyframeAssetIds != null && (!Array.isArray(body.keyframeAssetIds) || body.keyframeAssetIds.length > MAX_KEYFRAMES - 1 || body.keyframeAssetIds.some((id: unknown) => typeof id !== "string" || !UUID.test(id)))) {
      return json({ error: `Choose up to ${MAX_KEYFRAMES} pictures for one clip` }, 400);
    }
    const keyframeIds: string[] = body.keyframeAssetIds ?? [];
    const names = characters.map((character) => character.name);
    const lineFor = (shot: any) => {
      if ((shot?.dialogue != null && !text(shot.dialogue, 500)) || (shot?.speaker != null && !text(shot.speaker, 80))) throw Object.assign(new Error("Keep each spoken line under 500 characters"), { status: 400 });
      const dialogue = typeof shot?.dialogue === "string" ? shot.dialogue.trim() : "";
      if (dialogue && !audio) throw Object.assign(new Error("Turn sound on to hear the lines"), { status: 400 });
      return withCharacterElements(shotPrompt(String(shot?.shot ?? ""), dialogue, typeof shot?.speaker === "string" ? shot.speaker : undefined), names);
    };
    let prompt = "";
    let shots: VideoShot[] | undefined;
    if (body.shots != null) {
      if (!Array.isArray(body.shots) || body.shots.length > MAX_SHOTS || body.shots.some((shot: any) => !text(shot?.shot, 1000) || !shot.shot.trim())) return json({ error: "Describe every shot" }, 400);
      shots = body.shots.map((shot: any) => ({ prompt: lineFor(shot), durationSeconds: Number(shot.durationSeconds) }));
    } else {
      if (!text(body.shot, 2000) || !body.shot.trim()) return json({ error: "Describe what happens in the shot, in under 2,000 characters" }, 400);
      prompt = lineFor(body);
    }
    if (!fromPicture) {
      const introduced = introduceCharacters(shots ? shots.map((shot) => shot.prompt) : [prompt], names.length);
      if (shots) shots = shots.map((shot, index) => ({ ...shot, prompt: introduced[index] }));
      else prompt = introduced[0];
    }
    // Stand-ins for the links, which are only made once the request is known to be sound.
    const problem = videoRequestProblem(model, { imageUrl: fromPicture ? "" : undefined, aspectRatio, prompt, durationSeconds, resolution, audio, shots, characterUrls: characters.map(() => ""), keyframeUrls: keyframeIds.map(() => "") });
    if (problem || !model) return json({ error: problem ?? "Choose a video model" }, 400);
    const endpoint = videoEndpoint(model, { characterUrls: characters.map(() => "") });

    const { data: source } = fromPicture
      ? await db.from("creative_assets").select("id, storage_path, mime_type")
        .eq("id", body.sourceAssetId).eq("project_id", body.projectId).is("deleted_at", null).maybeSingle()
      : { data: null };
    if (fromPicture && (!source || !String(source.mime_type).startsWith("image/"))) return json({ error: "That picture is no longer available" }, 404);
    const sheetIds = characters.map((character) => character.assetId);
    const { data: sheets } = sheetIds.length
      ? await db.from("creative_assets").select("id, storage_path, mime_type").eq("project_id", body.projectId).is("deleted_at", null).in("id", sheetIds)
      : { data: [] as any[] };
    if ((sheets ?? []).length !== new Set(sheetIds).size || (sheets ?? []).some((sheet: any) => !String(sheet.mime_type).startsWith("image/"))) return json({ error: "A character sheet is no longer available" }, 404);
    // The same picture may come round twice, a loop ending where it began, so it is looked up once.
    const { data: keyframes } = keyframeIds.length
      ? await db.from("creative_assets").select("id, storage_path, mime_type").eq("project_id", body.projectId).is("deleted_at", null).in("id", [...new Set(keyframeIds)])
      : { data: [] as any[] };
    if ((keyframes ?? []).length !== new Set(keyframeIds).size || (keyframes ?? []).some((frame: any) => !String(frame.mime_type).startsWith("image/"))) return json({ error: "A picture in the clip is no longer available" }, 404);

    // Clips only: the shot writer's requests must not use up the minute a storyboard needs.
    const { count: recentClips } = await db.from("ai_generations").select("id", { count: "exact", head: true }).eq("user_id", auth.user.id).eq("provider", "fal").gte("created_at", minuteAgo);
    if ((recentClips ?? 0) >= Math.max(config.maxRequestsPerMinute, MAX_FRAMES + 2)) return json({ error: "Creative Canvas request limit reached. Try again in a minute.", code: "RATE_LIMITED" }, 429);
    // Eight by default: a storyboard starts one clip per frame. fal queues past its own concurrency.
    const maxJobs = Number(Deno.env.get("CREATIVE_CANVAS_MAX_VIDEO_JOBS")) > 0 ? Number(Deno.env.get("CREATIVE_CANVAS_MAX_VIDEO_JOBS")) : MAX_FRAMES;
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
      provider: "fal", model: endpoint, operation: "generate_video", status: "queued",
      original_instruction: (shots ? body.shots.map((shot: any) => String(shot.shot).trim()).join(" / ") : String(body.shot).trim()).slice(0, 4000),
      enhanced_prompt: shots ? shots.map((shot, index) => `Shot ${index + 1} (${shot.durationSeconds}s): ${shot.prompt}`).join("\n\n") : prompt,
      normalized_request: { operation: "generate_video", model: model.id, approach, durationSeconds, resolution, audio, shots: shots?.length ?? null, characters: names, sequence, sourceAssetId: source?.id ?? null, keyframes: keyframeIds.length ? keyframeIds.length + 1 : null, aspectRatio: aspectRatio ?? null },
      // The clip is registered as made from the first of these: the picture, or the first sheet.
      reference_asset_ids: [...(source ? [source.id] : []), ...keyframeIds, ...sheetIds], estimated_cost_usd: estimateUsd, idempotency_key: body.idempotencyKey,
    }).select("id").single();
    if (insertError?.code === "23505") {
      const { data: replay } = await db.from("ai_generations").select(GENERATION_FIELDS).eq("user_id", auth.user.id).eq("idempotency_key", body.idempotencyKey).single();
      return json({ generation: replay, replayed: true });
    }
    if (insertError) throw insertError;
    generationId = generation.id;

    const signedLink = async (path: string) => {
      const { data: signed } = await db.storage.from(BUCKET).createSignedUrl(path, SOURCE_LINK_SECONDS);
      if (!signed?.signedUrl) throw Object.assign(new Error("The pictures could not be shared with fal"), { code: "SOURCE_LINK_FAILED" });
      return signed.signedUrl as string;
    };
    const imageUrl = source ? await signedLink(source.storage_path) : undefined;
    // In the characters' order, so @Element1 is the first character named.
    const sheetById = new Map<string, string>((sheets ?? []).map((sheet: any) => [sheet.id, sheet.storage_path]));
    const characterUrls = await Promise.all(sheetIds.map((id) => signedLink(sheetById.get(id)!)));
    const keyframeById = new Map<string, string>((keyframes ?? []).map((frame: any) => [frame.id, frame.storage_path]));
    const keyframeUrls = await Promise.all(keyframeIds.map((id) => signedLink(keyframeById.get(id)!)));
    const callback = `${supabaseUrl}/functions/v1/creative-canvas-video?webhook=${generation.id}.${await webhookSignature(serviceKey, generation.id)}`;
    const submitted = await falRequest(`${FAL_QUEUE}${endpoint}?fal_webhook=${encodeURIComponent(callback)}`, falKey, {
      method: "POST",
      body: JSON.stringify(model.input({ imageUrl, aspectRatio, prompt, durationSeconds, resolution, audio, shots, characterUrls, keyframeUrls })),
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
      provider_job: { endpoint, requestId, statusUrl, responseUrl, cancelUrl: onFalQueue(cancelUrl) ? cancelUrl : null },
    }).eq("id", generation.id).select(GENERATION_FIELDS).single();
    return json({ generation: started, estimateUsd });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The clip could not be started";
    console.error("Creative Canvas video request failed", { generationId, code: (error as any)?.code });
    if (generationId) await failJob(db, generationId, String((error as any)?.code ?? "SUBMIT_FAILED"), message).catch(() => null);
    return json({ error: message, code: (error as any)?.code ?? "SUBMIT_FAILED" }, (error as any)?.status ?? 500);
  }
});

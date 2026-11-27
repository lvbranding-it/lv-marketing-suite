import { useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/hooks/useAuth";
import { useOrg } from "@/hooks/useOrg";
import type { BrandContext, CreativeAspect, CreativeAsset, CreativeCanvasRecord, CreativeDecision, CreativeGeneration, CreativeOperation, CreativeProvider, ProviderStatus, VideoModelOption } from "@/lib/creative-canvas/types";
import { sanitizeCreativeFilename, validateCreativeUpload } from "@/lib/creative-canvas/types";
import { creativeFunctionError } from "@/lib/creative-canvas/function-error";

const db = supabase as any;
export const CREATIVE_ASSET_BUCKET = "creative-canvas-assets";

/**
 * Every client project in the workspace, each with the canvases opened on it.
 *
 * Projects without a canvas are included deliberately: a canvas can be started
 * on any client already in the pipeline, so the picker needs to see them.
 */
export function useCreativeProjects() {
  const { org } = useOrg();
  return useQuery({
    queryKey: ["creative-projects", org?.id], enabled: !!org,
    queryFn: async () => {
      const { data, error } = await db.from("projects").select("*, creative_canvases(*)").eq("org_id", org!.id).order("updated_at", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

/**
 * Opens a canvas on a client project that already exists.
 *
 * The brand context is seeded server-side from that client's brand snapshot, so
 * the Brand tab arrives filled in rather than blank.
 */
export function useOpenCanvasForProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (values: { projectId: string; canvasName?: string }) => {
      const { data, error } = await db.rpc("create_canvas_for_project", {
        target_project_id: values.projectId,
        canvas_name: values.canvasName?.trim() || "Main canvas",
      });
      if (error) throw error;
      const created = data?.[0];
      if (!created?.canvas_id) throw new Error("Canvas was not created");
      return { projectId: created.project_id as string, canvasId: created.canvas_id as string };
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["creative-projects"] }),
  });
}

export function useCreativeCanvas(canvasId?: string) {
  return useQuery({
    queryKey: ["creative-canvas", canvasId], enabled: !!canvasId,
    queryFn: async () => {
      const { data, error } = await db.from("creative_canvases").select("*, projects(id,name,client_name,description,marketing_context)").eq("id", canvasId).single();
      if (error) throw error;
      return data as CreativeCanvasRecord & { projects: { id: string; name: string; client_name: string | null; description: string | null; marketing_context: Record<string, unknown> } };
    },
  });
}

export function useCreateCreativeProject() {
  const { org } = useOrg(); const { user } = useAuth(); const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (values: { name: string; clientName?: string; description?: string }) => {
      if (!org || !user) throw new Error("Not authenticated");
      const { data, error } = await db.rpc("create_creative_canvas_project", { target_org_id: org.id, project_name: values.name, client_name: values.clientName || null, project_description: values.description || null });
      if (error) throw error;
      const created = data?.[0];
      if (!created?.project_id || !created?.canvas_id) throw new Error("Project was not created");
      return { project: { id: created.project_id }, canvas: { id: created.canvas_id } as CreativeCanvasRecord };
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["creative-projects"] }),
  });
}

export function useSaveCreativeCanvas(canvas?: CreativeCanvasRecord) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (sceneDocument: Record<string, unknown>) => {
      if (!canvas) throw new Error("Canvas is unavailable");
      const { data, error } = await db.from("creative_canvases").update({ scene_document: sceneDocument, scene_version: canvas.scene_version + 1 }).eq("id", canvas.id).eq("scene_version", canvas.scene_version).select().maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("This canvas changed elsewhere. Refresh before saving again.");
      return data as CreativeCanvasRecord;
    },
    onSuccess: (saved) => queryClient.setQueryData(["creative-canvas", saved.id], (previous: any) => previous ? { ...previous, ...saved } : saved),
  });
}

export function useBrandContext(projectId?: string) {
  return useQuery({ queryKey: ["creative-brand-context", projectId], enabled: !!projectId, queryFn: async () => {
    const { data, error } = await db.from("brand_contexts").select("*").eq("project_id", projectId).maybeSingle(); if (error) throw error; return data as { id: string; content: BrandContext; version: number } | null;
  }});
}

export function useSaveBrandContext(projectId?: string, orgId?: string) {
  const { user } = useAuth(); const queryClient = useQueryClient();
  return useMutation({ mutationFn: async (content: BrandContext) => {
    if (!projectId || !orgId || !user) throw new Error("Project is unavailable");
    const { data, error } = await db.from("brand_contexts").upsert({ project_id: projectId, org_id: orgId, content, created_by: user.id }, { onConflict: "project_id" }).select().single(); if (error) throw error; return data;
  }, onSuccess: () => queryClient.invalidateQueries({ queryKey: ["creative-brand-context", projectId] }) });
}

export function useCreativeAssets(projectId?: string) {
  return useQuery({ queryKey: ["creative-assets", projectId], enabled: !!projectId, queryFn: async () => {
    const { data, error } = await db.from("creative_assets").select("*").eq("project_id", projectId).is("deleted_at", null).order("created_at", { ascending: false }); if (error) throw error;
    const assets = (data ?? []) as CreativeAsset[];
    return Promise.all(assets.map(async (asset) => { const { data: signed } = await supabase.storage.from(CREATIVE_ASSET_BUCKET).createSignedUrl(asset.storage_path, 3600); return { ...asset, signedUrl: signed?.signedUrl }; }));
  }});
}

async function imageDimensions(file: File) {
  const bitmap = await createImageBitmap(file); const dimensions = { width: bitmap.width, height: bitmap.height }; bitmap.close(); return dimensions;
}

export function useUploadCreativeAsset(projectId?: string, orgId?: string) {
  const { user } = useAuth(); const queryClient = useQueryClient();
  return useMutation({ mutationFn: async ({ file, sourceType = "upload" }: { file: File; sourceType?: "upload" | "reference" }) => {
    if (!projectId || !orgId || !user) throw new Error("Project is unavailable");
    const validation = validateCreativeUpload(file); if (validation) throw new Error(validation);
    const dimensions = await imageDimensions(file);
    const path = `${orgId}/${projectId}/uploads/${crypto.randomUUID()}-${sanitizeCreativeFilename(file.name)}`;
    const { error: uploadError } = await supabase.storage.from(CREATIVE_ASSET_BUCKET).upload(path, file, { contentType: file.type, upsert: false }); if (uploadError) throw uploadError;
    const { data, error } = await db.from("creative_assets").insert({ project_id: projectId, org_id: orgId, storage_path: path, original_filename: file.name, mime_type: file.type, file_size: file.size, width: dimensions.width, height: dimensions.height, source_type: sourceType, created_by: user.id }).select().single();
    if (error) { await supabase.storage.from(CREATIVE_ASSET_BUCKET).remove([path]); throw error; }
    await db.from("asset_versions").insert({ asset_id: data.id, storage_path: path, version_number: 1, created_by: user.id });
    const { data: signed } = await supabase.storage.from(CREATIVE_ASSET_BUCKET).createSignedUrl(path, 3600); return { ...data, signedUrl: signed?.signedUrl } as CreativeAsset;
  }, onSuccess: () => queryClient.invalidateQueries({ queryKey: ["creative-assets", projectId] }) });
}

export function useCreativeGenerations(canvasId?: string) {
  return useQuery({ queryKey: ["creative-generations", canvasId], enabled: !!canvasId, refetchInterval: (query) => {
    const active = ((query.state.data as CreativeGeneration[] | undefined) ?? []).filter((item) => ["queued", "processing"].includes(item.status));
    // A clip renders for minutes; asking every 2 seconds would be thousands of reads for one video.
    return !active.length ? false : active.some((item) => item.provider !== "fal") ? 2000 : 10_000;
  }, queryFn: async () => {
    const { data, error } = await db.from("ai_generations").select("id,provider,model,operation,status,original_instruction,output_text,output_asset_id,estimated_cost_usd,duration_ms,error_message,created_at").eq("canvas_id", canvasId).order("created_at", { ascending: false }).limit(100); if (error) throw error; return data as CreativeGeneration[];
  }});
}

export function useCreativeProviderStatus() {
  return useQuery({ queryKey: ["creative-provider-status"], staleTime: 60_000, retry: false, queryFn: async () => {
    const { data, error } = await supabase.functions.invoke("creative-canvas-generate", { body: { action: "provider_status" } });
    if (error) throw await creativeFunctionError(error); return (data?.providers ?? []) as ProviderStatus[];
  }});
}

export function useGenerateCreative() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: async (request: { projectId: string; canvasId: string; orgId: string; operation: CreativeOperation; instruction: string; provider: CreativeProvider; idempotencyKey: string; selectedNodes: unknown[]; brandContext?: BrandContext; referenceAssetIds?: string[]; visionImages?: string[]; language?: "en" | "es"; placement?: { x: number; y: number }; aspect?: CreativeAspect; series?: { id: string; label?: string; index?: number; total?: number }; command?: { commandId: string; trigger: string; values: Record<string, unknown> } }) => {
    const { data, error } = await supabase.functions.invoke("creative-canvas-generate", { body: request }); if (error) throw await creativeFunctionError(error); if (data?.error) throw new Error(data.error); return data as { generation: CreativeGeneration; asset?: CreativeAsset; budget?: { monthTotalUsd: number; softLimitUsd: number; warning: boolean } };
  }, onSettled: (_data, _error, variables) => { queryClient.invalidateQueries({ queryKey: ["creative-generations", variables.canvasId] }); queryClient.invalidateQueries({ queryKey: ["creative-assets", variables.projectId] }); } });
}

export interface PlanFramesRequest {
  projectId: string; canvasId: string; orgId: string; idempotencyKey: string;
  direction: string; avoid: string; count: number; aspect: string;
  pictures: Array<{ title: string; role: string; notes: string }>;
  /** The pictures, in order, shrunk for the planner (see visionImage). */
  images: string[];
  notes: Array<{ type: string; title: string; text: string }>;
}

/** Briefs each frame of a mood board from its pictures. A couple of cents; no picture is made. */
export function usePlanFrames() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: async (request: PlanFramesRequest) => {
    const { data, error } = await supabase.functions.invoke("creative-canvas-generate", { body: { action: "plan_frames", ...request } });
    if (error) throw await creativeFunctionError(error); if (data?.error) throw new Error(data.error);
    return data as { plan: { summary: string; frames: Array<{ title: string; brief: string; pictures: number[] }> }; costUsd?: number };
  }, onSettled: (_data, _error, variables) => { queryClient.invalidateQueries({ queryKey: ["creative-generations", variables.canvasId] }); } });
}

export interface VideoCatalog {
  enabled: boolean;
  maxSeconds: number;
  models: VideoModelOption[];
  budget: { spentUsd: number; pendingUsd: number; softLimitUsd: number };
}

/** The video models, and this month's Canvas spend so the cost can be weighed before it is spent. */
export function useVideoModels(projectId?: string, orgId?: string, enabled = true) {
  return useQuery({ queryKey: ["creative-video-models", projectId], enabled: !!projectId && !!orgId && enabled, staleTime: 15_000, retry: false, queryFn: async () => {
    const { data, error } = await supabase.functions.invoke("creative-canvas-video", { body: { action: "models", projectId, orgId } });
    if (error) throw await creativeFunctionError(error); if (data?.error) throw new Error(data.error); return data as VideoCatalog;
  }});
}

export interface AnimateShot { shot: string; dialogue?: string; speaker?: string; durationSeconds: number }

export interface AnimateRequest {
  projectId: string; canvasId: string; orgId: string;
  /** The picture the clip starts from; absent when it starts from the character sheets alone. */
  sourceAssetId?: string;
  /** The clip's shape, when there is no picture to set it. */
  aspectRatio?: string;
  model: string; durationSeconds: number; resolution: string; audio: boolean; idempotencyKey: string;
  approach: string;
  /** One shot: its direction and line. */
  shot?: string; dialogue?: string; speaker?: string;
  /** Several shots inside one clip, adding up to `durationSeconds`. */
  shots?: AnimateShot[];
  /** Sheets held as characters by a model that can, in @Element order. */
  characters?: Array<{ assetId: string; name: string }>;
  /** Pictures the clip passes through after `sourceAssetId`, in order; the last is where it ends. */
  keyframeAssetIds?: string[];
  /** Where this clip falls in a storyboard. */
  sequence?: { id: string; step: number; total: number };
}

export interface DirectedShot { prompt: string; dialogue: string | null; speaker: string | null; durationSeconds: number }

export interface DirectRequest {
  projectId: string; canvasId: string; orgId: string; idempotencyKey: string;
  approach: string; mode: string; model: string; durationSeconds: number; audio: boolean; language: "en" | "es";
  frames: Array<{ title: string; notes: string }>;
  characters: Array<{ name: string; notes: string; hasSheet: boolean }>;
  notes: Array<{ type: string; title: string; text: string }>;
  /** Frames, then character sheets, shrunk for the writer (see visionImage). */
  images: string[];
}

/** Asks the shot writer for directions from the pictures and the canvas. A few cents; nothing goes to fal. */
export function useDirectShots() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: async (request: DirectRequest) => {
    const { data, error } = await supabase.functions.invoke("creative-canvas-video", { body: { action: "direct", ...request } });
    if (error) throw await creativeFunctionError(error); if (data?.error) throw new Error(data.error);
    return data as { direction: { summary: string; shots: DirectedShot[] }; costUsd?: number };
  }, onSettled: (_data, _error, variables) => { queryClient.invalidateQueries({ queryKey: ["creative-generations", variables.canvasId] }); queryClient.invalidateQueries({ queryKey: ["creative-video-models", variables.projectId] }); } });
}

/** Queues a clip at fal. It returns at once; the clip arrives minutes later. */
export function useAnimateImage() {
  const queryClient = useQueryClient();
  return useMutation({ mutationFn: async (request: AnimateRequest) => {
    const { data, error } = await supabase.functions.invoke("creative-canvas-video", { body: { action: "submit", ...request } });
    if (error) throw await creativeFunctionError(error); if (data?.error) throw new Error(data.error); return data as { generation: CreativeGeneration; estimateUsd?: number };
  }, onSettled: (_data, _error, variables) => { queryClient.invalidateQueries({ queryKey: ["creative-generations", variables.canvasId] }); queryClient.invalidateQueries({ queryKey: ["creative-video-models", variables.projectId] }); } });
}

/**
 * While a clip renders, asks the server every 20 seconds to finish it.
 *
 * fal calls the server back when a clip is done; this covers a callback that
 * never arrived. The server asks fal itself, so asking often costs nothing.
 */
export function useVideoJobChecks(canvas: Pick<CreativeCanvasRecord, "id" | "project_id" | "org_id"> | undefined, active: boolean) {
  const canvasId = canvas?.id; const projectId = canvas?.project_id; const orgId = canvas?.org_id;
  useEffect(() => {
    if (!canvasId || !active) return;
    const check = () => { void supabase.functions.invoke("creative-canvas-video", { body: { action: "check", canvasId, projectId, orgId } }); };
    check();
    const timer = window.setInterval(check, 20_000);
    return () => window.clearInterval(timer);
  }, [active, canvasId, orgId, projectId]);
}

export function useCreateDecision() {
  const { user } = useAuth(); const queryClient = useQueryClient();
  return useMutation({ mutationFn: async (values: { projectId: string; canvasId: string; orgId: string; targetType: "asset" | "shape" | "direction" | "generation"; targetId: string; decision: CreativeDecision; note?: string }) => {
    if (!user) throw new Error("Not authenticated"); const { data, error } = await db.from("creative_decisions").insert({ project_id: values.projectId, canvas_id: values.canvasId, org_id: values.orgId, target_type: values.targetType, target_id: values.targetId, decision: values.decision, note: values.note || null, created_by: user.id }).select().single(); if (error) throw error; return data;
  }, onSuccess: (_data, values) => queryClient.invalidateQueries({ queryKey: ["creative-decisions", values.projectId] }) });
}

export function useCreativeUsage(projectId?: string) {
  return useQuery({ queryKey: ["creative-usage", projectId], enabled: !!projectId, queryFn: async () => { const { data, error } = await db.from("ai_usage_ledger").select("estimated_cost_usd,provider,created_at").eq("project_id", projectId); if (error) throw error; return { total: (data ?? []).reduce((sum: number, row: any) => sum + Number(row.estimated_cost_usd ?? 0), 0), rows: data ?? [] }; } });
}

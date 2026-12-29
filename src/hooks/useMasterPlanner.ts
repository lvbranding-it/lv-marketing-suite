import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useOrg } from "@/hooks/useOrg";
import { creativeFunctionError } from "@/lib/creative-canvas/function-error";
import { writtenNetworks, type BrandSetup, type PieceFields, type PieceSummary, type Plan, type PlanPiece } from "@/lib/planner/plan";
import { MAX_COPY_PIECES } from "../../supabase/functions/_shared/social-plan-rules.ts";
import type { CopyPart, CopyText, PlannerReply, PlannerRequest, PlannerTask } from "../../supabase/functions/_shared/social-planner.ts";

const db = supabase as any;
export const NEW_SETUP: BrandSetup = { purpose: "", rules: "", columns: [], networks: ["instagram", "facebook"] };

/** The database's reason in words the team can use. */
function planError(error: { code?: string; message?: string }) {
  if (["42P01", "PGRST205"].includes(error.code ?? "")) return new Error("The Master Planner's tables are not in the database yet. Run its migration first.");
  if (error.code === "23505") return new Error("That post already belongs to another piece.");
  if (error.code === "23514") return new Error("One of these values is too long or not allowed. Check the dates and the text.");
  return new Error("The planner could not save this. Check the connection and try again.");
}

export interface PlannerData { plans: Plan[]; setup: BrandSetup; pieces: PieceSummary[] }

/** A brand's plans, its setup, and just enough of every piece to count progress. */
export function usePlanner(brandKey: string | undefined) {
  const { org } = useOrg();
  return useQuery({
    queryKey: ["master-planner", org?.id, brandKey],
    enabled: Boolean(org && brandKey),
    queryFn: async (): Promise<PlannerData> => {
      const mine = (query: any) => query.eq("org_id", org!.id).eq("brand_key", brandKey);
      const [plans, setup, pieces] = await Promise.all([
        mine(db.from("social_plans").select("*")).order("starts_on"),
        mine(db.from("social_plan_brands").select("purpose,rules,columns,networks")).maybeSingle(),
        db.from("social_plan_items").select("id,plan_id,day,at,written,posted_on,post_id,social_plans!inner(brand_key)").eq("org_id", org!.id).eq("social_plans.brand_key", brandKey).limit(5_000),
      ]);
      for (const result of [plans, setup, pieces]) if (result.error) throw planError(result.error);
      return { plans: plans.data ?? [], setup: setup.data ?? NEW_SETUP, pieces: pieces.data ?? [] };
    },
    staleTime: 15_000,
  });
}

const piecesKey = (planId: string) => ["master-planner-pieces", planId];
const inOrder = (pieces: PlanPiece[]) => [...pieces].sort((a, b) => a.day.localeCompare(b.day) || (a.at ?? "").localeCompare(b.at ?? "") || a.id.localeCompare(b.id));

/** A batch's pieces with all their copy. */
export function usePieces(planId: string | null) {
  return useQuery({
    queryKey: piecesKey(planId ?? ""),
    enabled: Boolean(planId),
    queryFn: async (): Promise<PlanPiece[]> => {
      const { data, error } = await db.from("social_plan_items").select("*").eq("plan_id", planId).order("day").order("at");
      if (error) throw planError(error);
      return inOrder(data ?? []);
    },
    staleTime: 15_000,
  });
}

export type NewPlan = Pick<Plan, "level" | "name" | "starts_on" | "ends_on"> & Partial<Pick<Plan, "parent_id" | "objective" | "audience" | "message" | "success" | "notes" | "networks">>;

export function usePlannerChanges(brandKey: string) {
  const { org } = useOrg();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["master-planner", org?.id, brandKey] });
  const owner = () => { if (!org) throw new Error("Workspace unavailable"); return { org_id: org.id, brand_key: brandKey }; };

  const addPlans = useMutation({
    mutationFn: async (plans: NewPlan[]): Promise<Plan[]> => {
      const { data, error } = await db.from("social_plans").insert(plans.map((plan) => ({ ...owner(), ...plan }))).select("*");
      if (error) throw planError(error);
      return data;
    }, onSuccess: refresh,
  });
  const savePlan = useMutation({
    mutationFn: async ({ id, ...fields }: { id: string } & Partial<NewPlan>) => {
      const { error } = await db.from("social_plans").update(fields).eq("id", id).select("id").single();
      if (error) throw planError(error);
    }, onSuccess: refresh,
  });
  /** Removes a plan and its pieces. What was inside a goal or theme stays, on its own. Posts stay too. */
  const removePlan = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await db.from("social_plans").delete().eq("id", id);
      if (error) throw planError(error);
    }, onSuccess: refresh,
  });
  const saveSetup = useMutation({
    mutationFn: async (setup: Partial<BrandSetup>) => {
      const { error } = await db.from("social_plan_brands").upsert({ ...owner(), ...setup });
      if (error) throw planError(error);
    }, onSuccess: refresh,
  });
  const addPieces = useMutation({
    mutationFn: async ({ planId, pieces }: { planId: string; pieces: (PieceFields & { day: string })[] }): Promise<PlanPiece[]> => {
      // Every row needs the same columns; the database fills a missing one with null, not its default.
      const text = { type: "", theme: "", cover: "", on_screen_text: "", instagram_caption: "", facebook_caption: "", linkedin_caption: "", youtube_title: "", youtube_description: "", youtube_tags: "", youtube_playlist: "", tiktok_caption: "", tiktok_cover: "" };
      const { data, error } = await db.from("social_plan_items").insert(pieces.map((piece) => ({
        org_id: owner().org_id, plan_id: planId, at: null, category: null, format: "reel", needs_art: false, extras: {}, posted_on: [], post_id: null, ...text, ...piece,
      }))).select("*");
      if (error) throw planError(error);
      queryClient.setQueryData<PlanPiece[]>(piecesKey(planId), (current) => current && inOrder([...current, ...data]));
      return data;
    }, onSuccess: refresh,
  });
  const removePieces = useMutation({
    mutationFn: async ({ planId, ids }: { planId: string; ids: string[] }) => {
      const { error } = await db.from("social_plan_items").delete().in("id", ids);
      if (error) throw planError(error);
      queryClient.setQueryData<PlanPiece[]>(piecesKey(planId), (current) => current?.filter((piece) => !ids.includes(piece.id)));
    }, onSuccess: refresh,
  });
  /** Shows the change at once and takes it back if it cannot be saved. */
  const savePiece = useMutation({
    mutationFn: async ({ id, fields }: { planId: string; id: string; fields: PieceFields }) => {
      const { error } = await db.from("social_plan_items").update(fields).eq("id", id).select("id").single();
      if (error) throw planError(error);
    },
    onMutate: async ({ planId, id, fields }) => {
      await queryClient.cancelQueries({ queryKey: piecesKey(planId) });
      queryClient.setQueryData<PlanPiece[]>(piecesKey(planId), (current) => current && inOrder(current.map((piece) => {
        if (piece.id !== id) return piece;
        const next = { ...piece, ...fields };
        return { ...next, written: writtenNetworks(next) };
      })));
    },
    onError: (_error, { planId }) => queryClient.invalidateQueries({ queryKey: piecesKey(planId) }),
    onSuccess: refresh,
  });
  return { addPlans, savePlan, removePlan, saveSetup, addPieces, removePieces, savePiece };
}
export type PlannerChanges = ReturnType<typeof usePlannerChanges>;

/** Ties a piece to the post made from it in the composer. */
export function useLinkPiece() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ pieceId, postId }: { pieceId: string; postId: string }) => {
      const { error } = await db.from("social_plan_items").update({ post_id: postId }).eq("id", pieceId).select("id").single();
      if (error) throw planError(error);
    },
    onSuccess: () => Promise.all(["master-planner", "master-planner-pieces"].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  });
}

export type PlannerAsk = { task: PlannerTask; brand_key: string } & Partial<Omit<PlannerRequest, "org_id" | "task" | "brand_key">>;

/** Asks BOSS. Nothing is saved until the team keeps the answer. */
export function useAskPlanner() {
  const { org } = useOrg();
  return useMutation({
    mutationFn: async (ask: PlannerAsk): Promise<PlannerReply> => {
      if (!org) throw new Error("Workspace unavailable");
      const { data, error } = await supabase.functions.invoke("social-planner", { body: { ...ask, org_id: org.id } });
      if (error) throw await creativeFunctionError(error);
      return data as PlannerReply;
    },
  });
}

export interface CopyJob { pieces: PlanPiece[]; parts: CopyPart[]; change: string; referenceIds: string[] }
const AT_ONCE = 2;

/**
 * BOSS writing a batch's copy, a few pieces per request, saving each group as it
 * arrives. Without a change it only fills what is empty. Undo brings back the
 * words that were there before the last job.
 */
export function useCopyWriter(plan: Plan, changes: PlannerChanges) {
  const queryClient = useQueryClient();
  const ask = useAskPlanner();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [report, setReport] = useState<{ notes: string[]; error: string; written: number; cents: number } | null>(null);
  const [before, setBefore] = useState<{ id: string; fields: CopyText }[]>([]);
  const stopped = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const write = useCallback(async ({ pieces, parts, change, referenceIds }: CopyJob) => {
    stopped.current = false;
    setProgress({ done: 0, total: pieces.length });
    setReport(null);
    const undo: { id: string; fields: CopyText }[] = [];
    const notes: string[] = [];
    let error = "";
    let left = 0;
    let cents = 0;
    const groups = Array.from({ length: Math.ceil(pieces.length / MAX_COPY_PIECES) }, (_, index) => pieces.slice(index * MAX_COPY_PIECES, (index + 1) * MAX_COPY_PIECES));
    const run = async (group: PlanPiece[]) => {
      if (stopped.current) return;
      try {
        const reply = await ask.mutateAsync({ task: "copy", brand_key: plan.brand_key, plan_id: plan.id, item_ids: group.map((piece) => piece.id), parts, change, reference_ids: referenceIds });
        if (reply.task !== "copy") return;
        cents += reply.cents ?? 0;
        if (reply.note) notes.push(reply.note);
        left += group.length - reply.copy.length;
        await Promise.all(reply.copy.map(async ({ id, text }) => {
          // The piece as it is now: someone may have typed while BOSS was writing.
          const now = queryClient.getQueryData<PlanPiece[]>(piecesKey(plan.id))?.find((piece) => piece.id === id) ?? group.find((piece) => piece.id === id)!;
          const fields = Object.fromEntries(Object.entries(text).filter(([field]) => change || !now[field as keyof CopyText].trim())) as CopyText;
          if (!Object.keys(fields).length) return;
          await changes.savePiece.mutateAsync({ planId: plan.id, id, fields });
          undo.push({ id, fields: Object.fromEntries(Object.keys(fields).map((field) => [field, now[field as keyof CopyText]])) });
        }));
      } catch (problem) {
        left += group.length;
        error = problem instanceof Error ? problem.message : "BOSS could not write this. Try again.";
      }
      if (mounted.current) setProgress((current) => current && { ...current, done: current.done + group.length });
    };
    // The first group stores the brand in Claude's cache; the rest read it from there.
    if (groups.length) await run(groups[0]);
    const waiting = groups.slice(1);
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let next = waiting.shift(); next; next = waiting.shift()) await run(next); }));
    if (!mounted.current) return;
    setProgress(null);
    if (undo.length) setBefore(undo);
    setReport({ notes, cents, written: undo.length, error: error && (left < pieces.length ? `${left} of ${pieces.length} pieces were not written. ${error}` : error) });
  }, [ask, changes.savePiece, plan.brand_key, plan.id, queryClient]);

  const undo = async () => {
    const saved = before;
    setBefore([]);
    setReport(null);
    await Promise.all(saved.map(({ id, fields }) => changes.savePiece.mutateAsync({ planId: plan.id, id, fields })));
  };
  return { write, progress, report, canUndo: before.length > 0, undo, stop: () => { stopped.current = true; }, dismiss: () => setReport(null) };
}
export type CopyWriter = ReturnType<typeof useCopyWriter>;

export interface PlannerPage { id: string; title: string; parent_id: string | null; updated_at: string }
/** The Workspace pages a plan can be brought from, newest first. */
export function useWorkspacePages(enabled: boolean) {
  const { org } = useOrg();
  return useQuery({
    queryKey: ["planner-workspace-pages", org?.id],
    enabled: enabled && Boolean(org),
    queryFn: async (): Promise<PlannerPage[]> => {
      const { data, error } = await db.from("workspace_pages").select("id,title,parent_id,updated_at").eq("org_id", org!.id).eq("is_archived", false).order("updated_at", { ascending: false }).limit(1_000);
      if (error) throw new Error("Your Workspace pages could not be loaded.");
      return data ?? [];
    },
  });
}
export async function loadPageHtml(id: string): Promise<string> {
  const { data, error } = await db.from("workspace_pages").select("document_html").eq("id", id).single();
  if (error) throw new Error("That page could not be opened.");
  return data.document_html ?? "";
}

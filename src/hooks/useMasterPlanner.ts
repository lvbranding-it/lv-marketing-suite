import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useOrg } from "@/hooks/useOrg";
import { useSocialAction, type SocialPost } from "@/hooks/useSocialPublisher";
import { creativeFunctionError } from "@/lib/creative-canvas/function-error";
import { partOf, textsOf, writtenNetworks, type BrandSetup, type CopyName, type PieceFields, type PieceSummary, type Plan, type PlanPiece } from "@/lib/planner/plan";
import { MAX_COPY_PIECES } from "../../supabase/functions/_shared/social-plan-rules.ts";
import type { CopyPart, CopyText, PlannerReply, PlannerRequest, PlannerTask } from "../../supabase/functions/_shared/social-planner.ts";

const db = supabase as any;
export const NEW_SETUP: BrandSetup = { purpose: "", rules: "", columns: [], networks: ["instagram", "facebook"] };

/** The database's reason in words the team can use. */
function planError(error: { code?: string; message?: string }) {
  if (["42P01", "PGRST205"].includes(error.code ?? "")) return new Error("The Master Planner's tables are not in the database yet. Run its migration first.");
  if (error.code === "23505") return new Error("That post is already linked to another one in the plan.");
  if (error.code === "23514") return new Error("One of these values is too long or not allowed. Check the dates and the text.");
  return new Error("The planner could not save this. Check the connection and try again.");
}

export interface PlannerData { plans: Plan[]; setup: BrandSetup; pieces: PieceSummary[] }

const plannerKey = (org: string | undefined, brandKey: string | undefined) => ["master-planner", org, brandKey];
/** A brand's plans, its setup, and what the calendar shows of every piece. Their copy is loaded week by week. */
export function usePlanner(brandKey: string | undefined) {
  const { org } = useOrg();
  return useQuery({
    queryKey: plannerKey(org?.id, brandKey),
    enabled: Boolean(org && brandKey),
    queryFn: async (): Promise<PlannerData> => {
      const mine = (query: any) => query.eq("org_id", org!.id).eq("brand_key", brandKey);
      const [plans, setup, pieces] = await Promise.all([
        mine(db.from("social_plans").select("*")).order("starts_on"),
        mine(db.from("social_plan_brands").select("purpose,rules,columns,networks")).maybeSingle(),
        db.from("social_plan_items").select("id,plan_id,day,at,type,theme,format,category,written,posted_on,post_id,social_plans!inner(brand_key)").eq("org_id", org!.id).eq("social_plans.brand_key", brandKey).order("day", { ascending: false }).limit(5_000),
      ]);
      for (const result of [plans, setup, pieces]) if (result.error) throw planError(result.error);
      return { plans: plans.data ?? [], setup: setup.data ?? NEW_SETUP, pieces: pieces.data ?? [] };
    },
    staleTime: 15_000,
  });
}

const piecesKey = (planId: string) => ["master-planner-pieces", planId];
const inOrder = (pieces: PlanPiece[]) => [...pieces].sort((a, b) => a.day.localeCompare(b.day) || (a.at ?? "").localeCompare(b.at ?? "") || a.id.localeCompare(b.id));

/** A week's pieces with all their copy. */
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
  const key = plannerKey(org?.id, brandKey);
  const refresh = () => queryClient.invalidateQueries({ queryKey: key });
  /** Changes the calendar at once, before the database answers. */
  const show = (change: (data: PlannerData) => PlannerData) => queryClient.setQueryData<PlannerData>(key, (data) => data && change(data));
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
      show((planner) => ({ ...planner, pieces: [...planner.pieces, ...data] }));
      return data;
    }, onSuccess: refresh,
  });
  const removePieces = useMutation({
    mutationFn: async ({ planId, ids }: { planId: string; ids: string[] }) => {
      const { error } = await db.from("social_plan_items").delete().in("id", ids);
      if (error) throw planError(error);
      queryClient.setQueryData<PlanPiece[]>(piecesKey(planId), (current) => current?.filter((piece) => !ids.includes(piece.id)));
      show((planner) => ({ ...planner, pieces: planner.pieces.filter((piece) => !ids.includes(piece.id)) }));
    }, onSuccess: refresh,
  });
  /** Shows the change at once and takes it back if it cannot be saved. With a new plan_id, the piece moves to that week. */
  const savePiece = useMutation({
    mutationFn: async ({ id, fields }: { planId: string; id: string; fields: PieceFields }) => {
      const { error } = await db.from("social_plan_items").update(fields).eq("id", id).select("id").single();
      if (error) throw planError(error);
    },
    onMutate: async ({ planId, id, fields }) => {
      const to = fields.plan_id ?? planId;
      await Promise.all([key, piecesKey(planId), piecesKey(to)].map((queryKey) => queryClient.cancelQueries({ queryKey })));
      const piece = queryClient.getQueryData<PlanPiece[]>(piecesKey(planId))?.find((item) => item.id === id);
      const next = piece && { ...piece, ...fields };
      if (next) next.written = writtenNetworks(next);
      if (next && to !== planId) queryClient.setQueryData<PlanPiece[]>(piecesKey(planId), (current) => current?.filter((item) => item.id !== id));
      if (next) queryClient.setQueryData<PlanPiece[]>(piecesKey(to), (current) => current && inOrder([...current.filter((item) => item.id !== id), next]));
      show((planner) => ({ ...planner, pieces: planner.pieces.map((item) => (item.id === id ? { ...item, ...fields, ...(next ? { written: next.written } : {}) } : item)) }));
    },
    onError: (_error, { planId, fields }) => { for (const id of [planId, fields.plan_id]) if (id) void queryClient.invalidateQueries({ queryKey: piecesKey(id) }); void refresh(); },
    onSuccess: (_data, { planId, fields }) => {
      if (fields.plan_id && fields.plan_id !== planId) for (const id of [planId, fields.plan_id]) void queryClient.invalidateQueries({ queryKey: piecesKey(id) });
      return refresh();
    },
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

/** When the plan says a post goes out, as "2027-01-05T19:30". Null when it is not from a plan, or the plan gives no time. */
export async function plannedTime(postId: string): Promise<string | null> {
  const { data } = await db.from("social_plan_items").select("day,at").eq("post_id", postId).maybeSingle();
  return data?.at ? `${data.day}T${data.at.slice(0, 5)}` : null;
}

/** From the plan to the Calendar: approves a post that is waiting for it, and schedules it. */
export function useSendToCalendar() {
  const { transition, schedule } = useSocialAction();
  return useMutation({
    mutationFn: async ({ post, scheduledLocal, timezone }: { post: SocialPost; scheduledLocal: string; timezone: string }) => {
      const waiting = post.workflow_status === "in_review";
      if (waiting) await transition.mutateAsync({ postId: post.id, action: "approve" });
      try { await schedule.mutateAsync({ postId: post.id, scheduledLocal, timezone }); }
      catch (problem) { throw new Error(`${waiting ? "It is approved, but it is not in the Calendar yet. " : ""}${problem instanceof Error ? problem.message : "It could not be scheduled."}`); }
    },
  });
}

/** What the reviewer asked for the last time a post came back. */
export function useReviewComment(post: SocialPost | undefined) {
  const asked = post?.workflow_status === "changes_requested";
  return useQuery({
    queryKey: ["social-review-comment", post?.id, post?.updated_at],
    enabled: asked,
    queryFn: async (): Promise<string> => {
      const { data } = await db.from("social_approvals").select("comment").eq("social_post_id", post!.id).eq("decision", "changes_requested").order("created_at", { ascending: false }).limit(1);
      return data?.[0]?.comment ?? "";
    },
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

export interface CopyJob { plan: Plan; pieces: PlanPiece[]; parts: CopyPart[]; change: string; referenceIds: string[] }
const AT_ONCE = 2;

/**
 * BOSS writing copy for a week, a few pieces per request, saving each group as it
 * arrives. Without a change it only fills what is empty. Undo brings back the
 * words that were there before the last job. It belongs to the whole planner, so
 * a job goes on while the team looks at another part of the calendar.
 */
export function useCopyWriter(changes: PlannerChanges) {
  const queryClient = useQueryClient();
  const ask = useAskPlanner();
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [report, setReport] = useState<{ notes: string[]; error: string; written: number; cents: number } | null>(null);
  const [before, setBefore] = useState<{ planId: string; id: string; fields: CopyText }[]>([]);
  const stopped = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const write = useCallback(async ({ plan, pieces, parts, change, referenceIds }: CopyJob) => {
    stopped.current = false;
    setProgress({ done: 0, total: pieces.length });
    setReport(null);
    const undo: { planId: string; id: string; fields: CopyText }[] = [];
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
          undo.push({ planId: plan.id, id, fields: Object.fromEntries(Object.keys(fields).map((field) => [field, now[field as keyof CopyText]])) });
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
    setReport({ notes, cents, written: undo.length, error: error && (left < pieces.length ? `${left} of ${pieces.length} posts were not written. ${error}` : error) });
  }, [ask, changes.savePiece, queryClient]);

  const undo = async () => {
    const saved = before;
    setBefore([]);
    setReport(null);
    await Promise.all(saved.map(({ planId, id, fields }) => changes.savePiece.mutateAsync({ planId, id, fields })));
  };
  return { write, progress, report, canUndo: before.length > 0, undo, stop: () => { stopped.current = true; }, dismiss: () => setReport(null) };
}
export type CopyWriter = ReturnType<typeof useCopyWriter>;

/** One text BOSS is changing or has changed. `other` is the version that is not showing, so the team can go back and forth. */
export interface FieldJob { busy: boolean; other?: string; undone?: boolean; note?: string; error?: string; cents?: number; /** Its message was closed. The way back stays. */ quiet?: boolean }
const fieldKey = (pieceId: string, field: CopyName) => `${pieceId}:${field}`;

/**
 * BOSS changing one text at a time, from the small buttons on it. Several can run
 * at once, and each goes on if its window closes.
 */
export function useFieldWriter(changes: PlannerChanges) {
  const queryClient = useQueryClient();
  const ask = useAskPlanner();
  const [jobs, setJobs] = useState<Record<string, FieldJob>>({});
  const put = (pieceId: string, fields: CopyName[], job: FieldJob | undefined) => setJobs((all) => {
    const next = { ...all };
    for (const field of fields) { if (job) next[fieldKey(pieceId, field)] = job; else delete next[fieldKey(pieceId, field)]; }
    return next;
  });
  const save = (planId: string, id: string, fields: CopyText) => changes.savePiece.mutateAsync({ planId, id, fields });

  /** Without a change, it writes what is empty in that network. `text` is what the screen shows. */
  const improve = async ({ plan, piece, field, text, change, referenceIds }: { plan: Plan; piece: PlanPiece; field: CopyName; text: string; change: string; referenceIds: string[] }) => {
    const now = () => queryClient.getQueryData<PlanPiece[]>(piecesKey(plan.id))?.find((item) => item.id === piece.id) ?? piece;
    const part = partOf(field);
    const fields = change ? [field] : textsOf(part).filter((name) => name === field || !now()[name].trim());
    put(piece.id, fields, { busy: true });
    try {
      // BOSS reads the text from the database, so what was just typed goes there first.
      if (text.trim()) await save(plan.id, piece.id, { [field]: text });
      const reply = await ask.mutateAsync({ task: "copy", brand_key: plan.brand_key, plan_id: plan.id, item_ids: [piece.id], parts: [part], change, reference_ids: referenceIds });
      const written = reply.task === "copy" ? reply.copy.find((item) => item.id === piece.id)?.text : undefined;
      const done = fields.filter((name) => written?.[name]?.trim());
      if (reply.task !== "copy" || !written || !done.length) throw new Error("BOSS could not write this. Try again.");
      const before = now();
      await save(plan.id, piece.id, Object.fromEntries(done.map((name) => [name, written[name]])));
      put(piece.id, fields, undefined);
      for (const name of done) put(piece.id, [name], { busy: false, other: before[name], ...(name === field ? { note: reply.note, cents: reply.cents } : { quiet: true }) });
      // The piece may have moved to another week meanwhile.
      if (!queryClient.getQueryData<PlanPiece[]>(piecesKey(plan.id))?.some((item) => item.id === piece.id)) void queryClient.invalidateQueries({ queryKey: ["master-planner-pieces"] });
    } catch (problem) {
      put(piece.id, fields, undefined);
      put(piece.id, [field], { busy: false, error: problem instanceof Error ? problem.message : "BOSS could not write this. Try again." });
    }
  };
  /** Swaps the text with the one from before, or back. */
  const swap = async (planId: string, piece: PlanPiece, field: CopyName) => {
    const job = jobs[fieldKey(piece.id, field)];
    if (job?.other === undefined) return;
    put(piece.id, [field], { busy: false, other: piece[field], undone: !job.undone });
    try { await save(planId, piece.id, { [field]: job.other }); }
    catch (problem) { put(piece.id, [field], { ...job, quiet: false, error: problem instanceof Error ? problem.message : "This could not be saved." }); }
  };
  const dismiss = (pieceId: string, field: CopyName) => { const job = jobs[fieldKey(pieceId, field)]; put(pieceId, [field], job?.other === undefined ? undefined : { ...job, error: undefined, quiet: true }); };
  return { improve, swap, jobOf: (pieceId: string, field: CopyName): FieldJob | undefined => jobs[fieldKey(pieceId, field)], dismiss };
}
export type FieldWriter = ReturnType<typeof useFieldWriter>;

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

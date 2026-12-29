import { useMemo, useState } from "react";
import { useToast } from "@/hooks/use-toast";
import { useCopyWriter, useFieldWriter, usePlannerChanges, type NewPlan, type PlannerData } from "@/hooks/useMasterPlanner";
import { useReferenceChoice } from "@/hooks/useProjectReferences";
import { useSocialAction, useSocialCalendarActions, type SocialAccount, type SocialPost } from "@/hooks/useSocialPublisher";
import { gapAt, monthLabel, monthOf, monthSpan, overlaps, parentFor, planOver, strays, weekAt } from "@/lib/planner/calendar";
import { dayLabel, matchPosts, onAir, periodLabel, pieceStatus, planProgress, whenOf, withColumns, type PieceFields, type PieceStatus, type PieceSummary, type Plan, type PlanPiece } from "@/lib/planner/plan";
import type { CopyPart } from "../../../../supabase/functions/_shared/social-planner.ts";
import type { ImportedPlan } from "@/lib/planner/import";
import type { SocialBrand } from "@/lib/socialBrands";
import { socialDay } from "@/lib/socialCategories";
import { moveBlockReason } from "@/lib/socialPublisher";
import { addDays, daysBetween, NETWORK_NAME, type PlanLevel, type Span } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import { useProposal, type PlanningTask } from "./BossProposal";

/** What the panel beside the calendar shows. A post of the plan has its own window. */
export type Selection = { kind: "goal" | "week" | "air"; id: string } | { kind: "month" } | { kind: "day"; day: string } | ({ kind: "gap" } & Span);
/** One post on the calendar: from the plan, or a real one that was made without it. */
export interface Card { id: string; day: string; at: string | null; title: string; status: PieceStatus; piece?: PieceSummary; post?: SocialPost }

/** A plan being named and dated: a new one, or one that is there. */
export interface Editing { level: PlanLevel; plan: Plan | null; span: Span }

export interface BoardInput {
  brand: SocialBrand; data: PlannerData; accounts: SocialAccount[]; posts: SocialPost[]; timezone: string;
  /** Who can move and edit what is already scheduled, as in the Calendar. */
  canManage: boolean;
  /** Owners and admins: their posts go straight to the Calendar, and they approve everyone else's. */
  canApprove: boolean;
  /** Whether this person's posts wait for an approval. */
  needsApproval: boolean;
  onCreatePost: (piece: PlanPiece, plan: Plan) => void; onOpenPost: (post: SocialPost) => void;
}

/** A name someone chose, not the dates a plan is given until it has one. */
export const isNamed = (plan: Plan) => ![periodLabel(plan.starts_on, plan.ends_on), monthLabel(monthOf(plan.starts_on))].includes(plan.name);
/** What to select to see a plan. A month is itself, with or without a theme. */
export const placeOf = (plan: Plan): Selection => (plan.level === "theme" ? { kind: "month" } : { kind: plan.level === "goal" ? "goal" : "week", id: plan.id });
/** The first day of a week with no post, or its first day. */
export const firstFree = (plan: Plan, cards: Card[]) => daysBetween(plan.starts_on, plan.ends_on).find((day) => !cards.some((card) => card.day === day)) ?? plan.starts_on;
const unnamed = (level: PlanLevel, span: Span) => (level === "theme" ? monthLabel(monthOf(span.starts_on)) : periodLabel(span.starts_on, span.ends_on));

/** Everything the planner knows and can do for a brand, shared by the calendar and the panel beside it. */
export function usePlannerBoard({ brand, data, accounts, posts, timezone, canManage, canApprove, needsApproval, onCreatePost, onOpenPost }: BoardInput) {
  const { toast } = useToast();
  const changes = usePlannerChanges(brand.key);
  const writer = useCopyWriter(changes);
  const fields = useFieldWriter(changes);
  const { move } = useSocialCalendarActions();
  const { transition } = useSocialAction();
  const projectId = accounts.find((account) => brand.accountIds.includes(account.id) && account.project_id)?.project_id ?? null;
  const choice = useReferenceChoice(projectId);
  const { plans, setup } = data;
  const today = socialDay(new Date().toISOString(), timezone);

  // It opens on the week that is running or comes next; without one, on this month, or on the next in its last days.
  const [month, setMonth] = useState(() => monthOf(plans.filter((plan) => plan.level === "batch" && plan.ends_on >= today).map((plan) => (plan.starts_on > today ? plan.starts_on : today)).sort()[0] ?? addDays(today, 6)));
  const [selection, setSelection] = useState<Selection>({ kind: "month" });
  /** Where there is no room beside the calendar, the panel opens over it. */
  const [panelOpen, setPanelOpen] = useState(false);
  const [bossOpen, setBossOpen] = useState(false);
  const [editing, edit] = useState<Editing | null>(null);
  /** The post in its window, and the part of its copy to start at. */
  const [opened, setOpened] = useState<{ id: string; part?: CopyPart } | null>(null);
  const [moving, setMoving] = useState<{ card: Card; day: string } | null>(null);
  /** A post about to leave for the Calendar, or to be approved. */
  const [sending, setSending] = useState<Card | null>(null);

  const postById = useMemo(() => new Map(posts.filter((post) => post.workflow_status !== "canceled").map((post) => [post.id, post])), [posts]);
  const canceled = useMemo(() => new Set(posts.filter((post) => post.workflow_status === "canceled").map((post) => post.id)), [posts]);
  /** A piece whose post was canceled is back in the plan, ready for another. */
  const free = <T extends PieceSummary>(piece: T): T => (piece.post_id && canceled.has(piece.post_id) ? { ...piece, post_id: null } : piece);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const pieces = useMemo(() => data.pieces.map(free), [data.pieces, canceled]);
  const planById = useMemo(() => new Map(plans.map((plan) => [plan.id, plan])), [plans]);
  const networksOf = (planId: string) => planById.get(planId)?.networks ?? [];
  const inBrand = (post: SocialPost) => post.social_post_variants.some((variant) => brand.accountIds.includes(variant.social_account_id));

  const cards = useMemo(() => {
    const planned = new Set(pieces.flatMap((piece) => piece.post_id ?? []));
    const fromPlan: Card[] = pieces.map((piece) => {
      const post = piece.post_id ? postById.get(piece.post_id) : undefined;
      return { id: piece.id, ...whenOf(piece, post, timezone), title: piece.theme || piece.type || "New post", status: pieceStatus(piece, post, networksOf(piece.plan_id)), piece, post };
    });
    // A real post without a place in the plan still fills its day.
    const others: Card[] = [...postById.values()].flatMap((post) => {
      if (planned.has(post.id) || !inBrand(post)) return [];
      const summary = { id: post.id, plan_id: "", day: "", at: null, type: "", theme: "", format: "reel", category: null, written: [], posted_on: [], post_id: post.id } satisfies PieceSummary;
      const { day, at } = whenOf(summary, post, timezone);
      return day ? [{ id: post.id, day, at, title: post.title, status: pieceStatus(summary, post, []), post }] : [];
    });
    return [...fromPlan, ...others].sort((a, b) => a.day.localeCompare(b.day) || (a.at ?? "").localeCompare(b.at ?? "") || a.id.localeCompare(b.id));
    // networksOf and inBrand read what is listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pieces, postById, timezone, planById, brand.accountIds]);

  const span = monthSpan(month);
  const goal = planOver("goal", span, plans);
  const theme = planOver("theme", span, plans);
  const progressIn = (where: Span | Plan) => planProgress(cards.flatMap((card) => (card.piece && ("level" in where && where.level === "batch" ? card.piece.plan_id === where.id : where.starts_on <= card.day && card.day <= where.ends_on) ? [card.piece] : [])), postById, networksOf);

  const fail = (problem: unknown) => toast({ variant: "destructive", description: problem instanceof Error ? problem.message : "This could not be saved." });
  /** Runs a change and says so if it does not work. True when it did. */
  const attempt = async (work: () => Promise<unknown>) => { try { await work(); return true; } catch (problem) { fail(problem); return false; } };

  const select = (next: Selection) => { setSelection(next); setPanelOpen(true); setBossOpen(false); if (proposal.request && !proposal.reply && !proposal.busy) proposal.close(); };
  /** Opens a post in its window. The panel behind it shows its week. */
  const openPost = (id: string, part?: CopyPart) => {
    const week = pieces.find((piece) => piece.id === id)?.plan_id;
    if (week) setSelection({ kind: "week", id: week });
    setOpened({ id, part });
  };
  const showMonth = (next: string) => { setMonth(next); if (selection.kind !== "goal") setSelection({ kind: "month" }); };
  const showDay = (day: string) => setMonth((current) => { const { starts_on, ends_on } = monthSpan(current); return day < starts_on || day > ends_on ? monthOf(day) : current; });

  /** Adds plans in the place their dates give them, and brings in what was already there on its own. */
  const addPlans = async (added: NewPlan[]): Promise<Plan[]> => {
    const saved = await changes.addPlans.mutateAsync(added.map((plan) => ({ ...plan, parent_id: plan.parent_id ?? parentFor(plan.level, plan, plans)?.id ?? null })));
    for (const { id, parent_id } of strays([...plans, ...saved])) await changes.savePlan.mutateAsync({ id, parent_id });
    return saved;
  };
  const addPlan = async (level: PlanLevel, where: Span, fields: Partial<NewPlan> = {}) => {
    const parent = parentFor(level, where, plans);
    return (await addPlans([{ level, starts_on: where.starts_on, ends_on: where.ends_on, networks: parent?.networks ?? setup.networks, ...fields, name: fields.name?.trim() || unnamed(level, where) }]))[0];
  };
  /** The month's theme, or a plain one to hold what is planned before the month has a name. */
  const themeFor = async (name?: string) => theme ?? await addPlan("theme", { starts_on: [span.starts_on, goal?.starts_on ?? ""].sort()[1], ends_on: [span.ends_on, goal?.ends_on ?? "9"].sort()[0] }, { name });
  /** The week that holds a day, made if nobody has planned it yet. */
  const weekFor = async (day: string, current?: Plan) => weekAt(day, plans, current?.id) ?? await addPlan("batch", gapAt(day, plans), current ? { networks: current.networks } : {});
  /** A plan without a name goes by its dates, and one given other dates finds its place again. */
  const changePlan = (plan: Plan, fields: Partial<NewPlan>) => {
    const next = { ...plan, ...fields };
    const moved = next.starts_on !== plan.starts_on || next.ends_on !== plan.ends_on;
    const name = !next.name.trim() || (moved && !isNamed({ ...plan, name: next.name })) ? unnamed(plan.level, next) : next.name.trim();
    return changes.savePlan.mutateAsync({ id: plan.id, ...fields, name, ...(moved ? { parent_id: parentFor(plan.level, next, plans.filter((item) => item.id !== plan.id))?.id ?? null } : {}) });
  };
  const savePlan = (plan: Plan, fields: Partial<NewPlan>) => attempt(() => changePlan(plan, fields));
  const removePlan = (plan: Plan) => attempt(async () => {
    await changes.removePlan.mutateAsync(plan.id);
    setSelection({ kind: "month" });
    for (const { id, parent_id } of strays(plans.filter((item) => item.id !== plan.id).map((item) => (item.parent_id === plan.id ? { ...item, parent_id: null } : item)))) await changes.savePlan.mutateAsync({ id, parent_id });
  });

  const savePiece = (piece: PieceSummary, fields: PieceFields) => { void attempt(() => changes.savePiece.mutateAsync({ planId: piece.plan_id, id: piece.id, fields })); };
  const addPost = (day: string, fields: PieceFields) => attempt(async () => {
    const week = await weekFor(day);
    const [piece] = await changes.addPieces.mutateAsync({ planId: week.id, pieces: [{ ...fields, day }] });
    showDay(day);
    setSelection({ kind: "week", id: week.id });
    setOpened({ id: piece.id });
  });
  const removePiece = (piece: PieceSummary) => { setOpened(null); setSelection({ kind: "week", id: piece.plan_id }); void attempt(() => changes.removePieces.mutateAsync({ planId: piece.plan_id, ids: [piece.id] })); };

  /** Why a card cannot be moved, or null. What is still being prepared always can. */
  const blocked = (card: Card) => (card.status.look === "published" ? "It is already published." : card.post && onAir(card.post) ? moveBlockReason(card.post, canManage) : null);
  /** Moves a piece of the plan to another day, and to that day's week. */
  const replan = async (piece: PieceSummary, day: string, fields: PieceFields = {}) => {
    const from = planById.get(piece.plan_id);
    const week = await weekFor(day, from);
    await changes.savePiece.mutateAsync({ planId: piece.plan_id, id: piece.id, fields: { ...fields, day, ...(week.id === piece.plan_id ? {} : { plan_id: week.id }) } });
    const hidden = piece.written.filter((network) => !week.networks.includes(network));
    if (hidden.length) toast({ description: `That week does not go out on ${hidden.map((network) => NETWORK_NAME[network]).join(" or ")}. The copy is kept: switch the network on in the week to see it.` });
  };
  /** A draft moves at once. One that is on air asks first, because the real post moves too. */
  const moveCard = (card: Card, day: string) => {
    if (day === card.day) return;
    const reason = blocked(card);
    if (reason) return void toast({ title: "It stays where it is", description: reason });
    if (card.status.look !== "air") { if (card.piece) { const { piece } = card; void attempt(() => replan(piece, day)); } return; }
    if (day < today) return void toast({ title: "It stays where it is", description: "That day has passed, and this post is still to go out." });
    setMoving({ card, day });
  };
  const moveOnAir = () => attempt(async () => {
    if (!moving?.card.post) return;
    const { card, day } = moving;
    const variant = card.post!.social_post_variants.find((item) => item.scheduled_for_utc);
    if (!variant) throw new Error("This post has no time in the Calendar yet.");
    await move.mutateAsync({ post: card.post!, variantId: variant.id, date: day, timezone });
    setMoving(null);
    if (card.piece) await replan(card.piece, day);
    toast({ description: `"${card.title}" now goes out on ${dayLabel(day)}. The Calendar has it too.` });
  });

  /** Keeps the plan at the time its post was sent for, if that was changed on the way. */
  const settle = (card: Card, when: string) => {
    const [day, at] = when.split("T");
    const { piece } = card;
    if (piece && (piece.day !== day || piece.at?.slice(0, 5) !== at)) void attempt(() => replan(piece, day, { at }));
  };
  const submitPost = (post: SocialPost) => attempt(async () => { await transition.mutateAsync({ postId: post.id, action: "submit" }); toast({ description: "Sent for approval. Once approved, it goes to the Calendar." }); });

  const proposal = useProposal({
    brandKey: brand.key, choice,
    // BOSS only sees what is inside the plan it was asked about. A week or a month already planned stays as it is.
    tidy: (reply) => (reply.task === "themes" || reply.task === "batches"
      ? { ...reply, plans: reply.plans.filter((item) => !plans.some((plan) => plan.level === (reply.task === "themes" ? "theme" : "batch") && overlaps(plan, item))) } : reply),
    onKeep: async (reply, { plan }) => {
      if (!plan) return;
      if (reply.task === "direction") await changes.savePlan.mutateAsync({ id: plan.id, ...reply.direction });
      else if (reply.task === "themes" || reply.task === "batches") await addPlans(reply.plans.map((item) => ({ ...item, level: reply.task === "themes" ? "theme" as const : "batch" as const, parent_id: plan.id, networks: plan.networks })));
      else if (reply.task === "pieces") await changes.addPieces.mutateAsync({ planId: plan.id, pieces: reply.pieces.map((item) => ({ ...item, category: item.category as PieceFields["category"] })) });
    },
  });
  /** Hands the panel to BOSS for one plan. */
  const askBoss = (task: PlanningTask, plan: Plan) => {
    const days = daysBetween(plan.starts_on, plan.ends_on).filter((day) => !cards.some((card) => card.day === day));
    proposal.open({ task, plan, freeDays: days.length || 1 });
    if (task !== "themes") showDay(plan.starts_on);
    setSelection(placeOf(plan));
    setBossOpen(true);
    setPanelOpen(true);
  };

  /** Words a correction as one of the brand's writing rules. */
  const remember = async (rule: string) => {
    if (setup.rules.toLowerCase().includes(rule.toLowerCase())) return;
    await changes.saveSetup.mutateAsync({ rules: [setup.rules.trim(), rule].filter(Boolean).join("\n") });
  };
  const importPlan = async (plan: ImportedPlan) => {
    const columns = withColumns(setup.columns, plan.columns.map((label) => ({ label, hint: "" })));
    if (columns.length !== setup.columns.length) await changes.saveSetup.mutateAsync({ columns });
    const idOf = (label: string) => columns.find((column) => column.label.toLowerCase() === label.trim().toLowerCase())?.id;
    const week = await addPlan("batch", plan, { name: plan.name, notes: plan.notes, networks: plan.networks.length ? plan.networks : setup.networks });
    try {
      await changes.addPieces.mutateAsync({ planId: week.id, pieces: plan.pieces.map((piece) => ({ ...piece, extras: Object.fromEntries(Object.entries(piece.extras ?? {}).flatMap(([label, value]) => { const id = idOf(label); return id ? [[id, value]] : []; })) })) });
    } catch (problem) {
      // A week without its posts would look like a finished import.
      await changes.removePlan.mutateAsync(week.id).catch(() => undefined);
      throw problem;
    }
    setMonth(monthOf(plan.starts_on));
    select({ kind: "week", id: week.id });
    toast({ description: `${plan.pieces.length} ${plan.pieces.length === 1 ? "post" : "posts"} imported.` });
  };

  const matches = useMemo(() => matchPosts(cards.flatMap((card) => (card.piece && monthOf(card.day) === month ? [card.piece] : [])), posts, brand.accountIds, new Set(pieces.flatMap((piece) => piece.post_id ?? [])), timezone), [brand.accountIds, cards, month, pieces, posts, timezone]);
  const linkMatches = () => attempt(async () => {
    for (const { piece, post } of matches) await changes.savePiece.mutateAsync({ planId: piece.plan_id, id: piece.id, fields: { post_id: post.id } });
    toast({ description: `${matches.length} ${matches.length === 1 ? "post" : "posts"} linked to the plan.` });
  });

  return {
    brand, data: { ...data, pieces }, plans, setup, pieces, cards, posts: postById, free, timezone, today, projectId, choice, writer, fields, proposal, changes,
    canManage, canApprove, needsApproval, onCreatePost, onOpenPost,
    month, span, goal, theme, showMonth, showDay, selection, select, panelOpen, setPanelOpen, bossOpen, setBossOpen, askBoss, opened, openPost, closePost: () => setOpened(null),
    planById, networksOf, progressIn, attempt, addPlan, themeFor, weekFor, changePlan, savePlan, removePlan, savePiece, addPost, removePiece,
    blocked, moveCard, moving, setMoving, moveOnAir, movingNow: move.isPending, sending, setSending, settle, submitPost, editing, edit, remember, importPlan, matches, linkMatches,
  };
}
export type Board = ReturnType<typeof usePlannerBoard>;

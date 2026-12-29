// The Master Planner's own rules: where a piece stands, how a plan is going, and
// how a piece becomes a post in the composer.
//
// A piece's status is worked out from its copy and its post, never stored, so the
// plan cannot say "Scheduled" about a post that was canceled.

import type { ComposerDraft, SocialPost } from "@/hooks/useSocialPublisher";
import type { SocialCategory } from "@/lib/socialCategories";
import { minutesUntil, MIN_SCHEDULE_LEAD_MINUTES, SOCIAL_STATUS_META, utcToZonedLocal, type SocialPlatform, type SocialWorkflowStatus } from "@/lib/socialPublisher";
import {
  addDays, COPY_LIMIT, MAX_COLUMNS, monthsOf, PLAN_NETWORKS, PUBLISHED_HERE,
  type CopyField, type PlanColumn, type PlanFormat, type PlanLevel, type PlanNetwork, type Span,
} from "../../../supabase/functions/_shared/social-plan-rules.ts";

export interface Plan {
  id: string; org_id: string; brand_key: string; level: PlanLevel; parent_id: string | null;
  name: string; objective: string; audience: string; message: string; success: string; notes: string;
  networks: PlanNetwork[]; starts_on: string; ends_on: string;
}
/** What progress is counted from, for every piece of the brand. */
export interface PieceSummary { id: string; plan_id: string; day: string; at: string | null; written: PlanNetwork[]; posted_on: PlanNetwork[]; post_id: string | null }
export type PieceText = Record<CopyField | "on_screen_text" | "youtube_playlist", string>;
export interface PlanPiece extends PieceSummary, PieceText {
  type: string; theme: string; category: SocialCategory | null; format: PlanFormat; cover: string; needs_art: boolean; extras: Record<string, string>;
}
export type PieceFields = Partial<Omit<PlanPiece, "id" | "plan_id" | "written">>;
export interface BrandSetup { purpose: string; rules: string; columns: PlanColumn[]; networks: PlanNetwork[] }

/** What the database works out as `written`, for a change not saved yet. */
export const writtenNetworks = (piece: PieceText): PlanNetwork[] => PLAN_NETWORKS.filter((network) => (network === "youtube"
  ? piece.youtube_title.trim() && piece.youtube_description.trim() : piece[`${network}_caption`].trim()));

const UTC = { timeZone: "UTC" } as const;
const date = (day: string) => new Date(`${day}T00:00:00Z`);
/** "Sun, Jan 3" */
export const dayLabel = (day: string) => date(day).toLocaleDateString("en-US", { ...UTC, weekday: "short", month: "short", day: "numeric" });
/** "7:30 AM", from the database's "07:30:00" */
export const timeLabel = (at: string) => new Date(`1970-01-01T${at.slice(0, 5)}:00Z`).toLocaleTimeString("en-US", { ...UTC, hour: "numeric", minute: "2-digit" });
/** "Jan 3 to Jan 11, 2027" */
export function periodLabel(first: string, last: string) {
  const month = { ...UTC, month: "short", day: "numeric" } as const;
  const full = { ...month, year: "numeric" } as const;
  if (first === last) return date(first).toLocaleDateString("en-US", full);
  return `${date(first).toLocaleDateString("en-US", first.slice(0, 4) === last.slice(0, 4) ? month : full)} to ${date(last).toLocaleDateString("en-US", full)}`;
}

export type PlanNode = Plan & { inside: PlanNode[] };
/** The brand's plans as a tree, by date. One whose parent is not in the list stands on its own. */
export function planTree(plans: Plan[]): PlanNode[] {
  const sorted = [...plans].sort((a, b) => a.starts_on.localeCompare(b.starts_on) || b.ends_on.localeCompare(a.ends_on) || a.name.localeCompare(b.name));
  const known = new Set(plans.map((plan) => plan.id));
  const under = (parent: string | null): PlanNode[] => sorted
    .filter((plan) => (parent === null ? !plan.parent_id || !known.has(plan.parent_id) : plan.parent_id === parent))
    .map((plan) => ({ ...plan, inside: under(plan.id) }));
  return under(null);
}
/** The plan and all that is inside it. */
export const withInside = (node: PlanNode): string[] => [node.id, ...node.inside.flatMap(withInside)];

/** The post's own time in the workspace's time zone, as "2027-01-05T19:00". */
export function postTime(post: SocialPost, timezone: string): string | null {
  const when = post.social_post_variants.map((variant) => variant.scheduled_for_utc ?? variant.published_at).find(Boolean);
  return when ? utcToZonedLocal(when, timezone) : null;
}
const LIVE = ["published", "partially_published"];

export type NetworkState = "empty" | "written" | "planned" | "done";
/** Where one network's version of a piece stands. */
export function networkState(piece: PieceSummary, post: SocialPost | undefined, network: PlanNetwork): NetworkState {
  if (!PUBLISHED_HERE.includes(network)) return piece.posted_on.includes(network) ? "done" : piece.written.includes(network) ? "written" : "empty";
  const version = post?.workflow_status === "canceled" ? undefined : post?.social_post_variants.find((variant) => variant.platform === network);
  if (version) return version.publication_status === "published" ? "done" : "planned";
  return piece.written.includes(network) ? "written" : "empty";
}

export interface PieceStatus { label: string; className: string; stage: "idea" | "ready" | "scheduled" | "published" }
const NEUTRAL = "bg-muted text-muted-foreground border-border";
export function pieceStatus(piece: PieceSummary, post: SocialPost | undefined, networks: PlanNetwork[]): PieceStatus {
  if (post) {
    const meta = SOCIAL_STATUS_META[post.workflow_status as SocialWorkflowStatus] ?? SOCIAL_STATUS_META.draft;
    const stage = LIVE.includes(post.workflow_status) ? "published" : ["scheduled", "publishing"].includes(post.workflow_status) ? "scheduled" : "ready";
    return { ...meta, label: post.workflow_status === "draft" ? "Draft post" : meta.label, stage };
  }
  const states = networks.map((network) => networkState(piece, undefined, network));
  if (states.length && states.every((state) => state === "done")) return { ...SOCIAL_STATUS_META.published, label: "Posted", stage: "published" };
  if (states.length && states.every((state) => state !== "empty")) return { label: "Copy ready", className: "bg-amber-50 text-amber-800 border-amber-200", stage: "ready" };
  if (states.some((state) => state !== "empty")) return { label: "Copy started", className: NEUTRAL, stage: "idea" };
  return { label: "Idea", className: NEUTRAL, stage: "idea" };
}

export interface Progress { total: number; ready: number; scheduled: number; published: number }
/** How many pieces have reached each point. One that is published also counts as scheduled and ready. */
export function planProgress(pieces: PieceSummary[], posts: Map<string, SocialPost>, networksOf: (planId: string) => PlanNetwork[]): Progress {
  const stages = pieces.map((piece) => pieceStatus(piece, piece.post_id ? posts.get(piece.post_id) : undefined, networksOf(piece.plan_id)).stage);
  const reached = (...from: PieceStatus["stage"][]) => stages.filter((stage) => from.includes(stage)).length;
  return { total: stages.length, ready: reached("ready", "scheduled", "published"), scheduled: reached("scheduled", "published"), published: reached("published") };
}

/** The post's time when it is waiting to go out at another time than the plan says. */
export function timeDrift(piece: PieceSummary, post: SocialPost | undefined, timezone: string): string | null {
  if (!post || post.workflow_status !== "scheduled") return null;
  const time = postTime(post, timezone);
  if (!time) return null;
  const [day, at] = time.split("T");
  return day === piece.day && (!piece.at || at.slice(0, 5) === piece.at.slice(0, 5)) ? null : time;
}

/**
 * Posts made before the plan was here, matched by day: the only piece of a day
 * with the only post of that brand and day. Anything less clear is left out.
 */
export function matchPosts(pieces: PlanPiece[], posts: SocialPost[], accountIds: string[], taken: Set<string>, timezone: string): { piece: PlanPiece; post: SocialPost }[] {
  const free = posts.flatMap((post) => {
    const day = postTime(post, timezone)?.slice(0, 10);
    return day && !taken.has(post.id) && post.workflow_status !== "canceled" && post.social_post_variants.some((variant) => accountIds.includes(variant.social_account_id)) ? [{ post, day }] : [];
  });
  return pieces.filter((piece) => !piece.post_id).flatMap((piece) => {
    const sameDay = free.filter((item) => item.day === piece.day);
    return sameDay.length === 1 && pieces.filter((other) => other.day === piece.day).length === 1 ? [{ piece, post: sameDay[0].post }] : [];
  });
}

/** What the composer opens with. The media is all that is left to add. */
export function draftFromPiece(piece: PlanPiece, plan: Plan, accounts: { id: string; platform: SocialPlatform }[], timezone: string, now = Date.now()): { draft: Partial<ComposerDraft>; schedule: boolean } {
  const scheduledLocal = `${piece.day}T${(piece.at ?? "09:00").slice(0, 5)}`;
  const inTime = Boolean(piece.at) && minutesUntil(scheduledLocal, timezone, now) >= MIN_SCHEDULE_LEAD_MINUTES;
  return {
    schedule: inTime,
    draft: {
      title: (piece.theme || piece.type || plan.name).slice(0, 160),
      category: piece.category,
      facebookCaption: piece.facebook_caption, instagramCaption: piece.instagram_caption,
      facebookFormat: piece.format === "text" ? "text" : piece.format === "reel" ? "video" : "image",
      instagramFormat: piece.format === "text" ? "image" : piece.format,
      accountIds: accounts.filter((account) => plan.networks.includes(account.platform)).map((account) => account.id),
      notes: [piece.on_screen_text && `On-screen text:\n${piece.on_screen_text}`, piece.cover && `Cover: ${piece.cover}`].filter(Boolean).join("\n\n"),
      ...(inTime ? { scheduledLocal } : {}),
    },
  };
}

/** What would stop this text on its network, or null. */
export function copyProblem(field: CopyField, text: string): string | null {
  const limit = COPY_LIMIT[field];
  if (limit && text.length > limit) return `${(text.length - limit).toLocaleString("en-US")} characters over the limit of ${limit.toLocaleString("en-US")}.`;
  if (field === "instagram_caption" && (text.match(/(^|\s)#[\p{L}\p{N}_]+/gu) ?? []).length > 30) return "Instagram takes at most 30 hashtags.";
  return null;
}

/** About what BOSS costs to write this much copy, in cents, rounded up to 5. The usage ledger has the real figure. */
export function copyEstimate(pieces: number, networks: PlanNetwork[]): number {
  const words = 100 + networks.reduce((sum, network) => sum + { instagram: 200, facebook: 200, youtube: 280, tiktok: 120, linkedin: 320 }[network], 0);
  // The brand is read in full once; each group of three pieces also has some thinking.
  const cents = 6 + Math.ceil(pieces / 3) * 3 + (pieces * words * 2_000) / 1_000_000;
  return Math.ceil(cents / 5) * 5;
}

/** The plans a new one can go inside: a theme in a goal, a batch in a theme or straight in a goal. */
export const parentChoices = (level: PlanLevel, plans: Plan[]) => plans.filter((plan) => (level === "theme" ? plan.level === "goal" : level === "batch" && plan.level !== "batch"));

/** Goals and themes start with a month: this one in its first days, or the next. */
const monthStart = (day: string) => (day.slice(8) <= "10" ? `${day.slice(0, 8)}01` : addDays(monthsOf({ starts_on: day, ends_on: addDays(day, 31) })[0].ends_on, 1));

/** The dates a new plan opens with: right after the last one of its kind, or from now. */
export function newPeriod(level: PlanLevel, plans: Plan[], parent: Plan | null, today: string): Span {
  const last = plans.filter((plan) => plan.level === level && plan.parent_id === (parent?.id ?? null)).map((plan) => plan.ends_on).sort().pop();
  const now = level === "batch" ? today : monthStart(today);
  const from = [last ? addDays(last, 1) : now, parent?.starts_on ?? ""].sort()[1];
  const starts_on = parent && from > parent.ends_on ? parent.starts_on : from;
  const until = (days: number) => monthsOf({ starts_on, ends_on: addDays(starts_on, days) });
  const ends_on = level === "batch" ? addDays(starts_on, 6) : level === "theme" ? until(40)[0].ends_on : until(100)[2].ends_on;
  return { starts_on, ends_on: parent && ends_on > parent.ends_on ? parent.ends_on : ends_on };
}

/** The brand's columns with new ones added. A label it already has keeps its id, so what was written there stays. */
export function withColumns(columns: PlanColumn[], added: { id?: string; label: string; hint: string }[]): PlanColumn[] {
  const next = [...columns];
  for (const { id, label, hint } of added) {
    const name = label.trim();
    if (!name || next.some((column) => column.label.toLowerCase() === name.toLowerCase()) || next.length >= MAX_COLUMNS) continue;
    const base = `c_${name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 30)}`;
    let unique = id || base;
    for (let count = 2; next.some((column) => column.id === unique); count += 1) unique = `${base}_${count}`;
    next.push({ id: unique, label: name, hint: hint.trim() });
  }
  return next;
}

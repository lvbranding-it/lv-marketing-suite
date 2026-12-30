// What a client sees of their plan, and what never leaves the server.
//
// A client gets posts that are approved, scheduled or published, and nothing
// about the rest: no drafts, reviews, comments, internal titles or notes. Every
// answer is built field by field from here, never passed on whole.
//
// Two times are mixed on purpose. The plan and the copy are the version the team
// last sent. The dates, and whether a post is out, are read from the real posts
// each time, so the client's calendar is always right.
//
// No Deno or browser APIs, so the site shares its types and the tests run it.

import {
  covers, isNamed, monthOf, monthSpan, overlaps, PLAN_NETWORKS, planOver, PUBLISHED_HERE,
  type PlanFormat, type PlanLevel, type PlanNetwork, type Span,
} from "./social-plan-rules.ts";

export const CLIENT_LANGUAGES = ["en", "es"] as const;
export type ClientLanguage = (typeof CLIENT_LANGUAGES)[number];
export const PASSWORD_LENGTH = { min: 4, max: 60 };
export const MAX_CLIENT_MONTHS = 24;

export type ClientState = "published" | "scheduled" | "approved";
export interface ClientMedia { type: "image" | "video"; url: string; cover: string | null }
export interface ClientText { network: PlanNetwork; title: string; text: string; tags: string }
export interface ClientPost {
  id: string; day: string; at: string | null; title: string; format: PlanFormat; state: ClientState;
  networks: { network: PlanNetwork; state: ClientState; link: string | null }[];
  media: ClientMedia[];
  /** Null for a post approved after the team last sent the plan: it is in the calendar, and its copy is not here yet. */
  texts: ClientText[] | null;
}
export interface ClientGoal extends Span { name: string; objective: string }
export interface ClientWeek extends Span { name: string }
export interface ClientMonth { month: string; theme: { name: string; objective: string } | null; weeks: ClientWeek[] }
/** The version the team sent. */
export interface ClientContent { goals: ClientGoal[]; months: ClientMonth[]; posts: Record<string, { title: string; texts: ClientText[] }> }
export interface ClientPlan {
  brand: { name: string; imageUrl: string | null }; language: ClientLanguage; updatedAt: string; today: string; timezone: string;
  goals: ClientGoal[]; months: ClientMonth[]; posts: ClientPost[];
  /** Whether the brand has an Instagram to show. */
  instagram: boolean;
}

/** What opening a client's link answers. */
export type ClientAnswer =
  | { state: "open"; plan: ClientPlan; pass: string | null }
  | { state: "password" | "wrong" | "wait"; language: ClientLanguage }
  | { state: "gone" };
/** What the team sees about a brand's page before sending it. */
export interface ClientPageStatus {
  page: { token: string | null; language: ClientLanguage; months: string[]; hasPassword: boolean; updatedAt: string } | null;
  /** Posts the client can see in the calendar but whose copy they do not have yet. */
  waiting: number;
  /** Whether sending it again would change anything for the client. */
  changed: boolean;
  /** Every month there is something to show or a plan for, with its posts a client may see. */
  months: { month: string; posts: number }[];
}

export type ClientRequest =
  | { action: "status" | "close"; org_id: string; brand_key: string }
  /** No `password` keeps the one there is; null takes it away. */
  | { action: "update"; org_id: string; brand_key: string; months: string[]; language: ClientLanguage; password?: string | null }
  | { action: "open" | "feed"; token: string; password?: string; pass?: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BRAND = /^(page|account):[\w-]{1,110}$/;
const MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
/** The request, or what is wrong with it. */
export function readClientRequest(raw: unknown): ClientRequest | string {
  const input = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (input.action === "open" || input.action === "feed") {
    if (!UUID.test(String(input.token))) return "This link is not complete.";
    const text = (value: unknown) => (typeof value === "string" && value.length <= 200 ? value : undefined);
    return { action: input.action, token: input.token as string, password: text(input.password)?.trim() || undefined, pass: text(input.pass) };
  }
  if (!["status", "close", "update"].includes(input.action as string)) return "Unknown request";
  if (!UUID.test(String(input.org_id)) || !BRAND.test(String(input.brand_key))) return "Choose a brand";
  const owner = { org_id: input.org_id as string, brand_key: input.brand_key as string };
  if (input.action !== "update") return { action: input.action as "status" | "close", ...owner };
  const months = Array.isArray(input.months) ? [...new Set(input.months)].sort() : [];
  if (!months.length || months.length > MAX_CLIENT_MONTHS || !months.every((month) => typeof month === "string" && MONTH.test(month))) return "Choose at least one month.";
  if (!CLIENT_LANGUAGES.includes(input.language as ClientLanguage)) return "Choose the language of the page.";
  const request = { action: "update" as const, ...owner, months: months as string[], language: input.language as ClientLanguage };
  if (input.password === undefined || input.password === null) return { ...request, password: input.password };
  const password = String(input.password).trim();
  if (password.length < PASSWORD_LENGTH.min || password.length > PASSWORD_LENGTH.max) return `The password needs ${PASSWORD_LENGTH.min} to ${PASSWORD_LENGTH.max} characters.`;
  return { ...request, password };
}

// What is read from the database. Only what a client may see is asked for, plus
// what decides it.
export const CLIENT_WORKFLOWS = ["approved", "scheduled", "publishing", "published", "partially_published"];
export const POST_COLUMNS = "id,workflow_status,created_at,social_post_variants!inner(id,social_account_id,platform,format,caption,scheduled_for_utc,published_at,publication_status,provider_permalink,social_post_assets(public_url,media_type,position,thumbnail_url))";
export const PIECE_COLUMNS = "id,day,at,theme,format,posted_on,post_id,youtube_title,youtube_description,youtube_tags,tiktok_caption,linkedin_caption,social_plans!inner(brand_key)";
export const PLAN_COLUMNS = "id,level,name,objective,starts_on,ends_on";

export interface VariantRow {
  id: string; social_account_id: string; platform: PlanNetwork; format: string; caption: string;
  scheduled_for_utc: string | null; published_at: string | null; publication_status: string; provider_permalink: string | null;
  social_post_assets: { public_url: string; media_type: "image" | "video"; position: number; thumbnail_url: string | null }[];
}
export interface PostRow { id: string; workflow_status: string; social_post_variants: VariantRow[] }
export interface PieceRow {
  id: string; day: string; at: string | null; theme: string; format: PlanFormat; posted_on: PlanNetwork[]; post_id: string | null;
  youtube_title: string; youtube_description: string; youtube_tags: string; tiktok_caption: string; linkedin_caption: string;
}
export interface PlanRow extends Span { id: string; level: PlanLevel; name: string; objective: string }
export interface ClientRows { posts: PostRow[]; pieces: PieceRow[]; plans: PlanRow[]; accountIds: string[]; timezone: string }

/** A moment as the workspace's clock says it: "2027-01-05" and "19:00". */
export function localTime(iso: string, timeZone: string): { day: string; at: string } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(iso)).map((part) => [part.type, part.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, at: `${parts.hour}:${parts.minute}` };
}

/** Where one network's version stands for the client, or null when it is not theirs to see. */
function variantState(workflow: string, publication: string): ClientState | null {
  if (publication === "published") return "published";
  if (["scheduled", "publishing"].includes(publication)) return "scheduled";
  return workflow === "approved" && publication === "draft" ? "approved" : null;
}
/** The first line of a caption, for a post with no topic in the plan. Its title in the composer is internal. */
export function captionTitle(caption: string) {
  const line = caption.split("\n").map((part) => part.trim()).find(Boolean) ?? "";
  if (line.length <= 80) return line;
  const cut = line.slice(0, 80);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 50)).trimEnd()}\u2026`;
}
const FORMAT: Record<string, PlanFormat> = { reel: "reel", video: "reel", carousel: "carousel", image: "image", text: "text", link: "text" };
/** The networks this app does not publish to, once the team has marked them as posted. */
const byHand = (piece: PieceRow): ClientText[] => PLAN_NETWORKS.filter((network) => piece.posted_on.includes(network) && !PUBLISHED_HERE.includes(network)).map((network) => (
  network === "youtube" ? { network, title: piece.youtube_title, text: piece.youtube_description, tags: piece.youtube_tags }
    : { network, title: "", text: network === "tiktok" ? piece.tiktok_caption : piece.linkedin_caption, tags: "" }));

export type LivePost = Omit<ClientPost, "texts"> & { texts: ClientText[] };
const inOrder = (a: LivePost, b: LivePost) => a.day.localeCompare(b.day) || (a.at ?? "").localeCompare(b.at ?? "") || a.id.localeCompare(b.id);

/** Every post of the brand a client may see, as it is now. */
export function clientPosts({ posts, pieces, accountIds, timezone }: ClientRows): LivePost[] {
  const pieceOf = new Map(pieces.flatMap((piece) => (piece.post_id ? [[piece.post_id, piece] as const] : [])));
  const shown = new Set<string>();
  const list: LivePost[] = [];
  for (const post of posts) {
    if (!CLIENT_WORKFLOWS.includes(post.workflow_status)) continue;
    const versions = post.social_post_variants
      .filter((variant) => accountIds.includes(variant.social_account_id))
      .flatMap((variant) => { const state = variantState(post.workflow_status, variant.publication_status); return state ? [{ variant, state }] : []; })
      .sort((a, b) => PLAN_NETWORKS.indexOf(a.variant.platform) - PLAN_NETWORKS.indexOf(b.variant.platform));
    if (!versions.length) continue;
    const piece = pieceOf.get(post.id);
    const time = versions.map(({ variant }) => variant.scheduled_for_utc ?? variant.published_at).find(Boolean);
    // An approved post without a time of its own keeps the day the plan gave it.
    const when = time && (post.workflow_status !== "approved" || !piece) ? localTime(time, timezone) : piece ? { day: piece.day, at: piece.at?.slice(0, 5) ?? null } : null;
    if (!when) continue;
    const texts: ClientText[] = [...versions.map(({ variant }) => ({ network: variant.platform, title: "", text: variant.caption, tags: "" })), ...(piece ? byHand(piece) : [])];
    const media = versions.map(({ variant }) => variant.social_post_assets ?? []).find((assets) => assets.length) ?? [];
    if (piece) shown.add(piece.id);
    list.push({
      id: post.id, ...when, format: FORMAT[versions[0].variant.format] ?? "image",
      title: piece?.theme.trim() || captionTitle(versions.map(({ variant }) => variant.caption).find((caption) => caption.trim()) ?? ""),
      state: (["scheduled", "approved", "published"] as const).find((state) => versions.some((version) => version.state === state))!,
      networks: [
        ...versions.map(({ variant, state }) => ({ network: variant.platform, state, link: state === "published" ? variant.provider_permalink : null })),
        ...(piece ? byHand(piece) : []).map(({ network }) => ({ network, state: "published" as const, link: null })),
      ],
      media: [...media].sort((a, b) => a.position - b.position).map((asset) => ({ type: asset.media_type, url: asset.public_url, cover: asset.thumbnail_url })),
      texts,
    });
  }
  // What the team posted by hand and has no post here a client may see.
  for (const piece of pieces) {
    const texts = shown.has(piece.id) ? [] : byHand(piece);
    if (!texts.length) continue;
    list.push({
      id: piece.id, day: piece.day, at: piece.at?.slice(0, 5) ?? null, format: piece.format, state: "published", media: [], texts,
      title: piece.theme.trim() || texts[0].title || captionTitle(texts[0].text),
      networks: texts.map(({ network }) => ({ network, state: "published", link: null })),
    });
  }
  return list.sort(inOrder);
}

/** The version to send: the plan of these months and the copy of the posts in them. A week with nothing to show yet is left out. */
export function clientContent(rows: ClientRows, months: string[]): ClientContent {
  const posts = clientPosts(rows).filter((post) => months.includes(monthOf(post.day)));
  const spans = months.map(monthSpan);
  const goals = rows.plans.filter((plan) => plan.level === "goal" && spans.some((span) => overlaps(plan, span)));
  return {
    goals: goals.sort((a, b) => a.starts_on.localeCompare(b.starts_on)).map(({ name, objective, starts_on, ends_on }) => ({ name, objective, starts_on, ends_on })),
    months: months.map((month) => {
      const theme = planOver("theme", monthSpan(month), rows.plans);
      const weeks = rows.plans.filter((plan) => plan.level === "batch" && isNamed(plan) && posts.some((post) => monthOf(post.day) === month && covers(plan, post.day)));
      return {
        month,
        theme: theme && (isNamed(theme) || theme.objective.trim()) ? { name: isNamed(theme) ? theme.name : "", objective: theme.objective } : null,
        weeks: weeks.sort((a, b) => a.starts_on.localeCompare(b.starts_on)).map(({ name, starts_on, ends_on }) => ({ name, starts_on, ends_on })),
      };
    }),
    posts: Object.fromEntries(posts.map(({ id, title, texts }) => [id, { title, texts }])),
  };
}

/** The sent version over the posts as they are now. One that was canceled or taken back since is gone from every part. */
export function clientView(content: ClientContent, rows: ClientRows): Pick<ClientPlan, "goals" | "months" | "posts"> {
  const months = content.months.map((item) => item.month);
  const posts = clientPosts(rows).filter((post) => months.includes(monthOf(post.day))).map((post): ClientPost => {
    const sent = content.posts[post.id];
    return { ...post, title: sent?.title ?? post.title, texts: sent?.texts ?? null };
  });
  return {
    goals: content.goals, posts,
    months: content.months.map((item) => ({ ...item, weeks: item.weeks.filter((week) => posts.some((post) => monthOf(post.day) === item.month && covers(week, post.day))) })),
  };
}

/** Equal whatever the order of the fields: the database keeps its own. */
function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object" || Array.isArray(a) !== Array.isArray(b)) return false;
  const [left, right] = [a, b] as Record<string, unknown>[];
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => key in right && equal(left[key], right[key]));
}
/** What the client would see change if it were sent again now. */
export function clientChanges(sent: ClientContent, rows: ClientRows): { waiting: number; changed: boolean } {
  const now = clientContent(rows, sent.months.map((item) => item.month));
  const ids = Object.keys(now.posts);
  const waiting = ids.filter((id) => !sent.posts[id]).length;
  // A post that was taken back is already out of the client's page.
  return { waiting, changed: waiting > 0 || ids.some((id) => !equal(now.posts[id], sent.posts[id])) || !equal(now.goals, sent.goals) || !equal(now.months, sent.months) };
}

/** The months to choose from: those with a plan or with posts a client may see. */
export function clientMonths(rows: ClientRows): { month: string; posts: number }[] {
  const counts = new Map<string, number>();
  for (const plan of rows.plans) if (plan.level === "theme" || plan.level === "batch") for (const day of [plan.starts_on, plan.ends_on]) counts.set(monthOf(day), 0);
  for (const post of clientPosts(rows)) counts.set(monthOf(post.day), (counts.get(monthOf(post.day)) ?? 0) + 1);
  return [...counts].map(([month, posts]) => ({ month, posts })).sort((a, b) => a.month.localeCompare(b.month));
}

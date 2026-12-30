/**
 * What the Master Planner's screens and BOSS both need to know: networks, the
 * copy each one takes, limits and dates. Days are "2027-01-03" text all the way
 * through, never a Date in someone's time zone.
 *
 * No Deno or browser APIs: the site and the tests import it too.
 */
export const PLAN_NETWORKS = ["instagram", "facebook", "youtube", "tiktok", "linkedin"] as const;
export type PlanNetwork = (typeof PLAN_NETWORKS)[number];
export const NETWORK_NAME: Record<PlanNetwork, string> = {
  instagram: "Instagram", facebook: "Facebook", youtube: "YouTube Shorts", tiktok: "TikTok", linkedin: "LinkedIn",
};
/** The networks a post here is published to. The team posts to the others by hand. */
export const PUBLISHED_HERE: readonly PlanNetwork[] = ["instagram", "facebook"];

export const COPY_FIELDS = {
  instagram: ["instagram_caption"],
  facebook: ["facebook_caption"],
  youtube: ["youtube_title", "youtube_description", "youtube_tags"],
  tiktok: ["tiktok_caption", "tiktok_cover"],
  linkedin: ["linkedin_caption"],
} as const satisfies Record<PlanNetwork, readonly string[]>;
export type CopyField = (typeof COPY_FIELDS)[PlanNetwork][number];
/** What each app accepts, in characters. */
export const COPY_LIMIT: Partial<Record<CopyField, number>> = {
  instagram_caption: 2_200, facebook_caption: 63_206, linkedin_caption: 3_000,
  youtube_title: 100, youtube_description: 5_000, youtube_tags: 500, tiktok_caption: 2_200,
};

export const PLAN_FORMATS = ["reel", "carousel", "image", "text"] as const;
export type PlanFormat = (typeof PLAN_FORMATS)[number];
export const PLAN_CATEGORIES = [
  "educational", "entertainment", "inspirational", "promotional", "social_proof", "community",
  "behind_scenes", "personal", "trending", "evergreen", "collaboration", "ugc",
] as const;

export type PlanLevel = "goal" | "theme" | "batch";
export interface PlanColumn { id: string; label: string; hint: string }
export const MAX_COLUMNS = 6;

/** BOSS plans and writes at most this much in one request, to answer in time. */
export const MAX_PIECES = 31;
export const MAX_COPY_PIECES = 3;
export const MAX_PLAN_BRIEF = 20_000;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const at = (day: string) => Date.parse(`${day}T00:00:00Z`);
export const isDay = (value: unknown): value is string => typeof value === "string" && DAY.test(value) && !Number.isNaN(at(value)) && addDays(value, 0) === value;
export function addDays(day: string, count: number) { return new Date(at(day) + count * 86_400_000).toISOString().slice(0, 10); }
/** Every day from the first to the last, both included. */
export function daysBetween(first: string, last: string): string[] {
  const days: string[] = [];
  for (let day = first; day <= last && days.length < 1_000; day = addDays(day, 1)) days.push(day);
  return days;
}
export const weekday = (day: string) => new Date(at(day)).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "long" });

export interface Span { starts_on: string; ends_on: string }
/** The calendar months in a period, the first and last cut to it. */
export function monthsOf({ starts_on, ends_on }: Span): Span[] {
  const spans: Span[] = [];
  for (let day = starts_on; day <= ends_on && spans.length < 30;) {
    const [year, month] = day.split("-").map(Number);
    const last = new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    spans.push({ starts_on: day, ends_on: last < ends_on ? last : ends_on });
    day = addDays(last, 1);
  }
  return spans;
}
/** The weeks in a period, Monday to Sunday. One or two loose days at an end join the week beside them. */
export function weeksOf({ starts_on, ends_on }: Span): Span[] {
  const spans: Span[] = [];
  for (let day = starts_on; day <= ends_on && spans.length < 60;) {
    const sunday = addDays(day, (7 - new Date(at(day)).getUTCDay()) % 7);
    spans.push({ starts_on: day, ends_on: sunday < ends_on ? sunday : ends_on });
    day = addDays(sunday, 1);
  }
  const short = (span: Span) => daysBetween(span.starts_on, span.ends_on).length < 3;
  if (spans.length > 1 && short(spans[0])) spans.splice(0, 2, { starts_on: spans[0].starts_on, ends_on: spans[1].ends_on });
  if (spans.length > 1 && short(spans[spans.length - 1])) spans.splice(-2, 2, { starts_on: spans[spans.length - 2].starts_on, ends_on: spans[spans.length - 1].ends_on });
  return spans;
}

const UTC = { timeZone: "UTC" } as const;
export const monthOf = (day: string) => day.slice(0, 7);
export const monthSpan = (month: string): Span => { const [year, number] = month.split("-").map(Number); return { starts_on: `${month}-01`, ends_on: new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10) }; };
/** "January 2027" */
export const monthLabel = (month: string) => new Date(at(`${month}-01`)).toLocaleDateString("en-US", { ...UTC, month: "long", year: "numeric" });
/** "Jan 3 to Jan 11, 2027" */
export function periodLabel(first: string, last: string) {
  const month = { ...UTC, month: "short", day: "numeric" } as const;
  const full = { ...month, year: "numeric" } as const;
  if (first === last) return new Date(at(first)).toLocaleDateString("en-US", full);
  return `${new Date(at(first)).toLocaleDateString("en-US", first.slice(0, 4) === last.slice(0, 4) ? month : full)} to ${new Date(at(last)).toLocaleDateString("en-US", full)}`;
}
export const overlaps = (a: Span, b: Span) => a.starts_on <= b.ends_on && b.starts_on <= a.ends_on;
export const covers = (span: Span, day: string) => span.starts_on <= day && day <= span.ends_on;
const daysShared = (a: Span, b: Span) => (at(a.ends_on < b.ends_on ? a.ends_on : b.ends_on) - at(a.starts_on > b.starts_on ? a.starts_on : b.starts_on)) / 86_400_000 + 1;
/** The plan of a level that holds most of a period, or null. The first one made wins a tie. */
export function planOver<T extends Span & { id: string; level: PlanLevel }>(level: PlanLevel, span: Span, plans: T[]): T | null {
  return plans.filter((plan) => plan.level === level && overlaps(plan, span)).sort((a, b) => daysShared(b, span) - daysShared(a, span) || a.starts_on.localeCompare(b.starts_on) || a.id.localeCompare(b.id))[0] ?? null;
}
/** A name someone chose, not the dates a plan is given until it has one. */
export const isNamed = (plan: Span & { name: string }) => ![periodLabel(plan.starts_on, plan.ends_on), monthLabel(monthOf(plan.starts_on))].includes(plan.name);

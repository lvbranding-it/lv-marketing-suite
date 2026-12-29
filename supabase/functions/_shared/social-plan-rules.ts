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

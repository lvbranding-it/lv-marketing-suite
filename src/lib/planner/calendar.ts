// The plan as a calendar: a goal over a few months, a theme over a month, a focus
// over a week, and posts on their days. Places say the hierarchy, so nothing has
// to be opened to know what belongs to what.
//
// Months are "2027-01" and weeks start on Monday, like the ones BOSS plans.

import { addDays, monthsOf, weeksOf, type PlanLevel, type PlanNetwork, type Span } from "../../../supabase/functions/_shared/social-plan-rules.ts";
import type { PieceSummary, Plan } from "./plan";

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const UTC = { timeZone: "UTC" } as const;
const place = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;

export const monthOf = (day: string) => day.slice(0, 7);
export const monthSpan = (month: string): Span => { const [year, number] = month.split("-").map(Number); return { starts_on: `${month}-01`, ends_on: new Date(Date.UTC(year, number, 0)).toISOString().slice(0, 10) }; };
/** "January 2027" */
export const monthLabel = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-US", { ...UTC, month: "long", year: "numeric" });
export const shiftMonth = (month: string, by: number) => { const [year, number] = month.split("-").map(Number); return new Date(Date.UTC(year, number - 1 + by, 1)).toISOString().slice(0, 7); };
/** "Jan 4 to 10" or "Jan 25 to Feb 7": a week's dates where the year is already on screen. */
export function shortPeriod({ starts_on, ends_on }: Span) {
  const label = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-US", { ...UTC, month: "short", day: "numeric" });
  if (starts_on === ends_on) return label(starts_on);
  return `${label(starts_on)} to ${monthOf(starts_on) === monthOf(ends_on) ? Number(ends_on.slice(8)) : label(ends_on)}`;
}

/** The weeks that hold a month, Monday to Sunday, with the days of the months beside it. */
export function monthRows(month: string): string[][] {
  const { starts_on, ends_on } = monthSpan(month);
  const rows: string[][] = [];
  for (let monday = addDays(starts_on, -place(starts_on)); monday <= ends_on; monday = addDays(monday, 7)) rows.push(Array.from({ length: 7 }, (_, index) => addDays(monday, index)));
  return rows;
}

export const overlaps = (a: Span, b: Span) => a.starts_on <= b.ends_on && b.starts_on <= a.ends_on;
export const covers = (span: Span, day: string) => span.starts_on <= day && day <= span.ends_on;
const daysShared = (a: Span, b: Span) => (Date.parse(a.ends_on < b.ends_on ? a.ends_on : b.ends_on) - Date.parse(a.starts_on > b.starts_on ? a.starts_on : b.starts_on)) / 86_400_000 + 1;

/** The plan of a level that holds most of a period, or null. The first one made wins a tie. */
export function planOver(level: PlanLevel, span: Span, plans: Plan[]): Plan | null {
  return plans.filter((plan) => plan.level === level && overlaps(plan, span)).sort((a, b) => daysShared(b, span) - daysShared(a, span) || a.starts_on.localeCompare(b.starts_on) || a.id.localeCompare(b.id))[0] ?? null;
}
/** The week a day belongs to: the one it is already in when that still holds the day, or the shortest that does. */
export function weekAt(day: string, plans: Plan[], current?: string): Plan | null {
  const holding = plans.filter((plan) => plan.level === "batch" && covers(plan, day));
  const length = (plan: Plan) => Date.parse(plan.ends_on) - Date.parse(plan.starts_on);
  return holding.find((plan) => plan.id === current) ?? holding.sort((a, b) => length(a) - length(b) || a.id.localeCompare(b.id))[0] ?? null;
}
/** The plan a new or loose one goes inside, by its dates: a week in its month's theme or in the goal, a theme in its goal. */
export const parentFor = (level: PlanLevel, span: Span, plans: Plan[]): Plan | null => (level === "goal" ? null : (level === "batch" ? planOver("theme", span, plans) : null) ?? planOver("goal", span, plans));

/** Plans on their own that now have a place, after a goal or a theme is made or removed. */
export function strays(plans: Plan[]): { id: string; parent_id: string }[] {
  return plans.filter((plan) => !plan.parent_id).flatMap((plan) => { const parent = parentFor(plan.level, plan, plans); return parent ? [{ id: plan.id, parent_id: parent.id }] : []; });
}

/** The days around one that no week holds yet: its Monday to Sunday, cut where another week or another month's theme begins. */
export function gapAt(day: string, plans: Plan[]): Span {
  const theme = (at: string) => planOver("theme", { starts_on: at, ends_on: at }, plans)?.id;
  const free = (at: string) => !weekAt(at, plans) && theme(at) === theme(day);
  const monday = addDays(day, -place(day));
  let starts_on = day;
  let ends_on = day;
  while (starts_on > monday && free(addDays(starts_on, -1))) starts_on = addDays(starts_on, -1);
  while (ends_on < addDays(monday, 6) && free(addDays(ends_on, 1))) ends_on = addDays(ends_on, 1);
  return { starts_on, ends_on };
}

export interface Band extends Span { plan: Plan | null; from: number; to: number; lane: number }
/** What is drawn above a week's days: its plans, and the days nobody has planned. Two over the same days go one under the other. */
export function bandsIn(row: string[], plans: Plan[]): Band[] {
  const week = { starts_on: row[0], ends_on: row[6] };
  const bands: Band[] = [];
  const add = (plan: Plan | null, span: Span) => {
    const from = Math.max(0, row.indexOf(span.starts_on));
    const to = span.ends_on >= row[6] ? 6 : row.indexOf(span.ends_on);
    let lane = 0;
    while (bands.some((band) => band.lane === lane && band.from <= to && from <= band.to)) lane += 1;
    bands.push({ plan, starts_on: span.starts_on, ends_on: span.ends_on, from, to, lane });
  };
  plans.filter((plan) => plan.level === "batch" && overlaps(plan, week)).sort((a, b) => a.starts_on.localeCompare(b.starts_on) || a.id.localeCompare(b.id)).forEach((plan) => add(plan, plan));
  for (let index = 0; index < 7; index += 1) {
    if (weekAt(row[index], plans)) continue;
    const gap = gapAt(row[index], plans);
    add(null, gap);
    index = row.indexOf(gap.ends_on);
  }
  return bands;
}

/** The weeks of a month that nothing holds yet and that are not over. */
export const openWeeks = (span: Span, plans: Plan[], today: string) => weeksOf(span).filter((week) => week.ends_on >= today && !plans.some((plan) => plan.level === "batch" && overlaps(plan, week)));
/** The months of a goal that have no theme yet and are not over. */
export const openMonths = (goal: Span, plans: Plan[], today: string) => monthsOf(goal).filter((month) => month.ends_on >= today && !plans.some((plan) => plan.level === "theme" && overlaps(plan, month)));

/** The posts of a plan that wait for copy: not made into a post yet, and with a network still empty. */
export const missingCopy = (pieces: PieceSummary[], networks: PlanNetwork[]) => pieces.filter((piece) => !piece.post_id && networks.some((network) => !piece.written.includes(network)));

export type Step =
  | { task: "themes" | "batches"; count: number }
  | { task: "pieces"; week: Plan }
  | { task: "copy"; week: Plan; count: number };
/**
 * The one thing BOSS offers for what is selected: the first part of it that is
 * still missing, from the top down. Null when there is nothing left to propose.
 */
export function nextStep(level: PlanLevel, span: Span & { id?: string }, plans: Plan[], pieces: PieceSummary[], today: string): Step | null {
  if (level === "goal") { const count = openMonths(span, plans, today).length; return count ? { task: "themes", count } : null; }
  if (level === "theme") { const count = openWeeks(span, plans, today).length; if (count) return { task: "batches", count }; }
  const weeks = plans.filter((plan) => plan.level === "batch" && (level === "batch" ? plan.id === span.id : overlaps(plan, span) && plan.ends_on >= today)).sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  const inside = (week: Plan) => pieces.filter((piece) => piece.plan_id === week.id);
  const empty = weeks.find((week) => !inside(week).length);
  if (empty) return { task: "pieces", week: empty };
  for (const week of weeks) { const count = missingCopy(inside(week), week.networks).length; if (count) return { task: "copy", week, count }; }
  return null;
}

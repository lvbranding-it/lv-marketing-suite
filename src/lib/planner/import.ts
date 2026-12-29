// Reads a plan the team already wrote as tables, in a Workspace page or pasted
// from a document or a spreadsheet. The words are taken as they are: nothing is
// rewritten, so it needs no BOSS and costs nothing.
//
// Rows about the same day in different tables become one piece: the schedule in
// one, the captions in another.

import { addDays, isDay, PLAN_NETWORKS, weekday, type PlanNetwork } from "../../../supabase/functions/_shared/social-plan-rules.ts";
import { SOCIAL_CATEGORIES, type SocialCategory } from "@/lib/socialCategories";
import type { PieceFields, PieceText } from "./plan";

export interface ImportSource {
  title: string;
  tables: string[][][];
  /** The paragraphs around the tables. */
  notes: string[];
}
export interface ImportedPlan {
  name: string; starts_on: string; ends_on: string; notes: string; networks: PlanNetwork[];
  /** Headings with no place in the planner; each becomes a column of the brand. */
  columns: string[];
  /** `extras` by the column's heading, until the brand gives each column its id. */
  pieces: (PieceFields & { day: string })[];
}

const MONTHS = ["jan|ene", "feb", "mar", "apr|abr", "may", "jun", "jul", "aug|ago", "sep|set", "oct", "nov", "dec|dic"];
const WEEKDAYS: [RegExp, string][] = [
  [/\b(sun|dom)/i, "Sunday"], [/\b(mon|lun)/i, "Monday"], [/\b(tue|mar(tes)?\b)/i, "Tuesday"], [/\b(wed|mi[eé])/i, "Wednesday"],
  [/\b(thu|jue)/i, "Thursday"], [/\b(fri|vie)/i, "Friday"], [/\b(sat|s[aá]b)/i, "Saturday"],
];
const NAMES = MONTHS.join("|");
const DATES = [
  /(?<year>20\d\d)-(?<month>\d{1,2})-(?<day>\d{1,2})/,
  new RegExp(String.raw`\b(?<name>${NAMES})[a-z]*\.?\s+(?<day>\d{1,2})(?!\d)(?:st|nd|rd|th)?(?:,?\s*(?<year>20\d\d))?`, "i"),
  new RegExp(String.raw`\b(?<day>\d{1,2})\s+(?:de\s+)?(?<name>${NAMES})[a-z]*\.?(?:,?\s*(?:de\s+)?(?<year>20\d\d))?`, "i"),
  /\b(?<month>\d{1,2})\/(?<day>\d{1,2})(?:\/(?<year>20\d\d))?/,
];

/** The day written in a cell, and the words left once it is taken out. */
export function readDay(text: string, year: number): { day: string; rest: string } | null {
  for (const pattern of DATES) {
    const found = pattern.exec(text);
    if (!found?.groups) continue;
    const { groups } = found;
    const month = groups.name ? MONTHS.findIndex((names) => new RegExp(`^(${names})`, "i").test(groups.name)) + 1 : Number(groups.month);
    const make = (value: number) => `${value}-${String(month).padStart(2, "0")}-${groups.day.padStart(2, "0")}`;
    const before = text.slice(0, found.index);
    const named = WEEKDAYS.find(([name]) => name.test(before))?.[1];
    // "Sat, Dec 26" under a 2027 title is 2026: the weekday settles the year.
    const years = groups.year ? [Number(groups.year)] : [year, year - 1, year + 1];
    const day = years.map(make).filter(isDay).find((value, _, all) => (named && all.some((other) => weekday(other) === named) ? weekday(value) === named : true));
    if (!day) continue;
    const rest = text.slice(found.index + found[0].length).replace(/^[\s,:;|.\-]+/, "").trim();
    return { day, rest };
  }
  return null;
}

/** "7:30 PM CST" as "19:30"; null when there is no time. */
export function readTime(text: string): string | null {
  const found = /(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m\b/i.exec(text) ?? /\b(\d{1,2}):(\d{2})\b/.exec(text);
  if (!found) return null;
  let hour = Number(found[1]);
  if (found[3]) hour = (hour % 12) + (found[3].toLowerCase() === "p" ? 12 : 0);
  return hour < 24 && Number(found[2] ?? 0) < 60 ? `${String(hour).padStart(2, "0")}:${found[2] ?? "00"}` : null;
}

type Place = "day" | "at" | "type" | "theme" | "typeAndTheme" | "category" | "format" | "cover" | keyof PieceText;
/** Where a column goes, from its heading; the most telling words first. */
const PLACES: [RegExp, Place][] = [
  [/\b(date|day|fecha|d[ií]a)\b/, "day"], [/\b(time|hora|horario)\b/, "at"],
  [/on.?screen|en pantalla|\breel text|\bscript|\bgui[oó]n/, "on_screen_text"],
  [/playlist/, "youtube_playlist"],
  [/(youtube|shorts|\byt\b).*(title|t[ií]tulo)/, "youtube_title"], [/(youtube|shorts|\byt\b).*(description|descripci[oó]n)/, "youtube_description"], [/(youtube|shorts|\byt\b).*(tags|etiquetas)/, "youtube_tags"],
  [/tiktok.*(cover|portada)/, "tiktok_cover"], [/tiktok/, "tiktok_caption"],
  [/instagram|\big\b/, "instagram_caption"], [/facebook|\bfb\b/, "facebook_caption"], [/linked ?in/, "linkedin_caption"],
  [/\b(type|tipo)\b.*\b(theme|topic|tema)\b/, "typeAndTheme"], [/\b(theme|topic|idea|tema)\b/, "theme"], [/\b(type|tipo|pillar|pilar)\b/, "type"],
  [/\b(category|categor[ií]a)\b/, "category"], [/\b(format|formato)\b/, "format"],
  [/\b(cover|portrait|portada|visual|image|imagen|creative)\b/, "cover"],
];
const FORMATS: [RegExp, PieceFields["format"]][] = [[/carr?ou?sel/i, "carousel"], [/reel|video|short/i, "reel"], [/image|photo|foto|imagen|picture/i, "image"], [/text/i, "text"]];
const NEW_ART = /\bnew\b|\bon request\b|\bnuev[oa]\b/i;
const MAX_LABEL = 40;

/** The plan in these tables, or null when none has dates. `today` settles a date with no year anywhere. */
export function readPlan(source: ImportSource, today: string): ImportedPlan | null {
  const heading = [source.title, ...source.notes].join("\n");
  const year = Number(/\b(20\d\d)\b/.exec(heading)?.[1] ?? 0) || Number((today.slice(5) > "10-31" ? addDays(today, 92) : today).slice(0, 4));
  const pieces = new Map<string, PieceFields & { day: string }>();
  const columns: string[] = [];
  const extraTheme = new Map<string, string>();

  for (const table of source.tables) {
    const top = table.findIndex((row) => row.some((cell) => PLACES[0][0].test(cell.toLowerCase())) && row.length > 1);
    if (top < 0) continue;
    const headings = table[top].map((cell) => cell.replace(/\s+/g, " ").trim());
    const places = headings.map((label) => PLACES.find(([pattern]) => pattern.test(label.toLowerCase()))?.[1] ?? null);
    const dayAt = places.indexOf("day");
    const seen = new Map<string, number>();
    for (const row of table.slice(top + 1)) {
      const found = readDay(row[dayAt] ?? "", year);
      if (!found) continue;
      // The second piece of a day in this table is the second piece of that day in the others.
      const turn = (seen.get(found.day) ?? 0) + 1;
      seen.set(found.day, turn);
      const key = `${found.day}#${turn}`;
      const piece = pieces.get(key) ?? { day: found.day };
      pieces.set(key, piece);
      const dayHeading = headings[dayAt].toLowerCase();
      if (found.rest && /playlist/.test(dayHeading)) piece.youtube_playlist ??= found.rest;
      else if (found.rest && /theme|topic|tema/.test(dayHeading)) extraTheme.set(key, found.rest);

      row.forEach((cell, index) => {
        const value = cell.trim();
        const place = places[index];
        // A second date heading, such as "Day" beside "Date", says the same again.
        if (!value || place === "day" || index >= headings.length) return;
        if (place === null) {
          const label = headings[index].slice(0, MAX_LABEL);
          if (!label) return;
          if (!columns.includes(label)) columns.push(label);
          piece.extras = { ...piece.extras, [label]: value };
        } else if (place === "at") piece.at = readTime(value);
        else if (place === "typeAndTheme") {
          const split = /^([^:]{1,40}):\s*([\s\S]+)$/.exec(value);
          if (split) piece.type = split[1].trim();
          piece.theme = (split ? split[2] : value).slice(0, 300);
        } else if (place === "category") piece.category = (SOCIAL_CATEGORIES.find((item) => value.toLowerCase().startsWith(item.label.split(" ")[0].toLowerCase()))?.id ?? null) as SocialCategory | null;
        else if (place === "format") piece.format = FORMATS.find(([pattern]) => pattern.test(value))?.[1] ?? "reel";
        else {
          piece[place] = value;
          if (place === "cover") piece.needs_art = NEW_ART.test(value);
        }
      });
    }
  }
  if (!pieces.size) return null;
  for (const [key, theme] of extraTheme) { const piece = pieces.get(key); if (piece && !piece.theme) piece.theme = theme; }
  const list = [...pieces.values()].sort((a, b) => a.day.localeCompare(b.day) || (a.at ?? "").localeCompare(b.at ?? ""));
  return {
    name: source.title.trim().slice(0, 160), starts_on: list[0].day, ends_on: list[list.length - 1].day,
    notes: source.notes.join("\n\n").slice(0, 8_000), columns, pieces: list,
    networks: PLAN_NETWORKS.filter((network) => list.some((piece) => (network === "youtube" ? piece.youtube_title : piece[`${network}_caption`]))),
  };
}

/** Tables pasted as plain text: a spreadsheet's tabs, or a chat's "a | b" lines. */
export function sourceFromText(text: string): ImportSource {
  const tables: string[][][] = [];
  const notes: string[] = [];
  let open: string[][] | null = null;
  for (const line of text.split(/\r?\n/)) {
    const cells = line.includes("\t") ? line.split("\t") : line.includes("|") ? line.trim().replace(/^\||\|$/g, "").split("|") : null;
    if (cells && cells.length > 1) {
      if (!open) tables.push((open = []));
      if (!cells.every((cell) => /^[\s:-]*$/.test(cell))) open.push(cells.map((cell) => cell.replace(/\*\*|<br\s*\/?>/g, (mark) => (mark === "**" ? "" : "\n")).trim()));
    } else {
      open = null;
      if (line.trim() && !/^[-=_*\s]+$/.test(line)) notes.push(line.replace(/^#+\s*/, "").trim());
    }
  }
  return { title: "", tables, notes };
}

/** A cell's or paragraph's text with its line breaks; each paragraph after an empty line. */
function textOf(node: Node): string {
  const parts = [...node.childNodes].map((child) => {
    if (child.nodeType === Node.TEXT_NODE) return (child.textContent ?? "").replace(/\s+/g, " ");
    if (!(child instanceof Element)) return "";
    if (child.tagName === "BR") return "\n";
    const inner = textOf(child);
    return /^(P|DIV|LI|UL|OL|H[1-6])$/.test(child.tagName) ? `\n\n${inner}\n\n` : inner;
  });
  return parts.join("").replace(/[ \t]*\n[ \t]*/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** The same from a page's or the clipboard's HTML. It is only read, never shown, so nothing in it runs. */
export function sourceFromHtml(html: string, title = ""): ImportSource {
  const page = new DOMParser().parseFromString(html, "text/html");
  const tables = [...page.querySelectorAll("table")].map((table) => [...table.rows].map((row) => [...row.cells].map(textOf)));
  const notes = [...page.querySelectorAll("p, li")].filter((block) => !block.closest("table") && !block.querySelector("p")).map(textOf).filter(Boolean);
  return { title, tables, notes };
}

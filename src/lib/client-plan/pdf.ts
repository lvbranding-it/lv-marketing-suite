// A month of a client's plan as a PDF: the goal, the theme, the calendar and
// every post with its picture and copy. Real text, so it can be searched and
// copied.
//
// jsPDF's own fonts only have Western European letters. Anything else, such as
// the emoji in a caption, is drawn as a small picture in its place in the line.
// jsPDF loads when someone asks for the PDF, not with the page.

import type { jsPDF } from "jspdf";
import type { ClientGoal, ClientMedia, ClientMonth, ClientPlan, ClientPost, ClientState } from "../../../supabase/functions/_shared/social-client.ts";
import { monthOf, NETWORK_NAME } from "../../../supabase/functions/_shared/social-plan-rules.ts";
import { monthRows } from "../planner/calendar";
import { mergedTexts } from "./view";
import { dayName, listNames, monthName, spanName, timeName, updatedName, weekdays, WORDS, zoneName } from "./words";

type Color = [number, number, number];
type Style = "normal" | "bold";
// Letter, in points.
const PAGE = { width: 612, height: 792, margin: 44, bottom: 792 - 62 };
const WIDTH = PAGE.width - PAGE.margin * 2;
const INK: Color = [35, 31, 32];
const MUTED: Color = [110, 106, 107];
const RED: Color = [203, 32, 57];
const RULE: Color = [222, 220, 220];
const STATE: Record<ClientState, Color> = { published: [4, 120, 87], scheduled: [29, 78, 216], approved: [109, 40, 217] };
const LINE = 1.4;

const graphemes = (text: string): string[] => ("Segmenter" in Intl ? [...new (Intl as any).Segmenter(undefined, { granularity: "grapheme" }).segment(text)].map((part: { segment: string }) => part.segment) : Array.from(text));
/** Whether the built-in fonts can write it. */
export const writable = (text: string) => /^[\x20-\x7e\u00a1-\u00ff\u20ac\u2018\u2019\u201a\u201c\u201d\u201e\u2020\u2021\u2022\u2026\u2030\u2039\u203a\u2122\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u2013\u2014]*$/.test(text);
/** A word in parts the font can write and parts it cannot. */
export function wordParts(word: string): { text: string; drawn: boolean }[] {
  const parts: { text: string; drawn: boolean }[] = [];
  for (const letter of graphemes(word)) {
    const drawn = !writable(letter);
    const last = parts[parts.length - 1];
    if (last && last.drawn === drawn) last.text += letter; else parts.push({ text: letter, drawn });
  }
  return parts;
}
export const plain = (text: string) => text.normalize("NFC").replace(/\r\n?/g, "\n").replace(/[\u00a0\u202f\t]/g, " ").replace(/[\u200b\u2060\ufeff\u00ad]/g, "");

interface Drawn { url: string; width: number }
const SCALE = 4;
const DRAWN_FONT = (size: number, style: Style) => `${style === "bold" ? "600 " : ""}${size}px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", "Fira Sans", Arial, sans-serif`;

class Page {
  y = PAGE.margin;
  private pictures = new Map<string, Drawn>();
  private letters = new Map<string, number>();
  private brush = document.createElement("canvas").getContext("2d")!;
  constructor(readonly doc: jsPDF) {}

  font(size: number, style: Style = "normal", color: Color = INK) { this.doc.setFont("helvetica", style); this.doc.setFontSize(size); this.doc.setTextColor(...color); }
  /** Starts a page when what comes next does not fit in this one. */
  room(height: number) { if (this.y + height > PAGE.bottom && this.y > PAGE.margin) { this.doc.addPage(); this.y = PAGE.margin; } }
  rule(y = this.y) { this.doc.setDrawColor(...RULE); this.doc.setLineWidth(0.6); this.doc.line(PAGE.margin, y, PAGE.width - PAGE.margin, y); }

  /** Letters the font does not have, as a picture. */
  private drawn(text: string, size: number, style: Style, color: Color): Drawn {
    const key = `${text}|${size}|${style}|${color}`;
    const known = this.pictures.get(key);
    if (known) return known;
    this.brush.font = DRAWN_FONT(size, style);
    const width = Math.max(1, this.brush.measureText(text).width);
    const canvas = document.createElement("canvas");
    canvas.width = Math.ceil(width * SCALE);
    canvas.height = Math.ceil(size * LINE * SCALE);
    const context = canvas.getContext("2d")!;
    context.scale(SCALE, SCALE);
    context.font = DRAWN_FONT(size, style);
    context.fillStyle = `rgb(${color.join()})`;
    context.fillText(text, 0, size);
    const picture = { url: canvas.toDataURL("image/png"), width };
    this.pictures.set(key, picture);
    return picture;
  }
  /** How wide the font writes a text. Letter by letter: jsPDF's own measure brings some pairs closer than it draws them. */
  width(text: string, size: number, style: Style) {
    let sum = 0;
    for (const letter of text) {
      const key = style + letter;
      let width = this.letters.get(key);
      if (width === undefined) { this.doc.setFont("helvetica", style); this.doc.setFontSize(100); width = this.doc.getTextWidth(letter) / 100; this.letters.set(key, width); }
      sum += width;
    }
    return sum * size;
  }
  private measure(word: string, size: number, style: Style, color: Color) {
    return wordParts(word).reduce((sum, part) => sum + (part.drawn ? this.drawn(part.text, size, style, color).width : this.width(part.text, size, style)), 0);
  }
  /** The lines a text takes in a width. A word that is too long on its own is cut. */
  lines(text: string, width: number, size: number, style: Style = "normal", color: Color = INK): string[] {
    const space = this.width(" ", size, style);
    return plain(text).split("\n").flatMap((paragraph) => {
      const lines: string[] = [];
      let line = "";
      let used = 0;
      const take = (word: string, length: number) => {
        if (line && used + space + length > width) { lines.push(line); line = word; used = length; }
        else { used += (line ? space : 0) + length; line = line ? `${line} ${word}` : word; }
      };
      for (const word of paragraph.split(" ").filter(Boolean)) {
        const length = this.measure(word, size, style, color);
        if (length <= width) { take(word, length); continue; }
        let piece = "";
        for (const letter of graphemes(word)) {
          if (piece && this.measure(piece + letter, size, style, color) > width) { take(piece, this.measure(piece, size, style, color)); piece = ""; }
          piece += letter;
        }
        if (piece) take(piece, this.measure(piece, size, style, color));
      }
      return [...lines, line];
    });
  }
  /** Writes one line with its top at y. */
  line(text: string, x: number, y: number, size: number, style: Style = "normal", color: Color = INK) {
    let at = x;
    for (const part of wordParts(text)) {
      if (part.drawn) { const picture = this.drawn(part.text, size, style, color); this.doc.addImage(picture.url, "PNG", at, y, Math.ceil(picture.width * SCALE) / SCALE, Math.ceil(size * LINE * SCALE) / SCALE, `${part.text}|${size}|${style}|${color}`); at += picture.width; }
      else { const width = this.width(part.text, size, style); this.font(size, style, color); this.doc.text(part.text, at, y + size); at += width; }
    }
  }
  /** Writes a text from here down, going on to the next page when it has to. */
  text(text: string, { x = PAGE.margin, width = WIDTH, size = 10, style = "normal" as Style, color = INK, after = 0 } = {}) {
    for (const line of this.lines(text, width, size, style, color)) { this.room(size * LINE); this.line(line, x, this.y, size, style, color); this.y += size * (line ? LINE : 0.8); }
    this.y += after;
  }
}

interface Picture { url: string; width: number; height: number }
const TALL = 520;
function toPicture(source: CanvasImageSource, width: number, height: number): Picture {
  const scale = Math.min(1, TALL / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff"; // Where a picture is see-through, a JPEG would be black.
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return { url: canvas.toDataURL("image/jpeg", 0.82), width: canvas.width, height: canvas.height };
}
const within = <T>(work: Promise<T>, ms: number) => Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error("Too slow")), ms))]);
function pictureOf(url: string) {
  return new Promise<Picture>((resolve, reject) => {
    const image = Object.assign(new Image(), { crossOrigin: "anonymous" });
    image.onload = () => { try { resolve(toPicture(image, image.naturalWidth, image.naturalHeight)); } catch (error) { reject(error); } };
    image.onerror = () => reject(new Error("No picture"));
    image.src = url;
  });
}
/** The first moment of a video that has no cover. */
function frameOf(url: string) {
  const video = Object.assign(document.createElement("video"), { crossOrigin: "anonymous", muted: true, playsInline: true, preload: "auto" });
  return new Promise<Picture>((resolve, reject) => {
    video.onloadeddata = () => { video.currentTime = Math.min(0.1, video.duration / 2 || 0); };
    video.onseeked = () => { try { resolve(toPicture(video, video.videoWidth, video.videoHeight)); } catch (error) { reject(error); } };
    video.onerror = () => reject(new Error("No video"));
    video.src = url;
  }).finally(() => { video.removeAttribute("src"); video.load(); });
}
/** A post still goes in the PDF when its picture cannot be read. */
const stillOf = async (media: ClientMedia | undefined) => {
  if (!media) return null;
  const still = media.type === "image" ? media.url : media.cover;
  return within(still ? pictureOf(still) : frameOf(media.url), 15_000).catch(() => null);
};
async function stills(posts: ClientPost[]) {
  const found = new Map<string, Picture>();
  const queue = [...posts];
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let post = queue.shift(); post; post = queue.shift()) { const picture = await stillOf(post.media[0]); if (picture) found.set(post.id, picture); }
  }));
  return found;
}

function calendar(page: Page, month: ClientMonth, posts: ClientPost[], language: ClientPlan["language"], noTime: string) {
  const { doc } = page;
  const column = WIDTH / 7;
  const inner = column - 8;
  const size = 6.8;
  page.room(120);
  weekdays(language).forEach((name, index) => page.line(name, PAGE.margin + index * column + 4, page.y, 7.5, "bold", MUTED));
  page.y += 14;
  for (const row of monthRows(month.month)) {
    const cells = row.map((day) => posts.filter((post) => post.day === day && monthOf(day) === month.month).map((post) => {
      const lines = page.lines(post.title, inner, size, "bold");
      return { post, lines: lines.length > 4 ? [...lines.slice(0, 3), `${lines[3].slice(0, -1).trimEnd()}...`] : lines };
    }));
    const height = Math.max(46, ...cells.map((cell) => 17 + cell.reduce((sum, item) => sum + (item.lines.length + 1) * size * 1.25 + 5, 0)));
    page.room(height);
    row.forEach((day, index) => {
      const x = PAGE.margin + index * column;
      const inside = monthOf(day) === month.month;
      if (!inside) { doc.setFillColor(247, 246, 246); doc.rect(x, page.y, column, height, "F"); }
      doc.setDrawColor(...RULE);
      doc.setLineWidth(0.6);
      doc.rect(x, page.y, column, height, "S");
      page.line(String(Number(day.slice(8))), x + 4, page.y + 3, 7.5, "normal", inside ? INK : [190, 188, 188]);
      let y = page.y + 16;
      for (const { post, lines } of cells[index]) {
        doc.setFillColor(...STATE[post.state]);
        doc.circle(x + 6, y + size * 0.62, 1.5, "F");
        page.line(post.at ? timeName(post.at, language) : noTime, x + 10, y, size - 0.4, "normal", MUTED);
        y += size * 1.25;
        for (const line of lines) { page.line(line, x + 4, y, size, "bold"); y += size * 1.25; }
        y += 5;
      }
    });
    page.y += height;
  }
}

export async function planPdf(plan: ClientPlan, month: ClientMonth, goals: ClientGoal[], posts: ClientPost[]): Promise<jsPDF> {
  const { language } = plan;
  const words = WORDS[language];
  const [{ jsPDF: Pdf }, pictures] = await Promise.all([import("jspdf"), stills(posts)]);
  const doc = new Pdf({ unit: "pt", format: "letter", compress: true });
  const page = new Page(doc);
  doc.setProperties({ title: `${plan.brand.name}, ${words.title}, ${monthName(month.month, language)}`, author: "LV Branding" });

  page.text(plan.brand.name, { size: 11, style: "bold" });
  page.text(`${words.title}: ${language === "es" ? monthName(month.month, language).toLowerCase() : monthName(month.month, language)}`, { size: 10, color: MUTED, after: 16 });
  for (const goal of goals) {
    page.text(`${words.goal}, ${spanName(goal, language, true)}`, { size: 8.5, color: RED });
    page.text(goal.name, { size: 21, style: "bold", after: 2 });
    if (goal.objective) page.text(goal.objective, { size: 10, color: MUTED });
    page.y += 14;
  }
  if (month.theme) {
    page.text(monthName(month.month, language), { size: 8.5, color: RED });
    if (month.theme.name) page.text(month.theme.name, { size: 14, style: "bold", after: 2 });
    if (month.theme.objective) page.text(month.theme.objective, { size: 10, color: MUTED });
    page.y += 14;
  }
  calendar(page, month, posts, language, words.noTime);
  page.y += 8;
  page.room(12);
  let x = PAGE.margin;
  for (const state of ["published", "scheduled", "approved"] as const) {
    if (!posts.some((post) => post.state === state)) continue;
    doc.setFillColor(...STATE[state]);
    doc.circle(x + 2, page.y + 5, 2, "F");
    page.line(words.states[state], x + 8, page.y, 8, "normal", MUTED);
    x += page.width(words.states[state], 8, "normal") + 24;
  }
  page.line(words.times(zoneName(plan.timezone, language)), x, page.y, 8, "normal", MUTED);

  doc.addPage();
  page.y = PAGE.margin;
  const side = 118;
  const gap = 20;
  posts.forEach((post, index) => {
    if (index) { page.y += 16; page.room(150); if (page.y > PAGE.margin) { page.rule(); page.y += 16; } }
    const picture = pictures.get(post.id);
    const height = picture ? Math.min(side * 1.5, side * picture.height / picture.width) : 0;
    page.room(Math.max(height, 90));
    const top = page.y;
    const sheet = doc.getNumberOfPages();
    if (picture) { const width = height * picture.width / picture.height; doc.addImage(picture.url, "JPEG", PAGE.margin, top, width, height, post.id); }
    const at = { x: PAGE.margin + (picture ? side + gap : 0), width: WIDTH - (picture ? side + gap : 0) };
    page.text(`${dayName(post.day, language)}, ${post.at ? timeName(post.at, language) : words.noTime}`, { ...at, size: 8.5, color: MUTED });
    page.text(post.title || words.formats[post.format], { ...at, size: 13, style: "bold", after: 1 });
    page.text(`${words.states[post.state]}, ${listNames(post.networks.map((item) => NETWORK_NAME[item.network]), words)}`, { ...at, size: 8.5, color: STATE[post.state], after: 8 });
    const texts = post.texts ? mergedTexts(post.texts) : [];
    if (!texts.length) page.text(post.texts ? words.noText : words.copyLater, { ...at, size: 9.5, color: MUTED });
    texts.forEach((item, order) => {
      if (order) page.y += 9;
      page.room(40);
      page.text(listNames(item.networks.map((network) => NETWORK_NAME[network]), words), { ...at, size: 8, style: "bold", color: MUTED, after: 1 });
      if (item.title) page.text(item.title, { ...at, size: 10, style: "bold", after: 2 });
      if (item.text) page.text(item.text, { ...at, size: 9.5 });
      if (item.tags) { page.y += 3; page.text(`${words.tags}: ${item.tags}`, { ...at, size: 8, color: MUTED }); }
    });
    if (doc.getNumberOfPages() === sheet) page.y = Math.max(page.y, top + height);
  });

  const total = doc.getNumberOfPages();
  for (let number = 1; number <= total; number += 1) {
    doc.setPage(number);
    page.rule(PAGE.height - 44);
    page.line(`${words.preparedBy} LV Branding. ${words.updated(updatedName(plan.updatedAt, language))}`, PAGE.margin, PAGE.height - 36, 8, "normal", MUTED);
    page.font(8, "normal", MUTED);
    doc.text(`${number} / ${total}`, PAGE.width - PAGE.margin, PAGE.height - 28, { align: "right" });
  }
  return doc;
}

const fileName = (text: string) => text.normalize("NFD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_-]+/g, "-");
export async function downloadPlanPdf(plan: ClientPlan, month: ClientMonth, goals: ClientGoal[], posts: ClientPost[]) {
  const doc = await planPdf(plan, month, goals, posts);
  await doc.save(`${fileName(`${plan.brand.name} ${WORDS[plan.language].title}`)}-${month.month}.pdf`, { returnPromise: true });
}

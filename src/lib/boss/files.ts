/** Getting a file ready for BOSS in the browser: photos of any size are shrunk, PDFs and text are checked. */
import { shrinkPicture } from "@/lib/creative-canvas/vision-image";
import { MAX_PDF_BYTES, type BossFile } from "../../../supabase/functions/_shared/boss-file-rules.ts";

export const BOSS_ACCEPT = "image/jpeg,image/png,image/webp,image/gif,image/svg+xml,application/pdf,.txt,.md,.csv,.json";
/** Enough to read the words on a screenshot, at about half a cent per message. */
const EDGE = 1280;

export type FileProblem = "open" | "word" | "type" | "large" | "locked" | "empty";
export class BossFileError extends Error {
  constructor(public readonly problem: FileProblem, public readonly file: string) { super(problem); }
}

const extension = (name: string) => name.split(".").pop()?.toLowerCase() ?? "";
const PICTURES = ["jpg", "jpeg", "png", "webp", "gif", "svg", "heic", "heif", "tif", "tiff", "bmp", "avif"];
const TEXTS = ["txt", "md", "csv", "json"];

export interface ReadyFile { blob: Blob; type: "image/jpeg" | "application/pdf" | "text/plain"; pages: number | null }

export async function readyFile(file: File): Promise<ReadyFile> {
  const ext = extension(file.name);
  if (!file.size) throw new BossFileError("empty", file.name);
  if (file.type.startsWith("image/") || PICTURES.includes(ext)) {
    try { return { blob: await (await fetch(await shrinkPicture(file, EDGE))).blob(), type: "image/jpeg", pages: null }; }
    // Chrome cannot open an iPhone's HEIC, and no browser opens a camera's RAW.
    catch { throw new BossFileError("open", file.name); }
  }
  if (file.type === "application/pdf" || ext === "pdf") {
    if (file.size > MAX_PDF_BYTES) throw new BossFileError("large", file.name);
    const pdf = await inspectPdf(new Uint8Array(await file.arrayBuffer()));
    if (!pdf.valid) throw new BossFileError("open", file.name);
    if (pdf.locked) throw new BossFileError("locked", file.name);
    return { blob: file, type: "application/pdf", pages: pdf.pages };
  }
  if (["doc", "docx", "pages", "ppt", "pptx", "key", "ai", "psd", "indd"].includes(ext)) throw new BossFileError("word", file.name);
  if (file.type.startsWith("text/") || TEXTS.includes(ext)) return { blob: new Blob([await file.text()], { type: "text/plain" }), type: "text/plain", pages: null };
  throw new BossFileError("type", file.name);
}

export async function messageFile(file: File): Promise<BossFile> {
  const { blob, type } = await readyFile(file);
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new BossFileError("open", file.name));
    reader.readAsDataURL(blob);
  });
  return { name: file.name, type, data };
}

/** The picture of a file in a message, or null for a document. */
export const filePreview = (file: BossFile) => (file.type.startsWith("image/") && file.data ? `data:${file.type};base64,${file.data}` : null);

const PAGE = /\/Type\s*\/Page(?![A-Za-z])/g;

/**
 * Whether Claude can open a PDF, and how many pages it has, which is what it costs.
 * Most programs pack the page list in compressed streams, so those are opened too.
 * Pages is null when they cannot be found.
 */
export async function inspectPdf(bytes: Uint8Array): Promise<{ valid: boolean; locked: boolean; pages: number | null }> {
  const body = new TextDecoder("latin1").decode(bytes);
  if (!body.slice(0, 1024).includes("%PDF-")) return { valid: false, locked: false, pages: null };
  let pages = body.match(PAGE)?.length ?? 0;
  for (const packed of body.matchAll(/\/Type\s*\/ObjStm[\s\S]{0,300}?stream\r?\n/g)) {
    const start = packed.index + packed[0].length;
    const end = body.indexOf("endstream", start);
    if (end < 0) continue;
    pages += (await inflate(bytes.subarray(start, end))).match(PAGE)?.length ?? 0;
  }
  return { valid: true, locked: /\/Encrypt\s+\d+\s+\d+\s+R/.test(body), pages: pages || null };
}

async function inflate(bytes: Uint8Array): Promise<string> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate")).getReader();
  const decoder = new TextDecoder("latin1");
  let text = "";
  // The line break before "endstream" counts as extra data and ends in an error, after all the text has arrived.
  try { for (let part = await reader.read(); !part.done; part = await reader.read()) text += decoder.decode(part.value, { stream: true }); } catch { /* keep what came */ }
  return text;
}

/** "less than 1¢", "4¢" or "$1.20". */
export function centsLabel(cents: number): string | null {
  if (cents < 1) return null;
  return cents < 100 ? `${Math.round(cents)}¢` : `$${(cents / 100).toFixed(2)}`;
}

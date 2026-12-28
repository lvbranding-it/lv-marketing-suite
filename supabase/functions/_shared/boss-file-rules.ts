/** The rules for BOSS's photos, files and saved references that the site and the server share. */
import { BOSS_PRICE } from "./boss-model.ts";

/** A file inside a message. The site shrinks pictures to JPEG and sends text as text/plain. */
export interface BossFile { name: string; type: string; /** Base64, without the data-URL prefix. */ data: string }

export const MAX_FILES = 5;
/** How many files of a conversation BOSS keeps seeing, the newest first. */
export const MAX_KEPT_FILES = 20;
export const MAX_PDF_BYTES = 15 * 1024 * 1024;
export const MAX_REFERENCES = 20;
export const MAX_TEXT = 50_000;

export const REFERENCE_KINDS = ["logo", "brand_guide", "product", "style", "competitor", "other"] as const;
export type ReferenceKind = (typeof REFERENCE_KINDS)[number];

/** US cents a file adds to a message, about: a shrunk picture is some 1,500 tokens and a PDF page, its text and its image, some 4,000. */
export function fileCents(file: { mime_type: string; file_size: number; pages: number | null }): number {
  const tokens = file.mime_type === "application/pdf" ? (file.pages ?? 20) * 4_000
    : file.mime_type === "text/plain" ? Math.min(file.file_size, MAX_TEXT) / 3.5
      : 1_500;
  return (tokens * BOSS_PRICE.input) / 1_000_000;
}

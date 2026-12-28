// Duplicating a session so the client can pick again from the same shoot.
//
// A round that has been chosen, delivered and archived is finished: its picks,
// invoices and files belong to it. When the client wants more photos from the
// same shoot, a duplicate gives them a fresh session and a new link, without
// reopening the old one.
//
// The duplicate's photos point at the original's files rather than copying
// them: a shoot is hundreds of photos, each stored three times (the original,
// its thumbnail and its preview). Two sessions can therefore share a file, so
// removing a photo or a session must leave any file another session still uses.

import { photoFiles } from "./previews";
import type { PhotoStatus } from "@/integrations/supabase/types";

/** Which of the original's photos the duplicate offers. */
export type PhotoPick = "unpicked" | "all";

/** A photo the client chose, whatever the team has done with it since. */
export const wasPicked = (status: PhotoStatus) => status !== "not_selected";

/** The fields a photo keeps when it moves into a duplicate. */
export interface PhotoToCarry {
  storage_path: string;
  thumb_path: string | null;
  preview_path: string | null;
  file_name: string;
  file_size: number;
  mime_type: string;
  display_order: number;
  status: PhotoStatus;
}

/**
 * The photos a duplicate starts with, in the shoot's order and numbered from
 * zero. Picks, rounds and comments stay with the original: in the duplicate
 * every photo starts unpicked, in round 1.
 */
export function photosForDuplicate<T extends PhotoToCarry>(photos: T[], pick: PhotoPick) {
  return photos
    .map((photo, index) => ({ photo, index }))
    .filter(({ photo }) => pick === "all" || !wasPicked(photo.status))
    .sort((a, b) => a.photo.display_order - b.photo.display_order || a.index - b.index)
    .map(({ photo }, order) => ({
      storage_path: photo.storage_path,
      thumb_path: photo.thumb_path,
      preview_path: photo.preview_path,
      file_name: photo.file_name,
      file_size: photo.file_size,
      mime_type: photo.mime_type,
      display_order: order,
    }));
}

// Sessions duplicated before December 2026 are named with a dash.
const SELECTION_SUFFIX = /(?:,| —) Selection (\d+)$/;

/** "Smith Wedding" becomes "Smith Wedding, Selection 2"; a second duplicate, ", Selection 3". */
export function nextSelectionName(name: string) {
  const trimmed = name.trim();
  const match = trimmed.match(SELECTION_SUFFIX);
  if (!match) return `${trimmed}, Selection 2`;
  return trimmed.replace(SELECTION_SUFFIX, `, Selection ${Number(match[1]) + 1}`);
}

/**
 * The files to remove for photos being deleted: each photo's original and
 * copies, except those another session's photo still points at.
 */
export function removableFiles(storagePaths: string[], stillUsed: Set<string>) {
  return [...new Set(storagePaths)].filter((path) => !stillUsed.has(path)).flatMap(photoFiles);
}

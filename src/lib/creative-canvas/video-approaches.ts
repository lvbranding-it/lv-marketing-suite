import type { CreativeNodeType } from "./types";

/** Matches `VideoApproach` in the server's video-direction module. */
export type VideoApproach = "ugc" | "storyboard" | "commercial";
/**
 * One shot from one picture; one clip per picture in order; several shots cut
 * inside one clip; one continuous clip that passes through every picture.
 */
export type ShotMode = "single" | "frames" | "multishot" | "keyframes";

export const MAX_FRAMES = 8;
/** A first frame, eight between and a last: the most pictures one clip passes through. */
export const MAX_KEYFRAMES = 10;

/** A clip through several pictures starts long enough to move between them: about 2 to 3 seconds each. */
export const keyframeSeconds = (pictures: number) => (pictures <= 3 ? 8 : pictures <= 5 ? 10 : 15);
export const MAX_CHARACTER_SHEETS = 3;

export interface ApproachOption {
  id: VideoApproach;
  label: string;
  description: string;
  /** Where a single picture starts: one shot, or several cut inside one clip. */
  singleMode: "single" | "multishot";
  model: string;
  /** Each clip's length; for a multi-shot clip, its total. */
  durationSeconds: number;
  /** Each clip's length when a storyboard makes one clip per frame. */
  frameSeconds: number;
  /** The clip's shape when it starts from character sheets, with no picture to set it. */
  shape: VideoShape;
}

/** Matches `VideoAspect` in the server's video-models module. */
export type VideoShape = "16:9" | "9:16" | "1:1";

export const VIDEO_SHAPES: Array<{ value: VideoShape; label: string; ratio: number }> = [
  { value: "16:9", label: "Landscape", ratio: 16 / 9 },
  { value: "9:16", label: "Vertical", ratio: 9 / 16 },
  { value: "1:1", label: "Square", ratio: 1 },
];

export const VIDEO_APPROACHES: ApproachOption[] = [
  {
    id: "ugc", label: "UGC product",
    description: "A creator on a phone shows the product and talks to camera. Handheld, natural light, a hook up front.",
    singleMode: "single", model: "kling-4", durationSeconds: 10, frameSeconds: 5, shape: "9:16",
  },
  {
    id: "storyboard", label: "Storyboard",
    description: "Shots that tell one story with the same characters, for a commercial or social.",
    singleMode: "multishot", model: "kling-4", durationSeconds: 10, frameSeconds: 5, shape: "16:9",
  },
  {
    id: "commercial", label: "Commercial ad",
    description: "Polished and cinematic: controlled camera moves, crafted light, the product as the hero.",
    singleMode: "single", model: "kling-4", durationSeconds: 8, frameSeconds: 5, shape: "16:9",
  },
];

export const approachOption = (id: VideoApproach) => VIDEO_APPROACHES.find((item) => item.id === id) ?? VIDEO_APPROACHES[0];
export const shapeRatio = (shape: VideoShape | undefined) => VIDEO_SHAPES.find((item) => item.value === shape)?.ratio ?? 16 / 9;

/** A card on the canvas, as the Animate dialog needs it. */
export interface AnimateCard {
  id: string;
  nodeType: CreativeNodeType;
  title: string;
  body: string;
  assetId?: string;
  imageUrl?: string;
  x: number;
  y: number;
}

export interface AnimateCharacter { id: string; name: string; notes: string; assetId?: string; imageUrl?: string }
export interface AnimateNote { type: string; title: string; text: string }

export interface AnimateContext {
  /** The pictures to animate, in the order the clips play. */
  frames: AnimateCard[];
  characters: AnimateCharacter[];
  notes: AnimateNote[];
}

const PICTURE_TYPES = new Set<CreativeNodeType>(["image", "reference", "generation", "character"]);
/** Cards that carry nothing a shot can use. */
const SKIPPED_TYPES = new Set<CreativeNodeType>(["video", "export_frame", "generation", "palette"]);
const MAX_NOTES = 12;

const isPicture = (card: AnimateCard) => PICTURE_TYPES.has(card.nodeType) && Boolean(card.assetId && card.imageUrl);

/**
 * Frames in the order a story reads: along their Then arrows when they form
 * one chain, otherwise in rows, left to right.
 */
export function orderFrames(frames: AnimateCard[], chain: string[] | null) {
  if (chain && chain.length === frames.length) {
    const byId = new Map(frames.map((frame) => [frame.id, frame]));
    if (chain.every((id) => byId.has(id))) return chain.map((id) => byId.get(id)!);
  }
  return [...frames].sort((a, b) => Math.round(a.y / 300) - Math.round(b.y / 300) || a.x - b.x);
}

/**
 * What the shot writer reads from a selection: the frames, the characters
 * (sheets selected or connected, and creator profiles), and the text of every
 * other card selected with them or connected to them.
 */
export function animateContext(selected: AnimateCard[], connected: AnimateCard[], chain: (ids: string[]) => string[] | null): AnimateContext {
  const frames = selected.filter((card) => isPicture(card) && card.nodeType !== "character");
  const seen = new Set<string>();
  const unique = [...selected, ...connected].filter((card) => (seen.has(card.id) ? false : (seen.add(card.id), true)));

  const sheets = unique.filter((card) => card.nodeType === "character" && isPicture(card)).slice(0, MAX_CHARACTER_SHEETS);
  const profiles = unique.filter((card) => card.nodeType === "creator_profile");
  const characters: AnimateCharacter[] = [
    ...sheets.map((card) => ({ id: card.id, name: card.title.trim() || "Character", notes: card.body, assetId: card.assetId, imageUrl: card.imageUrl })),
    ...profiles.slice(0, 1).map((card) => ({ id: card.id, name: card.title.trim() || "Creator", notes: card.body })),
  ];

  const used = new Set([...frames, ...sheets, ...profiles].map((card) => card.id));
  const notes = unique
    .filter((card) => !used.has(card.id) && !SKIPPED_TYPES.has(card.nodeType) && card.body.trim())
    .slice(0, MAX_NOTES)
    .map((card) => ({ type: card.nodeType, title: card.title.slice(0, 200), text: card.body.slice(0, 2000) }));

  return { frames: orderFrames(frames, chain(frames.map((frame) => frame.id))), characters, notes };
}

/** Whole seconds for `count` shots that add up to `total`, the first ones a second longer. */
export function evenShots(count: number, total: number) {
  return Array.from({ length: count }, (_, index) => Math.floor(total / count) + (index < total % count ? 1 : 0));
}

/** A shot's direction with its line, as the server merges them, to check it against a model's limit. */
export const mergedShotLength = (shot: { prompt: string; dialogue: string; speaker: string }) =>
  shot.prompt.trim().length + (shot.dialogue.trim() ? shot.dialogue.trim().length + shot.speaker.trim().length + 32 : 0);

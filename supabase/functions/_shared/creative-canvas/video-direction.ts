// The shot writer: turns the pictures on a canvas, the brand and the cards
// connected to them into directions a video model can follow.
//
// A video model given "she smiles" makes a generic clip. Given the camera, the
// action beat by beat, the light, the sound and who says what, it makes the
// shot someone had in mind. This module holds what each approach means in a
// director's terms, builds what the vision model reads, and checks what comes
// back. No Deno or browser APIs, so it is tested directly.

export type VideoApproach = "ugc" | "storyboard" | "commercial";
/**
 * One shot from one picture; one clip per picture in order; several shots cut
 * inside one clip; one continuous clip that passes through every picture.
 */
export type ShotMode = "single" | "frames" | "multishot" | "keyframes";

export const VIDEO_APPROACHES: VideoApproach[] = ["ugc", "storyboard", "commercial"];
export const MAX_FRAMES = 8;

/** What each approach asks of the camera, the performance and the sound. */
export const APPROACH_GUIDES: Record<VideoApproach, { label: string; guide: string }> = {
  ugc: {
    label: "UGC product video",
    guide: [
      "Authentic creator-made content filmed on a smartphone, not an advertisement.",
      "Camera: handheld with slight natural movement, selfie or arm's-length framing, eye level, the occasional quick reframe; no dollies, cranes or slow-motion.",
      "Light: whatever the place has: window light, a kitchen, a bathroom mirror, a car, a desk.",
      "Performance: the creator talks straight into the lens in a relaxed, conversational way, holds the product up to the camera, shows it in use, reacts honestly. Small imperfections make it believable.",
      "Structure: a hook in the first one to two seconds (a bold claim from the context, a question, a surprising action), then the product shown and used, then a natural recommendation if there is time.",
      "Sound: the creator's own voice and room tone. No music, no voice-over announcer.",
    ].join(" "),
  },
  storyboard: {
    label: "Storyboard with characters",
    guide: [
      "A sequence of shots telling one story, for a commercial or social content.",
      "Continuity comes first: every character keeps the same face, hair, wardrobe and props in every shot; keep screen direction, time of day and light consistent from shot to shot.",
      "Vary shot sizes to build rhythm (establishing wide, medium, close-up, insert) and give each shot one clear dramatic beat that moves the story on from the previous one.",
      "Camera movement is motivated by the action: follow, push in on a realisation, pull back to reveal.",
      "Performance: specific actions and readable emotion on the faces; dialogue only where the story needs it.",
      "Sound: dialogue and the sounds of the scene; describe any music as a mood, never by title.",
    ].join(" "),
  },
  commercial: {
    label: "Commercial ad",
    guide: [
      "A premium, broadcast-quality commercial.",
      "Camera: deliberate, smooth moves (slow push-in, lateral slider, orbit around the product, crane down, macro detail pass); stable and precise, never shaky.",
      "Light: controlled and flattering: soft key, rim light separating subject from background, motivated highlights that make materials glow; shallow depth of field.",
      "The product is the hero: a reveal, a texture or detail moment, the product in use, and a final hero framing held still enough to place an end card or logo afterwards.",
      "Art direction follows the brand's colours, mood and visual principles from the context.",
      "Sound: refined ambience and foley accents (a pour, a click, fabric), a music mood, and at most one short voice-over or spoken line in the brand's voice.",
    ].join(" "),
  },
};

export interface DirectionFrame { title: string; notes: string }
export interface DirectionCharacter { name: string; notes: string; hasSheet: boolean }
export interface DirectionNote { type: string; title: string; text: string }

export interface DirectionInput {
  approach: VideoApproach;
  mode: ShotMode;
  modelLabel: string;
  /** Characters a shot's direction may run to, spoken line included. */
  shotLimit: number;
  /** Each clip's length; for a multi-shot clip, its total. */
  durationSeconds: number;
  audio: boolean;
  language: "en" | "es";
  frames: DirectionFrame[];
  characters: DirectionCharacter[];
  brand: Record<string, string>;
  notes: DirectionNote[];
}

export interface DirectedShot {
  prompt: string;
  dialogue: string | null;
  speaker: string | null;
  durationSeconds: number;
}

export interface Direction {
  /** What the writer understood from the pictures, in a sentence or two. */
  summary: string;
  shots: DirectedShot[];
}

const LANGUAGE_NAMES = { en: "English", es: "Spanish" } as const;
/** Natural speech runs about two and a half words a second; a line leaves room to breathe. */
const wordsFor = (seconds: number) => Math.max(4, Math.floor(seconds * 2.2) - 2);
export const maxShotsFor = (totalSeconds: number) => Math.max(2, Math.min(5, Math.floor(totalSeconds / 2)));

export const DIRECTION_SYSTEM = [
  "You are a commercial film director writing shot directions for an image-to-video model (such as Kling or Seedance).",
  "Each clip starts from a supplied picture: the picture already fixes the look, the people, the product and the setting. Direct what moves and changes from that first frame; name the subject and its key visible details briefly so the model keeps them.",
  "When there is no starting picture, the clip is generated around the characters from their reference sheets alone: establish the setting, the framing and the light yourself, and name the characters in every shot.",
  "For every shot specify, in concrete present-tense visual language: shot size and camera movement with its speed; the subject's action beat by beat across the shot's length; facial performance; what moves in the environment; light and colour continuity; and sound.",
  "Fit the action to the time: one clear beat for a short shot, never a whole story in five seconds.",
  "Never invent product claims, prices, offers or facts. Use only what the brand context and canvas notes state. Do not add on-screen text, captions, subtitles, logos or watermarks unless the notes ask for them.",
  "People: work only from what is visible and from what the cards say. Do not infer or mention ethnicity, health, disability, religion, sexual orientation or similar traits from a photograph; repeat such details only when a character card states them, and only when they matter to the look.",
  "Characters with a reference sheet must match it exactly in every shot: face, hair, wardrobe, accessories and props as the sheet shows them. Refer to each character by name.",
  "Reply with JSON only, no commentary and no code fence.",
].join("\n");

const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);

/** What each picture is to the clip, as the writer is told it. */
function pictureName(input: DirectionInput, index: number) {
  if (input.mode === "frames") return `frame ${index + 1}`;
  if (input.mode !== "keyframes") return "the starting picture";
  return index === 0 ? "keyframe 1, the first frame" : index === input.frames.length - 1 ? `keyframe ${index + 1}, the last frame` : `keyframe ${index + 1}`;
}

/** The request the vision model reads; the pictures follow in the order named here. */
export function directionPrompt(input: DirectionInput) {
  const guide = APPROACH_GUIDES[input.approach];
  const language = LANGUAGE_NAMES[input.language];
  const lines: string[] = [];
  lines.push(`APPROACH: ${guide.label}. ${guide.guide}`);
  lines.push(`VIDEO MODEL: ${input.modelLabel}.`);

  const start = input.frames.length
    ? "starts from image 1"
    : "has no starting picture: it is generated around the characters from their reference sheets, so set the scene, the framing and the light";
  if (input.mode === "multishot") {
    lines.push(`TASK: Plan ONE clip of ${input.durationSeconds} seconds that ${start}, and cuts between 2 and ${maxShotsFor(input.durationSeconds)} shots inside it. Shot durations are whole seconds of at least 2 and must add up to exactly ${input.durationSeconds}. Each shot continues from the one before.`);
  } else if (input.mode === "keyframes") {
    const last = input.frames.length;
    const between = last > 3 ? `, passes through images 2 to ${last - 1} in this order,` : last === 3 ? ", passes through image 2," : "";
    const gap = Math.round((input.durationSeconds / (last - 1)) * 10) / 10;
    lines.push(`TASK: Write ONE continuous shot of ${input.durationSeconds} seconds that starts on image 1${between} and ends on image ${last}. The video model holds these pictures as keyframes and makes the motion between them, about ${gap} seconds from one to the next. Describe how the camera and the subject travel from each picture to the next (a push, an orbit, a pan, a reveal, a match on action), naming each picture's moment in order, so the clip plays as one move rather than a slideshow. Keep everything in the pictures as it is, and do not cut.`);
  } else if (input.mode === "frames") {
    lines.push(`TASK: Write one shot for each of the ${input.frames.length} frames, in order. Each frame becomes its own ${input.durationSeconds}-second clip that starts from that picture, and the clips play one after another as a single story: carry characters, wardrobe, props, light and screen direction from shot to shot.`);
  } else {
    lines.push(`TASK: Write one shot of ${input.durationSeconds} seconds that ${start}.`);
  }

  const lineLength = input.mode === "multishot" ? "about two words per second of its shot" : `at most ${wordsFor(input.durationSeconds)} words`;
  lines.push(input.audio
    ? `SOUND: on. The model makes the sound and lip-syncs speech. Any spoken line is in ${language}, said by a person visible in the shot, natural to say aloud, ${lineLength}, and goes in "dialogue", not in "prompt". Use null when nobody speaks.`
    : "SOUND: off. The clip is silent: no dialogue, and leave sound out of the directions.");
  lines.push(`LENGTH: each shot's "prompt" is at most ${input.shotLimit} characters, not counting its spoken line. Be precise rather than long.`);

  const brand = Object.entries(input.brand).filter(([, value]) => value?.trim());
  if (brand.length) lines.push(`BRAND:\n${brand.map(([key, value]) => `- ${key}: ${clip(value.trim(), 600)}`).join("\n")}`);
  if (input.notes.length) lines.push(`CANVAS NOTES (cards connected to the pictures):\n${input.notes.map((note) => `- [${note.type.replace(/_/g, " ")}] ${note.title}: ${clip(note.text.trim(), 1500)}`).join("\n")}`);
  if (input.characters.length) {
    lines.push(`CHARACTERS:\n${input.characters.map((character) => `- ${character.name}${character.hasSheet ? " (reference sheet attached)" : ""}: ${clip(character.notes.trim() || "no notes", 1200)}`).join("\n")}`);
  }

  const pictures = [
    ...input.frames.map((frame, index) => `image ${index + 1}: ${pictureName(input, index)}${frame.title ? ` "${frame.title}"` : ""}${frame.notes.trim() ? ` (notes: ${clip(frame.notes.trim(), 400)})` : ""}`),
    ...input.characters.filter((character) => character.hasSheet).map((character, index) => `image ${input.frames.length + index + 1}: the reference sheet for ${character.name}`),
  ];
  lines.push(`IMAGES, in order:\n${pictures.map((line) => `- ${line}`).join("\n")}`);

  lines.push([
    "RETURN this JSON:",
    `{"summary": "one or two sentences on what you see and the idea of the clip", "shots": [{"prompt": "the shot direction", "dialogue": "the spoken line or null", "speaker": "who says it or null", "durationSeconds": ${input.mode === "multishot" ? "whole seconds" : input.durationSeconds}}]}`,
    input.mode === "frames" ? `"shots" has exactly ${input.frames.length} items, one per frame, in order.` : input.mode === "single" || input.mode === "keyframes" ? '"shots" has exactly one item.' : "",
  ].filter(Boolean).join("\n"));
  return lines.join("\n\n");
}

/** The first JSON object in a reply, tolerating a code fence or a sentence around it. */
function extractJson(text: string) {
  const unfenced = text.replace(/```(?:json)?/gi, "");
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start < 0 || end <= start) throw Object.assign(new Error("The shot writer did not return directions. Try again."), { code: "DIRECTION_UNREADABLE" });
  try { return JSON.parse(unfenced.slice(start, end + 1)); }
  catch { throw Object.assign(new Error("The shot writer's directions could not be read. Try again."), { code: "DIRECTION_UNREADABLE" }); }
}

const text = (value: unknown, max: number) => (typeof value === "string" && value.trim() && value.trim().toLowerCase() !== "null" ? clip(value.trim(), max) : null);

/** Whole seconds of at least 1 that keep the writer's proportions and add up to `total`. */
export function balanceDurations(requested: number[], total: number) {
  const safe = requested.map((value) => (Number.isFinite(value) && value > 0 ? value : 1));
  const sum = safe.reduce((a, b) => a + b, 0);
  const scaled = safe.map((value) => Math.max(1, Math.round((value / sum) * total)));
  let difference = total - scaled.reduce((a, b) => a + b, 0);
  while (difference !== 0) {
    const index = difference > 0 ? scaled.indexOf(Math.min(...scaled)) : scaled.indexOf(Math.max(...scaled));
    if (difference < 0 && scaled[index] <= 1) break;
    scaled[index] += difference > 0 ? 1 : -1;
    difference += difference > 0 ? -1 : 1;
  }
  return scaled;
}

/** Checks and tidies the writer's reply into shots the dialog can show and fal can take. */
export function parseDirection(reply: string, input: DirectionInput): Direction {
  const parsed = extractJson(reply);
  const raw: any[] = Array.isArray(parsed?.shots) ? parsed.shots : [];
  const expected = input.mode === "frames" ? input.frames.length : input.mode === "single" || input.mode === "keyframes" ? 1 : null;
  if (!raw.length || (expected === null ? raw.length < 2 : raw.length < expected)) {
    throw Object.assign(new Error(`The shot writer returned ${raw.length} shot${raw.length === 1 ? "" : "s"}${expected ? ` for ${expected} frame${expected === 1 ? "" : "s"}` : ""}. Try again.`), { code: "DIRECTION_INCOMPLETE" });
  }
  const kept = raw.slice(0, expected ?? maxShotsFor(input.durationSeconds));
  const shots: DirectedShot[] = kept.map((shot) => {
    const dialogue = input.audio ? text(shot?.dialogue, 300) : null;
    return {
      prompt: text(shot?.prompt, input.shotLimit) ?? "",
      dialogue,
      speaker: dialogue ? text(shot?.speaker, 80) : null,
      durationSeconds: input.durationSeconds,
    };
  });
  if (shots.some((shot) => !shot.prompt)) throw Object.assign(new Error("The shot writer left a shot empty. Try again."), { code: "DIRECTION_INCOMPLETE" });
  if (input.mode === "multishot") {
    balanceDurations(kept.map((shot) => Number(shot?.durationSeconds)), input.durationSeconds)
      .forEach((seconds, index) => { shots[index].durationSeconds = seconds; });
  }
  return { summary: text(parsed?.summary, 400) ?? "", shots };
}

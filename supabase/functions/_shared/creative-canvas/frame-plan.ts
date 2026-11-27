// The frame planner: turns a mood board's direction and its pictures into one
// brief per frame, before any picture is paid for.
//
// Every frame of a board used to get the same instruction, so six frames came
// back as six versions of one photograph. The planner looks at the pictures,
// reads what each one is for, and gives every frame its own idea and only the
// pictures that idea needs. Its briefs are editable, and nothing is generated
// until the board is run. No Deno or browser APIs, so it is tested directly.

/** What a picture handed to a mood board is for. */
export type PictureRole = "subject" | "person" | "place" | "style";

/**
 * Each role as the panel names it, and as the image model is told it.
 *
 * A style reference is the one a model gets wrong without being told: handed a
 * photograph "for the mood", it copies the photograph.
 */
export const PICTURE_ROLES: Array<{ value: PictureRole; label: string; rule: string }> = [
  { value: "subject", label: "Product or subject", rule: "the product or subject: wherever it appears, reproduce it exactly, shape, colour and label included" },
  { value: "person", label: "Person or character", rule: "a person or character: wherever they appear, keep their face, hair, build and wardrobe exactly" },
  { value: "place", label: "Place", rule: "the place: set the frame in its setting, surfaces and light" },
  { value: "style", label: "Style only", rule: "a style reference only: borrow its colours, light, texture and mood, never its subject or objects" },
];

export const pictureRole = (value: unknown): PictureRole =>
  PICTURE_ROLES.some((role) => role.value === value) ? value as PictureRole : "subject";
export const roleLabel = (role: PictureRole) => PICTURE_ROLES.find((item) => item.value === role)!.label;
export const roleRule = (role: PictureRole) => PICTURE_ROLES.find((item) => item.value === role)!.rule;

export const MAX_PLAN_FRAMES = 9;
export const MAX_PLAN_PICTURES = 4;
/** Room for a brief inside the 1,200 characters an image instruction gets, with four roles and the direction beside it. */
export const MAX_BRIEF_CHARS = 450;
const MAX_NOTES = 8;

export interface FramePlanInput {
  direction: string;
  avoid: string;
  count: number;
  aspect: "square" | "portrait" | "landscape";
  pictures: Array<{ title: string; role: PictureRole; notes: string }>;
  brand: Record<string, string>;
  notes: Array<{ type: string; title: string; text: string }>;
}

export interface PlannedFrame {
  title: string;
  brief: string;
  /** Image numbers from 1, in the order the pictures were sent. */
  pictures: number[];
}

export interface FramePlan {
  /** What the planner understood from the pictures, in a sentence or two. */
  summary: string;
  frames: PlannedFrame[];
}

export const FRAME_PLAN_SYSTEM = [
  "You are an art director planning a mood board. Each frame will be made separately by an image model that sees only the brief you write for it and the pictures you assign to it.",
  "Make the frames a set: each one a distinct facet of the same direction. Across the board, vary the subject (the hero, a detail, the subject in use, its materials or ingredients, the place, the people it is for, a still life), the scale (wide, medium, close, macro), the angle and the moment. Never give two frames the same composition.",
  "Write each brief as a description of one photograph: what is in it, the composition and framing, the camera angle and distance, the light, the materials and textures, the colours and the moment. Concrete, visual and in the present tense.",
  "Respect each picture's role. Assign a product or subject picture to every frame that shows the product, and say in the brief that it appears exactly as pictured. Assign a person picture to every frame that shows that person. Assign a place picture to the frames set there. A style picture can guide any frame's look; it is never shown itself.",
  "Assign only the pictures a frame needs. A frame about a texture or an ingredient may need none.",
  "Never invent claims, prices, slogans or facts. No text, captions, logos or watermarks in any frame unless the direction asks for them. Call a product's printed branding its label, never its logo.",
  "People: describe only what is visible or stated. Do not infer ethnicity, health, disability, religion, sexual orientation or similar traits from a photograph.",
  "Write the titles and briefs in English. Reply with JSON only, no commentary and no code fence.",
].join("\n");

const clip = (value: string, max: number) => (value.length > max ? `${value.slice(0, max - 1)}…` : value);
const ASPECT_WORDS = { square: "square (1:1)", portrait: "portrait (4:5)", landscape: "landscape (3:2)" } as const;

/** The request the planner reads; the pictures follow in the order named here. */
export function framePlanPrompt(input: FramePlanInput) {
  const lines: string[] = [];
  lines.push(`DIRECTION: ${clip(input.direction.trim(), 2000)}`);
  if (input.avoid.trim()) lines.push(`KEEP OUT: ${clip(input.avoid.trim(), 500)}`);
  lines.push(`TASK: Plan exactly ${input.count} frames for this mood board, each ${ASPECT_WORDS[input.aspect]}.`);

  const brand = Object.entries(input.brand).filter(([, value]) => value?.trim());
  if (brand.length) lines.push(`BRAND (guides the look; never put the brand's name or logo in a frame):\n${brand.map(([key, value]) => `- ${key}: ${clip(value.trim(), 400)}`).join("\n")}`);
  if (input.notes.length) lines.push(`CANVAS NOTES (cards selected or connected):\n${input.notes.map((note) => `- [${note.type.replace(/_/g, " ")}] ${note.title}: ${clip(note.text.trim(), 1200)}`).join("\n")}`);

  lines.push(input.pictures.length
    ? `IMAGES, in order:\n${input.pictures.map((picture, index) => `- image ${index + 1}${picture.title ? ` "${clip(picture.title, 120)}"` : ""}: ${roleLabel(picture.role).toLowerCase()}${picture.notes.trim() ? ` (notes: ${clip(picture.notes.trim(), 300)})` : ""}`).join("\n")}`
    : 'IMAGES: none. Every frame is made from its brief alone, so "pictures" is always empty.');

  lines.push([
    "RETURN this JSON:",
    `{"summary": "one or two sentences on what you see and the idea of the board", "frames": [{"title": "two to four words", "brief": "the frame as one photograph", "pictures": [${input.pictures.length ? "image numbers" : ""}]}]}`,
    `"frames" has exactly ${input.count} items. Each brief is at most ${MAX_BRIEF_CHARS} characters.${input.pictures.length ? ` "pictures" lists image numbers from 1 to ${input.pictures.length}, or is empty.` : ""}`,
  ].join("\n"));
  return lines.join("\n\n");
}

/** The first JSON object in a reply, tolerating a code fence or a sentence around it. */
function extractJson(text: string) {
  const unfenced = text.replace(/```(?:json)?/gi, "");
  const start = unfenced.indexOf("{");
  const end = unfenced.lastIndexOf("}");
  if (start < 0 || end <= start) throw Object.assign(new Error("The planner did not return a plan. Try again."), { code: "PLAN_UNREADABLE" });
  try { return JSON.parse(unfenced.slice(start, end + 1)); }
  catch { throw Object.assign(new Error("The planner's reply could not be read. Try again."), { code: "PLAN_UNREADABLE" }); }
}

const text = (value: unknown, max: number) => (typeof value === "string" && value.trim() ? clip(value.trim(), max) : "");

/** Checks and tidies the planner's reply into frames the panel can show and the board can run. */
export function parseFramePlan(reply: string, input: FramePlanInput): FramePlan {
  const parsed = extractJson(reply);
  const raw: any[] = Array.isArray(parsed?.frames) ? parsed.frames : [];
  if (raw.length < input.count) {
    throw Object.assign(new Error(`The planner returned ${raw.length} frame${raw.length === 1 ? "" : "s"} for ${input.count}. Try again.`), { code: "PLAN_INCOMPLETE" });
  }
  const frames = raw.slice(0, input.count).map((frame, index) => ({
    title: text(frame?.title, 60) || `Frame ${index + 1}`,
    brief: text(frame?.brief, MAX_BRIEF_CHARS),
    pictures: [...new Set<number>((Array.isArray(frame?.pictures) ? frame.pictures : []).map(Number))]
      .filter((number) => Number.isInteger(number) && number >= 1 && number <= input.pictures.length)
      .sort((a, b) => a - b),
  }));
  if (frames.some((frame) => !frame.brief)) throw Object.assign(new Error("The planner left a frame empty. Try again."), { code: "PLAN_INCOMPLETE" });
  return { summary: text(parsed?.summary, 400), frames };
}

/** The browser sends each picture shrunk to about 1024 px as a data URL; the planner only reads them. */
const IMAGE_DATA_URL = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
const MAX_IMAGE_CHARS = 2_000_000;
const ASPECTS = ["square", "portrait", "landscape"] as const;
const isText = (value: unknown, max: number) => typeof value === "string" && value.length <= max;

/** What the planner was asked for, checked; or why it cannot be planned. */
export function readFramePlanRequest(body: any): string | { input: Omit<FramePlanInput, "brand">; images: string[] } {
  if (!isText(body?.direction, 2000) || !body.direction.trim()) return "Describe the direction first";
  if (body.avoid != null && !isText(body.avoid, 500)) return "Keep the list of things to keep out under 500 characters";
  const count = Number(body.count);
  if (!Number.isInteger(count) || count < 1 || count > MAX_PLAN_FRAMES) return `Plan 1 to ${MAX_PLAN_FRAMES} frames`;
  const pictures: any[] = Array.isArray(body.pictures) ? body.pictures : [];
  if (pictures.length > MAX_PLAN_PICTURES || pictures.some((picture) => !isText(picture?.title ?? "", 200) || !isText(picture?.notes ?? "", 2000))) return `Use up to ${MAX_PLAN_PICTURES} pictures`;
  const images: any[] = Array.isArray(body.images) ? body.images : [];
  if (images.length !== pictures.length || images.some((image) => typeof image !== "string" || image.length > MAX_IMAGE_CHARS || !IMAGE_DATA_URL.test(image))) return "The pictures could not be read";
  const notes: any[] = Array.isArray(body.notes) ? body.notes : [];
  if (notes.length > MAX_NOTES || notes.some((note) => !isText(note?.type, 40) || !isText(note?.title ?? "", 200) || !isText(note?.text, 3000))) return "Too many canvas notes";
  return {
    images,
    input: {
      direction: body.direction, avoid: typeof body.avoid === "string" ? body.avoid : "", count,
      aspect: ASPECTS.includes(body.aspect) ? body.aspect : "square",
      pictures: pictures.map((picture) => ({ title: String(picture.title ?? ""), role: pictureRole(picture.role), notes: String(picture.notes ?? "") })),
      notes: notes.map((note) => ({ type: note.type, title: String(note.title ?? ""), text: note.text })),
    },
  };
}

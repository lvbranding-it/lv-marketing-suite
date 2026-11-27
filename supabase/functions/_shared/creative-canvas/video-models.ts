// The video models Creative Canvas can animate a picture with, through fal.
//
// One catalog, read by the server (to build the request and price it) and by
// the browser through the `models` action (to show the choices and the cost
// before anything runs). No Deno or browser APIs, so it is tested directly.
//
// Endpoints, fields and prices are fal's, read from its model pages and queue
// schemas in November 2026. Prices are estimates for the budget and ledger;
// fal's invoice is the real figure. Video models are replaced every few
// months: add or retire one here and nothing else changes.

export type VideoModelId = "kling-4" | "seedance-2.5" | "kling-3-pro";
export type VideoResolution = "720p" | "1080p";
/** A clip's shape when no starting picture sets it. */
export type VideoAspect = "16:9" | "9:16" | "1:1";
export const VIDEO_ASPECTS: VideoAspect[] = ["16:9", "9:16", "1:1"];

export interface VideoShot {
  prompt: string;
  durationSeconds: number;
}

export interface VideoRequest {
  /** A link fal can download the starting picture from (a signed URL). Absent when the clip starts from character sheets alone. */
  imageUrl?: string;
  /** The clip's shape, for a clip with no starting picture. */
  aspectRatio?: VideoAspect;
  /** The single shot's direction. Empty when `shots` is given. */
  prompt: string;
  /** The clip's length; for several shots, their total. */
  durationSeconds: number;
  resolution: VideoResolution;
  /** Sound with the clip, where the model lets you choose. */
  audio: boolean;
  /** Several shots in one clip, in order. */
  shots?: VideoShot[];
  /** Character sheets (signed URLs) that hold each character's look, in @Element order. */
  characterUrls?: string[];
  /**
   * Pictures the clip passes through after the first, in order; the last is
   * where it ends. The model holds them as keyframes and makes the motion in
   * between, so several pictures become one continuous clip.
   */
  keyframeUrls?: string[];
}

export interface VideoModel {
  id: VideoModelId;
  label: string;
  /** One line a person can choose by. */
  description: string;
  /** What to know before choosing it. */
  caveat?: string;
  endpoint: string;
  /** Where a clip with character sheets goes instead, when the model takes them at another endpoint. */
  characterEndpoint?: string;
  durations: number[];
  resolutions: VideoResolution[];
  /** "always": the model makes sound with every clip; "optional": a choice; "none": silent. */
  audio: "always" | "optional" | "none";
  /** Can cut between several shots inside one clip. */
  multiShot: boolean;
  /** Can hold characters' looks from their sheets (fal "elements"). */
  characterLock: boolean;
  /** Can make a clip from character sheets alone, with no starting picture. */
  fromCharacters: boolean;
  /** Pictures one clip can pass through, the first included; 1 when it only starts from one. */
  keyframes: number;
  /** Characters a single shot's direction may run to. */
  promptLimit: number;
  /** Characters each shot of a multi-shot clip may run to. */
  shotPromptLimit: number;
  /** US dollars per second of video, as fal lists it. */
  pricePerSecond: (resolution: VideoResolution, audio: boolean) => number;
  /** The JSON body fal's queue expects for this model. */
  input: (request: VideoRequest) => Record<string, unknown>;
}

/** Kept to 15 seconds for now: longer clips cost more and outgrow the storage upload limit. */
export const MAX_VIDEO_SECONDS = 15;
const DURATIONS = [5, 8, 10, 15];

/**
 * Each character sheet as a fal element. A sheet already shows every angle,
 * so it is both the main view and the extra one fal asks for beside it.
 */
const sheetElements = (urls: string[]) => urls.map((url) => ({ frontal_image_url: url, reference_image_urls: [url] }));

/** Kling 4.0's keyframes: up to eight in between, in order, and the last frame. */
const keyframeFields = (urls: string[] | undefined) => (!urls?.length ? {} : {
  ...(urls.length > 1 ? { middle_image_urls: urls.slice(0, -1) } : {}),
  end_image_url: urls[urls.length - 1],
});

/** The most pictures any model here passes through in one clip: a first frame, eight between, a last. */
export const MAX_KEYFRAMES = 10;

export const VIDEO_MODELS: VideoModel[] = [
  {
    id: "kling-4",
    label: "Kling 4.0",
    description: "Professional quality, strong character consistency, sound and lip-sync made with the clip.",
    endpoint: "kling/v4/image-to-video",
    // Same model and price; it takes characters as elements, with or without a first frame.
    characterEndpoint: "kling/v4/reference-to-video",
    durations: DURATIONS,
    resolutions: ["720p", "1080p"],
    audio: "always",
    multiShot: true,
    characterLock: true,
    fromCharacters: true,
    // fal: a first frame, "ordered keyframes between the first and last frames (max 8)", and a last frame, at both endpoints.
    keyframes: MAX_KEYFRAMES,
    promptLimit: 2000,
    // fal: each shot's prompt is at most 512 characters.
    shotPromptLimit: 512,
    // fal lists no extra charge for keyframes: the price is per second of output.
    pricePerSecond: (resolution) => (resolution === "1080p" ? 0.235 : 0.157),
    input: (request) => {
      // fal: "The video duration is the sum of the shot durations."
      const timing = request.shots?.length
        ? { multi_prompt: request.shots.map((shot) => ({ prompt: shot.prompt, duration: shot.durationSeconds })), duration: request.durationSeconds }
        : { prompt: request.prompt, duration: request.durationSeconds };
      if (!request.characterUrls?.length) return { start_image_url: request.imageUrl, ...keyframeFields(request.keyframeUrls), ...timing, resolution: request.resolution };
      return {
        // With a first frame, "auto" keeps its shape; without one, the shape is chosen.
        ...(request.imageUrl ? { start_image_url: request.imageUrl, ...keyframeFields(request.keyframeUrls), aspect_ratio: "auto" } : { aspect_ratio: request.aspectRatio ?? "16:9" }),
        ...timing,
        resolution: request.resolution,
        elements: sheetElements(request.characterUrls),
      };
    },
  },
  {
    id: "seedance-2.5",
    label: "Seedance 2.5",
    description: "ByteDance's newest model, praised for precise lip-sync.",
    caveat: "The most expensive: about five times Kling 4.0 at 1080p.",
    endpoint: "bytedance/seedance-2.5/us/image-to-video",
    durations: DURATIONS,
    resolutions: ["720p", "1080p"],
    audio: "optional",
    multiShot: false,
    characterLock: false,
    fromCharacters: false,
    keyframes: 1,
    promptLimit: 2000,
    shotPromptLimit: 0,
    // fal: "Generated audio does not change the price."
    pricePerSecond: (resolution) => (resolution === "1080p" ? 1.164 : 0.473),
    input: (request) => ({
      image_url: request.imageUrl,
      prompt: request.prompt,
      duration: String(request.durationSeconds),
      resolution: request.resolution,
      generate_audio: request.audio,
    }),
  },
  {
    id: "kling-3-pro",
    label: "Kling 3.0 Pro",
    description: "The previous Kling, cheaper, with sound on or off.",
    caveat: "Speech is English or Chinese only; other languages are translated to English.",
    endpoint: "fal-ai/kling-video/v3/pro/image-to-video",
    durations: DURATIONS,
    // No resolution field: it renders at its own 1080p.
    resolutions: ["1080p"],
    audio: "optional",
    multiShot: true,
    characterLock: true,
    fromCharacters: false,
    // fal: `end_image_url`, and no frames in between.
    keyframes: 2,
    promptLimit: 2000,
    shotPromptLimit: 512,
    pricePerSecond: (_resolution, audio) => (audio ? 0.168 : 0.112),
    // fal: "Either prompt or multi_prompt must be provided, but not both." Durations are strings here.
    input: (request) => ({
      start_image_url: request.imageUrl,
      ...(request.shots?.length
        ? { multi_prompt: request.shots.map((shot) => ({ prompt: shot.prompt, duration: String(shot.durationSeconds) })) }
        : { prompt: request.prompt }),
      duration: String(request.durationSeconds),
      generate_audio: request.audio,
      ...(request.keyframeUrls?.length ? { end_image_url: request.keyframeUrls[0] } : {}),
      ...(request.characterUrls?.length ? { elements: sheetElements(request.characterUrls) } : {}),
    }),
  },
];

export const videoModel = (id: string) => VIDEO_MODELS.find((model) => model.id === id);

/** The fal endpoint a request goes to. */
export const videoEndpoint = (model: VideoModel, request: Pick<VideoRequest, "characterUrls">) =>
  request.characterUrls?.length && model.characterEndpoint ? model.characterEndpoint : model.endpoint;

/** Whether the model makes sound for this request. */
export const hasAudio = (model: VideoModel, requested: boolean) =>
  model.audio === "always" ? true : model.audio === "none" ? false : requested;

/** The estimated cost in dollars, to the cent, rounded up so the estimate never undersells. */
export function estimateVideoCost(model: VideoModel, durationSeconds: number, resolution: VideoResolution, audio: boolean) {
  const cents = model.pricePerSecond(resolution, hasAudio(model, audio)) * durationSeconds * 100;
  // Rounded to a millionth of a cent first: 0.168 × 5 × 100 is 84.00000000000001 in floating point.
  return Math.ceil(Math.round(cents * 1e6) / 1e6) / 100;
}

export const MAX_SHOTS = 5;
export const MAX_CHARACTERS = 3;

/** What is wrong with a request for this model, or null. */
export function videoRequestProblem(model: VideoModel | undefined, request: Partial<VideoRequest>) {
  if (!model) return "Choose a video model";
  if (!model.durations.includes(Number(request.durationSeconds))) return `${model.label} makes clips of ${model.durations.join(", ")} seconds here`;
  if (!request.resolution || !model.resolutions.includes(request.resolution)) return `${model.label} renders at ${model.resolutions.join(" or ")}`;
  if (request.characterUrls?.length && !model.characterLock) return `${model.label} cannot hold characters from their sheets`;
  if ((request.characterUrls?.length ?? 0) > MAX_CHARACTERS) return `Lock up to ${MAX_CHARACTERS} characters in one clip`;
  if (request.imageUrl == null) {
    if (!request.characterUrls?.length) return "Choose a picture to animate, or a character sheet to start from";
    if (!model.fromCharacters) return `${model.label} needs a picture to start from`;
    if (!request.aspectRatio || !VIDEO_ASPECTS.includes(request.aspectRatio)) return "Choose the clip's shape";
  }
  if (request.keyframeUrls?.length) {
    if (request.imageUrl == null) return "Choose the picture the clip starts from";
    if (request.keyframeUrls.length + 1 > model.keyframes) return model.keyframes > 1 ? `${model.label} passes through up to ${model.keyframes} pictures in one clip` : `${model.label} starts a clip from one picture`;
    if (request.shots?.length) return "A clip through several pictures is one continuous shot";
  }
  if (request.shots?.length) {
    if (!model.multiShot) return `${model.label} makes one shot per clip`;
    if (request.shots.length < 2 || request.shots.length > MAX_SHOTS) return `A multi-shot clip has 2 to ${MAX_SHOTS} shots`;
    for (const [index, shot] of request.shots.entries()) {
      if (!shot.prompt?.trim()) return `Describe shot ${index + 1}`;
      if (shot.prompt.length > model.shotPromptLimit) return `Shot ${index + 1} is ${shot.prompt.length} characters; ${model.label} takes ${model.shotPromptLimit} per shot`;
      if (!Number.isInteger(shot.durationSeconds) || shot.durationSeconds < 1) return `Give shot ${index + 1} a length of at least 1 second`;
    }
    const total = request.shots.reduce((sum, shot) => sum + shot.durationSeconds, 0);
    if (total !== Number(request.durationSeconds)) return `The shots add up to ${total} seconds; make them ${request.durationSeconds}`;
    return null;
  }
  if (!request.prompt?.trim()) return "Describe what happens in the shot";
  if (request.prompt.length > model.promptLimit) return `Keep the shot description under ${model.promptLimit.toLocaleString("en-US")} characters`;
  return null;
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Names the locked characters the way fal expects: the first sheet is
 * @Element1, the second @Element2. The shot writer uses names, so a direction
 * still reads naturally for a model that cannot lock characters.
 */
export function withCharacterElements(prompt: string, names: string[]) {
  return names.reduce((text, name, index) => {
    const trimmed = name.trim();
    if (!trimmed) return text;
    return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(trimmed)}(?![\\p{L}\\p{N}])`, "giu"), `@Element${index + 1}`);
  }, prompt);
}

/**
 * With no picture to start from, a character the directions never name would
 * be left out of the clip: any sheet no shot mentions is brought into the first.
 */
export function introduceCharacters(prompts: string[], count: number) {
  const missing = Array.from({ length: count }, (_, index) => `@Element${index + 1}`)
    .filter((tag) => !prompts.some((prompt) => new RegExp(`${tag}(?!\\d)`).test(prompt)));
  if (!missing.length || !prompts.length) return prompts;
  const [first, ...rest] = prompts;
  return [`Featuring ${missing.join(" and ")}. ${first}`, ...rest];
}

/** The catalog as the browser sees it: no functions, prices spelled out. */
export function videoCatalog() {
  return VIDEO_MODELS.map((model) => ({
    id: model.id,
    label: model.label,
    description: model.description,
    caveat: model.caveat ?? null,
    durations: model.durations,
    resolutions: model.resolutions,
    audio: model.audio,
    multiShot: model.multiShot,
    characterLock: model.characterLock,
    fromCharacters: model.fromCharacters,
    keyframes: model.keyframes,
    promptLimit: model.promptLimit,
    shotPromptLimit: model.shotPromptLimit,
    prices: Object.fromEntries(model.resolutions.map((resolution) => [resolution, {
      withAudio: model.pricePerSecond(resolution, true),
      withoutAudio: model.pricePerSecond(resolution, false),
    }])),
  }));
}

/**
 * The prompt for the shot: what happens, then any line spoken in it, quoted
 * so the model voices those exact words.
 */
export function shotPrompt(action: string, dialogue?: string, speaker?: string) {
  const line = dialogue?.trim();
  if (!line) return action.trim();
  return `${action.trim()}\n\n${speaker?.trim() ? `${speaker.trim()} says` : "The person on camera says"}: "${line.replace(/"/g, "'")}"`;
}

import { describe, expect, it, vi } from "vitest";
import { DIRECTION_SYSTEM, balanceDurations, directionPrompt, parseDirection, type DirectionInput } from "../../../supabase/functions/_shared/creative-canvas/video-direction.ts";
import { introduceCharacters, videoEndpoint, videoModel, videoRequestProblem, withCharacterElements } from "../../../supabase/functions/_shared/creative-canvas/video-models.ts";
import { createAnthropicProvider, createGoogleProvider, createOpenAIProvider } from "../../../supabase/functions/_shared/creative-canvas/providers.ts";

const base: DirectionInput = {
  approach: "ugc", mode: "single", modelLabel: "Kling 4.0", shotLimit: 900, durationSeconds: 8, audio: true, language: "es",
  frames: [{ title: "Barista still", notes: "" }], characters: [], brand: { brandName: "Café Luna", avoidWords: "cheap" }, notes: [],
};

describe("the shot writer's brief", () => {
  it("carries the approach, the brand, the notes and the speech language", () => {
    const prompt = directionPrompt({ ...base, notes: [{ type: "ugc_script", title: "Script", text: "HOOK: Nobody tells you this about cold brew" }] });
    expect(prompt).toContain("UGC product video");
    expect(prompt).toContain("handheld");
    expect(prompt).toContain("brandName: Café Luna");
    expect(prompt).toContain("[ugc script] Script: HOOK: Nobody tells you this about cold brew");
    expect(prompt).toContain("in Spanish");
    expect(prompt).toContain("image 1: the starting picture \"Barista still\"");
  });

  it("names each frame and each character sheet in the order the pictures arrive", () => {
    const prompt = directionPrompt({
      ...base, approach: "storyboard", mode: "frames",
      frames: [{ title: "Alley", notes: "" }, { title: "Rooftop", notes: "dawn" }],
      characters: [{ name: "Kaia Vire", notes: "Techwear jacket with fiber optic lines", hasSheet: true }, { name: "Narrator", notes: "voice only", hasSheet: false }],
    });
    expect(prompt).toContain("exactly 2 items");
    expect(prompt).toContain("image 2: frame 2 \"Rooftop\" (notes: dawn)");
    expect(prompt).toContain("image 3: the reference sheet for Kaia Vire");
    expect(prompt).not.toContain("reference sheet for Narrator");
  });

  it("asks for no dialogue when the clip is silent, and gives a multi-shot clip its total", () => {
    expect(directionPrompt({ ...base, audio: false })).toContain("SOUND: off");
    const multi = directionPrompt({ ...base, approach: "commercial", mode: "multishot", durationSeconds: 10 });
    expect(multi).toContain("ONE clip of 10 seconds");
    expect(multi).toContain("add up to exactly 10");
    expect(multi).toContain("product is the hero");
  });

  it("keeps the rules about people and invented claims", () => {
    expect(DIRECTION_SYSTEM).toContain("Never invent product claims");
    expect(DIRECTION_SYSTEM).toContain("Do not infer or mention ethnicity");
  });
});

describe("reading the writer's reply", () => {
  it("accepts a fenced reply, trims it, and drops lines when the clip is silent", () => {
    const reply = "Here you go:\n```json\n{\"summary\":\"A barista at dawn.\",\"shots\":[{\"prompt\":\"  Handheld selfie framing.  \",\"dialogue\":\"Prueba esto\",\"speaker\":\"Ana\",\"durationSeconds\":8}]}\n```";
    expect(parseDirection(reply, base)).toEqual({ summary: "A barista at dawn.", shots: [{ prompt: "Handheld selfie framing.", dialogue: "Prueba esto", speaker: "Ana", durationSeconds: 8 }] });
    expect(parseDirection(reply, { ...base, audio: false }).shots[0]).toMatchObject({ dialogue: null, speaker: null });
  });

  it("refuses too few shots for the frames, and an empty shot", () => {
    const frames = { ...base, mode: "frames" as const, frames: [{ title: "A", notes: "" }, { title: "B", notes: "" }] };
    expect(() => parseDirection('{"shots":[{"prompt":"one"}]}', frames)).toThrow(/1 shot for 2 frames/);
    expect(() => parseDirection('{"shots":[{"prompt":"one"},{"prompt":" "}]}', frames)).toThrow(/empty/);
    expect(() => parseDirection("no json here", base)).toThrow(/did not return/);
  });

  it("makes multi-shot lengths whole seconds that add up to the clip", () => {
    const multi = { ...base, mode: "multishot" as const, durationSeconds: 10 };
    const direction = parseDirection('{"shots":[{"prompt":"a","durationSeconds":3},{"prompt":"b","durationSeconds":3},{"prompt":"c","durationSeconds":3}]}', multi);
    expect(direction.shots.map((shot) => shot.durationSeconds).reduce((a, b) => a + b, 0)).toBe(10);
    expect(balanceDurations([2, 2], 15)).toEqual([7, 8]);
    expect(balanceDurations([Number.NaN, 4], 5).reduce((a, b) => a + b, 0)).toBe(5);
  });
});

describe("multi-shot clips and character locks at fal", () => {
  const kling4 = videoModel("kling-4")!;
  const kling3 = videoModel("kling-3-pro")!;
  const shots = [{ prompt: "Wide: she enters", durationSeconds: 4 }, { prompt: "Close-up: she smiles", durationSeconds: 6 }];

  it("sends Kling 4.0 its shots as integers and no single prompt", () => {
    expect(kling4.input({ imageUrl: "u", prompt: "", durationSeconds: 10, resolution: "1080p", audio: true, shots })).toEqual({
      start_image_url: "u", multi_prompt: [{ prompt: "Wide: she enters", duration: 4 }, { prompt: "Close-up: she smiles", duration: 6 }], duration: 10, resolution: "1080p",
    });
  });

  it("sends Kling 3.0 Pro string durations, and each character sheet as an element", () => {
    const input = kling3.input({ imageUrl: "u", prompt: "", durationSeconds: 10, resolution: "1080p", audio: false, shots, characterUrls: ["sheet"] });
    expect(input).toMatchObject({ multi_prompt: [{ duration: "4" }, { duration: "6" }], duration: "10", generate_audio: false, elements: [{ frontal_image_url: "sheet", reference_image_urls: ["sheet"] }] });
    expect(input).not.toHaveProperty("prompt");
  });

  it("refuses shots that do not add up, multi-shot on Seedance, and locks on a model without them", () => {
    expect(videoRequestProblem(kling4, { imageUrl: "u", durationSeconds: 10, resolution: "1080p", shots })).toBeNull();
    expect(videoRequestProblem(kling4, { imageUrl: "u", durationSeconds: 8, resolution: "1080p", shots })).toMatch(/add up to 10 seconds; make them 8/);
    expect(videoRequestProblem(videoModel("seedance-2.5"), { imageUrl: "u", durationSeconds: 10, resolution: "1080p", shots })).toMatch(/one shot per clip/);
    expect(videoRequestProblem(videoModel("seedance-2.5"), { imageUrl: "u", prompt: "x", durationSeconds: 5, resolution: "1080p", characterUrls: ["s"] })).toMatch(/cannot hold characters/);
    expect(videoRequestProblem(kling4, { imageUrl: "u", durationSeconds: 10, resolution: "1080p", shots: [{ prompt: "x".repeat(513), durationSeconds: 10 }, { prompt: "y", durationSeconds: 0 }] })).toMatch(/513 characters/);
  });

  it("turns character names into @Element references, whole words only", () => {
    expect(withCharacterElements("Kaia Vire turns to José. kaia vire smiles; Josély waits.", ["Kaia Vire", "José"]))
      .toBe("@Element1 turns to @Element2. @Element1 smiles; Josély waits.");
  });
});

describe("a clip made from character sheets", () => {
  const kling4 = videoModel("kling-4")!;
  const shots = [{ prompt: "Wide: @Element1 enters the café", durationSeconds: 4 }, { prompt: "Close-up: he smiles", durationSeconds: 6 }];

  it("sends Kling 4.0 with sheets to reference-to-video, keeping the picture's shape when there is one", () => {
    expect(videoEndpoint(kling4, {})).toBe("kling/v4/image-to-video");
    expect(videoEndpoint(kling4, { characterUrls: ["sheet"] })).toBe("kling/v4/reference-to-video");
    expect(videoEndpoint(videoModel("kling-3-pro")!, { characterUrls: ["sheet"] })).toBe("fal-ai/kling-video/v3/pro/image-to-video");
    expect(kling4.input({ imageUrl: "u", prompt: "@Element1 waves", durationSeconds: 5, resolution: "1080p", audio: true, characterUrls: ["sheet"] })).toEqual({
      start_image_url: "u", aspect_ratio: "auto", prompt: "@Element1 waves", duration: 5, resolution: "1080p",
      elements: [{ frontal_image_url: "sheet", reference_image_urls: ["sheet"] }],
    });
  });

  it("starts with no picture in the chosen shape", () => {
    const input = kling4.input({ aspectRatio: "9:16", prompt: "", durationSeconds: 10, resolution: "720p", audio: true, shots, characterUrls: ["a", "b"] });
    expect(input).toEqual({
      aspect_ratio: "9:16", multi_prompt: [{ prompt: shots[0].prompt, duration: 4 }, { prompt: shots[1].prompt, duration: 6 }], duration: 10, resolution: "720p",
      elements: [{ frontal_image_url: "a", reference_image_urls: ["a"] }, { frontal_image_url: "b", reference_image_urls: ["b"] }],
    });
    expect(input).not.toHaveProperty("start_image_url");
  });

  it("needs a sheet, a model that can start from one, and a shape", () => {
    const request = { prompt: "@Element1 waves", durationSeconds: 5, resolution: "1080p" as const, aspectRatio: "16:9" as const, characterUrls: ["s"] };
    expect(videoRequestProblem(kling4, request)).toBeNull();
    expect(videoRequestProblem(kling4, { ...request, characterUrls: [] })).toMatch(/Choose a picture to animate, or a character sheet/);
    expect(videoRequestProblem(videoModel("kling-3-pro"), request)).toMatch(/needs a picture to start from/);
    expect(videoRequestProblem(kling4, { ...request, aspectRatio: undefined })).toMatch(/shape/);
    // A picture, even before its link is made, needs no shape.
    expect(videoRequestProblem(kling4, { ...request, imageUrl: "", aspectRatio: undefined })).toBeNull();
  });

  it("brings in a character no shot names, so the clip is not made without them", () => {
    expect(introduceCharacters(["He walks in", "@Element2 waves"], 2)).toEqual(["Featuring @Element1. He walks in", "@Element2 waves"]);
    expect(introduceCharacters(["@Element1 walks in"], 1)).toEqual(["@Element1 walks in"]);
    expect(introduceCharacters(["@Element10 walks in"], 1)).toEqual(["Featuring @Element1. @Element10 walks in"]);
    expect(introduceCharacters(["Rain on glass"], 0)).toEqual(["Rain on glass"]);
  });

  it("has the writer set the scene when there is no picture", () => {
    const prompt = directionPrompt({ ...base, approach: "storyboard", mode: "multishot", durationSeconds: 10, frames: [], characters: [{ name: "John", notes: "Quiet, confident", hasSheet: true }] });
    expect(prompt).toContain("has no starting picture");
    expect(prompt).toContain("image 1: the reference sheet for John");
    expect(prompt).not.toContain("starts from image 1");
    expect(DIRECTION_SYSTEM).toContain("When there is no starting picture");
  });
});

describe("providers look at pictures with the prompt", () => {
  const signal = new AbortController().signal;
  const image = "data:image/jpeg;base64,AAAA";
  const sent = (fetcher: ReturnType<typeof vi.fn>) => JSON.parse(String((fetcher.mock.calls[0] as unknown[])[1] && ((fetcher.mock.calls[0] as unknown[])[1] as RequestInit).body));

  it("Claude gets image blocks before the text", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ content: [{ type: "text", text: "{}" }] }), { status: 200 }));
    await createAnthropicProvider({ id: "anthropic", enabled: true, textModel: "claude-test", capabilities: ["text", "vision"] }, "key", fetcher as typeof fetch).generateText({ system: "s", prompt: "p", images: [image], signal });
    expect(sent(fetcher).messages[0].content).toEqual([{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: "AAAA" } }, { type: "text", text: "p" }]);
  });

  it("OpenAI gets input images, and Gemini inline data", async () => {
    const openai = vi.fn(async () => new Response(JSON.stringify({ output_text: "{}" }), { status: 200 }));
    await createOpenAIProvider({ id: "openai", enabled: true, textModel: "t", capabilities: ["text", "vision"] }, "key", openai as typeof fetch).generateText({ system: "s", prompt: "p", images: [image], signal });
    expect(sent(openai).input[0].content[1]).toEqual({ type: "input_image", image_url: image });
    const google = vi.fn(async () => new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: "{}" }] } }] }), { status: 200 }));
    await createGoogleProvider({ id: "google", enabled: true, textModel: "g", capabilities: ["text", "vision"] }, "key", google as typeof fetch).generateText({ system: "s", prompt: "p", images: [image], signal });
    expect(sent(google).contents[0].parts[1]).toEqual({ inlineData: { mimeType: "image/jpeg", data: "AAAA" } });
  });

  it("a text request without pictures is sent as before", async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ content: [{ type: "text", text: "ok" }] }), { status: 200 }));
    await createAnthropicProvider({ id: "anthropic", enabled: true, textModel: "claude-test", capabilities: ["text"] }, "key", fetcher as typeof fetch).generateText({ system: "s", prompt: "p", signal });
    expect(sent(fetcher).messages[0].content).toBe("p");
  });
});

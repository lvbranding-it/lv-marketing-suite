import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { MAX_VIDEO_SECONDS, VIDEO_MODELS, estimateVideoCost, hasAudio, shotPrompt, videoCatalog, videoModel, videoRequestProblem } from "../../../supabase/functions/_shared/creative-canvas/video-models.ts";
import { videoEstimate } from "./video";
import { createEmptyScene, restoreScene } from "./scene";
import { flowToScene, sceneToFlow } from "./react-flow-adapter";

const kling4 = videoModel("kling-4")!;
const seedance = videoModel("seedance-2.5")!;
const kling3 = videoModel("kling-3-pro")!;
const request = { imageUrl: "https://example.test/still.png", prompt: "She turns to camera and smiles", durationSeconds: 5, resolution: "1080p" as const, audio: true };

describe("video model catalog", () => {
  it("prices a clip per second, rounded up to the cent", () => {
    expect(estimateVideoCost(kling4, 5, "1080p", true)).toBe(1.18); // 0.235 × 5 = 1.175
    expect(estimateVideoCost(kling4, 10, "720p", false)).toBe(1.57);
    expect(estimateVideoCost(seedance, 5, "1080p", false)).toBe(5.82);
    expect(estimateVideoCost(kling3, 5, "1080p", true)).toBe(0.84);
    expect(estimateVideoCost(kling3, 5, "1080p", false)).toBe(0.56);
  });

  it("knows which models always make sound", () => {
    expect(hasAudio(kling4, false)).toBe(true);
    expect(hasAudio(seedance, false)).toBe(false);
    expect(hasAudio(kling3, true)).toBe(true);
  });

  it("sends each model the fields its fal endpoint expects", () => {
    expect(kling4.input(request)).toEqual({ start_image_url: request.imageUrl, prompt: request.prompt, duration: 5, resolution: "1080p" });
    expect(seedance.input({ ...request, audio: false })).toEqual({ image_url: request.imageUrl, prompt: request.prompt, duration: "5", resolution: "1080p", generate_audio: false });
    expect(kling3.input(request)).toEqual({ start_image_url: request.imageUrl, prompt: request.prompt, duration: "5", generate_audio: true });
  });

  it("refuses lengths and resolutions a model does not offer", () => {
    expect(videoRequestProblem(kling4, request)).toBeNull();
    expect(videoRequestProblem(kling4, { ...request, durationSeconds: 7 })).toMatch(/5, 8, 10, 15 seconds/);
    expect(videoRequestProblem(kling3, { ...request, resolution: "720p" })).toMatch(/1080p/);
    expect(videoRequestProblem(kling4, { ...request, prompt: "  " })).toMatch(/Describe/);
    expect(videoRequestProblem(undefined, request)).toMatch(/Choose/);
    for (const model of VIDEO_MODELS) expect(Math.max(...model.durations)).toBeLessThanOrEqual(MAX_VIDEO_SECONDS);
  });

  it("quotes a spoken line so the model says those exact words", () => {
    expect(shotPrompt("  Close-up, she leans in ")).toBe("Close-up, she leans in");
    expect(shotPrompt("Close-up", "Try the new \"Velvet\" roast", "Ana")).toBe("Close-up\n\nAna says: \"Try the new 'Velvet' roast\"");
    expect(shotPrompt("Close-up", "Hola", "")).toBe("Close-up\n\nThe person on camera says: \"Hola\"");
  });

  it("gives the browser plain data, prices included", () => {
    const catalog = videoCatalog();
    // How many pictures one clip can pass through reaches the dialog too.
    expect(catalog.map((model) => [model.id, model.keyframes])).toEqual([["kling-4", 10], ["seedance-2.5", 1], ["kling-3-pro", 2]]);
    expect(JSON.parse(JSON.stringify(catalog))).toEqual(catalog);
    expect(catalog.find((model) => model.id === "kling-4")?.prices["720p"]).toEqual({ withAudio: 0.157, withoutAudio: 0.157 });
  });
});

describe("the price on the Animate button", () => {
  it("is the price the server records, for every model, length, resolution and sound choice", () => {
    for (const option of videoCatalog()) {
      const model = videoModel(option.id)!;
      for (const seconds of option.durations) for (const resolution of option.resolutions) for (const audio of [true, false]) {
        expect(videoEstimate(option, seconds, resolution, audio)).toBe(estimateVideoCost(model, seconds, resolution, audio));
      }
    }
  });
});

describe("a clip card", () => {
  it("keeps the job it is waiting on through a save and reload", () => {
    const scene = createEmptyScene();
    scene.nodes.push({ id: "clip", type: "video", position: { x: 0, y: 0 }, size: { width: 360, height: 420 }, title: "Clip", body: "", accent: "#CB2039", includeInContext: true, status: "processing", metadata: { generationId: "gen-1" } });
    const restored = restoreScene(JSON.parse(JSON.stringify(scene)));
    expect(restored).not.toBeNull();
    const { nodes } = sceneToFlow(restored!);
    expect(nodes[0].data.generationId).toBe("gen-1");
    expect(flowToScene(nodes, [], { x: 0, y: 0, zoom: 1 }).nodes[0].metadata).toEqual({ generationId: "gen-1" });
  });
});

describe("video storage migration", () => {
  const sql = readFileSync(new URL("../../../supabase/migrations/20261125120000_creative_canvas_video.sql", import.meta.url), "utf8");

  it("adds fal and video without loosening the picture rules", () => {
    expect(sql).toContain("provider in ('openai', 'google', 'anthropic', 'fal')");
    expect(sql).toContain("(mime_type = 'video/mp4' and lower(storage_path) ~ '\\.mp4$')");
    expect(sql).toContain("case when mime_type = 'video/mp4' then 314572800 else 26214400 end");
    expect(sql).toMatch(/update storage\.buckets[\s\S]*where id = 'creative-canvas-assets'/);
    expect(sql).not.toMatch(/public\s*=\s*true/);
  });
});

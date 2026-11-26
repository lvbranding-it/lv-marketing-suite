import { describe, expect, it } from "vitest";
import { animateContext, evenShots, mergedShotLength, orderFrames, type AnimateCard } from "./video-approaches";

const card = (id: string, nodeType: AnimateCard["nodeType"], x: number, y = 0, extra: Partial<AnimateCard> = {}): AnimateCard => ({
  id, nodeType, title: id, body: "", x, y, assetId: `asset-${id}`, imageUrl: `https://signed/${id}`, ...extra,
});

describe("frames for the Animate dialog", () => {
  it("plays frames along their Then arrows, and otherwise in rows left to right", () => {
    const frames = [card("c", "image", 800), card("a", "image", 0), card("b", "image", 400), card("d", "image", 0, 900)];
    expect(orderFrames(frames, null).map((frame) => frame.id)).toEqual(["a", "b", "c", "d"]);
    expect(orderFrames(frames, ["d", "c", "b", "a"]).map((frame) => frame.id)).toEqual(["d", "c", "b", "a"]);
    expect(orderFrames(frames, ["a", "b"]).map((frame) => frame.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("animates the pictures, holds characters to their sheets, and reads the connected cards", () => {
    const selected = [
      card("frame-2", "image", 400), card("frame-1", "reference", 0),
      card("kaia", "character", -400, 0, { title: "Kaia Vire", body: "Quiet, direct, slightly raspy" }),
      card("note", "text", 0, 600, { body: "Rain-soaked neon city", assetId: undefined, imageUrl: undefined }),
    ];
    const connected = [
      card("script", "ugc_script", 0, -600, { title: "Script", body: "HOOK: She never looks back", assetId: undefined, imageUrl: undefined }),
      card("creator", "creator_profile", 0, -900, { title: "Ana", body: "Market: Houston", assetId: undefined, imageUrl: undefined }),
      card("old-clip", "video", 0, 1200, { body: "earlier clip" }),
      card("kaia", "character", -400, 0, { title: "Kaia Vire" }),
    ];
    const context = animateContext(selected, connected, () => null);
    expect(context.frames.map((frame) => frame.id)).toEqual(["frame-1", "frame-2"]);
    expect(context.characters).toEqual([
      { id: "kaia", name: "Kaia Vire", notes: "Quiet, direct, slightly raspy", assetId: "asset-kaia", imageUrl: "https://signed/kaia" },
      { id: "creator", name: "Ana", notes: "Market: Houston" },
    ]);
    expect(context.notes.map((note) => note.title)).toEqual(["note", "Script"]);
  });

  it("does not treat a character sheet without a picture link as a sheet", () => {
    const context = animateContext([card("f", "image", 0), card("k", "character", 0, 0, { imageUrl: undefined })], [], () => null);
    expect(context.characters).toEqual([]);
  });
});

describe("multi-shot lengths", () => {
  it("splits a clip into whole seconds that add up", () => {
    expect(evenShots(3, 10)).toEqual([4, 3, 3]);
    expect(evenShots(2, 5)).toEqual([3, 2]);
  });

  it("counts a shot's line the way the server merges it", () => {
    expect(mergedShotLength({ prompt: "Push in.", dialogue: "", speaker: "Ana" })).toBe(8);
    expect(mergedShotLength({ prompt: "Push in.", dialogue: "Hola", speaker: "Ana" })).toBe(8 + 4 + 3 + 32);
  });
});

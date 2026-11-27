import { describe, expect, it } from "vitest";
import { FRAME_PLAN_SYSTEM, MAX_BRIEF_CHARS, PICTURE_ROLES, framePlanPrompt, parseFramePlan, pictureRole, readFramePlanRequest, type FramePlanInput } from "../../../supabase/functions/_shared/creative-canvas/frame-plan.ts";

const base: FramePlanInput = {
  direction: "Quiet luxury, warm stone and steam, a Sunday ritual",
  avoid: "Neon, clutter",
  count: 3,
  aspect: "portrait",
  pictures: [
    { title: "IMG_8613-Brown Sugar.JPG", role: "subject", notes: "" },
    { title: "Bathroom", role: "place", notes: "Morning light from the left" },
  ],
  brand: { brandName: "Cocoage", visualPrinciples: "Warm, tactile" },
  notes: [{ type: "creative_direction", title: "Direction", text: "Brown sugar and cocoa, never clinical" }],
};

const reply = (frames: unknown[]) => JSON.stringify({ summary: "A spa ritual around the tube.", frames });

describe("the frame planner's brief", () => {
  it("carries the direction, the count, the brand, the notes and each picture's role", () => {
    const prompt = framePlanPrompt(base);
    expect(prompt).toContain("DIRECTION: Quiet luxury, warm stone and steam");
    expect(prompt).toContain("KEEP OUT: Neon, clutter");
    expect(prompt).toContain("Plan exactly 3 frames for this mood board, each portrait (4:5)");
    expect(prompt).toContain("brandName: Cocoage");
    expect(prompt).toContain("[creative direction] Direction: Brown sugar and cocoa");
    expect(prompt).toContain('image 1 "IMG_8613-Brown Sugar.JPG": product or subject');
    expect(prompt).toContain('image 2 "Bathroom": place (notes: Morning light from the left)');
    expect(prompt).toContain(`at most ${MAX_BRIEF_CHARS} characters`);
  });

  it("says plainly when there are no pictures to hand out", () => {
    const prompt = framePlanPrompt({ ...base, pictures: [] });
    expect(prompt).toContain('IMAGES: none');
    expect(prompt).not.toContain("image numbers from 1");
  });

  it("asks for distinct frames, the product exact, and no logos", () => {
    expect(FRAME_PLAN_SYSTEM).toContain("Never give two frames the same composition");
    expect(FRAME_PLAN_SYSTEM).toContain("appears exactly as pictured");
    expect(FRAME_PLAN_SYSTEM).toContain("never its logo");
    // A style picture lends its look; it is the one a model copies if not told.
    expect(PICTURE_ROLES.find((role) => role.value === "style")?.rule).toContain("never its subject or objects");
  });
});

describe("reading the plan", () => {
  it("keeps the frames asked for and only real picture numbers", () => {
    const plan = parseFramePlan(`\`\`\`json\n${reply([
      { title: "Hero", brief: "The tube on wet travertine", pictures: [1, 2, 2, 7, "x"] },
      { title: "", brief: "Brown sugar melting into cream", pictures: [] },
      { title: "The room", brief: "The bathroom at dawn", pictures: [2] },
      { title: "Extra", brief: "One too many", pictures: [1] },
    ])}\n\`\`\``, base);
    expect(plan.summary).toBe("A spa ritual around the tube.");
    expect(plan.frames).toHaveLength(3);
    expect(plan.frames[0].pictures).toEqual([1, 2]);
    expect(plan.frames[1].title).toBe("Frame 2");
    expect(plan.frames[2].pictures).toEqual([2]);
  });

  it("keeps each brief inside what a frame's instruction has room for", () => {
    const plan = parseFramePlan(reply(Array.from({ length: 3 }, () => ({ title: "Long", brief: "word ".repeat(300), pictures: [] }))), base);
    expect(plan.frames.every((frame) => frame.brief.length <= MAX_BRIEF_CHARS)).toBe(true);
  });

  it("refuses a short plan, an empty frame or no JSON at all", () => {
    expect(() => parseFramePlan(reply([{ title: "Only", brief: "One", pictures: [] }]), base)).toThrow(/returned 1 frame for 3/);
    expect(() => parseFramePlan(reply([{ brief: "a" }, { brief: " " }, { brief: "c" }]), base)).toThrow(/left a frame empty/);
    expect(() => parseFramePlan("I could not see the pictures.", base)).toThrow(/did not return a plan/);
  });
});

describe("what the planner accepts", () => {
  const image = "data:image/jpeg;base64,AAAA";
  const body = { direction: "Spa ritual", avoid: "", count: 6, aspect: "square", pictures: [{ title: "Tube", role: "subject", notes: "" }], images: [image], notes: [] };

  it("takes a direction, a count, pictures with roles and their images", () => {
    const request = readFramePlanRequest(body);
    expect(typeof request).toBe("object");
    if (typeof request === "string") return;
    expect(request.input).toMatchObject({ count: 6, aspect: "square", pictures: [{ title: "Tube", role: "subject" }] });
    expect(request.images).toEqual([image]);
  });

  it("refuses what it cannot plan", () => {
    expect(readFramePlanRequest({ ...body, direction: "  " })).toBe("Describe the direction first");
    expect(readFramePlanRequest({ ...body, count: 12 })).toBe("Plan 1 to 9 frames");
    expect(readFramePlanRequest({ ...body, images: [] })).toBe("The pictures could not be read");
    expect(readFramePlanRequest({ ...body, images: ["https://example.test/tube.png"] })).toBe("The pictures could not be read");
    expect(readFramePlanRequest({ ...body, pictures: Array(5).fill(body.pictures[0]), images: Array(5).fill(image) })).toBe("Use up to 4 pictures");
  });

  it("reads an unknown role as the subject", () => {
    expect(pictureRole("hero")).toBe("subject");
    expect(pictureRole("style")).toBe("style");
  });
});

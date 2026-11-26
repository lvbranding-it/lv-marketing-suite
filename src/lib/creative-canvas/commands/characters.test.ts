import { describe, expect, it } from "vitest";
import { buildCreativeContext } from "../../../../supabase/functions/_shared/creative-canvas/context.ts";
import type { CreativeRequest } from "../../../../supabase/functions/_shared/creative-canvas/types.ts";
import { buildCommandRequest, checkCommand, consentRequirement, defaultValues, findCommand, type CommandSelectionItem } from "./registry";
import { CHARACTER_SHEET_TRIGGER, characterNotes } from "./characters";

const sheet = findCommand(CHARACTER_SHEET_TRIGGER)!;
const values = {
  ...defaultValues(sheet),
  name: "Kaia Vire",
  description: "Late twenties, lean athletic build, black undercut hair falling over one eye, faint glowing cybernetic lines on the left temple.",
  wardrobe: "Techwear jacket with blue fibre-optic lines, reinforced cargo pants, combat boots, a glowing data core",
  voice: "Quiet, direct, slightly raspy",
};
const context = { selectionTitles: [], selectionText: [], brandName: "Café Luna" };
const photo: CommandSelectionItem = { id: "p", nodeType: "reference", title: "Casting photo", text: "", assetId: "asset-p", includeInContext: true };

describe("character sheet command", () => {
  it("is found by the words people use for it, and makes a landscape picture by default", () => {
    expect(findCommand("turnaround")?.id).toBe(CHARACTER_SHEET_TRIGGER);
    expect(findCommand("character")?.id).toBe(CHARACTER_SHEET_TRIGGER);
    const request = buildCommandRequest(sheet, values, [], context);
    expect(request).toMatchObject({ operation: "generate_image", aspect: "landscape", runs: 1, referenceAssetIds: [] });
  });

  it("asks each approach for the panels that kind of video needs", () => {
    const storyboard = buildCommandRequest(sheet, values, [], context).instruction;
    expect(storyboard).toContain('Character reference sheet for "Kaia Vire"');
    expect(storyboard).toContain("turnaround");
    expect(storyboard).toContain("Techwear jacket");
    const ugc = buildCommandRequest(sheet, { ...values, approach: "ugc" }, [], context).instruction;
    expect(ugc).toContain("selfie-angle");
    expect(ugc).toContain("holding a product toward the camera");
    const commercial = buildCommandRequest(sheet, { ...values, approach: "commercial" }, [], context).instruction;
    expect(commercial).toContain("hero portrait");
    expect(commercial).toContain("Campaign: Café Luna.");
    expect(storyboard).not.toContain("Campaign:");
    for (const text of [storyboard, ugc, commercial]) expect(text.length).toBeLessThan(1_900);
  });

  it("needs consent only when a picture of someone is used", () => {
    expect(consentRequirement(sheet, [])).toBeNull();
    expect(checkCommand(sheet, values, []).ok).toBe(true);
    expect(consentRequirement(sheet, [photo])?.title).toBe("Using someone's likeness");
    expect(checkCommand(sheet, values, [photo]).problems).toContain("Confirm you have permission to use this person's image.");
    expect(checkCommand(sheet, values, [photo], { permissionConfirmed: true })).toMatchObject({ ok: true, referenceAssetIds: ["asset-p"] });
    // A muted picture is not sent, so it asks for nothing.
    expect(consentRequirement(sheet, [{ ...photo, includeInContext: false }])).toBeNull();
  });

  it("lands as a Character card named after the character, carrying the notes the shot writer reads", () => {
    expect(sheet.result?.nodeType).toBe("character");
    expect(sheet.result?.title(values)).toBe("Kaia Vire");
    expect(characterNotes(values)).toContain("Voice and personality: Quiet, direct, slightly raspy.");
  });
});

describe("the sheet at the image model", () => {
  const request = (commandId?: string, instruction = "x".repeat(1_800)): CreativeRequest => ({
    projectId: "00000000-0000-4000-8000-000000000001", canvasId: "00000000-0000-4000-8000-000000000002", orgId: "00000000-0000-4000-8000-000000000003",
    operation: "generate_image", instruction, provider: "auto", idempotencyKey: "stable-test-key", selectedNodes: [], language: "en",
    command: commandId ? { commandId, trigger: commandId, values: {} } : undefined,
  });

  it("swaps the one-picture rule for the sheet rule, and keeps the longer instruction", () => {
    const prompt = buildCreativeContext(request(CHARACTER_SHEET_TRIGGER)).imagePrompt;
    expect(prompt).toContain("character reference sheet laid out as clean, clearly separated panels");
    expect(prompt).not.toContain("do not divide the frame into panels");
    expect(prompt).toContain("x".repeat(1_800));
    expect(prompt.length).toBeLessThanOrEqual(3_200);
  });

  it("leaves every other picture bound to one image", () => {
    const prompt = buildCreativeContext(request("moodboard")).imagePrompt;
    expect(prompt).toContain("do not divide the frame into panels");
    expect(prompt).not.toContain("x".repeat(1_300));
  });
});

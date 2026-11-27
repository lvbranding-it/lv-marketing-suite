import { describe, expect, it } from "vitest";
import { LV_BRAND_IDENTITY_GUARDRAIL, LV_BRAND_MARK, LV_BRAND_VISUAL_IDENTITY_GUARDRAIL, asksForLogo } from "./lv-brand-identity";

describe("LV Branding agency identity", () => {
  it("states the corporate distinction without ambiguity", () => {
    expect(LV_BRAND_IDENTITY_GUARDRAIL).toContain("LV Branding is NOT Louis Vuitton");
    expect(LV_BRAND_IDENTITY_GUARDRAIL).toContain("is not LVMH");
    expect(LV_BRAND_IDENTITY_GUARDRAIL).toContain("not affiliated with");
    expect(LV_BRAND_IDENTITY_GUARDRAIL).toContain('"LV" means LV Branding');
  });

  it("protects the official logo without forcing disclaimers into routine work", () => {
    expect(LV_BRAND_IDENTITY_GUARDRAIL).toContain("official LV Branding logo");
    expect(LV_BRAND_IDENTITY_GUARDRAIL).toContain("Never replace, reinterpret, or autocomplete");
    expect(LV_BRAND_IDENTITY_GUARDRAIL).toContain("Do not repeat an unsolicited legal disclaimer");
  });
});

describe("LV Branding identity for image models", () => {
  it("says what LV means without describing anything to draw", () => {
    expect(LV_BRAND_VISUAL_IDENTITY_GUARDRAIL).toContain('"LV" and "LV Branding" always mean LV Branding');
    expect(LV_BRAND_VISUAL_IDENTITY_GUARDRAIL).toContain("not a fashion or luxury-goods label");
    expect(LV_BRAND_VISUAL_IDENTITY_GUARDRAIL).toContain("LV Branding's own included");
    expect(LV_BRAND_VISUAL_IDENTITY_GUARDRAIL).toContain("reproduce it exactly as given");
    expect(LV_BRAND_VISUAL_IDENTITY_GUARDRAIL).not.toMatch(/badge|#CB2039|Strategy first/);
  });

  it("describes the badge separately, for a request that asks for a logo", () => {
    expect(LV_BRAND_MARK).toContain("red (#CB2039) circular badge with the letters LV in white");
    expect(asksForLogo("Change the sweater to red and apply the LV Branding logo")).toBe(true);
    expect(asksForLogo("Make the logo smaller")).toBe(true);
    expect(asksForLogo("One frame from a mood board.\n\nDo not add text, watermarks, logos or captions unless the instruction asks for them.")).toBe(false);
  });

  /**
   * An image model reads "never draw the monogram" as a mention of the monogram.
   * The rule guards against borrowed branding without naming the brand it is
   * guarding against.
   */
  it("never names the fashion house it keeps out of the picture", () => {
    expect(`${LV_BRAND_VISUAL_IDENTITY_GUARDRAIL} ${LV_BRAND_MARK}`).not.toMatch(/louis|vuitton|lvmh|flower motif/i);
    expect(LV_BRAND_VISUAL_IDENTITY_GUARDRAIL).toContain("do not add any logo, monogram, brand name or luxury-label trade dress");
  });

  it("fits the image prompt budget with room to spare", () => {
    expect(`${LV_BRAND_VISUAL_IDENTITY_GUARDRAIL} ${LV_BRAND_MARK}`.length).toBeLessThan(800);
  });
});

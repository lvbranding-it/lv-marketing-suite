import { describe, expect, it } from "vitest";
import { contentMix, socialDay } from "./socialCategories";

describe("calendar content mix", () => {
  it("uses workspace dates near midnight, not UTC or browser dates", () => {
    expect(socialDay("2026-12-01T03:30:00Z", "America/Chicago")).toBe("2026-11-30");
    expect(socialDay("2026-07-01T04:30:00Z", "America/Chicago")).toBe("2026-06-30");
  });
  it("counts a multi-channel idea once and includes unassigned in the denominator", () => {
    const variant = { scheduled_for_utc: "2026-12-10T15:00:00Z", publication_status: "scheduled" };
    const posts = [
      { id: "a", category: "educational", workflow_status: "scheduled", social_post_variants: [variant, variant] },
      { id: "b", category: null, workflow_status: "scheduled", social_post_variants: [variant] },
      { id: "c", category: "promotional", workflow_status: "canceled", social_post_variants: [variant] },
      { id: "d", category: "community", workflow_status: "draft", social_post_variants: [] },
      { id: "e", category: "community", workflow_status: "published", social_post_variants: [{ ...variant, scheduled_for_utc: "2026-12-01T03:30:00Z" }] },
    ];
    const mix = contentMix(posts, "2026-12", "America/Chicago");
    expect(mix.total).toBe(2);
    expect(Object.fromEntries(mix.counts)).toEqual({ educational: 1, unassigned: 1 });
  });
});

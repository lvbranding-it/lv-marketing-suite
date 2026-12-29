import { describe, expect, it } from "vitest";
import type { SocialPost } from "@/hooks/useSocialPublisher";
import {
  copyEstimate, copyProblem, dayLabel, draftFromPiece, matchPosts, networkState, newPeriod, parentChoices, periodLabel, pieceStatus, planProgress, planTree, timeDrift, timeLabel, withColumns, withInside, writtenNetworks,
  type Plan, type PlanPiece,
} from "./plan";

const zone = "America/Chicago";
const plan = (id: string, fields: Partial<Plan> = {}): Plan => ({
  id, org_id: "org", brand_key: "page:1", level: "batch", parent_id: null, name: id, objective: "", audience: "", message: "", success: "", notes: "",
  networks: ["instagram", "facebook"], starts_on: "2027-01-03", ends_on: "2027-01-11", ...fields,
});
const piece = (id: string, fields: Partial<PlanPiece> = {}): PlanPiece => ({
  id, plan_id: "batch", day: "2027-01-05", at: "19:30:00", written: [], posted_on: [], post_id: null, type: "Prayer", theme: "Peace", category: "inspirational", format: "reel", cover: "", needs_art: false, extras: {},
  on_screen_text: "", instagram_caption: "", facebook_caption: "", linkedin_caption: "", youtube_title: "", youtube_description: "", youtube_tags: "", youtube_playlist: "", tiktok_caption: "", tiktok_cover: "", ...fields,
});
const post = (id: string, scheduled: string | null, workflow_status = "scheduled", account = "fb", publication_status = "scheduled") => ({
  id, workflow_status, social_post_variants: [{ platform: "facebook", social_account_id: account, scheduled_for_utc: scheduled, publication_status }],
}) as unknown as SocialPost;

describe("labels", () => {
  it("reads days and times without anyone's time zone", () => {
    expect([dayLabel("2027-01-03"), timeLabel("07:30:00"), timeLabel("19:05")]).toEqual(["Sun, Jan 3", "7:30 AM", "7:05 PM"]);
    expect([periodLabel("2027-01-03", "2027-01-11"), periodLabel("2026-12-29", "2027-01-02"), periodLabel("2027-01-03", "2027-01-03")])
      .toEqual(["Jan 3 to Jan 11, 2027", "Dec 29, 2026 to Jan 2, 2027", "Jan 3, 2027"]);
  });
});

describe("the tree of plans", () => {
  it("puts batches in themes and themes in goals, by date, and loses none", () => {
    const tree = planTree([
      plan("late", { parent_id: "theme", starts_on: "2027-01-12" }), plan("theme", { level: "theme", parent_id: "goal" }), plan("early", { parent_id: "theme" }),
      plan("goal", { level: "goal", ends_on: "2027-03-31" }), plan("orphan", { parent_id: "gone" }),
    ]);
    expect(tree.map((node) => node.id)).toEqual(["goal", "orphan"]);
    expect(withInside(tree[0])).toEqual(["goal", "theme", "early", "late"]);
  });
});

describe("where a piece stands", () => {
  const both = ["instagram", "facebook"] as const;
  const status = (fields: Partial<PlanPiece>, about?: SocialPost, networks: Plan["networks"] = [...both]) => pieceStatus(piece("a", fields), about, networks).label;

  it("follows its copy, then its post", () => {
    expect([status({}), status({ written: ["instagram"] }), status({ written: ["instagram", "facebook"] })]).toEqual(["Idea", "Copy started", "Copy ready"]);
    expect([status({}, post("p", null, "draft")), status({}, post("p", "2027-01-06T01:00:00Z")), status({}, post("p", null, "failed"))]).toEqual(["Draft post", "Scheduled", "Failed"]);
  });

  it("is posted when every network the team posts to by hand is checked", () => {
    expect(status({ written: ["linkedin"], posted_on: ["linkedin"] }, undefined, ["linkedin"])).toBe("Posted");
    expect(status({ written: ["linkedin", "tiktok"], posted_on: ["linkedin"] }, undefined, ["linkedin", "tiktok"])).toBe("Copy ready");
    expect(status({}, undefined, [])).toBe("Idea");
  });

  it("shows each network on its own", () => {
    const item = piece("a", { written: ["instagram", "youtube"], posted_on: ["youtube"] });
    const published = post("p", "2027-01-06T01:00:00Z", "partially_published", "fb", "published");
    expect((["facebook", "instagram", "youtube", "tiktok"] as const).map((network) => networkState(item, published, network))).toEqual(["done", "written", "done", "empty"]);
    expect(networkState(item, post("p", null, "canceled"), "facebook")).toBe("empty");
  });

  it("counts a published piece as scheduled and ready too", () => {
    const posts = new Map([["p1", post("p1", null, "published")], ["p2", post("p2", null)]]);
    const pieces = [piece("a", { post_id: "p1" }), piece("b", { post_id: "p2" }), piece("c", { written: ["instagram", "facebook"] }), piece("d")];
    expect(planProgress(pieces, posts, () => [...both])).toEqual({ total: 4, ready: 3, scheduled: 2, published: 1 });
  });

  it("knows its written networks before they are saved", () => {
    expect(writtenNetworks(piece("a", { instagram_caption: "Hi", facebook_caption: " ", youtube_title: "Only a title", linkedin_caption: "Hi" }))).toEqual(["instagram", "linkedin"]);
  });
});

describe("the plan and its posts", () => {
  it("notices a post that goes out at another time", () => {
    const at7 = post("p", "2027-01-06T01:00:00Z");
    expect(timeDrift(piece("a"), at7, zone)).toBe("2027-01-05T19:00");
    expect(timeDrift(piece("a", { at: "19:00:00" }), at7, zone)).toBeNull();
    expect(timeDrift(piece("a", { at: null }), at7, zone)).toBeNull();
    expect(timeDrift(piece("a", { at: null, day: "2027-01-04" }), at7, zone)).toBe("2027-01-05T19:00");
    // Once it is out, there is nothing to correct.
    expect(timeDrift(piece("a"), post("p", "2027-01-06T01:00:00Z", "published"), zone)).toBeNull();
  });

  it("matches posts that were there first, only when the day leaves no doubt", () => {
    const match = (pieces: PlanPiece[], posts: SocialPost[], taken: string[] = []) => matchPosts(pieces, posts, ["fb"], new Set(taken), zone).map((pair) => [pair.piece.id, pair.post.id]);
    // 03:00 UTC on the 6th is still the 5th in Houston.
    const evening = post("evening", "2027-01-06T03:00:00Z");
    expect(match([piece("a")], [evening, post("other brand", "2027-01-05T15:00:00Z", "scheduled", "else"), post("canceled", "2027-01-05T15:00:00Z", "canceled")])).toEqual([["a", "evening"]]);
    expect(match([piece("a")], [evening, post("morning", "2027-01-05T15:00:00Z")])).toEqual([]);
    expect(match([piece("a"), piece("b")], [evening])).toEqual([]);
    expect(match([piece("a")], [evening], ["evening"])).toEqual([]);
    expect(match([piece("a", { post_id: "x" })], [evening])).toEqual([]);
  });

  it("opens the composer with everything but the media", () => {
    const accounts = [{ id: "fb", platform: "facebook" as const }, { id: "ig", platform: "instagram" as const }];
    const full = piece("a", { instagram_caption: "IG", facebook_caption: "FB", on_screen_text: "Be still", cover: "St. Gabriel" });
    const now = Date.parse("2026-12-29T18:00:00Z");
    expect(draftFromPiece(full, plan("batch"), accounts, zone, now)).toEqual({ schedule: true, draft: {
      title: "Peace", category: "inspirational", facebookCaption: "FB", instagramCaption: "IG", facebookFormat: "video", instagramFormat: "reel", accountIds: ["fb", "ig"],
      notes: "On-screen text:\nBe still\n\nCover: St. Gabriel", scheduledLocal: "2027-01-05T19:30",
    } });
    // A time that has passed is left for the person to choose, and so is one the plan does not say.
    const late = draftFromPiece(full, plan("batch", { networks: ["instagram", "linkedin"] }), accounts, zone, Date.parse("2027-01-06T18:00:00Z"));
    expect([late.schedule, late.draft.scheduledLocal, late.draft.accountIds]).toEqual([false, undefined, ["ig"]]);
    expect(draftFromPiece(piece("b", { at: null }), plan("batch"), accounts, zone, now).schedule).toBe(false);
  });
});

describe("copy", () => {
  it("warns about what a network would refuse", () => {
    expect(copyProblem("youtube_title", "a".repeat(100))).toBeNull();
    expect(copyProblem("youtube_title", "a".repeat(103))).toBe("3 characters over the limit of 100.");
    expect(copyProblem("instagram_caption", "#a ".repeat(31))).toBe("Instagram takes at most 30 hashtags.");
  });

  it("estimates what BOSS costs", () => {
    expect(copyEstimate(9, ["instagram", "facebook"])).toBeLessThan(copyEstimate(9, ["instagram", "facebook", "youtube", "linkedin"]));
    expect(copyEstimate(9, ["instagram", "facebook", "youtube", "tiktok", "linkedin"])).toBe(40);
  });
});

describe("starting a plan", () => {
  const goal = plan("goal", { level: "goal", starts_on: "2027-01-01", ends_on: "2027-03-31" });
  it("follows the last one of its kind, inside the plan above", () => {
    expect(newPeriod("batch", [plan("a")], null, "2026-12-29")).toEqual({ starts_on: "2027-01-12", ends_on: "2027-01-18" });
    expect(newPeriod("goal", [], null, "2026-12-29")).toEqual({ starts_on: "2027-01-01", ends_on: "2027-03-31" });
    expect(newPeriod("theme", [], null, "2027-02-04")).toEqual({ starts_on: "2027-02-01", ends_on: "2027-02-28" });
    expect(newPeriod("theme", [goal], goal, "2026-12-29")).toEqual({ starts_on: "2027-01-01", ends_on: "2027-01-31" });
    expect(newPeriod("batch", [goal, plan("b", { parent_id: "goal", starts_on: "2027-03-20", ends_on: "2027-03-28" })], goal, "2026-12-29")).toEqual({ starts_on: "2027-03-29", ends_on: "2027-03-31" });
  });
  it("goes only inside a level above", () => {
    const all = [goal, plan("theme", { level: "theme" }), plan("batch")];
    expect((["goal", "theme", "batch"] as const).map((level) => parentChoices(level, all).map((item) => item.id))).toEqual([[], ["goal"], ["goal", "theme"]]);
  });
  it("adds columns without losing what was written in the ones there", () => {
    const have = [{ id: "c_anchor", label: "Liturgical anchor", hint: "" }];
    expect(withColumns(have, [{ label: "liturgical Anchor", hint: "x" }, { label: "Liturgical / Weekly Anchor", hint: "" }, { label: " ", hint: "" }, { label: "\u00d1and\u00fa?", hint: "" }, { label: "Nandu", hint: "" }]))
      .toEqual([...have, { id: "c_liturgical_weekly_anchor", label: "Liturgical / Weekly Anchor", hint: "" }, { id: "c_nandu", label: "\u00d1and\u00fa?", hint: "" }, { id: "c_nandu_2", label: "Nandu", hint: "" }]);
  });
});

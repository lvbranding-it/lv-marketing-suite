import { describe, expect, it } from "vitest";
import { hashPassword, isPass, isPassword, passFor } from "./client-password";
import {
  captionTitle, clientChanges, clientContent, clientMonths, clientPosts, clientView, localTime, readClientRequest,
  type ClientRows, type PieceRow, type PlanRow, type PostRow, type VariantRow,
} from "./social-client";

const variant = (id: string, more: Partial<VariantRow> = {}): VariantRow => ({
  id, social_account_id: "ig", platform: "instagram", format: "reel", caption: "Pause and breathe.\n\n#Peace", scheduled_for_utc: "2027-01-05T13:30:00Z", published_at: null,
  publication_status: "scheduled", provider_permalink: null, social_post_assets: [{ public_url: "https://cdn.test/a.mp4", media_type: "video", position: 0, thumbnail_url: "https://cdn.test/a.jpg" }], ...more,
});
const post = (id: string, workflow_status = "scheduled", variants = [variant(`${id}-v`)]): PostRow => ({ id, workflow_status, social_post_variants: variants });
const piece = (id: string, more: Partial<PieceRow> = {}): PieceRow => ({
  id, day: "2027-01-05", at: "07:30:00", theme: "Morning prayer", format: "reel", posted_on: [], post_id: null,
  youtube_title: "", youtube_description: "", youtube_tags: "", tiktok_caption: "", linkedin_caption: "", ...more,
});
const plan = (id: string, level: PlanRow["level"], starts_on: string, ends_on: string, name: string, objective = ""): PlanRow => ({ id, level, starts_on, ends_on, name, objective });
const rows = (more: Partial<ClientRows> = {}): ClientRows => ({ posts: [], pieces: [], plans: [], accountIds: ["ig", "fb"], timezone: "America/Chicago", ...more });

describe("what a client may see", () => {
  it("leaves out everything that is not approved or out", () => {
    const hidden = ["draft", "in_review", "changes_requested", "failed", "canceled", "connection_required"];
    const shown = ["approved", "scheduled", "publishing", "published", "partially_published"];
    const list = clientPosts(rows({ posts: [...hidden, ...shown].map((status) => post(status, status)) }));
    expect(list.map((item) => item.id).sort()).toEqual([...shown].sort());
  });
  it("leaves out networks that failed or were canceled, and other brands' accounts", () => {
    const versions = [variant("a", { publication_status: "published", provider_permalink: "https://instagram.com/p/1" }), variant("b", { platform: "facebook", social_account_id: "fb", publication_status: "failed", provider_permalink: "https://x.test" }), variant("c", { social_account_id: "other", publication_status: "published" })];
    const [item] = clientPosts(rows({ posts: [post("one", "partially_published", versions)] }));
    expect(item.networks).toEqual([{ network: "instagram", state: "published", link: "https://instagram.com/p/1" }]);
    expect(clientPosts(rows({ posts: [post("one", "scheduled", [versions[2]])] }))).toEqual([]);
  });
  it("shows a piece without a post only on the networks marked as posted by hand", () => {
    const written = { youtube_title: "A prayer", tiktok_caption: "Short words", linkedin_caption: "Not posted" };
    const list = clientPosts(rows({ pieces: [piece("draft", written), piece("out", { ...written, posted_on: ["youtube", "tiktok"] })] }));
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: "out", state: "published", networks: [{ network: "youtube" }, { network: "tiktok" }] });
    expect(JSON.stringify(list)).not.toContain("Not posted");
  });
  it("does not show a piece twice, nor one whose post is still in review", () => {
    const linked = piece("p", { post_id: "one", posted_on: ["youtube"], youtube_title: "A prayer" });
    const list = clientPosts(rows({ posts: [post("one")], pieces: [linked] }));
    expect(list).toHaveLength(1);
    expect(list[0].networks.map((item) => item.network)).toEqual(["instagram", "youtube"]);
    expect(list[0]).toMatchObject({ title: "Morning prayer", state: "scheduled" });
  });
  it("never carries fields beyond the ones it names", () => {
    const secret = { ...post("one"), title: "INTERNAL", internal_notes: "SECRET", created_by_user_id: "WHO" } as PostRow;
    const text = JSON.stringify(clientPosts(rows({ posts: [secret], pieces: [{ ...piece("p", { post_id: "one" }), extras: "NOTES", on_screen_text: "SCREEN" } as PieceRow] })));
    for (const word of ["INTERNAL", "SECRET", "WHO", "NOTES", "SCREEN", "youtube_title"]) expect(text).not.toContain(word);
  });
});

describe("when it says a post goes out", () => {
  it("uses the workspace's clock, also across midnight and in summer", () => {
    expect(localTime("2027-01-06T01:30:00Z", "America/Chicago")).toEqual({ day: "2027-01-05", at: "19:30" });
    expect(localTime("2027-07-01T05:00:00Z", "America/Chicago")).toEqual({ day: "2027-07-01", at: "00:00" });
  });
  it("follows the real post once it has a time, and the plan before that", () => {
    const moved = piece("p", { post_id: "one", day: "2027-01-09" });
    expect(clientPosts(rows({ posts: [post("one")], pieces: [moved] }))[0]).toMatchObject({ day: "2027-01-05", at: "07:30" });
    const approved = post("one", "approved", [variant("v", { publication_status: "draft", scheduled_for_utc: null })]);
    expect(clientPosts(rows({ posts: [approved], pieces: [moved] }))[0]).toMatchObject({ day: "2027-01-09", at: "07:30", state: "approved" });
    expect(clientPosts(rows({ posts: [approved] }))).toEqual([]);
  });
  it("names a post without a topic by its caption", () => {
    expect(clientPosts(rows({ posts: [post("one")] }))[0].title).toBe("Pause and breathe.");
    expect(captionTitle(`\n  ${"word ".repeat(40)}`)).toMatch(/^(word ){14,15}word\u2026$/);
  });
});

const plans = [
  plan("g", "goal", "2027-01-01", "2027-03-31", "Make prayer a habit", "Help people pray."), plan("t", "theme", "2027-01-01", "2027-01-31", "Begin again", "Start slowly."), plan("t2", "theme", "2027-02-01", "2027-02-28", "February 2027"),
  plan("w1", "batch", "2027-01-04", "2027-01-10", "Light for the week"), plan("w2", "batch", "2027-01-11", "2027-01-17", "A week with drafts only"), plan("w3", "batch", "2027-01-18", "2027-01-24", "Jan 18 to Jan 24, 2027"),
];
describe("the version the team sends", () => {
  const now = rows({ posts: [post("one")], plans });
  const sent = clientContent(now, ["2027-01", "2027-02"]);
  it("keeps the goal, the themes with a name, and the weeks that have something to show", () => {
    expect(sent.goals).toEqual([{ name: "Make prayer a habit", objective: "Help people pray.", starts_on: "2027-01-01", ends_on: "2027-03-31" }]);
    expect(sent.months).toEqual([
      { month: "2027-01", theme: { name: "Begin again", objective: "Start slowly." }, weeks: [{ name: "Light for the week", starts_on: "2027-01-04", ends_on: "2027-01-10" }] },
      { month: "2027-02", theme: null, weeks: [] },
    ]);
  });
  it("shows the copy as it was sent, and the dates as they are", () => {
    const later = rows({ plans, posts: [post("one", "scheduled", [variant("v", { caption: "Rewritten", scheduled_for_utc: "2027-01-07T13:30:00Z" })]), post("two")] });
    const view = clientView(sent, later);
    expect(view.posts.map((item) => [item.id, item.day, item.texts?.[0].text ?? null])).toEqual([["two", "2027-01-05", null], ["one", "2027-01-07", "Pause and breathe.\n\n#Peace"]]);
  });
  it("drops a post that was taken back, with its week", () => {
    const view = clientView(sent, rows({ plans, posts: [post("one", "canceled")] }));
    expect(view.posts).toEqual([]);
    expect(view.months[0].weeks).toEqual([]);
  });
  it("shows only the months that were chosen", () => {
    const march = post("march", "scheduled", [variant("v", { scheduled_for_utc: "2027-03-05T13:30:00Z" })]);
    expect(clientView(sent, rows({ plans, posts: [post("one"), march] })).posts.map((item) => item.id)).toEqual(["one"]);
  });
  it("knows what the client does not have yet", () => {
    // The database gives the fields back in its own order.
    const stored = JSON.parse(JSON.stringify(sent), (_, value) => (value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).reverse()) : value));
    expect(clientChanges(stored, now)).toEqual({ waiting: 0, changed: false });
    expect(clientChanges(stored, { ...now, posts: [post("one"), post("two")] })).toEqual({ waiting: 1, changed: true });
    expect(clientChanges(stored, { ...now, plans: plans.map((item) => (item.id === "t" ? { ...item, objective: "New" } : item)) })).toEqual({ waiting: 0, changed: true });
    expect(clientChanges(stored, { ...now, posts: [post("one", "scheduled", [variant("v", { caption: "New" })])] })).toEqual({ waiting: 0, changed: true });
  });
  it("does not call it a change when only the hour moved", () => {
    expect(clientChanges(sent, { ...now, posts: [post("one", "scheduled", [variant("v", { scheduled_for_utc: "2027-01-05T18:00:00Z" })])] })).toEqual({ waiting: 0, changed: false });
  });
  it("offers the months with a plan or with posts", () => {
    expect(clientMonths(rows({ plans, posts: [post("one"), post("two", "draft")] }))).toEqual([{ month: "2027-01", posts: 1 }, { month: "2027-02", posts: 0 }]);
  });
});

describe("reading a request", () => {
  const org_id = "11111111-1111-4111-8111-111111111111";
  const update = { action: "update", org_id, brand_key: "page:15", months: ["2027-02", "2027-01", "2027-01"], language: "es" };
  it("takes a full one and puts its months in order", () => {
    expect(readClientRequest(update)).toEqual({ ...update, months: ["2027-01", "2027-02"], password: undefined });
    expect(readClientRequest({ ...update, password: " peace " })).toMatchObject({ password: "peace" });
    expect(readClientRequest({ ...update, password: null })).toMatchObject({ password: null });
  });
  it.each([[null], [{}], [{ action: "delete" }], [{ ...update, months: [] }], [{ ...update, months: ["2027-13"] }], [{ ...update, language: "fr" }], [{ ...update, brand_key: "page:1,or(x)" }], [{ ...update, password: "abc" }], [{ ...update, org_id: "x" }], [{ action: "open", token: "x" }]])("refuses %j", (raw) => {
    expect(typeof readClientRequest(raw)).toBe("string");
  });
});

describe("the password", () => {
  it("opens with the right one only, and stores none of it", async () => {
    const stored = await hashPassword("Luz y paz");
    expect(stored).not.toContain("Luz");
    expect(await isPassword("Luz y paz", stored)).toBe(true);
    expect(await isPassword("luz y paz", stored)).toBe(false);
    expect(await hashPassword("Luz y paz")).not.toBe(stored);
  });
  it("gives a pass that a new password or another link ends", async () => {
    const stored = await hashPassword("peace");
    const pass = await passFor("link", stored);
    expect(await isPass(pass, "link", stored)).toBe(true);
    expect(await isPass(pass, "other", stored)).toBe(false);
    expect(await isPass(pass, "link", await hashPassword("peace"))).toBe(false);
    expect(await isPass("", "link", stored)).toBe(false);
  });
});

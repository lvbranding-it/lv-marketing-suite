import { describe, expect, it } from "vitest";
import { instagramGrid } from "./instagramGrid";
import type { SocialPost, SocialVariant } from "@/hooks/useSocialPublisher";
import { instagramMedia, instagramProfile, nextCursor, type InstagramMedia } from "../../supabase/functions/_shared/instagram-feed.ts";

const IG = "ig-lv";
const post = (id: string, workflow_status: string, variant: Partial<SocialVariant>): SocialPost => ({
  id, title: `Title ${id}`, internal_notes: null, workflow_status, scheduled_timezone: "America/Chicago", created_at: "", updated_at: "",
  social_post_variants: [{
    id: `v-${id}`, platform: "instagram", format: "image", caption: "", link_url: null, scheduled_for_utc: null, publication_status: "draft",
    provider_post_id: null, provider_permalink: null, social_account_id: IG, social_publish_jobs: [],
    social_post_assets: [{ id: `a-${id}`, public_url: `https://cdn.test/${id}.jpg`, storage_path: null, mime_type: "image/jpeg", media_type: "image", position: 0, thumbnail_url: null }],
    ...variant,
  } as SocialVariant],
});
const scheduled = (id: string, at: string, extra: Partial<SocialVariant> = {}) => post(id, "scheduled", { publication_status: "scheduled", scheduled_for_utc: at, ...extra });
const published = (id: string, at: string, extra: Partial<SocialVariant> = {}) => post(id, "published", { publication_status: "published", published_at: at, provider_post_id: id, ...extra });
const live = (id: string, at: string, extra: Partial<InstagramMedia> = {}): InstagramMedia => ({ id, format: "image", imageUrl: `https://ig.test/${id}.jpg`, videoUrl: null, caption: "", permalink: `https://instagram.com/p/${id}`, at, ...extra });
const asked = Date.parse("2026-12-28T12:00:00Z");
const keys = (grid: ReturnType<typeof instagramGrid>) => grid.tiles.map((tile) => tile.key);

describe("the Creative Board's grid", () => {
  it("puts planned posts above the ones online, each newest first", () => {
    const grid = instagramGrid(
      [scheduled("a", "2026-12-30T15:00:00Z"), scheduled("b", "2027-01-04T15:00:00Z")],
      IG, { media: [live("old", "2026-12-01T10:00:00Z"), live("new", "2026-12-20T10:00:00Z")], fetchedAt: asked }, false,
    );
    expect(keys(grid)).toEqual(["v-b", "v-a", "new", "old"]);
    expect(grid).toMatchObject({ planned: 2, next: "2026-12-30T15:00:00Z" });
  });

  it("shows a post published from here once, and drops one deleted on Instagram", () => {
    const grid = instagramGrid(
      [published("kept", "2026-12-20T10:00:00Z"), published("deleted", "2026-12-21T10:00:00Z"), published("just-now", "2026-12-28T12:01:00Z")],
      IG, { media: [live("kept", "2026-12-20T10:00:05Z")], fetchedAt: asked }, false,
    );
    expect(keys(grid)).toEqual(["v-just-now", "kept"]);
    expect(grid.tiles[1]).toMatchObject({ title: "Title kept", imageUrl: "https://ig.test/kept.jpg" });
  });

  it("uses our picture when Instagram leaves it out", () => {
    const grid = instagramGrid([published("song", "2026-12-20T10:00:00Z")], IG, { media: [live("song", "2026-12-20T10:00:00Z", { imageUrl: null })], fetchedAt: asked }, false);
    expect(grid.tiles[0].imageUrl).toBe("https://cdn.test/song.jpg");
  });

  it("falls back to the posts published here when Instagram cannot be read", () => {
    expect(keys(instagramGrid([published("p", "2026-12-20T10:00:00Z"), scheduled("s", "2026-12-30T10:00:00Z")], IG, null, false))).toEqual(["v-s", "v-p"]);
  });

  it("leaves out other accounts and canceled or failed posts, and adds undated ones only when asked", () => {
    const posts = [
      scheduled("other", "2026-12-30T10:00:00Z", { social_account_id: "ig-ca" }),
      post("canceled", "canceled", { publication_status: "canceled" }),
      post("failed", "failed", { publication_status: "failed", scheduled_for_utc: "2026-12-20T10:00:00Z" }),
      post("draft", "draft", {}),
    ];
    expect(instagramGrid(posts, IG, null, false)).toMatchObject({ tiles: [], undated: 1, planned: 0, next: null });
    expect(keys(instagramGrid(posts, IG, null, true))).toEqual(["v-draft"]);
  });

  it("opens with the first file: its cover for a video, or the video itself without one", () => {
    const video = { id: "x", public_url: "https://cdn.test/reel.mp4", storage_path: null, mime_type: "video/mp4", media_type: "video" as const, position: 0 };
    const tile = (thumbnail_url: string | null) => instagramGrid([scheduled("r", "2026-12-30T10:00:00Z", { format: "reel", social_post_assets: [{ ...video, thumbnail_url }] })], IG, null, false).tiles[0];
    expect(tile("https://cdn.test/cover.jpg")).toMatchObject({ format: "reel", imageUrl: "https://cdn.test/cover.jpg", videoUrl: null });
    expect(tile(null)).toMatchObject({ imageUrl: null, videoUrl: "https://cdn.test/reel.mp4" });
  });
});

describe("what the board gets from Instagram", () => {
  it("never passes on the access token Meta writes into the next-page link", () => {
    const paging = { cursors: { after: "QVFI" }, next: "https://graph.facebook.com/v25.0/1/media?access_token=SECRET&after=QVFI" };
    expect(nextCursor(paging)).toBe("QVFI");
    expect(nextCursor({ cursors: { after: "QVFI" } })).toBeNull();
    const reply = { profile: instagramProfile({ username: "lvbranding", media_count: 12, access_token: "SECRET" }), media: instagramMedia([{ id: "1", timestamp: "2026-12-01T10:00:00+0000", media_type: "IMAGE", access_token: "SECRET" }]), cursor: nextCursor(paging) };
    expect(JSON.stringify(reply)).not.toContain("SECRET");
  });

  it("keeps ads and Reels-tab-only Reels off the grid", () => {
    const at = "2026-12-01T10:00:00+0000";
    expect(instagramMedia([
      { id: "ad", timestamp: at, media_type: "IMAGE", media_product_type: "AD" },
      { id: "tab", timestamp: at, media_type: "VIDEO", media_product_type: "REELS", is_shared_to_feed: false },
      { id: "reel", timestamp: at, media_type: "VIDEO", media_product_type: "REELS", is_shared_to_feed: true, media_url: "https://ig.test/v.mp4", thumbnail_url: "https://ig.test/v.jpg" },
    ]).map((media) => [media.id, media.format, media.imageUrl, media.videoUrl, media.at])).toEqual([["reel", "reel", "https://ig.test/v.jpg", null, "2026-12-01T10:00:00Z"]]);
  });

  it("does not show a carousel's opening video as a picture", () => {
    expect(instagramMedia([{ id: "c", timestamp: "2026-12-01T10:00:00+0000", media_type: "CAROUSEL_ALBUM", media_url: "https://ig.test/first.mp4?x=1" }])[0])
      .toMatchObject({ format: "carousel", imageUrl: null, videoUrl: "https://ig.test/first.mp4?x=1" });
  });
});

import { describe, expect, it } from "vitest";
import { instagramMedia, type InstagramMedia } from "../../supabase/functions/_shared/instagram-feed.ts";
import { WEBSITE_POSTS, websiteAccount, websitePosts } from "../../supabase/functions/_shared/website-instagram.ts";

const post = (id: string, extra: Partial<InstagramMedia> = {}): InstagramMedia => ({
  id, format: "image", imageUrl: `https://ig.test/${id}.jpg`, videoUrl: null, caption: "Hello",
  permalink: `https://www.instagram.com/p/${id}/`, at: "2026-12-28T12:00:00Z", ...extra,
});

describe("the posts the website can ask for", () => {
  it("answers for LV Branding's two profiles and nobody else's", () => {
    expect(websiteAccount("lvbranding")).toBe("lvbranding");
    expect(websiteAccount("es.lvbranding")).toBe("es.lvbranding");
    // Client accounts are connected to the same workspace.
    for (const other of ["a-client", "LVBRANDING", "lvbranding ", "", null, undefined, ["lvbranding"]]) {
      expect(websiteAccount(other)).toBeNull();
    }
  });

  it("leaves out a post with no still picture or no link", () => {
    const posts = websitePosts([post("1"), post("2", { imageUrl: null, videoUrl: "https://ig.test/2.mp4" }), post("3", { permalink: null }), post("4")]);
    expect(posts.map((item) => item.id)).toEqual(["1", "4"]);
  });

  it("sends only the fields the website draws, so no token can ride along", () => {
    const raw = [{
      id: "9", timestamp: "2026-12-28T12:00:00+0000", media_type: "IMAGE", media_url: "https://ig.test/9.jpg",
      permalink: "https://www.instagram.com/p/9/", caption: "Hi", access_token: "secret",
    }];
    expect(Object.keys(websitePosts(instagramMedia(raw))[0]).sort()).toEqual(["at", "caption", "format", "id", "imageUrl", "permalink"]);
  });

  it("caps the list and the captions", () => {
    const many = Array.from({ length: 40 }, (_, index) => post(String(index), { caption: "é🎉".repeat(400) }));
    const posts = websitePosts(many);
    expect(posts).toHaveLength(WEBSITE_POSTS);
    expect([...posts[0].caption]).toHaveLength(400);
  });
});

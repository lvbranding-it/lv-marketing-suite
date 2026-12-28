// An Instagram account's profile and posts, as the Creative Board shows them.
//
// Only the fields listed here ever leave the server. Meta's answer also
// carries `paging.next`, a link with the account's access token written into
// it, so the reply is built field by field and never passed on whole.
//
// No Deno or browser APIs, so the site shares its types and the tests run it.

export interface InstagramProfile {
  username: string | null;
  name: string | null;
  biography: string | null;
  website: string | null;
  pictureUrl: string | null;
  posts: number | null;
  followers: number | null;
  following: number | null;
}

export interface InstagramMedia {
  id: string;
  format: "image" | "carousel" | "reel";
  /** What the grid shows: the photo, a carousel's first photo, or a video's cover. */
  imageUrl: string | null;
  /** Set when a carousel opens with a video and Meta gives no still of it. */
  videoUrl: string | null;
  caption: string;
  permalink: string | null;
  /** When it was posted, in ISO 8601. */
  at: string;
}

export interface InstagramFeed {
  /** Sent with the first page only. */
  profile: InstagramProfile | null;
  media: InstagramMedia[];
  /** Asks for the next, older page; null on the last one. */
  cursor: string | null;
}

export const PROFILE_FIELDS = "username,name,biography,website,profile_picture_url,media_count,followers_count,follows_count";
export const MEDIA_FIELDS = "id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,is_shared_to_feed";
export const FEED_PAGE = 30;

const text = (value: unknown) => (typeof value === "string" && value ? value : null);
const count = (value: unknown) => (typeof value === "number" ? value : null);
const isVideoFile = (url: string | null) => Boolean(url && /\.mp4(\?|$)/i.test(url));

export function instagramProfile(raw: Record<string, unknown>): InstagramProfile {
  return {
    username: text(raw.username), name: text(raw.name), biography: text(raw.biography), website: text(raw.website),
    pictureUrl: text(raw.profile_picture_url),
    posts: count(raw.media_count), followers: count(raw.followers_count), following: count(raw.follows_count),
  };
}

/** The posts on the profile grid. Ads are not on it, nor Reels kept to the Reels tab. */
export function instagramMedia(rows: unknown): InstagramMedia[] {
  return (Array.isArray(rows) ? rows as Record<string, unknown>[] : [])
    .filter((row) => text(row.id) && text(row.timestamp) && row.media_product_type !== "AD" && row.is_shared_to_feed !== false)
    .map((row) => {
      const file = text(row.media_url);
      const still = text(row.thumbnail_url);
      const video = row.media_type === "VIDEO" || isVideoFile(file);
      return {
        id: row.id as string,
        format: row.media_type === "CAROUSEL_ALBUM" ? "carousel" : row.media_type === "VIDEO" ? "reel" : "image",
        imageUrl: video ? still : file ?? still,
        videoUrl: video && !still ? file : null,
        caption: text(row.caption) ?? "",
        permalink: text(row.permalink),
        // Meta writes +0000, which Safari does not read as a date.
        at: (row.timestamp as string).replace(/\+0000$/, "Z"),
      };
    });
}

/** The cursor of the next page, without the link that carries the token. */
export function nextCursor(paging: unknown): string | null {
  const value = paging as { next?: unknown; cursors?: { after?: unknown } } | null | undefined;
  return value?.next ? text(value.cursors?.after) : null;
}

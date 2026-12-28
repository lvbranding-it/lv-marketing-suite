// The Creative Board: an Instagram profile grid with what is planned on top.
//
// Instagram shows a profile newest first, three across. A scheduled post will
// push everything after it along by one, so the board puts planned posts above
// the ones already online, latest first, exactly where they will land.

import type { SocialPost, SocialVariant } from "@/hooks/useSocialPublisher";
import type { InstagramMedia } from "../../supabase/functions/_shared/instagram-feed.ts";

export interface GridTile {
  key: string;
  /** "planned" has a time, "undated" is a draft or a post in review, "live" is on Instagram. */
  kind: "planned" | "undated" | "live";
  format: "image" | "carousel" | "reel";
  imageUrl: string | null;
  /** Shown as a still when there is no image: a video with no cover chosen. */
  videoUrl: string | null;
  /** The post's title here; null for a post made in Instagram itself. */
  title: string | null;
  caption: string;
  permalink: string | null;
  /** When it goes or went out; null when undated. */
  at: string | null;
  /** The post in Social Publisher it came from, when it came from one. */
  post: SocialPost | null;
}

/** What Instagram answered, and when it was asked. */
export interface LiveFeed {
  media: InstagramMedia[];
  fetchedAt: number;
}

const UNDATED = new Set(["draft", "in_review", "changes_requested", "approved"]);
const formatOf = (variant: SocialVariant): GridTile["format"] =>
  variant.format === "carousel" || variant.format === "reel" ? variant.format : "image";

/** The picture a post opens with: its image, or its video's cover, or the video itself. */
function firstMedia(variant: SocialVariant) {
  const first = [...(variant.social_post_assets ?? [])].sort((a, b) => a.position - b.position)[0];
  if (!first) return { imageUrl: null, videoUrl: null };
  if (first.media_type === "image") return { imageUrl: first.public_url, videoUrl: null };
  return { imageUrl: first.thumbnail_url ?? null, videoUrl: first.thumbnail_url ? null : first.public_url };
}

const tileFor = (post: SocialPost, variant: SocialVariant, kind: GridTile["kind"], at: string | null): GridTile => ({
  key: variant.id, kind, format: formatOf(variant), ...firstMedia(variant), title: post.title, caption: variant.caption,
  permalink: variant.provider_permalink, at, post,
});

/**
 * One account's grid, top left first: undated posts if asked for, then planned
 * ones, then what is online. Without `live` (Instagram could not be read) the
 * online part is what was published from here.
 */
export function instagramGrid(posts: SocialPost[], accountId: string, live: LiveFeed | null, showUndated: boolean) {
  const variants = posts.flatMap((post) => post.social_post_variants
    .filter((variant) => variant.social_account_id === accountId && variant.publication_status !== "canceled" && post.workflow_status !== "canceled")
    .map((variant) => ({ post, variant })));

  const planned = variants
    .filter(({ variant }) => ["scheduled", "publishing"].includes(variant.publication_status) && variant.scheduled_for_utc)
    .map(({ post, variant }) => tileFor(post, variant, "planned", variant.scheduled_for_utc));
  const undated = variants
    .filter(({ post, variant }) => variant.publication_status === "draft" && UNDATED.has(post.workflow_status))
    .map(({ post, variant }) => tileFor(post, variant, "undated", null));

  const published = variants.filter(({ variant }) => variant.publication_status === "published");
  const publishedAt = (variant: SocialVariant) => variant.published_at ?? variant.scheduled_for_utc;
  let online: GridTile[];
  if (live) {
    const fromHere = new Map(published.flatMap(({ post, variant }) =>
      [variant.provider_post_id, variant.provider_permalink].filter((key): key is string => Boolean(key)).map((key) => [key, { post, variant }] as const)));
    online = live.media.map((media) => {
      const own = fromHere.get(media.id) ?? (media.permalink ? fromHere.get(media.permalink) : undefined);
      // Meta leaves the picture out of some posts, such as a video with licensed music.
      const picture = media.imageUrl || media.videoUrl || !own ? { imageUrl: media.imageUrl, videoUrl: media.videoUrl } : firstMedia(own.variant);
      return { key: media.id, kind: "live", format: media.format, ...picture, title: own?.post.title ?? null, caption: media.caption, permalink: media.permalink, at: media.at, post: own?.post ?? null };
    });
    // Published since Instagram was asked. Anything older that Instagram does
    // not list was deleted there, or is further back than the pages loaded.
    online.push(...published
      .filter(({ variant }) => Date.parse(publishedAt(variant) ?? "") > live.fetchedAt)
      .map(({ post, variant }) => tileFor(post, variant, "live", publishedAt(variant))));
  } else {
    online = published.map(({ post, variant }) => tileFor(post, variant, "live", publishedAt(variant)));
  }

  const newestFirst = (a: GridTile, b: GridTile) => Date.parse(b.at ?? "") - Date.parse(a.at ?? "");
  planned.sort(newestFirst);
  online.sort(newestFirst);
  return {
    tiles: [...(showUndated ? undated : []), ...planned, ...online],
    planned: planned.length,
    undated: undated.length,
    /** The next post to go out. */
    next: planned[planned.length - 1]?.at ?? null,
  };
}

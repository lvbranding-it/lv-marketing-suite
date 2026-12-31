// The posts lvbranding.com shows in its Instagram block.
//
// The website asks for one of LV Branding's own two profiles by name. Every
// other account connected here belongs to a client, so the names are fixed in
// this list and nothing the caller sends can widen it.
//
// No Deno or browser APIs, so the tests run it.

import type { InstagramMedia } from "./instagram-feed.ts";

export const WEBSITE_ACCOUNTS = ["lvbranding", "es.lvbranding"] as const;
export type WebsiteAccount = (typeof WEBSITE_ACCOUNTS)[number];

export interface WebsitePost {
  id: string;
  format: InstagramMedia["format"];
  imageUrl: string;
  caption: string;
  permalink: string;
  at: string;
}

/** More than the block ever shows, so a post without a picture leaves no gap. */
export const WEBSITE_POSTS = 24;
const CAPTION_LENGTH = 400;

export function websiteAccount(value: unknown): WebsiteAccount | null {
  return WEBSITE_ACCOUNTS.find((name) => name === value) ?? null;
}

/** Posts the website can draw: each needs a still picture and a link to open. */
export function websitePosts(media: InstagramMedia[]): WebsitePost[] {
  return media.flatMap(({ id, format, imageUrl, caption, permalink, at }) =>
    imageUrl && permalink
      ? [{ id, format, imageUrl, caption: [...caption].slice(0, CAPTION_LENGTH).join(""), permalink, at }]
      : []
  ).slice(0, WEBSITE_POSTS);
}

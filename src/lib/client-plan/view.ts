// How a client's plan is put on the page and in its PDF.

import { PLAN_NETWORKS, covers, monthOf, monthSpan, weeksOf, type PlanNetwork, type Span } from "../../../supabase/functions/_shared/social-plan-rules.ts";
import type { ClientMonth, ClientPlan, ClientPost, ClientText } from "../../../supabase/functions/_shared/social-client.ts";
import type { InstagramMedia, InstagramProfile } from "../../../supabase/functions/_shared/instagram-feed.ts";

export interface PostGroup extends Span { name: string; posts: ClientPost[] }
/** A month's posts under the week they belong to. Days no named week holds go by calendar week. */
export function postGroups(month: ClientMonth, posts: ClientPost[]): PostGroup[] {
  const span = monthSpan(month.month);
  const length = (week: Span) => Date.parse(week.ends_on) - Date.parse(week.starts_on);
  const named = [...month.weeks].sort((a, b) => length(a) - length(b));
  const groups = new Map<string, PostGroup>();
  for (const post of posts) {
    if (monthOf(post.day) !== month.month) continue;
    const week = named.find((item) => covers(item, post.day)) ?? { ...weeksOf(span).find((item) => covers(item, post.day))!, name: "" };
    const key = `${week.name}|${week.starts_on}|${week.ends_on}`;
    const group = groups.get(key) ?? { name: week.name, starts_on: week.starts_on, ends_on: week.ends_on, posts: [] };
    group.posts.push(post);
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => a.posts[0].day.localeCompare(b.posts[0].day));
}

export interface MergedText { networks: PlanNetwork[]; title: string; text: string; tags: string }
/** Networks with the same words share one text. Empty ones are left out. */
export function mergedTexts(texts: ClientText[]): MergedText[] {
  const list: MergedText[] = [];
  for (const { network, ...rest } of texts) {
    const [title, text, tags] = [rest.title.trim(), rest.text.trim(), rest.tags.trim()];
    if (!title && !text && !tags) continue;
    const same = list.find((item) => item.title === title && item.text === text && item.tags === tags);
    if (same) same.networks.push(network); else list.push({ networks: [network], title, text, tags });
  }
  return list.map((item) => ({ ...item, networks: PLAN_NETWORKS.filter((network) => item.networks.includes(network)) }));
}

/** The month to open with: this one, or the next one there is, or the last. */
export function firstMonth(months: ClientMonth[], today: string): string {
  return (months.find((item) => item.month >= monthOf(today)) ?? months[months.length - 1])?.month ?? monthOf(today);
}

export interface ClientFeed { profile: InstagramProfile | null; media: InstagramMedia[] }
export interface ClientTile { key: string; planned: ClientPost | null; format: "image" | "carousel" | "reel"; imageUrl: string | null; videoUrl: string | null; caption: string; link: string | null; day: string }
/** The client's Instagram as it will look: what is coming on top, newest first, and what is online below. */
export function clientGrid(plan: Pick<ClientPlan, "posts" | "today">, feed: ClientFeed | null): ClientTile[] {
  const tile = (post: ClientPost, planned: boolean): ClientTile => {
    const [first] = post.media;
    return {
      key: post.id, planned: planned ? post : null, format: post.format === "text" ? "image" : post.format,
      imageUrl: first ? (first.type === "image" ? first.url : first.cover) : null, videoUrl: first?.type === "video" && !first.cover ? first.url : null,
      caption: post.title, link: post.networks.find((item) => item.network === "instagram")?.link ?? null, day: post.day,
    };
  };
  const onInstagram = [...plan.posts].reverse().flatMap((post) => { const state = post.networks.find((item) => item.network === "instagram")?.state; return state ? [{ post, state }] : []; });
  const planned = onInstagram.filter((item) => item.state !== "published").map((item) => tile(item.post, true));
  const published = onInstagram.filter((item) => item.state === "published").map((item) => tile(item.post, false));
  if (!feed) return [...planned, ...published];
  const known = new Set(feed.media.map((media) => media.permalink));
  // Instagram is read every few minutes: what went out today may not be in it yet.
  const justOut = published.filter((item) => item.day === plan.today && item.link && !known.has(item.link));
  const pictures = new Map(published.map((item) => [item.link, item]));
  return [...planned, ...justOut, ...feed.media.map((media): ClientTile => {
    // Meta leaves the picture out of some posts, such as a video with licensed music.
    const own = media.imageUrl || media.videoUrl ? undefined : pictures.get(media.permalink);
    return { key: media.id, planned: null, format: media.format, imageUrl: own?.imageUrl ?? media.imageUrl, videoUrl: own?.videoUrl ?? media.videoUrl, caption: media.caption, link: media.permalink, day: media.at.slice(0, 10) };
  })];
}

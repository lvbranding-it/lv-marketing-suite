import { utcToZonedLocal } from "./socialPublisher";

export const SOCIAL_CATEGORIES = [
  { id: "educational", label: "Educational / Value", color: "#2563eb", group: "Core six", target: "30%", description: "Tips, how-tos, frameworks, insights, and myth-busting. Teach something worth saving." },
  { id: "entertainment", label: "Entertainment / Fun", color: "#db2777", group: "Core six", target: "20%", description: "Memes, relatable moments, and unexpected takes that make people smile." },
  { id: "inspirational", label: "Inspirational / Motivational", color: "#7c3aed", group: "Core six", target: null, description: "Real stories, resilience, and perspective shifts that inspire." },
  { id: "promotional", label: "Promotional / Sales", color: "#dc2626", group: "Core six", target: "5–10%", description: "Your offers, services, and results. Aim for 5–10% of the mix." },
  { id: "social_proof", label: "Social Proof / Trust", color: "#059669", group: "Core six", target: "10%", description: "Testimonials, case studies, press mentions, and client wins." },
  { id: "community", label: "Community / Engagement", color: "#0891b2", group: "Core six", target: "15%", description: "Questions, polls, and invitations to conversation." },
  { id: "behind_scenes", label: "Behind the Scenes", color: "#d97706", group: "Supporting", target: "15%", description: "The process, the team, and the work before the work." },
  { id: "personal", label: "Personal / Story", color: "#c026d3", group: "Supporting", target: null, description: "Your journey, values, and lessons learned." },
  { id: "trending", label: "Trending / Timely", color: "#ea580c", group: "Supporting", target: null, description: "News, cultural moments, and platform trends." },
  { id: "evergreen", label: "Repurposed / Evergreen", color: "#65a30d", group: "Supporting", target: null, description: "Lasting content to reshare, reformat, or reuse across platforms." },
  { id: "collaboration", label: "Collaboration / Feature", color: "#4f46e5", group: "Supporting", target: null, description: "Spotlight a partner, client, vendor, or community member." },
  { id: "ugc", label: "UGC (User Generated Content)", color: "#0f766e", group: "Supporting", target: null, description: "Audience or client content, reposted with credit." },
] as const;
export type SocialCategory = typeof SOCIAL_CATEGORIES[number]["id"];
export const categoryMeta = (id: string | null | undefined) => SOCIAL_CATEGORIES.find((category) => category.id === id);
export const socialDay = (iso: string, timezone: string) => utcToZonedLocal(iso, timezone).slice(0, 10);

type CalendarPost = { id: string; category?: string | null; workflow_status: string; social_post_variants: { scheduled_for_utc: string | null; publication_status: string }[] };
/** Count ideas once, even when the same post runs on several channels. Include unassigned in the denominator. */
export function contentMix(posts: CalendarPost[], month: string, timezone: string) {
  const visible = new Map(posts.filter((post) => post.workflow_status !== "canceled" && post.social_post_variants.some((variant) =>
    variant.publication_status !== "canceled" && variant.scheduled_for_utc && socialDay(variant.scheduled_for_utc, timezone).startsWith(month),
  )).map((post) => [post.id, post]));
  const counts = new Map<string, number>();
  for (const post of visible.values()) {
    const key = categoryMeta(post.category)?.id ?? "unassigned";
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return { total: visible.size, counts };
}

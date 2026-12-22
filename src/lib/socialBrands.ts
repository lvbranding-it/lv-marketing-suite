// Brands in the publishing calendar.
//
// A Facebook Page and the Instagram account linked to it are one brand, so the
// calendar can show one client at a time. Meta links an Instagram professional
// account to a Page, and both rows carry that Page's id; an account with no
// Page is a brand of its own.

import type { SocialPlatform } from "./socialPublisher";

export interface BrandAccount {
  id: string;
  platform: SocialPlatform;
  display_name: string;
  profile_image_url: string | null;
  page_id?: string | null;
}

export interface SocialBrand {
  key: string;
  /** The Page's name, which is usually the brand's own; the Instagram name often carries a tagline. */
  name: string;
  imageUrl: string | null;
  accountIds: string[];
  platforms: SocialPlatform[];
}

export function socialBrands(accounts: BrandAccount[]): SocialBrand[] {
  const groups = new Map<string, BrandAccount[]>();
  for (const account of accounts) {
    const key = account.page_id ? `page:${account.page_id}` : `account:${account.id}`;
    groups.set(key, [...(groups.get(key) ?? []), account]);
  }
  return [...groups].map(([key, members]) => {
    const ordered = [...members].sort((a, b) => (a.platform === b.platform ? 0 : a.platform === "facebook" ? -1 : 1));
    const lead = ordered[0];
    return {
      key,
      name: lead.display_name.trim(),
      imageUrl: ordered.find((member) => member.profile_image_url)?.profile_image_url ?? null,
      accountIds: ordered.map((member) => member.id),
      platforms: [...new Set(ordered.map((member) => member.platform))],
    };
  }).sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
}

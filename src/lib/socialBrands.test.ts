import { describe, expect, it } from "vitest";
import { socialBrands, type BrandAccount } from "./socialBrands";

const account = (id: string, platform: "facebook" | "instagram", display_name: string, page_id: string | null, profile_image_url: string | null = `https://cdn.test/${id}.jpg`): BrandAccount =>
  ({ id, platform, display_name, page_id, profile_image_url });

describe("brands in the calendar", () => {
  it("puts a Page and its linked Instagram account together, under the Page's name", () => {
    const brands = socialBrands([
      account("ig-lv", "instagram", "LV Branding | Strategy, Brand & Digital Systems", "page-lv"),
      account("fb-lv", "facebook", "LV Branding", "page-lv"),
      account("fb-ca", "facebook", "Catholic and Apostolic", "page-ca"),
      account("ig-ca", "instagram", "Catholic & Apostolic | Daily Verse & Rosary", "page-ca"),
    ]);
    expect(brands.map((brand) => [brand.name, brand.accountIds, brand.platforms])).toEqual([
      ["Catholic and Apostolic", ["fb-ca", "ig-ca"], ["facebook", "instagram"]],
      ["LV Branding", ["fb-lv", "ig-lv"], ["facebook", "instagram"]],
    ]);
    expect(brands[1].imageUrl).toBe("https://cdn.test/fb-lv.jpg");
  });

  it("keeps an account with no Page on its own, and borrows a picture when the Page has none", () => {
    const brands = socialBrands([
      account("ig-solo", "instagram", "Sheepies' World", null),
      account("fb-orbig", "facebook", "Orbig", "page-orbig", null),
      account("ig-orbig", "instagram", "Orbig | Cosmic Treats", "page-orbig"),
    ]);
    expect(brands.map((brand) => brand.name)).toEqual(["Orbig", "Sheepies' World"]);
    expect(brands[0].imageUrl).toBe("https://cdn.test/ig-orbig.jpg");
    expect(brands[1]).toMatchObject({ accountIds: ["ig-solo"], platforms: ["instagram"] });
  });
});

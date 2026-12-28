import { Facebook, Instagram } from "lucide-react";
import type { SocialBrand } from "@/lib/socialBrands";
import { cn } from "@/lib/utils";

/** A brand's picture, or its first letter when Meta gave none. */
export function BrandAvatar({ name, imageUrl, className }: { name: string; imageUrl: string | null; className?: string }) {
  return imageUrl
    ? <img src={imageUrl} alt="" className={cn("shrink-0 rounded-full bg-muted object-cover", className)} />
    : <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full bg-muted text-[9px] font-semibold uppercase text-muted-foreground", className)}>{name.trim().charAt(0) || "?"}</span>;
}

const chip = "rounded-full border text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Chips to show one brand at a time: a Facebook Page and its linked Instagram
 * account. Content, Calendar and Creative Board share the choice. Nothing is
 * drawn when there is only one brand to choose.
 */
export default function BrandChips({ brands, value, onChange, count, countLabel, allowAll = true }: {
  brands: SocialBrand[];
  /** The chosen brand's key; anything else is every brand. */
  value: string;
  onChange: (key: string) => void;
  count: (brand: SocialBrand) => number;
  /** What is counted, for the chip's tooltip: "Posts this month". */
  countLabel: string;
  /** Off where only one brand makes sense at a time. */
  allowAll?: boolean;
}) {
  if (brands.length < 2) return null;
  const chosenKey = brands.some((brand) => brand.key === value) ? value : "all";
  return (
    <div role="radiogroup" aria-label="Brand" className="flex flex-wrap gap-1.5">
      {allowAll && (
        <button type="button" role="radio" aria-checked={chosenKey === "all"} onClick={() => onChange("all")}
          className={cn(chip, "px-3 py-1.5", chosenKey === "all" ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}>All brands</button>
      )}
      {brands.map((brand) => {
        const chosen = chosenKey === brand.key;
        const total = count(brand);
        return (
          <button key={brand.key} type="button" role="radio" aria-checked={chosen} onClick={() => onChange(brand.key)}
            title={`${brand.name}: ${brand.platforms.map((platform) => (platform === "facebook" ? "Facebook" : "Instagram")).join(" and ")}. ${countLabel}: ${total}`}
            className={cn(chip, "flex max-w-60 items-center gap-1.5 py-1 pl-1 pr-3", chosen ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary" : "bg-background hover:bg-muted")}>
            <BrandAvatar name={brand.name} imageUrl={brand.imageUrl} className="h-6 w-6" />
            <span className="truncate">{brand.name}</span>
            <span className="flex shrink-0 items-center gap-0.5 text-muted-foreground">
              {brand.platforms.includes("facebook") && <Facebook className="h-3 w-3" aria-label="Facebook" />}
              {brand.platforms.includes("instagram") && <Instagram className="h-3 w-3" aria-label="Instagram" />}
            </span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{total}</span>
          </button>
        );
      })}
    </div>
  );
}

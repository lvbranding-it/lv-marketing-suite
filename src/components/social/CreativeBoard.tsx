import { useMemo, useState } from "react";
import { AlertCircle, CalendarClock, Clapperboard, ExternalLink, Images, Instagram, Loader2, Pencil, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useInstagramFeed, type SocialAccount, type SocialPost } from "@/hooks/useSocialPublisher";
import { instagramGrid, type GridTile } from "@/lib/instagramGrid";
import type { SocialBrand } from "@/lib/socialBrands";
import { canEditPost, formatSocialDate, SOCIAL_STATUS_META, type SocialWorkflowStatus } from "@/lib/socialPublisher";
import { cn } from "@/lib/utils";
import BrandChips, { BrandAvatar } from "./BrandChips";

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
const FORMAT_LABEL = { image: "photo", carousel: "carousel", reel: "Reel" } as const;

function Tile({ tile, timezone, labels, canManage, onEdit }: { tile: GridTile; timezone: string; labels: boolean; canManage: boolean; onEdit: (post: SocialPost) => void }) {
  const [broken, setBroken] = useState(false);
  const live = tile.kind === "live";
  const editable = !live && tile.post && canEditPost(tile.post.workflow_status, tile.post.social_post_variants.some((variant) => variant.provider_post_id), canManage);
  const when = tile.at ? formatSocialDate(tile.at, timezone) : null;
  const status = tile.kind === "planned" ? when : SOCIAL_STATUS_META[tile.post?.workflow_status as SocialWorkflowStatus]?.label ?? "Draft";
  const name = `${tile.title ?? (tile.caption.split("\n")[0].slice(0, 80) || "Instagram post")}, ${FORMAT_LABEL[tile.format]}, ${live ? `posted ${when}` : tile.kind === "planned" ? `scheduled for ${when}` : status}`;
  const Format = tile.format === "carousel" ? Images : tile.format === "reel" ? Clapperboard : null;

  const content = (
    <>
      {broken || (!tile.imageUrl && !tile.videoUrl)
        ? <span className="grid h-full place-items-center p-2 text-center text-[11px] leading-4 text-muted-foreground"><span className="line-clamp-5">{tile.title ?? (tile.caption || "No picture available")}</span></span>
        : tile.imageUrl
          ? <img src={tile.imageUrl} alt="" loading="lazy" className="h-full w-full object-cover" onError={() => setBroken(true)} />
          // #t asks for the first frame; Safari shows nothing without it.
          : <video src={`${tile.videoUrl}#t=0.1`} muted playsInline preload="metadata" className="h-full w-full object-cover" onError={() => setBroken(true)} />}
      {Format && <Format aria-hidden className="absolute right-1.5 top-1.5 h-4 w-4 text-white drop-shadow-[0_1px_2px_rgb(0_0_0/0.7)]" />}
      {!live && labels && (
        <span className={cn("absolute inset-x-0 bottom-0 flex items-center gap-1 truncate px-1.5 py-1 text-[10px] font-semibold group-hover:hidden group-focus-visible:hidden sm:text-[11px]", tile.kind === "planned" ? "bg-green-500 text-green-950" : "bg-slate-700/90 text-white")}>
          {tile.kind === "planned" && <CalendarClock aria-hidden className="h-3 w-3 shrink-0" />}<span className="truncate">{status}</span>
        </span>
      )}
      <span aria-hidden className="absolute inset-0 hidden flex-col justify-between bg-black/60 p-2 text-left text-[11px] leading-4 text-white group-hover:flex group-focus-visible:flex">
        <span className="line-clamp-4 break-words">{tile.title && <span className="block font-semibold">{tile.title}</span>}{tile.caption}</span>
        <span className="space-y-0.5 font-medium"><span className="block">{live ? when : status}</span><span className="flex items-center gap-1">{live ? tile.permalink && <><ExternalLink className="h-3 w-3" />Open on Instagram</> : editable && <><Pencil className="h-3 w-3" />Edit post</>}</span></span>
      </span>
    </>
  );
  const frame = "group relative block aspect-[3/4] w-full overflow-hidden bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
  if (live && tile.permalink) return <a href={tile.permalink} target="_blank" rel="noreferrer" aria-label={name} className={frame}>{content}</a>;
  if (editable) return <button type="button" aria-label={`Edit ${name}`} onClick={() => onEdit(tile.post!)} className={frame}>{content}</button>;
  return <div role="img" aria-label={name} className={frame}>{content}</div>;
}

/**
 * An account's Instagram profile as it will look: the posts already online,
 * read from Instagram, under the ones planned here, three across and newest
 * first. A planned post opens for editing; one online opens on Instagram.
 */
export default function CreativeBoard({ posts, accounts, brands, brandKey, onBrandChange, timezone, canManage, onEdit }: {
  posts: SocialPost[];
  accounts: SocialAccount[];
  brands: SocialBrand[];
  brandKey: string;
  onBrandChange: (key: string) => void;
  timezone: string;
  canManage: boolean;
  onEdit: (post: SocialPost) => void;
}) {
  const [labels, setLabels] = useState(true);
  const [showUndated, setShowUndated] = useState(false);
  const withInstagram = brands.filter((brand) => brand.platforms.includes("instagram"));
  const postCount = (brand: SocialBrand) => posts.filter((post) => post.workflow_status !== "canceled"
    && post.social_post_variants.some((variant) => variant.platform === "instagram" && brand.accountIds.includes(variant.social_account_id))).length;
  // One profile at a time: the brand chosen in the other tabs, or the one posted to most.
  const brand = withInstagram.find((item) => item.key === brandKey) ?? [...withInstagram].sort((a, b) => postCount(b) - postCount(a))[0];
  const account = accounts.find((item) => item.platform === "instagram" && brand?.accountIds.includes(item.id));

  const feed = useInstagramFeed(account?.id);
  const pages = feed.data?.pages;
  const profile = pages?.[0]?.profile;
  const grid = useMemo(() => instagramGrid(posts, account?.id ?? "", pages ? { media: pages.flatMap((page) => page.media), fetchedAt: pages[0].fetchedAt } : null, showUndated),
    [posts, account?.id, pages, showUndated]);

  if (!brand || !account) return (
    <div className="rounded-2xl border border-dashed bg-background p-12 text-center">
      <Instagram className="mx-auto h-9 w-9 text-muted-foreground/50" />
      <h3 className="mt-4 font-semibold">No Instagram account yet</h3>
      <p className="mt-2 text-sm text-muted-foreground">Switch on an Instagram account in Connections to see its grid here.</p>
    </div>
  );

  const username = profile?.username ?? account.username;
  const stats = [
    ["posts", profile?.posts], ["followers", profile?.followers], ["following", profile?.following],
  ] as const;

  return (
    <div className="space-y-4">
      <BrandChips brands={withInstagram} value={brand.key} onChange={onBrandChange} count={postCount} countLabel="Instagram posts made here" allowAll={false} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,34rem)_minmax(16rem,20rem)]">
        <section aria-label={`Instagram grid of ${username ?? account.display_name}`} className="overflow-hidden rounded-2xl border bg-background">
          <header className="space-y-3 p-4">
            <div className="flex items-center gap-4">
              <BrandAvatar name={account.display_name} imageUrl={profile?.pictureUrl ?? account.profile_image_url} className="h-16 w-16 text-lg sm:h-20 sm:w-20" />
              <div className="min-w-0 space-y-2">
                <p className="truncate font-semibold">{username ?? account.display_name}</p>
                {profile && (
                  <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                    {stats.map(([label, value]) => value != null && <div key={label} className="flex gap-1"><dd className="font-semibold tabular-nums">{compact.format(value)}</dd><dt className="text-muted-foreground">{label}</dt></div>)}
                  </dl>
                )}
              </div>
            </div>
            {profile && (profile.name || profile.biography) && (
              <div className="text-sm leading-5">
                {profile.name && <p className="font-semibold">{profile.name}</p>}
                {profile.biography && <p className="whitespace-pre-line break-words">{profile.biography}</p>}
              </div>
            )}
          </header>
          {grid.tiles.length > 0 && (
            <div className="grid grid-cols-3 gap-0.5 border-t pt-0.5">
              {grid.tiles.map((tile) => <Tile key={tile.key} tile={tile} timezone={timezone} labels={labels} canManage={canManage} onEdit={onEdit} />)}
            </div>
          )}
          {feed.isLoading
            ? <p role="status" className="flex items-center justify-center gap-2 border-t p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading posts from Instagram…</p>
            : !grid.tiles.length && <p className="border-t p-10 text-center text-sm text-muted-foreground">Nothing on this grid yet. Schedule a post for Instagram to see where it lands.</p>}
          {feed.hasNextPage && <div className="border-t p-3 text-center"><Button variant="outline" size="sm" disabled={feed.isFetchingNextPage} onClick={() => void feed.fetchNextPage()}>{feed.isFetchingNextPage && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Show older posts</Button></div>}
        </section>

        <aside className="space-y-4 rounded-2xl border bg-background p-4 text-sm">
          <div>
            <p className="font-semibold">{grid.planned ? `${grid.planned} planned post${grid.planned === 1 ? "" : "s"}` : "Nothing planned"}</p>
            <p className="mt-1 text-xs text-muted-foreground">{grid.next ? `Next: ${formatSocialDate(grid.next, timezone)}. ` : ""}Planned posts sit on top, where they will land when they go out. {canManage ? "Click one to edit it." : ""}</p>
          </div>
          <label className="flex items-center justify-between gap-3"><span>Show dates on planned posts</span><Switch checked={labels} onCheckedChange={setLabels} /></label>
          {grid.undated > 0 && <label className="flex items-center justify-between gap-3"><span>Include {grid.undated} unscheduled post{grid.undated === 1 ? "" : "s"}</span><Switch checked={showUndated} onCheckedChange={setShowUndated} /></label>}
          {feed.isError && (
            <p role="alert" className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-800">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{feed.error.message} {pages ? "The grid may be out of date." : "Showing only the posts made here."}</span>
            </p>
          )}
          <Button variant="outline" size="sm" className="w-full" disabled={feed.isFetching} onClick={() => void feed.refetch()}><RefreshCw className={cn("mr-2 h-3.5 w-3.5", feed.isFetching && "animate-spin")} />Refresh from Instagram</Button>
          <p className="text-xs leading-5 text-muted-foreground">Instagram does not say which posts are pinned, so pinned posts appear by date. Reels kept to the Reels tab are left out.</p>
        </aside>
      </div>
    </div>
  );
}

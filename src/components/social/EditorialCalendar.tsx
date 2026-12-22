import { useMemo, useRef, useState } from "react";
import { addMonths, endOfMonth, endOfWeek, format, isSameMonth, startOfMonth, startOfWeek, subMonths } from "date-fns";
import { ChevronLeft, ChevronRight, Facebook, Instagram, Loader2, MoreHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { useSocialCalendarActions, type SocialAccount, type SocialPost, type SocialVariant } from "@/hooks/useSocialPublisher";
import { canEditPost, formatSocialDate, postLink, SOCIAL_STATUS_META, type SocialWorkflowStatus } from "@/lib/socialPublisher";
import { categoryMeta, contentMix, socialDay, SOCIAL_CATEGORIES, type SocialCategory } from "@/lib/socialCategories";
import { socialBrands, type SocialBrand } from "@/lib/socialBrands";
import { cn } from "@/lib/utils";
import { CategoryBadge, CategorySelect } from "./SocialCategorySelect";

function moveBlockReason(post: SocialPost, canManage: boolean): string | null {
  if (!canManage) return "Only managers and administrators can move posts.";
  if (post.social_post_variants.some((variant) => variant.provider_post_id || variant.publication_status === "published")) return "A channel has already published this post. Duplicate it to schedule another copy.";
  if (post.workflow_status !== "scheduled") return `This post is ${SOCIAL_STATUS_META[post.workflow_status as SocialWorkflowStatus]?.label.toLowerCase() ?? post.workflow_status}. Only scheduled posts can move.`;
  if (!post.social_post_variants.length) return "This post has no destinations to move.";
  const blocked = post.social_post_variants.find((variant) => variant.publication_status !== "scheduled");
  if (blocked) return `${blocked.platform === "facebook" ? "Facebook" : "Instagram"} is ${SOCIAL_STATUS_META[blocked.publication_status as SocialWorkflowStatus]?.label.toLowerCase() ?? blocked.publication_status}. All channels must be scheduled to move together.`;
  // The browser's queue snapshot may be incomplete or stale. The RPC locks and
  // validates the current jobs atomically; let it return a visible refusal.
  return null;
}
const canMove = (post: SocialPost, canManage: boolean) => moveBlockReason(post, canManage) === null;
// Choose the higher-contrast text color for the existing category palette.
function cardTextColor(hex: string) {
  const channels = [1, 3, 5].map((offset) => {
    const value = parseInt(hex.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
  return luminance > 0.179 ? "#000000" : "#ffffff";
}

type Entry = { post: SocialPost; variant: SocialVariant };

/** A brand's picture, or its first letter when Meta gave none. */
function BrandAvatar({ name, imageUrl, className }: { name: string; imageUrl: string | null; className?: string }) {
  return imageUrl
    ? <img src={imageUrl} alt="" className={cn("shrink-0 rounded-full bg-muted object-cover", className)} />
    : <span aria-hidden className={cn("grid shrink-0 place-items-center rounded-full bg-muted text-[9px] font-semibold uppercase text-muted-foreground", className)}>{name.trim().charAt(0) || "?"}</span>;
}

/**
 * The publishing calendar: a month of scheduled posts, coloured by category,
 * filtered by brand and category.
 *
 * A Facebook Page and its linked Instagram account are one brand. With more
 * than one brand on the calendar, chips above it show one at a time, and every
 * card names its account, so a client's posts are not mistaken for another's.
 */
export default function EditorialCalendar({ posts, accounts, timezone, canManage, onEdit }: { posts: SocialPost[]; accounts: SocialAccount[]; timezone: string; canManage: boolean; onEdit: (post: SocialPost) => void }) {
  const today = socialDay(new Date().toISOString(), timezone);
  const [month, setMonth] = useState(() => startOfMonth(new Date(`${today}T12:00:00`)));
  const [openDays, setOpenDays] = useState<Set<string>>(() => new Set());
  const [filter, setFilter] = useState("all");
  const [brandKey, setBrandKey] = useState("all");
  const [dragging, setDragging] = useState<Entry | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [organizing, setOrganizing] = useState<Entry | null>(null);
  const [category, setCategory] = useState<SocialCategory | null>(null);
  const [targetDate, setTargetDate] = useState("");
  const actions = useSocialCalendarActions();
  const busy = actions.move.isPending || actions.category.isPending;
  const moving = useRef(false);
  const { toast } = useToast();
  const monthKey = format(month, "yyyy-MM");
  // The brands with posts here, and any switched on for publishing, so a new
  // client shows before its first post.
  const brands = useMemo(() => {
    const used = new Set(posts.flatMap((post) => post.social_post_variants.map((variant) => variant.social_account_id)));
    return socialBrands(accounts.filter((account) => used.has(account.id) || account.is_selected));
  }, [accounts, posts]);
  const brand: SocialBrand | undefined = brands.find((item) => item.key === brandKey);
  const inBrand = (variant: SocialVariant) => !brand || brand.accountIds.includes(variant.social_account_id);
  // Each post narrowed to the brand's channels, for the content mix. Calendar
  // entries keep the whole post: moving a post moves all of its channels.
  const brandPosts = useMemo(() => (brand
    ? posts.map((post) => ({ ...post, social_post_variants: post.social_post_variants.filter((variant) => brand.accountIds.includes(variant.social_account_id)) }))
      .filter((post) => post.social_post_variants.length)
    : posts), [brand, posts]);
  const mix = useMemo(() => contentMix(brandPosts, monthKey, timezone), [brandPosts, monthKey, timezone]);
  const monthCount = (item: SocialBrand) => posts.reduce((total, post) => total + post.social_post_variants.filter((variant) =>
    item.accountIds.includes(variant.social_account_id) && variant.scheduled_for_utc && socialDay(variant.scheduled_for_utc, timezone).startsWith(monthKey)).length, 0);
  const days = useMemo(() => {
    const start = startOfWeek(startOfMonth(month)); const end = endOfWeek(endOfMonth(month)); const result: Date[] = [];
    for (let day = start; day <= end; day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)) result.push(day);
    return result;
  }, [month]);
  const entries = useMemo(() => {
    const result = new Map<string, Entry[]>();
    for (const post of posts) {
      if (filter !== "all" && (post.category ?? "unassigned") !== filter) continue;
      for (const variant of post.social_post_variants) {
        if (!variant.scheduled_for_utc || !inBrand(variant)) continue;
        const day = socialDay(variant.scheduled_for_utc, timezone);
        result.set(day, [...(result.get(day) ?? []), { post, variant }]);
      }
    }
    for (const items of result.values()) items.sort((a, b) => Date.parse(a.variant.scheduled_for_utc!) - Date.parse(b.variant.scheduled_for_utc!));
    return result;
    // inBrand reads brand, which is listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posts, filter, timezone, brand]);
  const move = async (entry: Entry, date: string) => {
    if (moving.current || busy || !canMove(entry.post, canManage) || !date || date === socialDay(entry.variant.scheduled_for_utc!, timezone)) return;
    moving.current = true;
    try {
      await actions.move.mutateAsync({ post: entry.post, variantId: entry.variant.id, date, timezone });
      toast({ description: `“${entry.post.title}” moved. All channels keep their local publishing times.` });
      setOrganizing(null);
    } catch (error) { toast({ title: "Post was not moved", description: (error as Error).message, variant: "destructive" }); }
    finally { moving.current = false; }
  };
  const organize = (entry: Entry) => {
    setOrganizing(entry); setCategory(entry.post.category ?? null); setTargetDate(socialDay(entry.variant.scheduled_for_utc!, timezone));
  };
  const saveCategory = async () => {
    if (!organizing) return;
    try {
      await actions.category.mutateAsync({ postId: organizing.post.id, category });
      toast({ description: "Category saved." }); setOrganizing(null);
    } catch (error) { toast({ title: "Category was not saved", description: (error as Error).message, variant: "destructive" }); }
  };
  return <div className="space-y-4">
    <Card className="shadow-none">
      <CardHeader className="gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div><CardTitle className="text-base">{format(month, "MMMM yyyy")}</CardTitle><p className="mt-1 text-xs text-muted-foreground">Times in {timezone}. {canManage ? "Drag scheduled posts to another day, or use Post options to choose a date. All channels move together." : "Open a post to view it or use Post options to assign a category."}</p></div>
        <div className="flex shrink-0 gap-1"><Button aria-label="Previous month" size="icon" variant="outline" onClick={() => setMonth(subMonths(month, 1))}><ChevronLeft className="h-4 w-4" /></Button><Button size="sm" variant="outline" onClick={() => setMonth(startOfMonth(new Date(`${today}T12:00:00`)))}>Today</Button><Button aria-label="Next month" size="icon" variant="outline" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight className="h-4 w-4" /></Button></div>
      </CardHeader>
      <CardContent className="space-y-4">
        {brands.length > 1 && (
          <div role="radiogroup" aria-label="Brand" className="flex flex-wrap gap-1.5">
            <button type="button" role="radio" aria-checked={!brand} onClick={() => setBrandKey("all")}
              className={cn("rounded-full border px-3 py-1.5 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", !brand ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted")}>All brands</button>
            {brands.map((item) => {
              const chosen = brand?.key === item.key;
              return (
                <button key={item.key} type="button" role="radio" aria-checked={chosen} onClick={() => setBrandKey(item.key)}
                  title={`${item.name}: ${item.platforms.map((platform) => (platform === "facebook" ? "Facebook" : "Instagram")).join(" and ")}`}
                  className={cn("flex max-w-60 items-center gap-1.5 rounded-full border py-1 pl-1 pr-3 text-xs font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", chosen ? "border-primary bg-primary/10 text-foreground ring-1 ring-primary" : "bg-background hover:bg-muted")}>
                  <BrandAvatar name={item.name} imageUrl={item.imageUrl} className="h-6 w-6" />
                  <span className="truncate">{item.name}</span>
                  <span className="flex shrink-0 items-center gap-0.5 text-muted-foreground">
                    {item.platforms.includes("facebook") && <Facebook className="h-3 w-3" aria-label="Facebook" />}
                    {item.platforms.includes("instagram") && <Instagram className="h-3 w-3" aria-label="Instagram" />}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">{monthCount(item)}</span>
                </button>
              );
            })}
          </div>
        )}
        <div className="flex flex-wrap items-center gap-3"><Select value={filter} onValueChange={setFilter}><SelectTrigger aria-label="Filter by category" className="w-full sm:w-72"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All categories</SelectItem><SelectItem value="unassigned">Unassigned</SelectItem>{SOCIAL_CATEGORIES.map((item) => <SelectItem value={item.id} key={item.id}><CategoryBadge value={item.id} /></SelectItem>)}</SelectContent></Select>{busy && <span role="status" className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Saving calendar…</span>}</div>
        <div className="overflow-x-auto rounded-lg border" aria-label="Publishing calendar"><div className="grid min-w-[770px] grid-cols-7">
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day) => <div key={day} className="border-b border-r bg-muted/40 p-2 text-center text-xs font-medium text-muted-foreground">{day}</div>)}
          {days.map((day) => {
            const key = format(day, "yyyy-MM-dd"); const items = entries.get(key) ?? []; const expanded = openDays.has(key);
            return <div key={key} data-calendar-day={key} aria-label={format(day, "MMMM d, yyyy")}
              onDragOver={(event) => { if (dragging && !busy) { event.preventDefault(); event.dataTransfer.dropEffect = "move"; setOver(key); } }}
              onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(null); }}
              onDrop={(event) => { event.preventDefault(); const entry = dragging; setDragging(null); setOver(null); if (entry) void move(entry, key); }}
              className={cn("min-h-36 min-w-0 border-b border-r p-2 transition-colors", !isSameMonth(day, month) && "bg-muted/20 text-muted-foreground", over === key && "bg-primary/10 ring-2 ring-inset ring-primary")}>
              <div className={cn("mb-2 grid h-6 w-6 place-items-center rounded-full text-xs", key === today && "bg-primary font-semibold text-primary-foreground")}>{format(day, "d")}</div>
              <div className="space-y-1.5">{(expanded ? items : items.slice(0, 3)).map((entry) => {
                const { post, variant } = entry; const meta = categoryMeta(post.category); const movable = canMove(post, canManage) && !busy;
                const editable = canEditPost(post.workflow_status, post.social_post_variants.some((item) => item.provider_post_id), canManage);
                const Icon = variant.platform === "facebook" ? Facebook : Instagram;
                const status = SOCIAL_STATUS_META[variant.publication_status as SocialWorkflowStatus]?.label ?? variant.publication_status;
                const account = variant.social_accounts;
                const content = <><p className={cn("truncate font-semibold", variant.publication_status === "canceled" && "line-through")}>{post.title}</p><p className="mt-0.5 flex min-w-0 items-center gap-1" title={account?.display_name}><BrandAvatar name={account?.display_name ?? ""} imageUrl={account?.profile_image_url ?? null} className="h-3.5 w-3.5 ring-1 ring-black/10" /><span className="truncate">{account?.display_name ?? "Unknown account"}</span></p><p className="mt-0.5 flex items-center gap-1"><Icon aria-label={variant.platform} className="h-3 w-3 shrink-0" />{formatSocialDate(variant.scheduled_for_utc!, timezone, { month: undefined, day: undefined, hour: "numeric", minute: "2-digit" })}</p><p className="mt-1 truncate">{meta?.label ?? "Unassigned"}</p><p>{status}</p></>;
                return <div key={variant.id} data-calendar-entry={variant.id} draggable={movable} title={moveBlockReason(post, canManage) ?? "Drag to another day to move all channels"}
                  onDragStart={(event) => { if (!movable) { event.preventDefault(); return; } event.dataTransfer.setData("text/plain", post.id); event.dataTransfer.effectAllowed = "move"; setDragging(entry); }}
                  onDragEnd={() => { setDragging(null); setOver(null); }}
                  style={{ backgroundColor: meta?.color ?? "#64748b", color: cardTextColor(meta?.color ?? "#64748b") }}
                  className={cn("relative rounded-md border border-black/10 text-[11px] shadow-sm transition-shadow hover:shadow-md", movable && "cursor-grab active:cursor-grabbing", dragging?.post.id === post.id && "opacity-50")}>
                  {editable ? <button type="button" className="w-full rounded bg-transparent p-2 pr-6 text-left text-inherit focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current" title={`Edit ${post.title}`} onClick={() => onEdit(post)}>{content}</button>
                    : variant.provider_permalink ? <a draggable={false} className="block rounded p-2 pr-6 text-inherit focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current" href={postLink(variant.provider_permalink, variant.platform) ?? "#"} target="_blank" rel="noreferrer">{content}</a> : <div className="p-2 pr-6">{content}</div>}
                  <button type="button" disabled={busy} aria-label={`Post options: ${post.title} (${variant.platform})`} onClick={() => organize(entry)} className="absolute right-0.5 top-0.5 rounded bg-transparent p-1 text-inherit hover:bg-black/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current"><MoreHorizontal className="h-4 w-4" /></button>
                </div>;
              })}{items.length > 3 && <button type="button" onClick={() => setOpenDays((current) => { const next = new Set(current); if (next.has(key)) next.delete(key); else next.add(key); return next; })} className="text-xs text-muted-foreground hover:text-foreground">{expanded ? "Show less" : `+${items.length - 3} more`}</button>}</div>
            </div>;
          })}
        </div></div>
      </CardContent>
    </Card>
    <Card className="shadow-none"><CardHeader><CardTitle className="text-base">Content mix · {format(month, "MMMM")}</CardTitle><p className="text-xs text-muted-foreground">{mix.total} unique posts in this month{brand ? ` for ${brand.name}` : ""} with the current brand, channel and status filters. Each post counts once across channels. Canceled posts are excluded; unassigned posts count toward the total. Category filtering only changes the calendar.</p></CardHeader><CardContent className="space-y-4">
      {!mix.total && <p className="text-sm text-muted-foreground">No dated posts this month. Schedule posts and assign categories to start tracking your mix.</p>}
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 xl:grid-cols-3">{SOCIAL_CATEGORIES.map((item) => {
        const count = mix.counts.get(item.id) ?? 0; const percent = mix.total ? Math.round(count / mix.total * 100) : 0;
        return <div key={item.id} title={item.description}><div className="flex items-start justify-between gap-2"><CategoryBadge value={item.id} /><span className="shrink-0 text-xs tabular-nums">{percent}% · {count}</span></div><div className="my-2 h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full" style={{ width: `${percent}%`, backgroundColor: item.color }} /></div><p className="text-[11px] text-muted-foreground">{item.target ? `Target ${item.target}` : "No fixed target"}</p></div>;
      })}</div>
      <p className="text-xs text-muted-foreground">Unassigned: {mix.counts.get("unassigned") ?? 0} posts. Targets are guidelines: your suggested mix totals 95–100%, leaving up to 5% for other categories.</p>
    </CardContent></Card>
    <Dialog open={!!organizing} onOpenChange={(open) => { if (!open && !busy) setOrganizing(null); }}><DialogContent><DialogHeader><DialogTitle>Organize post</DialogTitle><DialogDescription>{organizing?.post.title} · Category applies to all channels.</DialogDescription></DialogHeader>
      <CategorySelect value={category} onChange={setCategory} disabled={busy} /><Button onClick={saveCategory} disabled={busy || category === (organizing?.post.category ?? null)}>Save category</Button>
      {organizing && canMove(organizing.post, canManage) ? <div className="space-y-3 border-t pt-4"><Label htmlFor="move-post-date">Move to date</Label><Input id="move-post-date" type="date" value={targetDate} min={today} onChange={(event) => setTargetDate(event.target.value)} disabled={busy} /><p className="text-xs text-muted-foreground">All channels shift by the same number of days, preserving their times in {timezone}. Content and approval stay as they are.</p><Button variant="outline" onClick={() => void move(organizing, targetDate)} disabled={busy || !targetDate || targetDate === socialDay(organizing.variant.scheduled_for_utc!, timezone)}>Move post</Button></div>
        : organizing && <p className="text-xs text-muted-foreground">{moveBlockReason(organizing.post, canManage)}</p>}
    </DialogContent></Dialog>
  </div>;
}

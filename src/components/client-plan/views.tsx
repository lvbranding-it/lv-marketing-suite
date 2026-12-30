import { CalendarClock, Clapperboard, Images, Loader2 } from "lucide-react";
import { BrandAvatar } from "@/components/social/BrandChips";
import { useClientFeed } from "@/hooks/useClientPage";
import { clientGrid, postGroups, type ClientTile } from "@/lib/client-plan/view";
import { dayBrief, dayName, spanName, timeName, weekdays, type Words } from "@/lib/client-plan/words";
import { monthRows } from "@/lib/planner/calendar";
import { cn } from "@/lib/utils";
import type { ClientMonth, ClientPlan, ClientPost } from "../../../supabase/functions/_shared/social-client.ts";
import { monthOf } from "../../../supabase/functions/_shared/social-plan-rules.ts";
import { NetworkIcons, PostStill, PostTexts, ring, StateMark, Still, type ViewProps } from "./parts";

const Empty = ({ words }: { words: Words }) => <p className="rounded-xl border border-dashed bg-background px-6 py-14 text-center text-sm text-muted-foreground">{words.empty}</p>;
type MonthProps = ViewProps & { month: ClientMonth; posts: ClientPost[] };

/** The month's weeks, each with what it is about and its posts. */
export function PlanView({ month, posts, language, words, onOpen }: MonthProps) {
  const groups = postGroups(month, posts);
  if (!groups.length) return <Empty words={words} />;
  return (
    <div className="divide-y rounded-xl border bg-background">
      {groups.map((group) => (
        <section key={`${group.starts_on}${group.name}`} className="grid gap-x-10 gap-y-4 p-5 sm:p-7 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <header className="space-y-1 lg:pt-3">
            {group.name && <h3 className="text-balance text-lg font-semibold leading-snug">{group.name}</h3>}
            <p className={cn("text-sm", group.name ? "text-muted-foreground" : "font-medium")}>{spanName(group, language)}</p>
            <p className="text-sm text-muted-foreground">{words.posts(group.posts.length)}</p>
          </header>
          <ul className="-mx-3">
            {group.posts.map((post) => (
              <li key={post.id}>
                <button type="button" onClick={() => onOpen(post)} className={cn("flex w-full items-center gap-4 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-muted/70", ring)}>
                  <PostStill post={post} className="h-20 w-16 shrink-0 rounded-md" />
                  <span className="min-w-0 flex-1 space-y-1">
                    <span className="block text-sm text-muted-foreground">{dayBrief(post.day, language)}, {post.at ? timeName(post.at, language) : words.noTime}</span>
                    <span className="line-clamp-2 font-medium leading-snug">{post.title || words.formats[post.format]}</span>
                    <span className="flex flex-wrap items-center gap-x-3 gap-y-1"><StateMark state={post.state} words={words} /><NetworkIcons post={post} words={words} /></span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** The month as a calendar, Monday first. On a phone, the days that have something. */
export function CalendarView({ month, posts, language, words, onOpen, today }: MonthProps & { today: string }) {
  const on = (day: string) => posts.filter((post) => post.day === day);
  return (
    <>
      <div className="hidden overflow-hidden rounded-xl border bg-background md:block">
        <div aria-hidden className="grid grid-cols-7 border-b text-xs font-medium text-muted-foreground">{weekdays(language).map((name) => <span key={name} className="px-3 py-2.5">{name}</span>)}</div>
        <div className="grid grid-cols-7 gap-px bg-border">
          {monthRows(month.month).flat().map((day) => {
            const inside = monthOf(day) === month.month;
            const list = inside ? on(day) : [];
            return (
              <div key={day} role={list.length ? "group" : undefined} aria-label={list.length ? dayName(day, language) : undefined} className={cn("min-h-28 min-w-0 space-y-1 p-1.5", inside ? "bg-background" : "bg-muted/60")}>
                <span aria-hidden className={cn("grid h-6 w-6 place-items-center rounded-full text-xs tabular-nums", !inside && "text-muted-foreground/60", inside && day === today && "bg-primary font-semibold text-primary-foreground")}>{Number(day.slice(8))}</span>
                {list.map((post) => (
                  <button key={post.id} type="button" onClick={() => onOpen(post)} className={cn("block w-full overflow-hidden rounded-md border bg-background text-left transition-colors hover:border-foreground/30", ring)}>
                    <PostStill post={post} className="h-16 w-full" />
                    <span className="block space-y-0.5 p-1.5">
                      <span className="flex items-center justify-between gap-1 text-[11px] tabular-nums text-muted-foreground"><span className="truncate">{post.at ? timeName(post.at, language) : words.noTime}</span><StateMark state={post.state} words={words} short /></span>
                      <span className="line-clamp-2 break-words text-xs font-medium leading-snug">{post.title || words.formats[post.format]}</span>
                    </span>
                  </button>
                ))}
              </div>
            );
          })}
        </div>
      </div>
      <p className="mt-3 hidden flex-wrap gap-x-5 gap-y-1 md:flex">{(["published", "scheduled", "approved"] as const).filter((state) => posts.some((post) => post.state === state)).map((state) => <StateMark key={state} state={state} words={words} />)}</p>
      <div className="space-y-5 md:hidden">
        {!posts.length && <Empty words={words} />}
        {[...new Set(posts.map((post) => post.day))].map((day) => (
          <section key={day} className="space-y-2">
            <h3 className="flex items-center gap-2 text-sm font-semibold">{dayName(day, language)}{day === today && <span aria-hidden className="h-2 w-2 rounded-full bg-primary" />}</h3>
            {on(day).map((post) => (
              <button key={post.id} type="button" onClick={() => onOpen(post)} className={cn("flex w-full items-center gap-3 rounded-xl border bg-background p-2.5 text-left", ring)}>
                <PostStill post={post} className="h-16 w-14 shrink-0 rounded-md" />
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>{post.at ? timeName(post.at, language) : words.noTime}</span><StateMark state={post.state} words={words} /></span>
                  <span className="line-clamp-2 text-sm font-medium leading-snug">{post.title || words.formats[post.format]}</span>
                </span>
              </button>
            ))}
          </section>
        ))}
      </div>
    </>
  );
}

/** Every post of the month with its words in full. */
export function CopyView({ posts, language, words, onOpen }: Omit<MonthProps, "month">) {
  if (!posts.length) return <Empty words={words} />;
  return (
    <div className="divide-y rounded-xl border bg-background">
      {posts.map((post) => (
        <article key={post.id} className="grid gap-x-10 gap-y-5 p-5 sm:p-7 lg:grid-cols-[15rem_minmax(0,1fr)]">
          <header className="flex gap-4 lg:block lg:space-y-3">
            <button type="button" aria-label={`${words.seePost}: ${post.title}`} onClick={() => onOpen(post)} className={cn("h-fit shrink-0 overflow-hidden rounded-lg lg:w-full", ring)}><PostStill post={post} className="h-28 w-[5.5rem] lg:h-auto lg:aspect-[4/5] lg:w-full" /></button>
            <div className="min-w-0 space-y-1">
              <p className="text-sm text-muted-foreground">{dayBrief(post.day, language)}, {post.at ? timeName(post.at, language) : words.noTime}</p>
              <h3 className="text-balance font-semibold leading-snug">{post.title || words.formats[post.format]}</h3>
              <StateMark state={post.state} words={words} />
            </div>
          </header>
          <PostTexts post={post} words={words} />
        </article>
      ))}
    </div>
  );
}

function GridTile({ tile, language, words, onOpen }: ViewProps & { tile: ClientTile }) {
  const Format = tile.format === "carousel" ? Images : tile.format === "reel" ? Clapperboard : null;
  const frame = "group relative block aspect-[3/4] w-full overflow-hidden bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";
  const name = `${tile.caption.split("\n")[0].slice(0, 80)}, ${dayBrief(tile.day, language)}`;
  const inside = (
    <>
      <Still imageUrl={tile.imageUrl} videoUrl={tile.videoUrl} format={tile.format} className="h-full w-full" />
      {Format && <Format aria-hidden className="absolute right-1.5 top-1.5 h-4 w-4 text-white drop-shadow-[0_1px_2px_rgb(0_0_0/0.7)]" />}
      {tile.planned && <span className="absolute inset-x-0 bottom-0 flex items-center gap-1 bg-green-500 px-1.5 py-1 text-[10px] font-semibold text-green-950 sm:text-[11px]"><CalendarClock aria-hidden className="h-3 w-3 shrink-0" /><span className="truncate">{dayBrief(tile.day, language)}</span></span>}
    </>
  );
  if (tile.planned) return <button type="button" aria-label={name} onClick={() => onOpen(tile.planned!)} className={frame}>{inside}</button>;
  if (tile.link) return <a href={tile.link} target="_blank" rel="noopener noreferrer" aria-label={`${words.seePostOn("Instagram")}: ${name}`} className={frame}>{inside}</a>;
  return <div role="img" aria-label={name} className={frame}>{inside}</div>;
}

/** Their Instagram as it will look: what is planned on top of what is online. */
export function InstagramView({ token, plan, language, words, onOpen }: ViewProps & { token: string; plan: ClientPlan }) {
  const feed = useClientFeed(token, true);
  const profile = feed.data?.profile;
  const tiles = clientGrid(plan, feed.data ?? null);
  const compact = new Intl.NumberFormat(language === "en" ? "en-US" : "es-US", { notation: "compact", maximumFractionDigits: 1 });
  return (
    <div className="mx-auto max-w-xl space-y-3">
      <p className="text-sm text-muted-foreground">{!feed.isLoading && !feed.data ? words.grid.offline : words.grid.planned}</p>
      <section aria-label="Instagram" className="overflow-hidden rounded-xl border bg-background">
        <header className="space-y-3 p-4 sm:p-5">
          <div className="flex items-center gap-4">
            <BrandAvatar name={plan.brand.name} imageUrl={profile?.pictureUrl ?? plan.brand.imageUrl} className="h-16 w-16 text-lg sm:h-20 sm:w-20" />
            <div className="min-w-0 space-y-2">
              <p className="truncate font-semibold">{profile?.username ?? plan.brand.name}</p>
              {profile && (
                <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {(["posts", "followers", "following"] as const).map((key) => profile[key] != null && <div key={key} className="flex gap-1"><dd className="font-semibold tabular-nums">{compact.format(profile[key])}</dd><dt className="text-muted-foreground">{words.grid[key]}</dt></div>)}
                </dl>
              )}
            </div>
          </div>
          {profile && (profile.name || profile.biography) && <div className="text-sm leading-5">{profile.name && <p className="font-semibold">{profile.name}</p>}{profile.biography && <p className="whitespace-pre-line break-words">{profile.biography}</p>}</div>}
        </header>
        {tiles.length > 0 && <div className="grid grid-cols-3 gap-0.5 border-t pt-0.5">{tiles.map((tile) => <GridTile key={tile.key} tile={tile} language={language} words={words} onOpen={onOpen} />)}</div>}
        {feed.isLoading ? <p role="status" className="flex items-center justify-center gap-2 border-t p-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />{words.grid.loading}</p>
          : !tiles.length && <p className="border-t p-10 text-center text-sm text-muted-foreground">{words.grid.empty}</p>}
      </section>
    </div>
  );
}

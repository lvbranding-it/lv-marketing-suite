import { useState } from "react";
import { ArrowRight, Bot, CalendarDays, ChevronRight, ExternalLink, Loader2, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePieces } from "@/hooks/useMasterPlanner";
import { monthLabel, monthOf, monthSpan, nextStep, openWeeks, overlaps, planOver, shortPeriod } from "@/lib/planner/calendar";
import { dayLabel, periodLabel, timeLabel, type Plan, type Progress } from "@/lib/planner/plan";
import { canEditPost, postLink } from "@/lib/socialPublisher";
import { cn } from "@/lib/utils";
import { monthsOf, type PlanLevel, type Span } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import { ProposalBody, ProposalButtons, proposalText } from "./BossProposal";
import CopyPanel, { WriterStatus } from "./CopyPanel";
import { LookBadge, LOOKS } from "./looks";
import { NetworkChips } from "./networks";
import PostPanel from "./PostPanel";
import SavedText from "./SavedText";
import { isNamed, placeOf, type Board, type Card } from "./usePlannerBoard";

const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const DIRECTION = [
  { field: "objective", label: "Objective", placeholder: "What should change for people, and for the brand" },
  { field: "audience", label: "Audience", placeholder: "Who it speaks to, and what they are living now" },
  { field: "message", label: "Key message", placeholder: "The one thing to remember" },
  { field: "success", label: "Success looks like", placeholder: "What you will look at to know it worked" },
] as const;

/** How far a plan has come, in words and as a bar. */
export function ProgressLine({ progress }: { progress: Progress }) {
  const { total, ready, scheduled, published } = progress;
  if (!total) return <p className="text-xs text-muted-foreground">No posts yet</p>;
  const part = (count: number) => `${(count / total) * 100}%`;
  return (
    <div className="space-y-1">
      <div aria-hidden className="relative h-1.5 overflow-hidden rounded-full bg-muted">
        <span className="absolute inset-y-0 left-0 bg-amber-300" style={{ width: part(ready) }} /><span className="absolute inset-y-0 left-0 bg-blue-400" style={{ width: part(scheduled) }} /><span className="absolute inset-y-0 left-0 bg-emerald-500" style={{ width: part(published) }} />
      </div>
      <p className="text-xs tabular-nums text-muted-foreground">
        {total} {total === 1 ? "post" : "posts"}{published ? `, ${published} published` : ""}{scheduled > published ? `, ${scheduled - published} on air` : ""}{ready > scheduled ? `, ${ready - scheduled} ready` : ""}
      </p>
    </div>
  );
}

/** Where the selection sits, from the goal down. Each step opens the one above. */
function Path({ board }: { board: Board }) {
  const { selection, select, goal, month } = board;
  const card = selection.kind === "post" ? board.cards.find((item) => item.id === selection.id) : undefined;
  const week = selection.kind === "post" && card?.piece ? board.planById.get(card.piece.plan_id) : undefined;
  const steps: { label: string; onClick?: () => void }[] = [];
  if (goal) steps.push({ label: "Goal", onClick: () => select({ kind: "goal", id: goal.id }) });
  if (selection.kind !== "goal") steps.push({ label: monthLabel(month).split(" ")[0], onClick: () => select({ kind: "month" }) });
  if (week) steps.push({ label: shortPeriod(week), onClick: () => select({ kind: "week", id: week.id }) });
  if (selection.kind !== "goal" && selection.kind !== "month") steps.push({ label: selection.kind === "week" ? "Week" : selection.kind === "day" || selection.kind === "gap" ? "New" : "Post" });
  return (
    <nav aria-label="Where this sits" className="flex min-w-0 flex-wrap items-center gap-1 text-xs text-muted-foreground">
      {steps.map((step, index) => (
        <span key={index} className="flex items-center gap-1">
          {index > 0 && <ChevronRight aria-hidden className="h-3 w-3" />}
          {step.onClick && index < steps.length - 1 ? <button type="button" className={cn("rounded underline-offset-4 hover:text-foreground hover:underline", ring)} onClick={step.onClick}>{step.label}</button> : <span className="font-medium text-foreground">{step.label}</span>}
        </span>
      ))}
    </nav>
  );
}

/** A post in a list: when, what and how it is going. */
function CardRow({ card, board }: { card: Card; board: Board }) {
  const { icon: Icon, className } = LOOKS[card.status.look];
  return (
    <li>
      <button type="button" onClick={() => board.select({ kind: card.piece ? "post" : "air", id: card.id })} className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sm transition-colors hover:bg-muted", ring)}>
        <span title={card.status.label} className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-md border", className)}><Icon className="h-3.5 w-3.5" aria-label={card.status.label} /></span>
        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{card.title}</span><span className="block text-xs text-muted-foreground">{dayLabel(card.day)}{card.at && `, ${timeLabel(card.at)}`}</span></span>
      </button>
    </li>
  );
}

const BossButton = ({ children, disabled, onClick }: { children: React.ReactNode; disabled?: boolean; onClick: () => void }) => <Button className="h-auto min-h-10 w-full whitespace-normal" disabled={disabled} onClick={onClick}><Bot className="mr-2 h-4 w-4 shrink-0" />{children}</Button>;

/** A goal, a month's theme or a week: what it is for, what BOSS can do next, and what is inside. */
function PlanPanel({ board, plan }: { board: Board; plan: Plan }) {
  const { today, plans, pieces, cards, writer } = board;
  const isWeek = plan.level === "batch";
  const week = usePieces(isWeek ? plan.id : null);
  const [writing, setWriting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const mine = cards.filter((card) => card.piece?.plan_id === plan.id);
  const span = plan.level === "theme" ? board.span : plan;
  const step = nextStep(plan.level, { ...span, id: plan.id }, plans, pieces, today);
  const [direction, setDirection] = useState<boolean | null>(null);
  // Once there is something inside, that is the work: the direction folds away until it is asked for.
  const open = direction ?? !(isWeek ? mine.length : plans.some((item) => item.parent_id === plan.id));
  const name = isNamed(plan) ? plan.name : "";
  const askCopy = (target: Plan) => { if (target.id === plan.id) setWriting(true); else { board.showDay(target.starts_on); board.select({ kind: "week", id: target.id }); } };
  const toWrite = (week.data ?? []).map(board.free).filter((piece) => !piece.post_id);
  return (
    <>
      <div className="space-y-2">
        <div className="flex items-start gap-1">
          <SavedText key={plan.id} aria-label="Name" value={name} maxLength={160} placeholder={isWeek ? "What is this week about?" : plan.level === "theme" ? "What is this month about?" : "What is the goal?"} onSave={(value) => void board.savePlan(plan, { name: value })} rows={1} className="-mx-2 border-transparent px-2 py-1 text-lg font-semibold leading-snug shadow-none hover:border-input focus-visible:border-input" />
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-9 w-9 shrink-0" aria-label="More for this plan"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end"><DropdownMenuItem onSelect={() => board.edit({ level: plan.level, plan, span: plan })}><CalendarDays className="mr-2 h-4 w-4" />Change its dates</DropdownMenuItem><DropdownMenuItem className="text-destructive" onSelect={() => setRemoving(true)}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
        </div>
        <p className="text-sm text-muted-foreground">{periodLabel(plan.starts_on, plan.ends_on)}</p>
        <ProgressLine progress={board.progressIn(isWeek ? plan : span)} />
      </div>

      {writing ? (
        <section aria-label="Write the copy" className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
          <div className="flex items-center justify-between gap-2"><h3 className="text-sm font-medium">Write the copy with BOSS</h3><Button size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setWriting(false)}>Close</Button></div>
          {week.isLoading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : <CopyPanel plan={plan} pieces={toWrite} writer={writer} projectId={board.projectId} choice={board.choice} onRemember={board.remember} />}
        </section>
      ) : step?.task === "themes" ? <BossButton onClick={() => board.askBoss("themes", plan)}>{step.count === 1 ? "Propose the month not planned yet" : `Propose the ${step.count} months not planned yet`}</BossButton>
        : step?.task === "batches" ? <BossButton onClick={() => board.askBoss("batches", plan)}>{step.count === 1 ? "Propose the week not planned yet" : `Propose the ${step.count} weeks not planned yet`}</BossButton>
          : step?.task === "pieces" ? <BossButton onClick={() => board.askBoss("pieces", step.week)}>Propose the posts{step.week.id === plan.id ? "" : ` for ${shortPeriod(step.week)}`}</BossButton>
            : step?.task === "copy" ? <BossButton disabled={writer.progress !== null} onClick={() => askCopy(step.week)}>{step.week.id === plan.id ? `Write the missing copy in ${step.count} ${step.count === 1 ? "post" : "posts"}` : `Write the copy for ${shortPeriod(step.week)}`}</BossButton>
              : null}
      {isWeek && <WriterStatus writer={writer} />}

      {isWeek ? (
        <section className="space-y-1">
          <div className="flex items-center justify-between"><h3 className="text-sm font-medium">Posts</h3>
            <div className="flex">
              {mine.length > 0 && step?.task !== "pieces" && <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => board.askBoss("pieces", plan)}><Bot className="mr-1 h-3.5 w-3.5" />More ideas</Button>}
              {mine.length > 0 && step?.task !== "copy" && !writing && toWrite.length > 0 && <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => setWriting(true)}><Pencil className="mr-1 h-3.5 w-3.5" />Change the copy</Button>}
              <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => board.select({ kind: "day", day: firstFree(plan, cards) })}><Plus className="mr-1 h-3.5 w-3.5" />Post</Button>
            </div>
          </div>
          {mine.length ? <ul className="-mx-2">{mine.map((card) => <CardRow key={card.id} card={card} board={board} />)}</ul> : <p className="text-sm text-muted-foreground">No posts yet. Let BOSS propose them, or click a day on the calendar.</p>}
        </section>
      ) : <Inside board={board} plan={plan} span={span} />}

      <section className="space-y-3 border-t pt-3">
        <div className="flex items-start gap-2">
          <button type="button" aria-expanded={open} onClick={() => setDirection(!open)} className={cn("flex min-w-0 flex-1 items-start gap-2 rounded-lg text-left text-sm", ring)}>
            <ChevronRight className={cn("mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-90")} />
            <span className="min-w-0 flex-1"><span className="font-medium">Direction</span>{!open && <span className="line-clamp-3 text-muted-foreground">{plan.objective || "No objective yet. With one, BOSS knows what this is for."}</span>}</span>
          </button>
          <Button size="sm" variant="ghost" className="h-7 shrink-0 text-xs" onClick={() => board.askBoss("direction", plan)}><Bot className="mr-1 h-3.5 w-3.5" />Write it</Button>
        </div>
        {open && (
          <div className="space-y-3">
            {DIRECTION.map(({ field, label, placeholder }) => (
              <div key={field} className="space-y-1"><Label htmlFor={`plan-${field}`} className="text-xs font-normal text-muted-foreground">{label}</Label><SavedText key={plan.id} id={`plan-${field}`} rows={2} value={plan[field]} maxLength={field === "objective" ? 4_000 : 2_000} placeholder={placeholder} onSave={(value) => void board.savePlan(plan, { [field]: value })} /></div>
            ))}
            <div className="space-y-1"><Label htmlFor="plan-notes" className="text-xs font-normal text-muted-foreground">Production notes</Label><SavedText key={plan.id} id="plan-notes" rows={1} value={plan.notes} maxLength={8_000} placeholder="Templates, music, what is paused" onSave={(notes) => void board.savePlan(plan, { notes })} /></div>
          </div>
        )}
      </section>
      <section className="space-y-2 border-t pt-3"><h3 className="text-sm font-medium">Networks</h3><NetworkChips value={plan.networks} onChange={(networks) => void board.savePlan(plan, { networks })} /></section>

      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete "{plan.name}"?</AlertDialogTitle><AlertDialogDescription>{isWeek ? `Its ${mine.length} ${mine.length === 1 ? "post" : "posts"} and their copy leave the plan and cannot be brought back. The posts already made stay in Content, and what is in the Calendar still goes out.` : plan.level === "theme" ? "Only the month's theme and its direction. The weeks and the posts stay. This cannot be undone." : "Only the goal and its direction. The months, the weeks and the posts stay. This cannot be undone."}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => void board.removePlan(plan)}>Delete</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** The first day of a week with no post, or its first day. */
function firstFree(plan: Plan, cards: Card[]) {
  for (let day = plan.starts_on; day <= plan.ends_on;) {
    if (!cards.some((card) => card.day === day)) return day;
    day = new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
  }
  return plan.starts_on;
}

/** The months of a goal, or the weeks of a month. */
function Inside({ board, plan, span }: { board: Board; plan: Plan | null; span: Span }) {
  const goal = plan?.level === "goal";
  const rows = goal
    ? monthsOf(span).map((item) => { const theme = planOver("theme", item, board.plans); return { key: item.starts_on, when: monthLabel(monthOf(item.starts_on)), name: theme && isNamed(theme) ? theme.name : "No theme yet", set: Boolean(theme && isNamed(theme)), progress: board.progressIn(monthSpan(monthOf(item.starts_on))), open: () => { board.showMonth(monthOf(item.starts_on)); board.select({ kind: "month" }); } }; })
    : [...board.plans.filter((item) => item.level === "batch" && overlaps(item, span)).map((item) => ({ key: item.id, starts_on: item.starts_on, when: shortPeriod(item), name: isNamed(item) ? item.name : "No focus yet", set: isNamed(item), progress: board.progressIn(item), open: () => board.select({ kind: "week", id: item.id }) })),
      ...openWeeks(span, board.plans, board.today).map((item) => ({ key: item.starts_on, starts_on: item.starts_on, when: shortPeriod(item), name: "Not planned yet", set: false, progress: null, open: () => board.select({ kind: "gap", ...item }) }))].sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-medium">{goal ? "Months" : "Weeks"}</h3>
      <ul className="-mx-2">
        {rows.map((row) => (
          <li key={row.key}>
            <button type="button" onClick={row.open} className={cn("block w-full space-y-1 rounded-lg px-2 py-2 text-left transition-colors hover:bg-muted", ring)}>
              <span className="flex items-baseline justify-between gap-3 text-sm"><span className={cn("min-w-0 font-medium", !row.set && "font-normal text-muted-foreground")}>{row.name}</span><span className="shrink-0 text-xs text-muted-foreground">{row.when}</span></span>
              {row.progress && row.progress.total > 0 && <ProgressLine progress={row.progress} />}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A month nobody has given a theme, or days nobody has planned. */
function EmptyPlace({ board, level, span }: { board: Board; level: Exclude<PlanLevel, "goal">; span: Span }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const isMonth = level === "theme";
  const run = async (work: () => Promise<void>) => { setBusy(true); await board.attempt(work); setBusy(false); };
  const start = () => run(async () => { const plan = isMonth ? await board.themeFor(name) : await board.addPlan(level, span, { name }); if (!isMonth) board.select({ kind: "week", id: plan.id }); });
  const goal = board.goal;
  return (
    <>
      <div className="space-y-1"><h2 className="text-lg font-semibold">{isMonth ? monthLabel(board.month) : shortPeriod(span)}</h2><p className="text-sm text-muted-foreground">{isMonth ? "This month has no theme yet." : "Nobody has planned these days yet."}</p></div>
      {isMonth && goal && overlaps(goal, span) ? <BossButton onClick={() => board.askBoss("themes", goal)}>Propose the themes for this goal</BossButton>
        : <BossButton disabled={busy} onClick={() => void run(async () => { board.askBoss(isMonth ? "batches" : "pieces", isMonth ? await board.themeFor() : await board.addPlan("batch", span)); })}>{isMonth ? "Propose the weeks of this month" : "Propose posts for these days"}</BossButton>}
      <form className="space-y-1.5" onSubmit={(event) => { event.preventDefault(); void start(); }}>
        <Label htmlFor="place-name" className="text-xs">{isMonth ? "Or say what the month is about" : "Or say what these days are about"}</Label>
        <div className="flex gap-2"><Input id="place-name" value={name} maxLength={160} placeholder={isMonth ? "Begin again" : "The first week of the year"} onChange={(event) => setName(event.target.value)} /><Button type="submit" variant="outline" className="shrink-0" disabled={busy || !name.trim()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save"}</Button></div>
      </form>
      {isMonth ? <Inside board={board} plan={null} span={span} /> : <Button variant="link" className="h-auto justify-start p-0 text-xs" onClick={() => board.edit({ level: "batch", plan: null, span })}>Choose other dates</Button>}
    </>
  );
}

/** The time the plan's posts go out most often. */
function usualTime(cards: Card[]) {
  const times = new Map<string, number>();
  for (const card of cards) if (card.piece && card.at) times.set(card.at.slice(0, 5), (times.get(card.at.slice(0, 5)) ?? 0) + 1);
  return [...times].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
}

/** A day: what goes out, and a quick way to add to it. */
function DayPanel({ board, day }: { board: Board; day: string }) {
  const items = board.cards.filter((card) => card.day === day);
  const [theme, setTheme] = useState("");
  const [at, setAt] = useState(() => usualTime(board.cards));
  const [busy, setBusy] = useState(false);
  const add = async () => { setBusy(true); await board.addPost(day, { theme: theme.trim(), at: at || null }); setBusy(false); };
  return (
    <>
      <h2 className="text-lg font-semibold">{dayLabel(day)}</h2>
      {items.length > 0 && <ul className="-mx-2">{items.map((card) => <CardRow key={card.id} card={card} board={board} />)}</ul>}
      <form className="space-y-3 rounded-xl border p-3" onSubmit={(event) => { event.preventDefault(); if (!busy) void add(); }}>
        <h3 className="text-sm font-medium">{items.length ? "Add another post" : "Add a post"}</h3>
        <div className="space-y-1"><Label htmlFor="new-theme" className="text-xs">What does it say?</Label><Input id="new-theme" value={theme} maxLength={300} placeholder="The idea in a few words" onChange={(event) => setTheme(event.target.value)} /></div>
        <div className="flex items-end gap-2"><div className="flex-1 space-y-1"><Label htmlFor="new-at" className="text-xs">Time</Label><Input id="new-at" type="time" value={at} onChange={(event) => setAt(event.target.value)} /></div><Button type="submit" disabled={busy}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Plus className="mr-1.5 h-4 w-4" />}Add post</Button></div>
      </form>
    </>
  );
}

/** A real post that was not made from the plan. It fills its day here, and it is changed in its own place. */
function AirPanel({ board, card }: { board: Board; card: Card }) {
  const post = card.post!;
  const editable = canEditPost(post.workflow_status, post.social_post_variants.some((variant) => variant.provider_post_id), board.canManage);
  const picture = post.social_post_variants.flatMap((variant) => variant.social_post_assets ?? [])[0];
  return (
    <>
      <div className="space-y-2"><LookBadge status={card.status} /><h2 className="text-lg font-semibold leading-snug">{card.title}</h2><p className="text-sm text-muted-foreground">{dayLabel(card.day)}{card.at && `, ${timeLabel(card.at)}`}. This post was made outside the plan, and it is in the Calendar.</p></div>
      {picture && <div className="overflow-hidden rounded-lg bg-muted">{picture.media_type === "video" && !picture.thumbnail_url ? <video src={picture.public_url} muted className="max-h-72 w-full object-contain" /> : <img src={picture.thumbnail_url ?? picture.public_url} alt="" className="max-h-72 w-full object-contain" />}</div>}
      <p className="line-clamp-6 whitespace-pre-line text-sm">{post.social_post_variants.find((variant) => variant.caption)?.caption}</p>
      <div className="flex flex-wrap gap-2">
        {editable && <Button variant="outline" onClick={() => board.onOpenPost(post)}><Pencil className="mr-1.5 h-4 w-4" />Open the post</Button>}
        {post.social_post_variants.filter((variant) => variant.provider_permalink).map((variant) => <Button key={variant.id} variant="outline" asChild><a href={postLink(variant.provider_permalink, variant.platform) ?? "#"} target="_blank" rel="noreferrer">See it on {variant.platform === "facebook" ? "Facebook" : "Instagram"}<ExternalLink className="ml-1.5 h-3.5 w-3.5" /></a></Button>)}
      </div>
    </>
  );
}

function BossPanel({ board }: { board: Board }) {
  const { proposal, brand, setup, projectId } = board;
  const { plan, task } = proposal.request!;
  const text = proposalText(task);
  return (
    <>
      <div className="space-y-1"><h2 className="flex items-center gap-2 text-lg font-semibold"><Bot className="h-5 w-5 shrink-0 text-primary" />{text.title}</h2>
        {plan && <p className="text-sm font-medium">{isNamed(plan) ? `${plan.name}, ` : ""}{shortPeriod(plan)}</p>}
        <p className="text-sm text-muted-foreground">{proposal.reply && task !== "direction" ? `Nothing is saved yet. ${task === "themes" ? "Leave out" : "It is drawn on the calendar too: leave out"} what you do not want, then add the rest.` : text.about}</p></div>
      <ProposalBody proposal={proposal} brandName={brand.name} columns={setup.columns} projectId={projectId} />
      <div className="sticky bottom-0 -mx-4 -mb-4 flex flex-wrap justify-end gap-2 border-t bg-background px-4 py-3"><ProposalButtons proposal={proposal} onCancel={() => { proposal.close(); board.setBossOpen(false); }} onKept={() => { if (plan) { if (plan.level !== "goal") board.showDay(plan.starts_on); board.select(placeOf(plan)); } }} /></div>
    </>
  );
}

/** One place for whatever is selected on the calendar. */
export default function PlannerPanel({ board }: { board: Board }) {
  const { selection, proposal, plans } = board;
  const card = selection.kind === "post" || selection.kind === "air" ? board.cards.find((item) => item.id === selection.id) : undefined;
  const plan = selection.kind === "goal" || selection.kind === "week" ? plans.find((item) => item.id === selection.id) : null;
  const boss = proposal.request && board.bossOpen;
  const body = boss ? <BossPanel board={board} />
    : selection.kind === "post" && card?.piece ? <PostPanel key={card.id} board={board} card={card} piece={card.piece} />
      : selection.kind === "air" && card ? <AirPanel board={board} card={card} />
        : selection.kind === "day" ? <DayPanel key={selection.day} board={board} day={selection.day} />
          : selection.kind === "gap" ? <EmptyPlace key={selection.starts_on} board={board} level="batch" span={selection} />
            : plan ? <PlanPanel key={plan.id} board={board} plan={plan} />
              : board.theme ? <PlanPanel key={board.theme.id} board={board} plan={board.theme} />
                : <EmptyPlace key={board.month} board={board} level="theme" span={board.span} />;
  return (
    <div className="space-y-4">
      {!boss && <Path board={board} />}
      {!boss && proposal.request && (
        <button type="button" onClick={() => board.setBossOpen(true)} className={cn("flex w-full items-center gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-left text-sm", ring)}>
          {proposal.thinking ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" /> : <Bot className="h-4 w-4 shrink-0 text-primary" />}<span className="min-w-0 flex-1">{proposal.thinking ? "BOSS is preparing a proposal" : "BOSS's proposal is waiting for you"}</span><ArrowRight className="h-4 w-4 shrink-0" />
        </button>
      )}
      {body}
    </div>
  );
}

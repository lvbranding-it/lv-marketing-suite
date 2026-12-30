import { useState } from "react";
import { CalendarRange, Check, ChevronLeft, ChevronRight, FileInput, Flag, Hourglass, Link2, Loader2, PanelRight, Plus, RotateCcw, Settings2, Share2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import BrandChips from "@/components/social/BrandChips";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useClientPageStatus } from "@/hooks/useClientPage";
import { usePlanner } from "@/hooks/useMasterPlanner";
import type { SocialAccount, SocialPost } from "@/hooks/useSocialPublisher";
import { monthLabel, monthOf, overlaps, shiftMonth } from "@/lib/planner/calendar";
import { dayLabel, newPeriod, periodLabel, timeLabel, type Plan, type PlanPiece } from "@/lib/planner/plan";
import type { SocialBrand } from "@/lib/socialBrands";
import { cn } from "@/lib/utils";
import { WriterStatus } from "./CopyPanel";
import CopyTable from "./CopyTable";
import ImportDialog from "./ImportDialog";
import { Legend } from "./looks";
import PieceTable from "./PieceTable";
import PlanDialog from "./PlanDialog";
import PlannerCalendar from "./PlannerCalendar";
import PlannerPanel, { ProgressLine } from "./PlannerPanel";
import PostDialog from "./PostDialog";
import SendDialog from "./SendDialog";
import SetupDialog from "./SetupDialog";
import ShareDialog from "./ShareDialog";
import { isNamed, placeOf, usePlannerBoard, type Board, type BoardInput } from "./usePlannerBoard";

const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
type BrandProps = Omit<BoardInput, "data"> & { canLinkProjects: boolean };

/**
 * Where a brand prepares what it wants to say. The calendar is the plan: a goal
 * over it, a theme on each month, a focus on each week and the posts on their
 * days. Nothing here is published. A post leaves for the Calendar once it is
 * ready, and approved when it has to be.
 */
export default function MasterPlanner({ brands, brandKey, onBrandChange, onCreatePost, ...rest }: Omit<BrandProps, "brand" | "onCreatePost"> & {
  brands: SocialBrand[]; brandKey: string; onBrandChange: (key: string) => void;
  accounts: SocialAccount[]; posts: SocialPost[];
  onCreatePost: (piece: PlanPiece, plan: Plan, brand: SocialBrand) => void;
}) {
  const brand = brands.find((item) => item.key === brandKey) ?? brands[0];
  if (!brand) return <p className="rounded-xl border border-dashed bg-background p-8 text-center text-sm text-muted-foreground">Connect an account in Connections first. Each brand has its own plan.</p>;
  return (
    <div className="space-y-4">
      <BrandChips brands={brands} value={brand.key} onChange={onBrandChange} allowAll={false} countLabel="Posts on air"
        count={(item) => rest.posts.filter((post) => post.workflow_status === "scheduled" && post.social_post_variants.some((variant) => item.accountIds.includes(variant.social_account_id))).length} />
      <BrandPlanner key={brand.key} brand={brand} {...rest} onCreatePost={(piece, plan) => onCreatePost(piece, plan, brand)} />
    </div>
  );
}

function BrandPlanner(props: BrandProps) {
  const planner = usePlanner(props.brand.key);
  if (planner.isLoading) return <div className="grid min-h-52 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;
  if (!planner.data) return <div role="alert" className="space-y-3 rounded-xl border bg-background p-6 text-sm"><p>{planner.error instanceof Error ? planner.error.message : "The planner could not be loaded."}</p><Button size="sm" variant="outline" onClick={() => void planner.refetch()}>Try again</Button></div>;
  return <PlannerBoard {...props} data={planner.data} />;
}

/** What everything below works for, always in sight. */
function GoalStrip({ board }: { board: Board }) {
  const { goal, selection, select, today } = board;
  const others = board.plans.filter((plan) => plan.level === "goal" && plan.id !== goal?.id && overlaps(plan, board.span));
  if (!goal) return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed bg-background px-4 py-3">
      <Flag className="h-4 w-4 shrink-0 text-muted-foreground" />
      <p className="min-w-0 flex-1 basis-60 text-sm text-muted-foreground">No goal covers {monthLabel(board.month)} yet. With one, every month and week has something to work for.</p>
      <Button size="sm" variant="outline" onClick={() => board.edit({ level: "goal", plan: null, span: newPeriod("goal", [], null, board.span.starts_on < today ? today : board.span.starts_on) })}><Plus className="mr-1.5 h-4 w-4" />Set a goal</Button>
    </div>
  );
  return (
    <div className="flex flex-wrap items-stretch gap-2">
      {[goal, ...others].map((item) => {
        const chosen = selection.kind === "goal" && selection.id === item.id;
        return (
          <button key={item.id} type="button" aria-pressed={chosen} onClick={() => select({ kind: "goal", id: item.id })} className={cn("flex min-w-0 flex-1 basis-72 items-center gap-3 rounded-xl border bg-background px-4 py-3 text-left transition-colors hover:border-primary/50", ring, chosen && "border-primary ring-1 ring-primary")}>
            <Flag className="h-4 w-4 shrink-0 text-primary" />
            <span className="min-w-0 flex-1"><span className="flex flex-wrap items-baseline gap-x-2"><span className="font-medium">{item.name}</span><span className="text-xs text-muted-foreground">{periodLabel(item.starts_on, item.ends_on)}</span></span><span className="line-clamp-1 text-sm text-muted-foreground">{item.objective || "No objective yet. Open it to write one with BOSS."}</span></span>
            <span className="hidden w-48 shrink-0 md:block"><ProgressLine progress={board.progressIn(item)} /></span>
          </button>
        );
      })}
    </div>
  );
}

const notice = "flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2.5 text-sm";
/** What waits for someone, before the calendar. */
function Notices({ board, writing }: { board: Board; writing: boolean }) {
  const { cards, matches, canApprove } = board;
  const [linking, setLinking] = useState(false);
  const waiting = cards.filter((card) => card.piece && card.status.look === "review");
  const back = cards.filter((card) => card.piece && card.status.look === "changes");
  return (
    <>
      {writing && <WriterStatus writer={board.writer} />}
      {canApprove && waiting.length > 0 && (
        <div className={cn(notice, "border-violet-300 bg-violet-50 text-violet-950 dark:border-violet-400/40 dark:bg-violet-400/10 dark:text-violet-100")}>
          <Hourglass className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1 basis-60">{waiting.length === 1 ? `"${waiting[0].title}" is waiting for your approval.` : `${waiting.length} posts are waiting for your approval.`}</span>
          <Button size="sm" variant="outline" className="bg-background text-foreground" onClick={() => board.setSending(waiting[0])}><Check className="mr-1.5 h-4 w-4" />Review {waiting.length === 1 ? "it" : "the first one"}</Button>
        </div>
      )}
      {!canApprove && back.length > 0 && (
        <div className={cn(notice, "border-orange-300 bg-orange-50 text-orange-950 dark:border-orange-400/40 dark:bg-orange-400/10 dark:text-orange-100")}>
          <RotateCcw className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1 basis-60">{back.length === 1 ? `"${back[0].title}" came back with changes.` : `${back.length} posts came back with changes.`}</span>
          <Button size="sm" variant="outline" className="bg-background text-foreground" onClick={() => { board.showDay(back[0].day); board.openPost(back[0].id); }}>See {back.length === 1 ? "it" : "the first one"}</Button>
        </div>
      )}
      {matches.length > 0 && (
        <div className={cn(notice, "border-blue-300 bg-blue-50 text-blue-950 dark:border-blue-400/40 dark:bg-blue-400/10 dark:text-blue-100")}>
          <Link2 className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 basis-60">{matches.length === 1 ? `The post for ${dayLabel(matches[0].piece.day)} is already made. Link it, so the plan shows how it is going.` : `${matches.length} posts of this month are already made. Link them, so the plan shows how they are going.`}</span>
          <Button size="sm" variant="outline" className="bg-background text-foreground" disabled={linking} onClick={() => { setLinking(true); void board.linkMatches().finally(() => setLinking(false)); }}>{linking && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Link {matches.length === 1 ? "it" : `all ${matches.length}`}</Button>
          {matches.length > 1 && <details className="basis-full"><summary className="cursor-pointer text-xs">See which ones</summary><ul className="mt-1.5 space-y-1 text-xs">{matches.map(({ piece, post }) => <li key={piece.id}>{dayLabel(piece.day)}: {piece.theme || "New post"} with "{post.title}"</li>)}</ul></details>}
        </div>
      )}
    </>
  );
}

function PlannerBoard({ canLinkProjects, ...input }: BoardInput & { canLinkProjects: boolean }) {
  const board = usePlannerBoard(input);
  const { month, theme, today, selection, plans, moving } = board;
  const [view, setView] = useState<"calendar" | "details" | "copy">("calendar");
  // The tables take the whole width. There, and where there is no room, the panel opens over the plan.
  const beside = useMediaQuery("(min-width: 1280px)") && view === "calendar";
  const [importing, setImporting] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  const [sharing, setSharing] = useState(false);
  // Owners and admins decide what a client gets. A mark says the client is behind.
  const shared = useClientPageStatus(board.brand.key, board.canApprove);
  const behind = Boolean(shared.data?.page?.token && shared.data.changed);
  const weeks = plans.filter((plan) => plan.level === "batch" && overlaps(plan, board.span)).sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  const writerShown = view === "copy" || board.opened !== null || ((beside || board.panelOpen) && selection.kind === "week");

  return (
    <div className="space-y-3">
      <GoalStrip board={board} />
      <Notices board={board} writing={!writerShown} />
      <div className={cn("grid items-start gap-4", beside && "grid-cols-[minmax(0,1fr)_392px]")}>
        <section aria-label="Plan" className="min-w-0 space-y-3 rounded-xl border bg-background p-3 sm:p-4">
          <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
            <button type="button" aria-pressed={selection.kind === "month"} onClick={() => board.select({ kind: "month" })} className={cn("-m-1.5 min-w-0 flex-1 basis-56 rounded-lg p-1.5 text-left transition-colors hover:bg-muted/60", ring)}>
              <span className="block text-xs font-medium text-muted-foreground">{monthLabel(month)}</span>
              <span className={cn("block text-lg font-semibold leading-snug", !(theme && isNamed(theme)) && "font-normal text-muted-foreground")}>{theme && isNamed(theme) ? theme.name : "What is this month about?"}</span>
            </button>
            <div className="flex flex-wrap items-center gap-1.5">
              <Button aria-label="Previous month" size="icon" variant="outline" className="h-9 w-9" onClick={() => board.showMonth(shiftMonth(month, -1))}><ChevronLeft className="h-4 w-4" /></Button>
              <Button size="sm" variant="outline" className="h-9" onClick={() => board.showMonth(monthOf(today))}>Today</Button>
              <Button aria-label="Next month" size="icon" variant="outline" className="h-9 w-9" onClick={() => board.showMonth(shiftMonth(month, 1))}><ChevronRight className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="Import a plan" title="Import a plan" onClick={() => setImporting(true)}><FileInput className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="Brand setup" title="Brand setup" onClick={() => setSettingUp(true)}><Settings2 className="h-4 w-4" /></Button>
              {board.canApprove && <Button size="sm" variant="outline" className="relative h-9" title={behind ? "The client's page does not have the latest changes" : undefined} onClick={() => setSharing(true)}><Share2 className="mr-1.5 h-4 w-4" />Share with the client{behind && <span role="img" aria-label="There are changes the client does not have" className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-background" />}</Button>}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <Tabs value={view} onValueChange={(value) => { setView(value as typeof view); board.setPanelOpen(false); }}><TabsList className="h-9"><TabsTrigger value="calendar"><CalendarRange className="mr-1.5 h-3.5 w-3.5" />Calendar</TabsTrigger><TabsTrigger value="details">Details</TabsTrigger><TabsTrigger value="copy">Copy</TabsTrigger></TabsList></Tabs>
            {!beside && <Button size="sm" variant="outline" onClick={() => board.setPanelOpen(true)}><PanelRight className="mr-1.5 h-4 w-4" />Open the plan</Button>}
          </div>
          {view === "calendar" ? <><PlannerCalendar board={board} /><Legend /></>
            : !weeks.length ? <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">Nothing is planned in {monthLabel(month)} yet.</p>
              : view === "copy" ? <CopyTable board={board} weeks={weeks} />
                : <div className="space-y-5">{weeks.map((plan) => <PieceTable key={plan.id} board={board} plan={plan} />)}</div>}
        </section>
        {beside ? <aside aria-label="What is selected" className="sticky top-4 max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-xl border bg-background"><div className="p-4"><PlannerPanel board={board} /></div></aside> : (
          <Sheet open={board.panelOpen} onOpenChange={board.setPanelOpen}>
            <SheetContent className="w-full overflow-y-auto p-4 pt-12 sm:max-w-md" onOpenAutoFocus={(event) => event.preventDefault()}>
              <SheetTitle className="sr-only">What is selected</SheetTitle><SheetDescription className="sr-only">Read it, change it, or ask BOSS for help.</SheetDescription>
              <PlannerPanel board={board} />
            </SheetContent>
          </Sheet>
        )}
      </div>

      <PlanDialog editing={board.editing} networks={board.setup.networks} onClose={() => board.edit(null)}
        onSave={async (plan) => {
          if (board.editing?.plan) await board.changePlan(board.editing.plan, plan);
          else { const saved = await board.addPlan(plan.level, plan, plan); board.showDay(saved.starts_on); board.select(placeOf(saved)); }
        }} />
      <PostDialog board={board} />
      <SendDialog board={board} />
      <ImportDialog open={importing} onOpenChange={setImporting} onImport={board.importPlan} />
      {board.canApprove && <ShareDialog brand={board.brand} month={month} open={sharing} onOpenChange={setSharing} />}
      <SetupDialog brand={board.brand} setup={board.setup} projectId={board.projectId} canLink={canLinkProjects} open={settingUp} onOpenChange={setSettingUp} onSave={(setup) => board.changes.saveSetup.mutateAsync(setup)} />
      <AlertDialog open={moving !== null} onOpenChange={(open) => { if (!open && !board.movingNow) board.setMoving(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Move the real post too?</AlertDialogTitle><AlertDialogDescription>{moving && <>"{moving.card.title}" is on air: it is in the Calendar for {dayLabel(moving.card.day)}{moving.card.at && `, ${timeLabel(moving.card.at)}`}. If you move it, it will be published on {dayLabel(moving.day)} at the same time, on all its channels.</>}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel disabled={board.movingNow}>Leave it</AlertDialogCancel><AlertDialogAction disabled={board.movingNow} onClick={(event) => { event.preventDefault(); void board.moveOnAir(); }}>{board.movingNow && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Move the post</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

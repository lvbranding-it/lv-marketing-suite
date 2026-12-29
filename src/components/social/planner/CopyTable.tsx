import { useState, type CSSProperties, type ReactNode } from "react";
import { Bot, ChevronsDownUp, ChevronsUpDown, Loader2, Maximize2, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePieces } from "@/hooks/useMasterPlanner";
import { missingCopy, shortPeriod } from "@/lib/planner/calendar";
import { dayLabel, textsOf, timeLabel, type Plan, type PlanPiece } from "@/lib/planner/plan";
import { cn } from "@/lib/utils";
import { NETWORK_NAME, PLAN_NETWORKS, type PlanNetwork } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import CopyEditor from "./CopyEditor";
import { WriterStatus } from "./CopyPanel";
import CopyPopover from "./CopyPopover";
import { LOOKS } from "./looks";
import { NETWORK_ICON } from "./networks";
import { PostCaption } from "./PostCaption";
import SavedText from "./SavedText";
import { firstFree, isNamed, type Board, type Card } from "./usePlannerBoard";

const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/** The copy of every post of the month, side by side and edited where it is. */
export default function CopyTable({ board, weeks }: { board: Board; weeks: Plan[] }) {
  /** A post shows its first lines, so the month can be scanned, and all of its copy once someone works on it. */
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const ids = board.cards.flatMap((card) => (card.piece && weeks.some((plan) => plan.id === card.piece!.plan_id) ? [card.id] : []));
  const all = ids.length > 0 && ids.every((id) => open.has(id));
  const toggle = (id: string, on: boolean) => setOpen((current) => { if (current.has(id) === on) return current; const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; });
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">Click any text to edit it. It saves itself. Select some words to have BOSS change only those.</p>
        <Button size="sm" variant="outline" aria-pressed={all} disabled={!ids.length} onClick={() => setOpen(new Set(all ? [] : ids))}>{all ? <ChevronsDownUp className="mr-1.5 h-4 w-4" /> : <ChevronsUpDown className="mr-1.5 h-4 w-4" />}{all ? "Show less" : "Show all the copy"}</Button>
      </div>
      <div className="sticky top-2 z-20"><WriterStatus writer={board.writer} /></div>
      {weeks.map((plan) => <Week key={plan.id} board={board} plan={plan} open={open} onToggle={toggle} />)}
    </div>
  );
}

function Week({ board, plan, open, onToggle }: { board: Board; plan: Plan; open: ReadonlySet<string>; onToggle: (id: string, on: boolean) => void }) {
  const loaded = usePieces(plan.id);
  const networks = PLAN_NETWORKS.filter((network) => plan.networks.includes(network));
  const mine = board.cards.filter((card) => card.piece?.plan_id === plan.id);
  const rows = mine.flatMap((card) => { const piece = loaded.data?.find((item) => item.id === card.id); return piece ? [{ card, piece: board.free(piece) }] : []; });
  const missing = missingCopy(mine.map((card) => card.piece!), plan.networks).length;
  // In rem: the post, its on-screen text and each network. Room for the small buttons, and for three networks on a laptop.
  const widths = [13.5, ...networks.map((network) => (network === "youtube" ? 15.75 : 13.5))];
  const columns = { gridTemplateColumns: ["10.5rem", ...widths.map((width) => `minmax(0, ${width}fr)`)].join(" ") };
  const least = { "--least": `${widths.reduce((sum, width) => sum + width, 10.5)}rem` } as CSSProperties;
  return (
    <section aria-label={`Copy for ${shortPeriod(plan)}`} className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <button type="button" onClick={() => board.select({ kind: "week", id: plan.id })} className={cn("mr-auto flex min-w-0 flex-wrap items-baseline gap-x-2 rounded text-left underline-offset-4 hover:underline", ring)}><span className="font-medium">{isNamed(plan) ? plan.name : "No focus yet"}</span><span className="text-xs text-muted-foreground">{shortPeriod(plan)}</span></button>
        {rows.length > 0 && <CopyPopover board={board} plan={plan}><Button size="sm" variant="ghost" className="h-8 text-xs" disabled={board.writer.progress !== null}><Bot className="mr-1.5 h-3.5 w-3.5 text-primary" />{missing ? `Write the missing copy in ${missing} ${missing === 1 ? "post" : "posts"}` : "Change the whole week"}</Button></CopyPopover>}
        <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => board.select({ kind: "day", day: firstFree(plan, board.cards) })}><Plus className="mr-1 h-3.5 w-3.5" />Post</Button>
      </div>
      {loaded.isLoading ? <div className="grid min-h-24 place-items-center rounded-lg border"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        : loaded.isError ? <p role="alert" className="rounded-lg border p-3 text-sm text-destructive">{(loaded.error as Error).message}</p>
          : !rows.length ? <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">No posts yet.</p> : (
            <div className="overflow-x-auto rounded-lg border">
              <div role="table" aria-label={`Copy for ${shortPeriod(plan)}`} style={least} className="md:min-w-[var(--least)]">
                <div role="row" style={columns} className="hidden border-b bg-muted text-xs font-medium text-muted-foreground md:grid">
                  <span role="columnheader" className="sticky left-0 z-10 bg-muted px-3 py-2">Post</span><span role="columnheader" className="px-3 py-2">On-screen text</span>
                  {networks.map((network) => { const Icon = NETWORK_ICON[network]; return <span key={network} role="columnheader" className="flex items-center gap-1.5 px-3 py-2"><Icon className="h-3.5 w-3.5" />{NETWORK_NAME[network]}</span>; })}
                </div>
                {rows.map(({ card, piece }) => <Row key={piece.id} board={board} plan={plan} card={card} piece={piece} networks={networks} columns={columns} open={open.has(piece.id)} onToggle={(on) => onToggle(piece.id, on)} />)}
              </div>
            </div>
          )}
    </section>
  );
}

function Row({ board, plan, card, piece, networks, columns, open, onToggle }: { board: Board; plan: Plan; card: Card; piece: PlanPiece; networks: PlanNetwork[]; columns: CSSProperties; open: boolean; onToggle: (on: boolean) => void }) {
  const { icon: Icon, className } = LOOKS[card.status.look];
  const text = (key: string, children: ReactNode) => (
    // The empty part of a cell is part of its text.
    <div key={key} role="cell" onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.querySelector("textarea")?.focus(); }} className="min-w-0 cursor-text border-t px-3 py-1.5 md:border-l md:border-t-0">
      {/* Closed, a text fades out where it is cut. Short ones never reach the fade. */}
      <div className={cn("cursor-auto", !open && "max-h-36 overflow-hidden [mask-image:linear-gradient(to_bottom,black_7.5rem,transparent_9rem)]")}>{children}</div>
    </div>
  );
  return (
    <div role="row" style={columns} onFocusCapture={(event) => { if (event.target instanceof HTMLTextAreaElement) onToggle(true); }} className="block border-b last:border-b-0 md:grid">
      <div role="cell" className="flex min-w-0 flex-col gap-1.5 bg-background px-3 py-2.5 md:sticky md:left-0 md:z-10">
        <div className="flex items-start gap-2">
          <span title={card.status.label} className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-md border", className)}><Icon className="h-3.5 w-3.5" aria-label={card.status.label} /></span>
          <span className="min-w-0 flex-1 text-xs"><span className="block font-medium">{dayLabel(card.day)}</span><span className="block text-muted-foreground">{card.at ? timeLabel(card.at) : "No time yet"}</span></span>
          <Button size="icon" variant="ghost" className="h-7 w-7 shrink-0" title="Open the post" aria-label={`Open the post of ${dayLabel(card.day)}`} onClick={() => board.openPost(card.id)}><Maximize2 className="h-3.5 w-3.5" /></Button>
        </div>
        <SavedText bare oneLine rows={1} aria-label="What the post says" value={piece.theme} maxLength={300} placeholder="What does this post say?" onSave={(theme) => board.savePiece(piece, { theme })} className="text-sm font-medium leading-snug" />
        <button type="button" aria-expanded={open} onClick={() => onToggle(!open)} className={cn("-ml-1 inline-flex w-fit items-center gap-1 rounded px-1 py-0.5 text-xs text-muted-foreground hover:text-foreground", ring)}>{open ? <ChevronsDownUp className="h-3.5 w-3.5" /> : <ChevronsUpDown className="h-3.5 w-3.5" />}{open ? "Show less" : "Show all"}</button>
      </div>
      {text("screen", piece.format === "text" ? <p className="py-1.5 text-xs text-muted-foreground">Text only: it has no picture.</p> : <CopyEditor compact board={board} plan={plan} piece={piece} field="on_screen_text" />)}
      {networks.map((network) => text(network, textsOf(network).map((field, index, all) => <CopyEditor key={field} compact board={board} plan={plan} piece={piece} field={field}>{index === all.length - 1 && <PostCaption compact board={board} card={card} piece={piece} network={network} />}</CopyEditor>)))}
    </div>
  );
}

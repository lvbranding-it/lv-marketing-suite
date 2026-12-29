import { ImagePlus, Loader2 } from "lucide-react";
import { usePieces } from "@/hooks/useMasterPlanner";
import { shortPeriod } from "@/lib/planner/calendar";
import { dayLabel, timeLabel, type Plan } from "@/lib/planner/plan";
import { categoryMeta } from "@/lib/socialCategories";
import { LookBadge } from "./looks";
import { NetworkMarks } from "./networks";
import { isNamed, type Board } from "./usePlannerBoard";

const cell = "px-3 py-3 align-top";

/** The details of a week's posts, for reading them all at once. A row opens its post. */
export default function PieceTable({ board, plan }: { board: Board; plan: Plan }) {
  const loaded = usePieces(plan.id);
  const { columns } = board.setup;
  const headings = ["When", "Type and idea", ...columns.map((column) => column.label), "Cover", "Networks", "Status"];
  const rows = board.cards.flatMap((card) => { const piece = card.piece?.plan_id === plan.id && loaded.data?.find((item) => item.id === card.id); return piece ? [{ card, piece }] : []; });
  return (
    <section className="space-y-2">
      <button type="button" onClick={() => board.select({ kind: "week", id: plan.id })} className="flex flex-wrap items-baseline gap-x-2 rounded text-left text-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="font-medium">{isNamed(plan) ? plan.name : "No focus yet"}</span><span className="text-xs text-muted-foreground">{shortPeriod(plan)}</span></button>
      {loaded.isLoading ? <div className="grid min-h-24 place-items-center rounded-lg border"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        : loaded.isError ? <p role="alert" className="rounded-lg border p-3 text-sm text-destructive">{(loaded.error as Error).message}</p>
          : !rows.length ? <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">No posts yet.</p> : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full border-collapse text-sm" style={{ minWidth: 640 + columns.length * 150 }}>
                <thead><tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">{headings.map((heading) => <th key={heading} scope="col" className="px-3 py-2 font-medium">{heading}</th>)}</tr></thead>
                <tbody>
                  {rows.map(({ card, piece }) => {
                    const open = () => board.openPost(piece.id);
                    const when = (
                      <>
                        <button type="button" onClick={(event) => { event.stopPropagation(); open(); }} className="whitespace-nowrap rounded text-left font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{dayLabel(card.day)}</button>
                        <span className="block whitespace-nowrap text-muted-foreground">{card.at ? timeLabel(card.at) : "No time yet"}</span>
                      </>
                    );
                    return (
                      <tr key={piece.id} onClick={open} className="cursor-pointer border-b transition-colors last:border-0 hover:bg-muted/40">
                        <td className={cell}>{when}</td>
                        <td className={`${cell} min-w-48`}>
                          {piece.type && <span className="block text-xs text-muted-foreground">{piece.type}</span>}
                          <span className="font-medium">{piece.theme || "New post"}</span>
                          {piece.category && <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: categoryMeta(piece.category)?.color }} />{categoryMeta(piece.category)?.label}</span>}
                        </td>
                        {columns.map((column) => <td key={column.id} className={cell}>{piece.extras[column.id]}</td>)}
                        <td className={cell}>{piece.cover}{piece.needs_art && <span className="mt-1 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400"><ImagePlus className="h-3 w-3 shrink-0" />To make</span>}</td>
                        <td className={cell}><NetworkMarks piece={piece} post={card.post} networks={plan.networks} /></td>
                        <td className={cell}><LookBadge status={card.status} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
    </section>
  );
}

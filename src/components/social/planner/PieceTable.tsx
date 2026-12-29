import { ImagePlus, Loader2 } from "lucide-react";
import { usePieces } from "@/hooks/useMasterPlanner";
import { shortPeriod } from "@/lib/planner/calendar";
import { dayLabel, timeLabel, type Plan, type PlanPiece } from "@/lib/planner/plan";
import { categoryMeta } from "@/lib/socialCategories";
import { NETWORK_NAME, PLAN_NETWORKS, type PlanNetwork } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import { LookBadge } from "./looks";
import { NetworkMarks } from "./networks";
import { isNamed, type Board } from "./usePlannerBoard";

const copyOf = (piece: PlanPiece, network: PlanNetwork) => (network === "youtube" ? [piece.youtube_title, piece.youtube_description].filter(Boolean).join("\n") : piece[`${network}_caption`]);
const cell = "px-3 py-3 align-top";

/** A week as one of the team's two charts, for reading it all at once: its details, or its copy side by side. A row opens its post. */
export default function PieceTable({ board, plan, view }: { board: Board; plan: Plan; view: "details" | "copy" }) {
  const loaded = usePieces(plan.id);
  const { columns } = board.setup;
  const networks = PLAN_NETWORKS.filter((network) => plan.networks.includes(network));
  const headings = view === "details" ? ["When", "Type and idea", ...columns.map((column) => column.label), "Cover", "Networks", "Status"] : ["Post", "On-screen text", ...networks.map((network) => NETWORK_NAME[network])];
  const rows = board.cards.flatMap((card) => { const piece = card.piece?.plan_id === plan.id && loaded.data?.find((item) => item.id === card.id); return piece ? [{ card, piece }] : []; });
  return (
    <section className="space-y-2">
      <button type="button" onClick={() => board.select({ kind: "week", id: plan.id })} className="flex flex-wrap items-baseline gap-x-2 rounded text-left text-sm underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><span className="font-medium">{isNamed(plan) ? plan.name : "No focus yet"}</span><span className="text-xs text-muted-foreground">{shortPeriod(plan)}</span></button>
      {loaded.isLoading ? <div className="grid min-h-24 place-items-center rounded-lg border"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>
        : loaded.isError ? <p role="alert" className="rounded-lg border p-3 text-sm text-destructive">{(loaded.error as Error).message}</p>
          : !rows.length ? <p className="rounded-lg border border-dashed p-3 text-sm text-muted-foreground">No posts yet.</p> : (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full border-collapse text-sm" style={{ minWidth: view === "details" ? 640 + columns.length * 150 : 200 + (networks.length + 1) * 220 }}>
                <thead><tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">{headings.map((heading) => <th key={heading} scope="col" className="px-3 py-2 font-medium">{heading}</th>)}</tr></thead>
                <tbody>
                  {rows.map(({ card, piece }) => {
                    const open = () => board.select({ kind: "post", id: piece.id });
                    const when = (
                      <>
                        <button type="button" onClick={(event) => { event.stopPropagation(); open(); }} className="whitespace-nowrap rounded text-left font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{dayLabel(card.day)}</button>
                        <span className="block whitespace-nowrap text-muted-foreground">{card.at ? timeLabel(card.at) : "No time yet"}</span>
                      </>
                    );
                    return (
                      <tr key={piece.id} onClick={open} className={`cursor-pointer border-b transition-colors last:border-0 hover:bg-muted/40 ${board.selection.kind === "post" && board.selection.id === piece.id ? "bg-primary/5" : ""}`}>
                        {view === "details" ? (
                          <>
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
                          </>
                        ) : (
                          <>
                            <td className={`${cell} w-44`}>{when}<span className="mt-1 block">{piece.theme}</span></td>
                            {[piece.on_screen_text, ...networks.map((network) => copyOf(piece, network))].map((text, index) => (
                              <td key={index} className={cell}>{text ? <span className="line-clamp-6 whitespace-pre-line">{text}</span> : <span className="text-muted-foreground">Not written yet</span>}</td>
                            ))}
                          </>
                        )}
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

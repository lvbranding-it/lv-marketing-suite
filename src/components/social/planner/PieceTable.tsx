import { Clock3, ImagePlus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { SocialPost } from "@/hooks/useSocialPublisher";
import { categoryMeta } from "@/lib/socialCategories";
import { dayLabel, pieceStatus, timeDrift, timeLabel, type Plan, type PlanPiece } from "@/lib/planner/plan";
import { NETWORK_NAME, PLAN_NETWORKS, type PlanColumn, type PlanNetwork } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import { NetworkMarks } from "./networks";

const copyOf = (piece: PlanPiece, network: PlanNetwork) => (network === "youtube" ? [piece.youtube_title, piece.youtube_description].filter(Boolean).join("\n") : piece[`${network}_caption`]);
const cell = "px-3 py-3 align-top";

/** The batch as the team's two charts: the schedule, or the copy side by side. A row opens its piece. */
export default function PieceTable({ plan, pieces, posts, columns, timezone, view, onOpen }: {
  plan: Plan; pieces: PlanPiece[]; posts: Map<string, SocialPost>; columns: PlanColumn[]; timezone: string;
  view: "schedule" | "copy"; onOpen: (id: string) => void;
}) {
  const networks = PLAN_NETWORKS.filter((network) => plan.networks.includes(network));
  const headings = view === "schedule" ? ["When", "Type and theme", ...columns.map((column) => column.label), "Cover", "Networks", "Status"] : ["Piece", "On-screen text", ...networks.map((network) => NETWORK_NAME[network])];
  return (
    <div className="overflow-x-auto rounded-xl border bg-background">
      <table className="w-full border-collapse text-sm" style={{ minWidth: view === "schedule" ? 640 + columns.length * 150 : 260 + (networks.length + 1) * 220 }}>
        <thead><tr className="border-b bg-muted/50 text-left text-xs text-muted-foreground">{headings.map((heading) => <th key={heading} scope="col" className="px-3 py-2 font-medium">{heading}</th>)}</tr></thead>
        <tbody>
          {pieces.map((piece) => {
            const post = piece.post_id ? posts.get(piece.post_id) : undefined;
            const drift = timeDrift(piece, post, timezone);
            const status = pieceStatus(piece, post, plan.networks);
            const when = (
              <>
                <button type="button" onClick={(event) => { event.stopPropagation(); onOpen(piece.id); }} className="whitespace-nowrap rounded text-left font-medium underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{dayLabel(piece.day)}</button>
                <span className="block whitespace-nowrap text-muted-foreground">{piece.at ? timeLabel(piece.at) : "No time yet"}</span>
                {drift && <span className="mt-1 flex items-start gap-1 text-xs text-amber-700 dark:text-amber-400"><Clock3 className="mt-0.5 h-3 w-3 shrink-0" />Post: {drift.slice(0, 10) === piece.day ? "" : `${dayLabel(drift.slice(0, 10))}, `}{timeLabel(drift.slice(11))}</span>}
              </>
            );
            return (
              <tr key={piece.id} onClick={() => onOpen(piece.id)} className="cursor-pointer border-b transition-colors last:border-0 hover:bg-muted/40">
                {view === "schedule" ? (
                  <>
                    <td className={cell}>{when}</td>
                    <td className={`${cell} min-w-48`}>
                      {piece.type && <span className="block text-xs text-muted-foreground">{piece.type}</span>}
                      <span className="font-medium">{piece.theme || "No theme yet"}</span>
                      {piece.category && <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: categoryMeta(piece.category)?.color }} />{categoryMeta(piece.category)?.label}</span>}
                    </td>
                    {columns.map((column) => <td key={column.id} className={cell}>{piece.extras[column.id]}</td>)}
                    <td className={cell}>{piece.cover}{piece.needs_art && <span className="mt-1 flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400"><ImagePlus className="h-3 w-3 shrink-0" />To make</span>}</td>
                    <td className={cell}><NetworkMarks piece={piece} post={post} networks={plan.networks} /></td>
                    <td className={cell}><Badge variant="outline" className={`whitespace-nowrap ${status.className}`}>{status.label}</Badge></td>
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
  );
}

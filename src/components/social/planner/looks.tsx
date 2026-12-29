import { BadgeCheck, CircleCheck, CircleCheckBig, Hourglass, PencilLine, Radio, RotateCcw, TriangleAlert, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import type { Look, PieceStatus } from "@/lib/planner/plan";
import { cn } from "@/lib/utils";

/** One look per step, from a dashed draft to the air. The same on the calendar, the lists and the panel. */
export const LOOKS: Record<Look, { icon: LucideIcon; className: string }> = {
  draft: { icon: PencilLine, className: "border-dashed border-muted-foreground/50 bg-background text-foreground" },
  ready: { icon: CircleCheck, className: "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-400/40 dark:bg-amber-400/10 dark:text-amber-100" },
  review: { icon: Hourglass, className: "border-violet-300 bg-violet-50 text-violet-950 dark:border-violet-400/40 dark:bg-violet-400/10 dark:text-violet-100" },
  changes: { icon: RotateCcw, className: "border-orange-300 bg-orange-50 text-orange-950 dark:border-orange-400/40 dark:bg-orange-400/10 dark:text-orange-100" },
  approved: { icon: BadgeCheck, className: "border-violet-300 bg-violet-50 text-violet-950 dark:border-violet-400/40 dark:bg-violet-400/10 dark:text-violet-100" },
  air: { icon: Radio, className: "border-blue-300 bg-blue-50 text-blue-950 dark:border-blue-400/40 dark:bg-blue-400/10 dark:text-blue-100" },
  published: { icon: CircleCheckBig, className: "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-400/40 dark:bg-emerald-400/10 dark:text-emerald-100" },
  problem: { icon: TriangleAlert, className: "border-red-300 bg-red-50 text-red-950 dark:border-red-400/40 dark:bg-red-400/10 dark:text-red-100" },
};

export function LookBadge({ status, className }: { status: PieceStatus; className?: string }) {
  const { icon: Icon, className: look } = LOOKS[status.look];
  return <Badge variant="outline" className={cn("gap-1 whitespace-nowrap font-medium", look, className)}><Icon className="h-3 w-3" />{status.label}</Badge>;
}

const LEGEND: { look: Look; label: string }[] = [
  { look: "draft", label: "Draft" }, { look: "ready", label: "Copy ready" }, { look: "review", label: "Waiting for approval" }, { look: "air", label: "On air, in the Calendar" }, { look: "published", label: "Published" },
];
export function Legend() {
  return (
    <ul aria-label="What the colors mean" className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
      {LEGEND.map(({ look, label }) => { const Icon = LOOKS[look].icon; return <li key={look} className="flex items-center gap-1.5"><span aria-hidden className={cn("grid h-4 w-4 place-items-center rounded border", LOOKS[look].className)}><Icon className="h-2.5 w-2.5" /></span>{label}</li>; })}
    </ul>
  );
}

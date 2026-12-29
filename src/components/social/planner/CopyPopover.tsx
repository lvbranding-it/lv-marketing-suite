import { useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { usePieces } from "@/hooks/useMasterPlanner";
import { shortPeriod } from "@/lib/planner/calendar";
import type { Plan } from "@/lib/planner/plan";
import CopyPanel from "./CopyPanel";
import type { Board } from "./usePlannerBoard";

/** BOSS writing a whole week, or all the networks of one post, from the button that opens it. */
export default function CopyPopover({ board, plan, pieceId, children }: { board: Board; plan: Plan; pieceId?: string; /** The button. */ children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const loaded = usePieces(open ? plan.id : null);
  // A post that is already made has its own captions: only its window changes the plan's.
  const pieces = (loaded.data ?? []).map(board.free).filter((piece) => (pieceId ? piece.id === pieceId : !piece.post_id));
  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} className="max-h-[min(32rem,var(--radix-popover-content-available-height))] w-[min(92vw,27rem)] space-y-3 overflow-y-auto">
        <p className="text-sm font-medium">{pieceId ? "BOSS, for the whole post" : `Write the copy for ${shortPeriod(plan)}`}</p>
        {loaded.isLoading ? <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /> : loaded.isError ? <p role="alert" className="text-sm text-destructive">{(loaded.error as Error).message}</p>
          : <CopyPanel plan={plan} pieces={pieces} writer={board.writer} projectId={board.projectId} choice={board.choice} onRemember={board.remember} onStart={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  );
}

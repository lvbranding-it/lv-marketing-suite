import { ExternalLink } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { PlanPiece } from "@/lib/planner/plan";
import { postLink } from "@/lib/socialPublisher";
import type { CopyField, PlanNetwork } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import type { Board, Card } from "./usePlannerBoard";

/** Once a post is made, its own caption is the one that gets published. This says so when the plan's is another. */
export function PostCaption({ board, card, piece, network, compact }: { board: Board; card: Card; piece: PlanPiece; network: PlanNetwork; compact?: boolean }) {
  const variant = card.post?.social_post_variants.find((item) => item.platform === network);
  if (!variant) return null;
  const field = `${network}_caption` as CopyField;
  const link = postLink(variant.provider_permalink, variant.platform);
  const differs = variant.caption.trim() !== piece[field].trim();
  if (compact) return differs ? <button type="button" onClick={() => board.openPost(card.id, network)} className="rounded text-left text-amber-800 underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:text-amber-400">{link ? "It was published with another caption." : "Its post has another caption, and that one gets published."}</button> : null;
  return (
    <>
      {differs && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-950 dark:bg-amber-400/10 dark:text-amber-100">
          <span className="min-w-0 flex-1 basis-48">{link ? "It was published with a different caption." : "The post is already made, with a different caption. The post's caption is what gets published: open the post to change it."}</span>
          <Button type="button" size="sm" variant="outline" className="h-7 bg-background text-xs text-foreground" onClick={() => board.savePiece(piece, { [field]: variant.caption })}>Bring its caption here</Button>
        </div>
      )}
      {link && <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">See it published<ExternalLink className="h-3 w-3" /></a>}
    </>
  );
}

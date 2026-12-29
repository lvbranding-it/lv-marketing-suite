import { useEffect, useState } from "react";
import { Check, Loader2, Radio, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useSendToCalendar } from "@/hooks/useMasterPlanner";
import { useSocialAction } from "@/hooks/useSocialPublisher";
import { dayLabel, timeLabel } from "@/lib/planner/plan";
import { minutesUntil, MIN_SCHEDULE_LEAD_MINUTES } from "@/lib/socialPublisher";
import { NETWORK_ICON } from "./networks";
import type { Board, Card } from "./usePlannerBoard";

/**
 * The last look before a post goes on air: what is published, where and when.
 * For a post that waits for approval, approving it is what sends it.
 */
export default function SendDialog({ board }: { board: Board }) {
  const { sending: card, setSending, timezone } = board;
  return <Dialog open={card !== null} onOpenChange={(open) => { if (!open) setSending(null); }}>{card?.post && <Content key={card.id} card={card} timezone={timezone} onSent={(when) => board.settle(card, when)} onDone={() => setSending(null)} />}</Dialog>;
}

function Content({ card, timezone, onSent, onDone }: { card: Card; timezone: string; onSent: (when: string) => void; onDone: () => void }) {
  const { toast } = useToast();
  const send = useSendToCalendar();
  const { transition } = useSocialAction();
  const post = card.post!;
  const review = post.workflow_status === "in_review";
  const [when, setWhen] = useState(card.at ? `${card.day}T${card.at.slice(0, 5)}` : "");
  const [asking, setAsking] = useState(false);
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  useEffect(() => setError(""), [when]);
  const busy = send.isPending || transition.isPending;
  const late = Boolean(when) && minutesUntil(when, timezone) < MIN_SCHEDULE_LEAD_MINUTES;
  const picture = post.social_post_variants.flatMap((variant) => variant.social_post_assets ?? [])[0];

  const go = async () => {
    if (!when) return setError("Choose the day and the time it goes out.");
    if (late) return setError("That time has passed. Choose another one.");
    try {
      await send.mutateAsync({ post, scheduledLocal: when, timezone });
      toast({ description: `"${card.title}" is in the Calendar for ${dayLabel(when.slice(0, 10))}, ${timeLabel(when.slice(11))}.` });
      onSent(when);
      onDone();
    } catch (problem) { setError(problem instanceof Error ? problem.message : "It could not be sent."); }
  };
  const giveBack = async () => {
    try { await transition.mutateAsync({ postId: post.id, action: "request_changes", comment: comment.trim() }); toast({ description: "Sent back with your comments." }); onDone(); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "It could not be sent back."); }
  };
  return (
    <DialogContent className="flex max-h-[90vh] max-w-xl flex-col gap-0 p-0">
      <DialogHeader className="border-b px-6 py-5 text-left"><DialogTitle>{review ? "Review this post" : "Send it to the Calendar"}</DialogTitle><DialogDescription>{review ? "Approving it puts it in the Calendar at this time. It is published on its own when the time comes." : "It is published on its own at this time. Until then, you can still move it or change it."}</DialogDescription></DialogHeader>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
        <p className="font-medium">{card.title}</p>
        {picture && <div className="overflow-hidden rounded-lg bg-muted">{picture.media_type === "video" ? <video src={picture.public_url} poster={picture.thumbnail_url ?? undefined} controls className="max-h-80 w-full object-contain" /> : <img src={picture.public_url} alt="The post's picture" className="max-h-80 w-full object-contain" />}</div>}
        {post.social_post_variants.map((variant) => { const Icon = NETWORK_ICON[variant.platform]; return <section key={variant.id} className="space-y-1.5 rounded-lg border p-3"><h3 className="flex items-center gap-2 text-sm font-medium"><Icon className="h-4 w-4" />{variant.social_accounts?.display_name}</h3><p className="max-h-48 overflow-y-auto whitespace-pre-line text-sm text-muted-foreground">{variant.caption || "No caption"}</p></section>; })}
        <div className="space-y-1.5"><Label htmlFor="send-when" className="text-xs">Goes out</Label><Input id="send-when" type="datetime-local" value={when} disabled={busy} className="w-fit" onChange={(event) => setWhen(event.target.value)} /><p className="text-xs text-muted-foreground">Time in {timezone}.{late && " That time has passed: choose another one."}</p></div>
        {asking && <div className="space-y-1.5"><Label htmlFor="send-comment" className="text-xs">What should change?</Label><Textarea id="send-comment" rows={3} autoFocus value={comment} maxLength={2_000} disabled={busy} onChange={(event) => setComment(event.target.value)} /></div>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>
      <DialogFooter className="gap-2 border-t px-6 py-4 sm:space-x-0">
        {asking ? <><Button variant="outline" disabled={busy} onClick={() => setAsking(false)}>Go back</Button><Button disabled={busy || !comment.trim()} onClick={() => void giveBack()}>{transition.isPending && !send.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Undo2 className="mr-1.5 h-4 w-4" />}Send it back</Button></>
          : <>{review ? <Button variant="outline" disabled={busy} onClick={() => setAsking(true)}>Ask for changes</Button> : <Button variant="outline" disabled={busy} onClick={onDone}>Cancel</Button>}
            <Button disabled={busy} onClick={() => void go()}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : review ? <Check className="mr-1.5 h-4 w-4" /> : <Radio className="mr-1.5 h-4 w-4" />}{review ? "Approve and send to the Calendar" : "Send to the Calendar"}</Button></>}
      </DialogFooter>
    </DialogContent>
  );
}

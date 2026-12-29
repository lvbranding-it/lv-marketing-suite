import { useEffect, useState } from "react";
import { AlertCircle, Bot, Check, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import ReferenceBar from "@/components/boss/ReferenceBar";
import { useAskPlanner } from "@/hooks/useMasterPlanner";
import { useReferenceChoice } from "@/hooks/useProjectReferences";
import { dayLabel, periodLabel, timeLabel, type Plan } from "@/lib/planner/plan";
import { cn } from "@/lib/utils";
import { MAX_PIECES, MAX_PLAN_BRIEF, type PlanColumn } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import type { PlannerReply, PlannerTask } from "../../../../supabase/functions/_shared/social-planner.ts";

export type PlanningTask = Exclude<PlannerTask, "copy">;
const TEXT: Record<PlanningTask, { title: string; about: string; brief: string; placeholder: string; ask: string; keep: (count: number) => string }> = {
  brand: { title: "Set up the brand with BOSS", about: "BOSS reads the client project and the brand's recent captions, then proposes its purpose, its writing rules and the columns its plans need.", brief: "Anything BOSS should know?", placeholder: "Such as: always close with a blessing, and never make Amen a condition", ask: "Propose a setup", keep: () => "Use this setup" },
  direction: { title: "Write the direction with BOSS", about: "The objective, the audience, the key message and how you will know it worked.", brief: "What do you want this plan to do?", placeholder: "In a few words. BOSS sharpens what you already wrote.", ask: "Write it", keep: () => "Use this direction" },
  themes: { title: "Plan the months with BOSS", about: "One theme for each month of this goal that has none yet.", brief: "Anything to include?", placeholder: "Launches, seasons, dates that matter", ask: "Propose the months", keep: (count) => `Add ${count} ${count === 1 ? "theme" : "themes"}` },
  batches: { title: "Plan the weeks with BOSS", about: "One batch for each week of this theme that has none yet.", brief: "Anything to include?", placeholder: "Events, promotions, dates that matter", ask: "Propose the weeks", keep: (count) => `Add ${count} ${count === 1 ? "batch" : "batches"}` },
  pieces: { title: "Plan the pieces with BOSS", about: "BOSS proposes what goes out each day and why. The copy comes after, once you like the plan.", brief: "What should this batch cover?", placeholder: "Ideas, dates, a promotion, or paste your notes", ask: "Propose the pieces", keep: (count) => `Add ${count} ${count === 1 ? "piece" : "pieces"}` },
};

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => children ? (
  <div className="space-y-0.5"><p className="text-xs text-muted-foreground">{label}</p><p className="whitespace-pre-wrap text-sm">{children}</p></div>
) : null;

function ProposalRow({ on, onToggle, title, meta, children }: { on: boolean; onToggle: () => void; title: string; meta: string; children?: React.ReactNode }) {
  return (
    <label className={cn("flex cursor-pointer gap-3 rounded-lg border p-3 transition-colors", on ? "border-primary/50 bg-primary/5" : "bg-background opacity-60")}>
      <input type="checkbox" checked={on} onChange={onToggle} className="mt-1 h-4 w-4 shrink-0 accent-primary" />
      <span className="min-w-0 flex-1 space-y-0.5 text-sm">
        <span className="block text-xs text-muted-foreground">{meta}</span>
        <span className="block font-medium">{title}</span>
        {children}
      </span>
    </label>
  );
}

/**
 * BOSS proposing part of a plan. The team reads it, asks for changes, leaves out
 * what they do not want, and only then is it saved.
 */
export default function BossDialog({ task, open, onOpenChange, brandKey, brandName, plan, columns, projectId, freeDays = 7, onKeep }: {
  task: PlanningTask; open: boolean; onOpenChange: (open: boolean) => void;
  brandKey: string; brandName: string; plan: Plan | null; columns: PlanColumn[]; projectId: string | null;
  /** Days of the batch with nothing yet: the number of pieces it starts with. */
  freeDays?: number;
  /** Saves what was kept. The dialog closes when it is done. */
  onKeep: (reply: PlannerReply) => Promise<unknown>;
}) {
  const ask = useAskPlanner();
  const [brief, setBrief] = useState("");
  const [count, setCount] = useState("");
  const [change, setChange] = useState("");
  const [reply, setReply] = useState<PlannerReply | null>(null);
  const [left, setLeft] = useState<Set<number>>(new Set());
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const choice = useReferenceChoice(open ? projectId : null);
  const text = TEXT[task];

  useEffect(() => {
    if (!open) return;
    setBrief(""); setChange(""); setReply(null); setLeft(new Set()); setError("");
    setCount(String(Math.min(MAX_PIECES, Math.max(1, freeDays))));
    // A fresh start each time it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, task, plan?.id]);

  const rows = reply?.task === "pieces" ? reply.pieces : reply?.task === "themes" || reply?.task === "batches" ? reply.plans : [];
  const kept = rows.length - left.size;
  const toggle = (index: number) => setLeft((current) => { const next = new Set(current); if (!next.delete(index)) next.add(index); return next; });
  /** The proposal without the rows that were left out. */
  const trimmed = (): PlannerReply | null => (reply?.task === "pieces" ? { ...reply, pieces: reply.pieces.filter((_, index) => !left.has(index)) }
    : reply?.task === "themes" || reply?.task === "batches" ? { ...reply, plans: reply.plans.filter((_, index) => !left.has(index)) } : reply);

  const run = async (instruction: string) => {
    setError("");
    try {
      const previous = trimmed();
      const next = await ask.mutateAsync({
        task, brand_key: brandKey, plan_id: plan?.id ?? null, brief, count: Number(count) || 1, reference_ids: choice.ids,
        ...(instruction && previous ? { change: instruction, previous: JSON.stringify(previous) } : {}),
      });
      setReply(next);
      setLeft(new Set());
      setChange("");
    } catch (problem) { setError(problem instanceof Error ? problem.message : "BOSS could not finish this. Try again."); }
  };
  const keep = async () => {
    const chosen = trimmed();
    if (!chosen) return;
    setSaving(true);
    setError("");
    try { await onKeep(chosen); onOpenChange(false); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "This could not be saved. Try again."); }
    finally { setSaving(false); }
  };
  const busy = ask.isPending || saving;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (next || !busy) onOpenChange(next); }}>
      <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col gap-0 p-0">
        <DialogHeader className="border-b px-6 py-5 text-left">
          <DialogTitle className="flex items-center gap-2"><Bot className="h-5 w-5 shrink-0 text-primary" />{text.title}</DialogTitle>
          <DialogDescription>{text.about}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {!reply && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="boss-plan-brief" className="text-xs">{text.brief} <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Textarea id="boss-plan-brief" value={brief} maxLength={MAX_PLAN_BRIEF} rows={4} disabled={busy} placeholder={text.placeholder} onChange={(event) => setBrief(event.target.value)} />
              </div>
              {task === "pieces" && plan && (
                <div className="space-y-1.5">
                  <Label htmlFor="boss-plan-count" className="text-xs">How many pieces, {periodLabel(plan.starts_on, plan.ends_on)}</Label>
                  <Input id="boss-plan-count" type="number" min={1} max={MAX_PIECES} value={count} disabled={busy} className="w-24" onChange={(event) => setCount(event.target.value)} />
                </div>
              )}
              {projectId ? <ReferenceBar projectId={projectId} choice={choice} />
                : <p className="text-xs text-muted-foreground">{brandName} has no client project linked, so BOSS follows its recent captions. You can link one in the brand setup.</p>}
            </>
          )}
          {reply?.task === "brand" && (
            <div className="space-y-3">
              <Field label="Purpose">{reply.brand.purpose}</Field>
              <Field label="Writing rules">{reply.brand.rules}</Field>
              <Field label="Columns">{reply.brand.columns.map((column) => `${column.label}${column.hint ? `: ${column.hint}` : ""}`).join("\n")}</Field>
            </div>
          )}
          {reply?.task === "direction" && (
            <div className="space-y-3">
              <Field label="Name">{reply.direction.name}</Field><Field label="Objective">{reply.direction.objective}</Field><Field label="Audience">{reply.direction.audience}</Field>
              <Field label="Key message">{reply.direction.message}</Field><Field label="Success looks like">{reply.direction.success}</Field><Field label="Production notes">{reply.direction.notes}</Field>
            </div>
          )}
          {(reply?.task === "themes" || reply?.task === "batches") && (
            <div className="space-y-2">{reply.plans.map((item, index) => (
              <ProposalRow key={item.starts_on} on={!left.has(index)} onToggle={() => toggle(index)} title={item.name} meta={periodLabel(item.starts_on, item.ends_on)}>
                <span className="block text-muted-foreground">{item.objective}</span>
                {item.message && <span className="block text-xs text-muted-foreground">Key message: {item.message}</span>}
              </ProposalRow>
            ))}</div>
          )}
          {reply?.task === "pieces" && (
            <div className="space-y-2">{reply.pieces.map((item, index) => (
              <ProposalRow key={index} on={!left.has(index)} onToggle={() => toggle(index)} title={item.theme} meta={[dayLabel(item.day), item.at && timeLabel(item.at), item.type].filter(Boolean).join(", ")}>
                {columns.map((column) => item.extras[column.id] && <span key={column.id} className="block text-xs text-muted-foreground">{column.label}: {item.extras[column.id]}</span>)}
                {item.cover && <span className="block text-xs text-muted-foreground">Cover: {item.cover}{item.needs_art ? " (to make)" : ""}</span>}
              </ProposalRow>
            ))}</div>
          )}
          <div role="status" className="empty:hidden">
            {ask.isPending ? <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />BOSS is working on it. It can take up to two minutes.</p>
              : reply?.note ? <p className="flex gap-2 rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200"><AlertCircle className="h-4 w-4 shrink-0" /><span><span className="font-medium">From BOSS:</span> {reply.note}</span></p> : null}
          </div>
          {reply && (
            <div className="flex gap-2">
              <Input aria-label="Ask BOSS for a change" value={change} maxLength={2_000} disabled={busy} placeholder="Ask for a change to this proposal" onChange={(event) => setChange(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter" && change.trim()) { event.preventDefault(); void run(change.trim()); } }} />
              <Button type="button" size="icon" variant="outline" aria-label="Send to BOSS" className="shrink-0" disabled={busy || !change.trim()} onClick={() => void run(change.trim())}><Send className="h-4 w-4" /></Button>
            </div>
          )}
          {error && <p role="alert" className="flex gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-700 dark:border-red-400/30 dark:bg-red-400/10 dark:text-red-200"><AlertCircle className="h-4 w-4 shrink-0" />{error}</p>}
        </div>
        <DialogFooter className="border-t px-6 py-4">
          {reply && <Button variant="ghost" disabled={busy} onClick={() => setReply(null)}>Start over</Button>}
          <Button variant="outline" disabled={busy} onClick={() => onOpenChange(false)}>Cancel</Button>
          {reply
            ? <Button disabled={busy || (rows.length > 0 && kept === 0)} onClick={() => void keep()}>{saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Check className="mr-1.5 h-4 w-4" />}{text.keep(kept)}</Button>
            : <Button disabled={busy} onClick={() => void run("")}>{ask.isPending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Bot className="mr-1.5 h-4 w-4" />}{text.ask}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

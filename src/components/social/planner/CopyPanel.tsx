import { useEffect, useState } from "react";
import { AlertCircle, Bot, Loader2, Send, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import ReferenceBar from "@/components/boss/ReferenceBar";
import type { CopyWriter } from "@/hooks/useMasterPlanner";
import type { ReferenceChoice } from "@/hooks/useProjectReferences";
import { copyEstimate, type Plan, type PlanPiece } from "@/lib/planner/plan";
import { NETWORK_NAME, PLAN_NETWORKS } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import type { CopyPart } from "../../../../supabase/functions/_shared/social-planner.ts";
import { Chip, NETWORK_ICON } from "./networks";

const QUICK = [
  { label: "Shorter", change: "Make it about half as long. Keep the opening idea, the call to action and any hashtags." },
  { label: "Stronger hook", change: "Rewrite the first line so it stops the right person. Keep the rest, adjusting only what no longer follows from it." },
  { label: "Another version", change: "Write a different version: another angle, another opening and another structure, with the same facts and objective." },
];
const isMissing = (piece: PlanPiece, part: CopyPart) => (part === "screen" ? piece.format !== "text" && !piece.on_screen_text.trim() : !piece.written.includes(part));

/** How a job is going and how it went, with the way back. */
export function WriterStatus({ writer }: { writer: CopyWriter }) {
  const { progress, report, canUndo } = writer;
  if (!progress && !report) return null;
  return (
    <div role="status" className="space-y-2">
      {progress && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
          <span className="min-w-0 flex-1 tabular-nums">{progress.total === 1 ? "BOSS is writing. It can take a minute." : `BOSS is writing: ${progress.done} of ${progress.total} pieces done. Each group is saved as it arrives.`}</span>
          {progress.total > 3 && <Button size="sm" variant="ghost" onClick={writer.stop}>Stop after this group</Button>}
        </div>
      )}
      {report && (
        <div className="space-y-1.5 rounded-lg border bg-background px-3 py-2 text-sm">
          <div className="flex items-center gap-2">
            <span className="min-w-0 flex-1">{report.written ? `BOSS wrote ${report.written} ${report.written === 1 ? "piece" : "pieces"}${report.cents ? ` for ${report.cents}¢ of credit` : ""}.` : report.error ? "BOSS did not write anything." : "Nothing was missing, so nothing changed."}</span>
            {canUndo && <Button size="sm" variant="ghost" onClick={() => void writer.undo()}><Undo2 className="mr-1.5 h-3.5 w-3.5" />Undo</Button>}
            <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Close this message" onClick={writer.dismiss}><X className="h-3.5 w-3.5" /></Button>
          </div>
          {report.notes.map((note, index) => <p key={index} className="flex gap-2 text-xs text-amber-800 dark:text-amber-400"><AlertCircle className="h-4 w-4 shrink-0" /><span><span className="font-medium">From BOSS, not published:</span> {note}</span></p>)}
          {report.error && <p role="alert" className="flex gap-2 text-xs text-destructive"><AlertCircle className="h-4 w-4 shrink-0" />{report.error}</p>}
        </div>
      )}
    </div>
  );
}

/**
 * BOSS writing copy for one piece or a whole batch: what is missing, or a change
 * to what is there. A change can also become one of the brand's writing rules.
 */
export default function CopyPanel({ plan, pieces, writer, projectId, choice, onRemember, onStart }: {
  plan: Plan; pieces: PlanPiece[]; writer: CopyWriter; projectId: string | null; choice: ReferenceChoice;
  onRemember: (rule: string) => Promise<unknown>;
  onStart?: () => void;
}) {
  const all: CopyPart[] = ["screen", ...PLAN_NETWORKS.filter((network) => plan.networks.includes(network))];
  const [parts, setParts] = useState<CopyPart[]>(all);
  const [change, setChange] = useState("");
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState("");
  // The networks of a plan can change while this is open.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setParts(all); }, [plan.networks.join()]);

  const one = pieces.length === 1;
  const missing = pieces.filter((piece) => parts.some((part) => isMissing(piece, part)));
  const missingParts = parts.filter((part) => missing.some((piece) => isMissing(piece, part)));
  const withCopy = pieces.filter((piece) => parts.some((part) => (part === "screen" ? piece.on_screen_text.trim() : piece.written.includes(part))));
  const busy = writer.progress !== null;
  const cost = (count: number, chosen: CopyPart[]) => `about ${copyEstimate(count, PLAN_NETWORKS.filter((network) => chosen.includes(network)))}¢`;

  const start = (job: { pieces: PlanPiece[]; parts: CopyPart[]; change: string }) => {
    setError("");
    void writer.write({ ...job, referenceIds: choice.ids });
    onStart?.();
  };
  const ask = async (instruction: string, keep: boolean) => {
    if (keep) {
      try { await onRemember(instruction); }
      catch (problem) { return setError(problem instanceof Error ? problem.message : "The rule could not be saved."); }
    }
    setChange("");
    setRemember(false);
    start({ pieces: withCopy, parts, change: instruction });
  };

  return (
    <div className="space-y-3">
      <div role="group" aria-label="What BOSS writes" className="flex flex-wrap gap-1.5">
        {all.map((part) => {
          const Icon = part === "screen" ? null : NETWORK_ICON[part];
          const on = parts.includes(part);
          return <Chip key={part} on={on} disabled={busy} onClick={() => setParts(all.filter((item) => (item === part ? !on : parts.includes(item))))}>{Icon && <Icon className="h-3.5 w-3.5" />}{part === "screen" ? "On-screen text" : NETWORK_NAME[part]}</Chip>;
        })}
      </div>
      {projectId && <ReferenceBar projectId={projectId} choice={choice} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={busy || !missing.length} onClick={() => start({ pieces: missing, parts: missingParts, change: "" })}>
          <Bot className="mr-1.5 h-3.5 w-3.5" />{missing.length ? (one ? "Write what is missing" : `Write what is missing in ${missing.length} ${missing.length === 1 ? "piece" : "pieces"}`) : "Nothing is missing"}
        </Button>
        {one && withCopy.length > 0 && QUICK.map((item) => <Button key={item.label} type="button" size="sm" variant="outline" className="bg-background" disabled={busy} onClick={() => void ask(item.change, false)}>{item.label}</Button>)}
        {missing.length > 0 && <span className="text-xs text-muted-foreground">{cost(missing.length, missingParts)} of BOSS credit. Your own words are not touched.</span>}
      </div>
      {withCopy.length > 0 && (
        <div className="space-y-2">
          <div className="flex gap-2">
            <Input aria-label="Ask BOSS for a change" value={change} maxLength={2_000} disabled={busy} className="bg-background" placeholder={one ? "Ask for a change to this piece" : `Ask for a change to all ${withCopy.length} pieces, such as: close with a blessing`}
              onChange={(event) => setChange(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter" && change.trim()) { event.preventDefault(); void ask(change.trim(), remember); } }} />
            <Button type="button" size="icon" variant="outline" aria-label="Send to BOSS" className="shrink-0 bg-background" disabled={busy || !change.trim() || !parts.length} onClick={() => void ask(change.trim(), remember)}><Send className="h-4 w-4" /></Button>
          </div>
          {change.trim() && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
              <label className="flex cursor-pointer items-center gap-2"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} className="h-4 w-4 accent-primary" />Also keep this as a writing rule for the brand</label>
              <span>{cost(withCopy.length, parts)} of BOSS credit</span>
            </div>
          )}
        </div>
      )}
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    </div>
  );
}

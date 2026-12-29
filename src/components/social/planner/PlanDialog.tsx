import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { NewPlan } from "@/hooks/useMasterPlanner";
import type { PlanNetwork } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import { NetworkChips } from "./networks";
import type { Editing } from "./usePlannerBoard";

const LEVELS = {
  goal: { label: "goal", about: "What the brand wants from a quarter or a year. Everything on the calendar between these dates works for it.", placeholder: "Make daily prayer a habit" },
  theme: { label: "month", about: "What one month is about.", placeholder: "Begin again" },
  batch: { label: "week", about: "The days you plan and produce together. They can be any days, not only Monday to Sunday.", placeholder: "Named by its dates if you leave this empty" },
};

/** Names and dates a goal, a month's theme or a week. Its place comes from its dates. */
export default function PlanDialog({ editing, networks, onClose, onSave }: {
  /** What to change or to start; null keeps it closed. */
  editing: Editing | null; networks: PlanNetwork[];
  onClose: () => void; onSave: (plan: NewPlan) => Promise<unknown>;
}) {
  const level = editing?.level ?? "batch";
  const plan = editing?.plan ?? null;
  const [draft, setDraft] = useState<NewPlan>({ level, name: "", starts_on: "", ends_on: "", networks });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!editing) return;
    setError("");
    setDraft({ level: editing.level, name: editing.plan?.name ?? "", starts_on: editing.span.starts_on, ends_on: editing.span.ends_on, networks: editing.plan?.networks ?? networks });
    // Filled once each time it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);
  const text = LEVELS[level];

  const save = async () => {
    if (!draft.starts_on || !draft.ends_on) return setError("Choose the first and the last day.");
    if (draft.ends_on < draft.starts_on) return setError("The last day is before the first one.");
    const name = draft.name.trim();
    if (!name && level === "goal") return setError("Give it a name. BOSS can sharpen it later.");
    setSaving(true);
    setError("");
    try { await onSave({ ...draft, name }); onClose(); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "The plan could not be saved."); }
    finally { setSaving(false); }
  };
  return (
    <Dialog open={editing !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader className="text-left"><DialogTitle>{plan ? `Change this ${text.label}` : `New ${text.label}`}</DialogTitle><DialogDescription>{text.about}</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5"><Label htmlFor="plan-name" className="text-xs">Name</Label><Input id="plan-name" value={draft.name} maxLength={160} placeholder={text.placeholder} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor="plan-from" className="text-xs">First day</Label><Input id="plan-from" type="date" value={draft.starts_on} onChange={(event) => setDraft({ ...draft, starts_on: event.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="plan-to" className="text-xs">Last day</Label><Input id="plan-to" type="date" min={draft.starts_on} value={draft.ends_on} onChange={(event) => setDraft({ ...draft, ends_on: event.target.value })} /></div>
          </div>
          <div className="space-y-1.5"><p className="text-xs font-medium">Networks</p><NetworkChips value={draft.networks ?? []} onChange={(value) => setDraft({ ...draft, networks: value })} /></div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={saving} onClick={() => void save()}>{saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{plan ? "Save" : "Create"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

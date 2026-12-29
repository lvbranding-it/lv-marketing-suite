import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import type { NewPlan } from "@/hooks/useMasterPlanner";
import { newPeriod, parentChoices, periodLabel, type Plan } from "@/lib/planner/plan";
import type { PlanLevel, PlanNetwork } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import { NetworkChips } from "./networks";

export const LEVELS: Record<PlanLevel, { label: string; about: string; placeholder: string }> = {
  goal: { label: "Goal", about: "What the brand wants from a quarter or a year. Monthly themes go inside it.", placeholder: "Make daily prayer a habit" },
  theme: { label: "Monthly theme", about: "What one month is about. Batches of days go inside it.", placeholder: "Begin again" },
  batch: { label: "Batch of days", about: "The days you plan and produce together. The pieces go inside it.", placeholder: "Named by its dates if you leave this empty" },
};
const ALONE = "none";

/** Starts a plan, or changes its name, dates, networks and place. */
export default function PlanDialog({ level, plan, parentId, plans, networks, open, onOpenChange, onSave }: {
  level: PlanLevel;
  /** The plan to change; without one, it makes a new plan. */
  plan: Plan | null;
  /** The plan a new one was started from. */
  parentId: string | null;
  plans: Plan[]; networks: PlanNetwork[];
  open: boolean; onOpenChange: (open: boolean) => void;
  onSave: (plan: NewPlan) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<NewPlan>({ level, name: "", starts_on: "", ends_on: "", parent_id: null, networks });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!open) return;
    setError("");
    setDraft(plan
      ? { level, name: plan.name, starts_on: plan.starts_on, ends_on: plan.ends_on, parent_id: plan.parent_id, networks: plan.networks }
      : { level, name: "", parent_id: parentId, networks, ...newPeriod(level, plans, plans.find((item) => item.id === parentId) ?? null, new Date().toLocaleDateString("en-CA")) });
    // Filled once each time it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, level, plan?.id, parentId]);
  const text = LEVELS[level];
  const choices = parentChoices(level, plans);

  const save = async () => {
    if (!draft.starts_on || !draft.ends_on) return setError("Choose the first and the last day.");
    if (draft.ends_on < draft.starts_on) return setError("The last day is before the first one.");
    const name = draft.name.trim() || (level === "batch" ? periodLabel(draft.starts_on, draft.ends_on) : "");
    if (!name) return setError("Give it a name. BOSS can sharpen it later.");
    setSaving(true);
    setError("");
    try { await onSave({ ...draft, name }); onOpenChange(false); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "The plan could not be saved."); }
    finally { setSaving(false); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader className="text-left"><DialogTitle>{plan ? `Change this ${text.label.toLowerCase()}` : `New ${text.label.toLowerCase()}`}</DialogTitle><DialogDescription>{text.about}</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5"><Label htmlFor="plan-name" className="text-xs">Name</Label><Input id="plan-name" value={draft.name} maxLength={160} placeholder={text.placeholder} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5"><Label htmlFor="plan-from" className="text-xs">First day</Label><Input id="plan-from" type="date" value={draft.starts_on} onChange={(event) => setDraft({ ...draft, starts_on: event.target.value })} /></div>
            <div className="space-y-1.5"><Label htmlFor="plan-to" className="text-xs">Last day</Label><Input id="plan-to" type="date" min={draft.starts_on} value={draft.ends_on} onChange={(event) => setDraft({ ...draft, ends_on: event.target.value })} /></div>
          </div>
          {choices.length > 0 && (
            <div className="space-y-1.5"><Label htmlFor="plan-parent" className="text-xs">Part of</Label>
              <Select value={draft.parent_id ?? ALONE} onValueChange={(value) => setDraft({ ...draft, parent_id: value === ALONE ? null : value })}>
                <SelectTrigger id="plan-parent"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={ALONE}>On its own</SelectItem>{choices.map((item) => <SelectItem key={item.id} value={item.id}>{item.name} ({periodLabel(item.starts_on, item.ends_on)})</SelectItem>)}</SelectContent>
              </Select>
            </div>
          )}
          <div className="space-y-1.5"><p className="text-xs font-medium">Networks</p><NetworkChips value={draft.networks ?? []} onChange={(value) => setDraft({ ...draft, networks: value })} /></div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button disabled={saving} onClick={() => void save()}>{saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}{plan ? "Save" : "Create"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

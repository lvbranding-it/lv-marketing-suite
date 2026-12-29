import { useEffect, useState } from "react";
import { Bot, Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import BrandProjectSelect from "@/components/social/BrandProjectSelect";
import { withColumns, type BrandSetup } from "@/lib/planner/plan";
import type { SocialBrand } from "@/lib/socialBrands";
import { MAX_COLUMNS } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import BossDialog from "./BossDialog";
import { NetworkChips } from "./networks";

/** What stays the same from one plan to the next: why the brand publishes, how it writes, and its own columns. */
export default function SetupDialog({ brand, setup, projectId, canLink, open, onOpenChange, onSave }: {
  brand: SocialBrand; setup: BrandSetup; projectId: string | null; canLink: boolean;
  open: boolean; onOpenChange: (open: boolean) => void;
  onSave: (setup: BrandSetup) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState(setup);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [asking, setAsking] = useState(false);
  useEffect(() => { if (open) { setDraft(setup); setError(""); } }, [open, setup]);
  const setColumn = (index: number, change: { label?: string; hint?: string }) => setDraft({ ...draft, columns: draft.columns.map((column, at) => (at === index ? { ...column, ...change } : column)) });
  const save = async (then: () => void) => {
    setSaving(true);
    setError("");
    try { await onSave({ ...draft, columns: withColumns([], draft.columns) }); then(); }
    catch (problem) { setError(problem instanceof Error ? problem.message : "The setup could not be saved."); }
    finally { setSaving(false); }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader className="text-left"><DialogTitle>{brand.name}: brand setup</DialogTitle><DialogDescription>BOSS reads this before it plans or writes anything for the brand.</DialogDescription></DialogHeader>
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
            <p className="min-w-0 flex-1 basis-60 text-sm">BOSS can propose all of this from the brand's captions{projectId ? " and its client project" : ""}.</p>
            <Button size="sm" disabled={saving} onClick={() => void save(() => setAsking(true))}><Bot className="mr-1.5 h-4 w-4" />Set up with BOSS</Button>
          </div>
          <BrandProjectSelect id="planner-project" brand={brand} projectId={projectId} canLink={canLink} />
          <div className="space-y-1.5"><Label htmlFor="setup-purpose" className="text-xs">Purpose</Label><Textarea id="setup-purpose" rows={2} maxLength={2_000} value={draft.purpose} placeholder="Why this brand publishes, and for whom" onChange={(event) => setDraft({ ...draft, purpose: event.target.value })} /></div>
          <div className="space-y-1.5"><Label htmlFor="setup-rules" className="text-xs">Writing rules, one per line</Label><Textarea id="setup-rules" rows={5} maxLength={6_000} value={draft.rules} placeholder={"Close with a blessing before the hashtags.\nInvite people to write Amen, never as a condition."} onChange={(event) => setDraft({ ...draft, rules: event.target.value })} /></div>
          <div className="space-y-2">
            <div><p className="text-xs font-medium">The brand's own columns</p><p className="text-xs text-muted-foreground">Day, time, type, theme and cover are always there. Add what only this brand needs.</p></div>
            {draft.columns.map((column, index) => (
              <div key={index} className="flex items-center gap-2">
                <Input aria-label="Column name" value={column.label} maxLength={40} placeholder="Liturgical anchor" className="w-2/5" onChange={(event) => setColumn(index, { label: event.target.value })} />
                <Input aria-label="What goes in it" value={column.hint} maxLength={160} placeholder="Feast or saint of the day" onChange={(event) => setColumn(index, { hint: event.target.value })} />
                <Button type="button" size="icon" variant="ghost" className="shrink-0" aria-label={`Remove ${column.label || "column"}`} onClick={() => setDraft({ ...draft, columns: draft.columns.filter((_, at) => at !== index) })}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
            {draft.columns.length < MAX_COLUMNS && <Button type="button" size="sm" variant="outline" onClick={() => setDraft({ ...draft, columns: [...draft.columns, { id: "", label: "", hint: "" }] })}><Plus className="mr-1.5 h-4 w-4" />Add a column</Button>}
          </div>
          <div className="space-y-1.5"><p className="text-xs font-medium">Networks new plans start with</p><NetworkChips value={draft.networks} onChange={(networks) => setDraft({ ...draft, networks })} /></div>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button disabled={saving} onClick={() => void save(() => onOpenChange(false))}>{saving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Save setup</Button></DialogFooter>
        {/* What is typed is saved first, so BOSS builds on it. The proposal fills this form; saving it stays with the person. */}
        <BossDialog task="brand" open={asking} onOpenChange={setAsking} brandKey={brand.key} brandName={brand.name} plan={null} columns={draft.columns} projectId={projectId}
          onKeep={async (reply) => { if (reply.task === "brand") setDraft((current) => ({ ...current, purpose: reply.brand.purpose, rules: reply.brand.rules, columns: withColumns(current.columns, reply.brand.columns) })); }} />
      </DialogContent>
    </Dialog>
  );
}

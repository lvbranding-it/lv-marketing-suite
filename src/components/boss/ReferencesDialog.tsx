import { useState } from "react";
import { FileText, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useFileProblem } from "@/hooks/useBossFiles";
import { useLanguage } from "@/hooks/useLanguage";
import { useProjectReferences, useReferenceChanges, type ProjectReference } from "@/hooks/useProjectReferences";
import { toast } from "@/hooks/use-toast";
import { BossFileError, centsLabel } from "@/lib/boss/files";
import { fileCents, MAX_REFERENCES, REFERENCE_KINDS, type ReferenceKind } from "../../../supabase/functions/_shared/boss-file-rules.ts";
import { AttachButton, FileDrop } from "./BossFiles";

/** Where the team saves what BOSS should know by sight about a client. */
export default function ReferencesDialog({ projectId, open, onOpenChange }: { projectId: string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t } = useLanguage();
  const { data: references = [], isLoading, isError } = useProjectReferences(open ? projectId : null);
  const { add, update, remove } = useReferenceChanges(projectId);
  const problem = useFileProblem();
  const [adding, setAdding] = useState(0);
  const failed = () => toast({ variant: "destructive", description: t("boss.references.failed") });

  const addAll = async (files: File[]) => {
    const room = MAX_REFERENCES - references.length;
    if (files.length > room) toast({ description: t("boss.references.limit", { count: MAX_REFERENCES }) });
    const chosen = files.slice(0, Math.max(0, room));
    for (let left = chosen.length; left > 0; left -= 1) {
      setAdding(left);
      const file = chosen[chosen.length - left];
      try { await add.mutateAsync(file); } catch (error) { if (error instanceof BossFileError) problem(error, file.name); else failed(); }
    }
    setAdding(0);
  };
  const change = (reference: ProjectReference, values: Partial<Pick<ProjectReference, "kind" | "title" | "note" | "use_by_default">>) =>
    update.mutate({ id: reference.id, ...values }, { onError: failed });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[88dvh] max-w-2xl flex-col gap-0 overflow-hidden p-0">
        <FileDrop onFiles={(files) => void addAll(files)} disabled={adding > 0 || isLoading || isError} className="flex min-h-0 flex-1 flex-col">
          <DialogHeader className="border-b border-border px-5 py-4 pr-12 text-left">
            <DialogTitle>{t("boss.references.title")}</DialogTitle>
            <DialogDescription>{t("boss.references.about")}</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-5">
            {isLoading ? <Loader2 className="mx-auto my-10 h-5 w-5 animate-spin text-muted-foreground" />
              : isError ? <p role="alert" className="py-10 text-center text-sm text-destructive">{t("boss.references.unavailable")}</p>
                : references.length === 0 ? <p className="py-10 text-center text-sm text-muted-foreground">{t("boss.references.empty")}</p>
                  : (
                    <ul className="divide-y divide-border">
                      {references.map((reference) => {
                        const cost = centsLabel(fileCents(reference));
                        return (
                          <li key={reference.id} className="flex gap-3 py-4">
                            <span className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-lg border border-border bg-muted text-muted-foreground">
                              {reference.preview ? <img src={reference.preview} alt="" className="h-full w-full object-contain" /> : <FileText size={22} />}
                            </span>
                            <div className="min-w-0 flex-1 space-y-2">
                              <div className="flex flex-wrap gap-2 sm:flex-nowrap">
                                <Input aria-label={t("boss.references.name")} defaultValue={reference.title} maxLength={160} className="h-9 min-w-0 flex-1 basis-40"
                                  onBlur={(event) => { const title = event.target.value.trim(); if (!title) event.target.value = reference.title; else if (title !== reference.title) change(reference, { title }); }} />
                                <Select value={reference.kind} onValueChange={(kind) => change(reference, { kind: kind as ReferenceKind })}>
                                  <SelectTrigger aria-label={t("boss.references.kind")} className="h-9 w-full sm:w-48"><SelectValue /></SelectTrigger>
                                  <SelectContent>{REFERENCE_KINDS.map((kind) => <SelectItem key={kind} value={kind}>{t(`boss.kind.${kind}`)}</SelectItem>)}</SelectContent>
                                </Select>
                              </div>
                              <Input aria-label={t("boss.references.note")} defaultValue={reference.note} maxLength={500} placeholder={t("boss.references.notePlaceholder")} className="h-9"
                                onBlur={(event) => { const note = event.target.value.trim(); if (note !== reference.note) change(reference, { note }); }} />
                              <div className="flex items-center gap-2 text-xs text-muted-foreground">
                                <label className="flex items-center gap-2">
                                  <Switch checked={reference.use_by_default} onCheckedChange={(on) => change(reference, { use_by_default: on })} />
                                  {t("boss.references.always")}
                                </label>
                                <span className="ml-auto text-right">
                                  {reference.pages ? `${t("boss.references.pages", { count: reference.pages })} ` : ""}
                                  {cost ? t("boss.references.each", { cost }) : t("boss.references.eachSmall")}
                                </span>
                                <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0 text-muted-foreground hover:text-destructive" aria-label={t("boss.references.delete", { name: reference.title })} disabled={remove.isPending}
                                  onClick={() => { if (window.confirm(t("boss.references.confirmDelete", { name: reference.title }))) remove.mutate(reference.id, { onError: failed }); }}>
                                  <Trash2 size={14} />
                                </Button>
                              </div>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-border px-5 py-3">
            <AttachButton label={adding ? t("boss.references.adding", { count: adding }) : t("boss.references.add")} preparing={adding > 0} disabled={isLoading || isError || references.length >= MAX_REFERENCES} onFiles={(files) => void addAll(files)} />
            <p className="min-w-0 flex-1 text-[11px] text-muted-foreground">{t("boss.references.addHint")}</p>
          </div>
        </FileDrop>
      </DialogContent>
    </Dialog>
  );
}

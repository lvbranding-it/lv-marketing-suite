import { useState } from "react";
import { Bookmark, Check, FileText, Settings2 } from "lucide-react";
import { useLanguage } from "@/hooks/useLanguage";
import type { ReferenceChoice } from "@/hooks/useProjectReferences";
import { centsLabel } from "@/lib/boss/files";
import { cn } from "@/lib/utils";
import ReferencesDialog from "./ReferencesDialog";

/** The references saved for a client, each one a switch for the task at hand. */
export default function ReferenceBar({ projectId, choice, className }: { projectId: string; choice: ReferenceChoice; className?: string }) {
  const { t } = useLanguage();
  const [managing, setManaging] = useState(false);
  const { references, isOn, ids, cents, toggle } = choice;
  const cost = centsLabel(cents);
  return (
    <div className={cn("space-y-1.5", className)}>
      {references.length === 0 ? (
        <button type="button" onClick={() => setManaging(true)} className="inline-flex items-center gap-1.5 rounded-md py-1 text-left text-xs text-muted-foreground hover:text-foreground">
          <Bookmark size={13} className="shrink-0" />{t("boss.references.start")}
        </button>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] text-muted-foreground">
              <span className="font-medium text-foreground">{t("boss.references.count", { on: ids.length, all: references.length })}</span>
              {ids.length > 0 && ` ${cost ? t("boss.references.cost", { cost }) : t("boss.references.costSmall")}`}
            </p>
            <button type="button" onClick={() => setManaging(true)} className="inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
              <Settings2 size={12} />{t("boss.references.manage")}
            </button>
          </div>
          <div className="-m-0.5 flex max-h-32 flex-wrap gap-1.5 overflow-y-auto p-0.5" role="group" aria-label={t("boss.references.title")}>
            {references.map((reference) => {
              const on = isOn(reference);
              return (
                <button key={reference.id} type="button" aria-pressed={on} onClick={() => toggle(reference)} title={reference.title}
                  className={cn("flex h-9 max-w-[170px] shrink-0 items-center gap-1.5 overflow-hidden rounded-lg border pr-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    on ? "border-primary bg-primary/10 text-foreground" : "border-border bg-background text-muted-foreground opacity-70 hover:opacity-100")}>
                  <span className="relative grid h-9 w-9 shrink-0 place-items-center bg-muted">
                    {reference.preview ? <img src={reference.preview} alt="" className={cn("h-9 w-9 object-cover", !on && "grayscale")} /> : <FileText size={14} />}
                    {on && <span className="absolute bottom-0 right-0 grid h-4 w-4 place-items-center rounded-tl bg-primary text-primary-foreground"><Check size={11} /></span>}
                  </span>
                  <span className="truncate">{reference.title}</span>
                </button>
              );
            })}
          </div>
        </>
      )}
      <ReferencesDialog projectId={projectId} open={managing} onOpenChange={setManaging} />
    </div>
  );
}

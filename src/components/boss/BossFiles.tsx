import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { FileText, Loader2, Paperclip, X } from "lucide-react";
import { useLanguage } from "@/hooks/useLanguage";
import { BOSS_ACCEPT, filePreview } from "@/lib/boss/files";
import { cn } from "@/lib/utils";
import type { BossFile } from "../../../supabase/functions/_shared/boss-file-rules.ts";

/** An area that takes files dropped on it, and pasted screenshots. */
export function FileDrop({ onFiles, disabled, className, children }: { onFiles: (files: File[]) => void; disabled?: boolean; className?: string; children: ReactNode }) {
  const { t } = useLanguage();
  const [over, setOver] = useState(false);
  const carriesFiles = (event: DragEvent) => Array.from(event.dataTransfer.types).includes("Files");
  return (
    <div
      className={cn("relative", className)}
      onDragOver={(event) => {
        if (!carriesFiles(event)) return;
        event.preventDefault();
        event.stopPropagation();
        setOver(!disabled);
      }}
      onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); }}
      onDrop={(event) => {
        if (!carriesFiles(event)) return;
        // Without this the browser leaves the page to open the file. A dialog's
        // events also reach the area it was opened from, hence the stop.
        event.preventDefault();
        event.stopPropagation();
        setOver(false);
        if (!disabled) onFiles(Array.from(event.dataTransfer.files));
      }}
      onPaste={(event) => {
        const files = Array.from(event.clipboardData.files);
        // Word and Excel add a picture of the copied text; the text is what was meant.
        if (!files.length || event.clipboardData.getData("text/plain")) return;
        event.preventDefault();
        event.stopPropagation();
        if (!disabled) onFiles(files);
      }}
    >
      {children}
      {over && (
        <div className="pointer-events-none absolute inset-0 z-40 grid place-items-center rounded-lg border-2 border-dashed border-primary bg-background/85 text-sm font-medium">
          {t("boss.dropHere")}
        </div>
      )}
    </div>
  );
}

export function AttachButton({ onFiles, preparing, disabled, label, className }: { onFiles: (files: File[]) => void; preparing?: boolean; disabled?: boolean; label?: string; className?: string }) {
  const { t } = useLanguage();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={input} type="file" multiple accept={BOSS_ACCEPT} className="hidden" tabIndex={-1} aria-hidden
        onChange={(event) => { onFiles(Array.from(event.target.files ?? [])); event.target.value = ""; }} />
      <button type="button" onClick={() => input.current?.click()} disabled={disabled || preparing} title={t("boss.attachHint")} aria-label={label ?? t("boss.attach")}
        className={cn("shrink-0 inline-flex items-center justify-center gap-1.5 rounded-md border border-input bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-40", label ? "h-9 px-3 text-xs font-medium" : "h-11 w-11 md:h-9 md:w-9", className)}>
        {preparing ? <Loader2 size={16} className="animate-spin" /> : <Paperclip size={16} />}
        {label}
      </button>
    </>
  );
}

/** Files as small tiles: waiting to be sent, with a way to remove each, or inside a message. */
export function FileTiles({ files, onRemove, className }: { files: BossFile[]; onRemove?: (index: number) => void; className?: string }) {
  const { t } = useLanguage();
  if (!files.length) return null;
  return (
    <ul className={cn("flex flex-wrap gap-1.5", className)}>
      {files.map((file, index) => {
        const preview = filePreview(file);
        return (
          <li key={`${file.name}-${index}`} title={file.data ? file.name : t("boss.fileNotKept", { name: file.name })}
            className="flex items-center gap-1.5 overflow-hidden rounded-lg border border-border bg-card pr-1.5 text-[11px] text-foreground">
            {preview ? <img src={preview} alt="" className="h-10 w-10 shrink-0 object-cover" /> : <span className="grid h-10 w-9 shrink-0 place-items-center bg-muted text-muted-foreground"><FileText size={14} /></span>}
            <span className="max-w-[140px] truncate font-medium">{file.name}</span>
            {onRemove && (
              <button type="button" onClick={() => onRemove(index)} aria-label={t("boss.removeFile", { name: file.name })} className="grid h-7 w-7 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground">
                <X size={13} />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}

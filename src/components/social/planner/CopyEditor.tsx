import { useRef, useState, type ComponentProps, type FocusEvent, type ReactNode } from "react";
import { TooltipPortal } from "@radix-ui/react-tooltip";
import { AlertCircle, Bot, Check, ChevronsDownUp, Copy, Loader2, RefreshCw, Send, Undo2, X, Zap, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useToast } from "@/hooks/use-toast";
import { changeRequest, copyEstimate, copyProblem, partOf, textsOf, type CopyName, type Plan, type PlanPiece } from "@/lib/planner/plan";
import { cn } from "@/lib/utils";
import { COPY_LIMIT, NETWORK_NAME } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import SavedText from "./SavedText";
import type { Board } from "./usePlannerBoard";

/** What the team asks for most. Each is one click on a text, or on a whole post. */
export const QUICK: { label: string; icon: LucideIcon; change: string; /** Only makes sense for a text as a whole. */ whole?: boolean }[] = [
  { label: "Shorter", icon: ChevronsDownUp, change: "Make it about half as long. Keep the opening idea, the call to action and any hashtags." },
  { label: "Stronger hook", icon: Zap, whole: true, change: "Rewrite the first line so it stops the right person. Keep the rest, adjusting only what no longer follows from it." },
  { label: "Another version", icon: RefreshCw, change: "Write a different version: another angle, another opening and another structure, with the same facts and objective." },
];
const TEXT_NAME: Record<CopyName, string> = {
  on_screen_text: "On-screen text", instagram_caption: "Caption", facebook_caption: "Caption", linkedin_caption: "Post", tiktok_caption: "Caption", tiktok_cover: "Grid cover",
  youtube_title: "Title", youtube_description: "Description", youtube_tags: "Tags",
};
const MAX: Partial<Record<CopyName, number>> = { on_screen_text: 6_000, youtube_title: 300, tiktok_cover: 1_000, youtube_tags: 2_000 };
const BOSS_RED = "text-primary hover:text-primary dark:text-rose-400 dark:hover:text-rose-300";
const ONE_LINE: CopyName[] = ["youtube_title"];
const SHORT: CopyName[] = ["youtube_title", "youtube_tags", "tiktok_cover"];

/** A small button of the bar. */
function Tool({ icon: Icon, label, hint, wide, spin, className, ...rest }: { icon: LucideIcon; label: string; hint?: string; /** With its name beside it. */ wide?: boolean; spin?: boolean } & ComponentProps<"button">) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button type="button" aria-label={label} {...rest}
          className={cn("inline-flex h-7 min-w-7 shrink-0 items-center justify-center gap-1 rounded-md px-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40 [@media(pointer:coarse)]:h-9 [@media(pointer:coarse)]:min-w-8", wide && "px-1.5", className)}>
          <Icon className={cn("h-3.5 w-3.5 shrink-0", spin && "animate-spin")} />{wide && label}
        </button>
      </TooltipTrigger>
      <TooltipPortal><TooltipContent className="max-w-60 px-2 py-1 text-xs">{label}{hint && <span className="block text-muted-foreground">{hint}</span>}</TooltipContent></TooltipPortal>
    </Tooltip>
  );
}

function CopyTool({ text, name }: { text: () => string; name: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text()); setCopied(true); window.setTimeout(() => setCopied(false), 1_500); }
    catch { toast({ variant: "destructive", description: "The text could not be copied. Select it and copy it by hand." }); }
  };
  return <Tool icon={copied ? Check : Copy} label={copied ? "Copied" : `Copy the ${name}`} className={copied ? "text-emerald-600 dark:text-emerald-400" : ""} onClick={() => void copy()} />;
}

/** Any change, in the team's words. */
function AskTool({ passage, cost, disabled, wide, onAsk, onRemember }: { passage: string; cost: string; disabled: boolean; wide: boolean; onAsk: (change: string) => void; onRemember: (rule: string) => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  const [change, setChange] = useState("");
  const [remember, setRemember] = useState(false);
  const [error, setError] = useState("");
  const send = async () => {
    const words = change.trim();
    if (!words) return;
    if (remember) { try { await onRemember(words); } catch (problem) { return setError(problem instanceof Error ? problem.message : "The rule could not be saved."); } }
    setOpen(false); setChange(""); setRemember(false); setError("");
    onAsk(words);
  };
  return (
    <Popover open={open} onOpenChange={setOpen} modal>
      <PopoverTrigger asChild><Tool icon={Bot} label="Ask BOSS" hint={passage ? "About the selected words" : "Say what to change"} wide={wide} disabled={disabled} className={BOSS_RED} /></PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} className="w-[min(92vw,22rem)] space-y-2.5 p-3">
        <p className="text-xs font-medium">{passage ? "Change only the selected words" : "What should BOSS change?"}</p>
        {passage && <p className="line-clamp-2 border-l-2 border-primary/50 pl-2 text-xs text-muted-foreground">{passage}</p>}
        <div className="flex gap-2">
          <Input autoFocus aria-label="What should BOSS change?" value={change} maxLength={500} placeholder="Close with a blessing" className="h-9" onChange={(event) => setChange(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void send(); } }} />
          <Button size="icon" className="h-9 w-9 shrink-0" aria-label="Send to BOSS" disabled={!change.trim()} onClick={() => void send()}><Send className="h-4 w-4" /></Button>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={remember} onChange={(event) => setRemember(event.target.checked)} className="h-4 w-4 accent-primary" />Keep this as a writing rule for the brand</label>
        <p className="text-xs text-muted-foreground">{cost}. You can undo it.</p>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </PopoverContent>
    </Popover>
  );
}

/**
 * One text of a post with its own small bar, wherever it is edited: BOSS, the
 * changes asked for most, the way back and a copy button. What is typed saves
 * itself. With some words selected, BOSS changes only those.
 */
export default function CopyEditor({ board, plan, piece, field, compact = false, children }: {
  board: Board; plan: Plan; piece: PlanPiece; field: CopyName;
  /** For the table: icons without names, and no frame of its own. */
  compact?: boolean;
  /** A line under the text about this network's post. */
  children?: ReactNode;
}) {
  const { fields, writer, choice } = board;
  const area = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(piece[field]);
  const [passage, setPassage] = useState("");
  const job = fields.jobOf(piece.id, field);
  const part = partOf(field);
  const network = part === "screen" ? null : part;
  const several = textsOf(part).length > 1;
  const name = `${network ? `${NETWORK_NAME[network]} ` : ""}${TEXT_NAME[field].toLowerCase()}`;
  const filled = Boolean(text.trim());
  const busy = Boolean(job?.busy);
  const off = busy || writer.progress !== null;
  const cost = `About ${copyEstimate(1, network ? [network] : [])}¢ of BOSS credit`;
  const problem = field === "on_screen_text" ? null : copyProblem(field, text);
  const limit = field === "on_screen_text" ? undefined : COPY_LIMIT[field];

  const run = (change: string) => {
    const typed = area.current?.value ?? text;
    const request = change && changeRequest(field, change, passage);
    // Leaving the field saves it, and BOSS has it from here.
    area.current?.blur();
    setPassage("");
    void fields.improve({ plan, piece, field, text: typed, change: request, referenceIds: choice.ids });
  };
  /** The words stay chosen while the person is in this text, its bar or what the bar opens. */
  const leave = (event: FocusEvent<HTMLDivElement>) => {
    const to = event.relatedTarget as HTMLElement | null;
    if (event.currentTarget.contains(to) || to?.closest("[data-radix-popper-content-wrapper]") || document.activeElement === area.current) return;
    setPassage("");
  };
  return (
    <div onBlur={leave} className={cn("group/editor min-w-0", !compact && "overflow-hidden rounded-xl border bg-background focus-within:border-primary/60 focus-within:ring-1 focus-within:ring-primary/40")}>
      {/* The bar never takes the cursor or the selection from the text. What it opens is outside of it. */}
      <div onMouseDown={(event) => { if (event.currentTarget.contains(event.target as Node)) event.preventDefault(); }} className={cn("flex min-w-0 items-center gap-0.5", compact ? "h-7 [@media(pointer:coarse)]:h-9" : "flex-wrap border-b bg-muted/40 px-1.5 py-1")}>
        <span className={cn("mr-auto min-w-0 truncate text-xs text-muted-foreground", !compact && "px-1.5 font-medium text-foreground")}>
          {compact && field === textsOf(part)[0] && <span className="font-medium text-foreground md:hidden">{network ? NETWORK_NAME[network] : TEXT_NAME[field]}{several ? ", " : ""}</span>}{(!compact || several) && TEXT_NAME[field]}{!compact && passage && !busy && <span className="font-normal text-primary dark:text-rose-400">, only the selected words</span>}
        </span>
        {busy ? <span role="status" className="flex h-7 items-center gap-1.5 px-1.5 text-xs text-primary dark:text-rose-400"><Loader2 className="h-3.5 w-3.5 animate-spin" />Writing</span> : filled ? (
          <div role="toolbar" aria-label={name} className={cn("items-center gap-0.5", compact ? "flex opacity-70 transition-opacity group-focus-within/editor:opacity-100 group-hover/editor:opacity-100" : "contents sm:flex")}>
            {/* First, so the others stay where they are when it appears. */}
            {job?.other !== undefined && <Tool icon={Undo2} label={job.undone ? "Bring back BOSS's version" : "Undo what BOSS changed"} onClick={() => void fields.swap(plan.id, piece, field)} />}
            <AskTool passage={passage} cost={cost} disabled={off} wide={!compact} onAsk={run} onRemember={board.remember} />
            {QUICK.filter((item) => !(item.whole && SHORT.includes(field))).map((item) => <Tool key={item.label} icon={item.icon} label={item.label} hint={passage ? `Only the selected words. ${cost}` : cost} wide={!compact} disabled={off || Boolean(item.whole && passage)} onClick={() => run(item.change)} />)}
            <span aria-hidden className="mx-0.5 h-4 w-px bg-border" />
            <CopyTool text={() => area.current?.value ?? text} name={name} />
          </div>
        ) : textsOf(part).find((item) => !piece[item].trim()) === field && <Tool icon={Bot} label="Write with BOSS" hint={several ? `Every empty text of ${NETWORK_NAME[network!]}. ${cost}` : cost} wide disabled={off} className={BOSS_RED} onClick={() => run("")} />}
      </div>
      <SavedText bare area={area} aria-label={name} value={piece[field]} readOnly={busy} onText={setText} onPassage={(words) => setPassage(words.trim())}
        rows={compact || SHORT.includes(field) ? 1 : 3} oneLine={ONE_LINE.includes(field)} maxLength={MAX[field] ?? 10_000} placeholder="Write it here"
        onSave={(value) => board.savePiece(piece, { [field]: value })}
        className={cn("text-sm leading-relaxed", compact ? "py-0.5" : "px-3 py-2.5", busy && "opacity-50")} />
      <div className={cn("space-y-1 text-xs", !compact && "px-3 pb-2")}>
        {compact && passage && !busy && <p className="text-primary dark:text-rose-400">BOSS will change only the selected words.</p>}
        {problem ? <p className="flex items-start gap-1 text-amber-700 dark:text-amber-400"><AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" />{problem}</p>
          : limit && filled && (!compact || text.length > limit * 0.8) ? <p className="tabular-nums text-muted-foreground">{text.length.toLocaleString("en-US")} of {limit.toLocaleString("en-US")} characters</p> : null}
        {job && !busy && !job.quiet && (job.error || job.note || job.other !== undefined) && (
          <div role="status" className="flex items-start gap-1.5">
            <p className={cn("min-w-0 flex-1", job.error ? "text-destructive" : "text-muted-foreground")}>{job.error ?? (job.undone ? "This is the text from before." : `BOSS wrote this${job.cents ? ` for ${job.cents}¢` : ""}.`)}{job.note && <span className="block text-amber-800 dark:text-amber-400"><span className="font-medium">From BOSS, not published:</span> {job.note}</span>}</p>
            {job.other !== undefined && <button type="button" className="shrink-0 rounded font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => void fields.swap(plan.id, piece, field)}>{job.undone ? "Bring BOSS's back" : "Undo"}</button>}
            <button type="button" aria-label="Close this message" className="shrink-0 rounded text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => fields.dismiss(piece.id, field)}><X className="h-3.5 w-3.5" /></button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CircleDollarSign, ListChecks, Loader2, ShieldCheck, Slash } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { checkCommand, commandPictures, consentRequirement, defaultValues, estimateCommandCost, roleKey, MAX_COMMAND_REFERENCES, type CommandSelectionItem } from "@/lib/creative-canvas/commands/registry";
import { commandRuns } from "@/lib/creative-canvas/commands/catalog";
import { ASPECTS, type CommandDefinition, type CommandFramePlan, type CommandInput, type CommandValues } from "@/lib/creative-canvas/commands/types";
import { formatUsd } from "@/lib/creative-canvas/video";
import type { CreativeProvider } from "@/lib/creative-canvas/types";
import { MAX_BRIEF_CHARS, PICTURE_ROLES, type PictureRole } from "../../../supabase/functions/_shared/creative-canvas/frame-plan.ts";

export type CommandPictures = Array<{ item: CommandSelectionItem; role: PictureRole }>;

const PROVIDER_LABELS: Record<string, string> = { auto: "Auto", openai: "OpenAI", anthropic: "Claude", google: "Google" };

/** Choices that fit in half the panel; two in a row sit side by side. */
const SHORT_INPUTS = new Set<CommandInput["type"]>(["select", "aspect", "count"]);

/** The inputs in rows: each on its own, except two short choices in a row, which share one. */
function pairShortInputs(inputs: CommandInput[]): CommandInput[][] {
  const rows: CommandInput[][] = [];
  for (const input of inputs) {
    const last = rows[rows.length - 1];
    if (last?.length === 1 && SHORT_INPUTS.has(last[0].type) && SHORT_INPUTS.has(input.type)) last.push(input);
    else rows.push([input]);
  }
  return rows;
}

/**
 * What stands between a command and someone's money.
 *
 * A command never runs on being chosen. This panel says what it has, what it is
 * missing, what it will cost and — for anything depicting a person — asks for
 * confirmation that the image may be used, before the button will do anything.
 *
 * A command that fans out can be planned first: each run gets its own brief
 * and only the pictures it needs, all editable, for the price of one short
 * text request.
 */
export default function CommandPanel({
  command, open, onOpenChange, selection, running, progress, onRun, onPlan,
}: {
  command: CommandDefinition | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  selection: CommandSelectionItem[];
  running: boolean;
  progress: { done: number; total: number } | null;
  onRun: (values: CommandValues, provider: CreativeProvider, permissionConfirmed: boolean, plan: CommandFramePlan | null) => void;
  /** Briefs each run from the direction and the pictures; offered when the command has a `framePlan`. */
  onPlan?: (values: CommandValues, pictures: CommandPictures) => Promise<{ plan: CommandFramePlan; costUsd?: number }>;
}) {
  const [values, setValues] = useState<CommandValues>({});
  const [provider, setProvider] = useState<CreativeProvider>("auto");
  const [permission, setPermission] = useState(false);
  const [plan, setPlan] = useState<CommandFramePlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [planError, setPlanError] = useState<string | null>(null);
  const [planCost, setPlanCost] = useState<number | null>(null);
  const planToken = useRef(0);

  useEffect(() => {
    if (!command || !open) return;
    setValues(defaultValues(command));
    setProvider(command.providers[0] ?? "auto");
    setPermission(false);
    setPlan(null); setPlanning(false); setPlanError(null); setPlanCost(null);
    planToken.current += 1;
  }, [command, open]);

  const consent = command ? consentRequirement(command, selection) : null;
  const readiness = useMemo(
    () => (command ? checkCommand(command, values, selection, { permissionConfirmed: permission, plan }) : null),
    [command, permission, plan, selection, values],
  );

  if (!command) return null;

  const set = (key: string, value: string | number | boolean) => setValues((current) => ({ ...current, [key]: value }));
  const runs = commandRuns(command, values);
  const cost = estimateCommandCost(command, values);
  const rule = command.selection;
  const matched = rule ? selection.filter((item) => !rule.types.length || rule.types.includes(item.nodeType)) : selection;
  const pictures = commandPictures(command, values, selection);
  const unsent = matched.filter((item) => item.assetId && item.includeInContext !== false).length - pictures.length;
  const direction = command.framePlan ? String(values[command.framePlan.directionKey] ?? "").trim() : "";

  const makePlan = async () => {
    if (!onPlan) return;
    const token = ++planToken.current;
    setPlanning(true); setPlanError(null);
    try {
      const result = await onPlan(values, pictures);
      if (token !== planToken.current) return;
      setPlan(result.plan); setPlanCost(result.costUsd ?? null);
    } catch (failure) {
      if (token === planToken.current) setPlanError(failure instanceof Error ? failure.message : "The frames could not be planned.");
    } finally {
      if (token === planToken.current) setPlanning(false);
    }
  };
  const editFrame = (index: number, change: Partial<CommandFramePlan["frames"][number]>) =>
    setPlan((current) => current && { ...current, frames: current.frames.map((frame, position) => (position === index ? { ...frame, ...change } : frame)) });
  const togglePicture = (index: number, assetId: string) =>
    setPlan((current) => current && {
      ...current,
      frames: current.frames.map((frame, position) => position !== index ? frame
        : { ...frame, assetIds: frame.assetIds.includes(assetId) ? frame.assetIds.filter((id) => id !== assetId) : [...frame.assetIds, assetId] }),
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88vh] gap-0 sm:max-w-xl">
        <DialogHeader className="border-b pb-4">
          <DialogTitle className="flex flex-wrap items-center gap-2 pr-8">
            <Slash size={15} className="text-[#CB2039]" />{command.name}
            <code className="rounded bg-muted px-1.5 py-0.5 text-[10px] font-normal text-muted-foreground">/{command.trigger}</code>
          </DialogTitle>
          <DialogDescription>{command.description}</DialogDescription>
          {command.ugcMode && command.ugcMode !== "either" && (
            <p className="pt-1 text-[11px] leading-4 text-muted-foreground">
              {command.ugcMode === "creator"
                ? "Creator UGC — content from a real person. This shapes what you supply and will not invent it."
                : "Synthetic UGC — generated content, disclosed as AI-made and never presented as a real customer."}
            </p>
          )}
        </DialogHeader>

        <div className="max-h-[58vh] space-y-4 overflow-y-auto py-4">

          {rule && command.pictureRoles && (
            <div className="rounded-lg border p-3">
              <p className="text-[10px] font-semibold uppercase tracking-[.14em] text-muted-foreground">{rule.label}</p>
              {pictures.length ? (
                <ul className="mt-2 space-y-1.5">
                  {pictures.map(({ item, role }) => (
                    <li key={item.id} className="flex items-center gap-2.5">
                      {item.imageUrl
                        ? <img src={item.imageUrl} alt="" className="h-9 w-9 shrink-0 rounded border bg-muted object-cover" />
                        : <span className="h-9 w-9 shrink-0 rounded border bg-muted" aria-hidden="true" />}
                      <span className="min-w-0 flex-1 truncate text-xs">{item.title || "Untitled"}</span>
                      <Select value={role} onValueChange={(value) => set(roleKey(item.id), value)}>
                        <SelectTrigger aria-label={`What ${item.title || "this picture"} is for`} className="h-8 w-44 text-xs"><SelectValue /></SelectTrigger>
                        <SelectContent>{PICTURE_ROLES.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
                      </Select>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 text-xs text-muted-foreground">None selected. To build the board from your own pictures, ⌘-click them on the canvas before opening this.</p>
              )}
              {pictures.length > 0 && (
                <p className="mt-2 text-[10px] leading-4 text-muted-foreground">
                  The product is copied exactly wherever it appears; a style picture lends its colour, light and texture and is never copied.
                  {unsent > 0 && ` Only the first ${MAX_COMMAND_REFERENCES} pictures are used; ${unsent} more ${unsent === 1 ? "is" : "are"} selected.`}
                </p>
              )}
            </div>
          )}

          {rule && !command.pictureRoles && (
            <div className="rounded-lg border p-3">
              <p className="text-[10px] font-semibold uppercase tracking-[.14em] text-muted-foreground">{rule.label}</p>
              <div className="mt-2 space-y-1">
                {(rule.roles ?? [rule.label]).map((role, index) => {
                  const item = matched[index];
                  return (
                    <p key={role} className="flex items-baseline gap-2 text-xs">
                      <span className={cn("h-1.5 w-1.5 shrink-0 translate-y-1 rounded-full", item ? "bg-[#CB2039]" : "bg-muted-foreground/40")} />
                      <span className="min-w-0 flex-1 truncate">{item ? item.title || "Untitled" : <span className="text-muted-foreground">{role}</span>}</span>
                    </p>
                  );
                })}
                {matched.length > (rule.roles?.length ?? 1) && (
                  <p className="pl-3.5 text-[11px] text-muted-foreground">+{matched.length - (rule.roles?.length ?? 1)} more selected</p>
                )}
              </div>
              {rule.roles && rule.roles.length > 1 && (
                <p className="mt-2 text-[10px] leading-4 text-muted-foreground">
                  Order comes from when each card was added to the canvas, not the order you clicked.
                </p>
              )}
            </div>
          )}

          {pairShortInputs(command.inputs).map((row) => (
            <div key={row.map((input) => input.key).join("+")} className={cn(row.length > 1 && "grid gap-4 sm:grid-cols-2")}>
              {row.map((input) => (
                <div key={input.key} className="space-y-1.5">
                  <Label htmlFor={`command-${input.key}`} className="text-xs">
                    {input.label}{input.required && <span className="ml-1 text-[#CB2039]">*</span>}
                  </Label>
    
                  {input.type === "textarea" && (
                    <Textarea id={`command-${input.key}`} className="min-h-20 text-sm" placeholder={input.placeholder}
                      value={String(values[input.key] ?? "")} onChange={(event) => set(input.key, event.target.value)} />
                  )}
                  {input.type === "text" && (
                    <Input id={`command-${input.key}`} className="text-sm" placeholder={input.placeholder}
                      value={String(values[input.key] ?? "")} onChange={(event) => set(input.key, event.target.value)} />
                  )}
                  {input.type === "select" && (
                    <Select value={String(values[input.key] ?? "")} onValueChange={(value) => set(input.key, value)}>
                      <SelectTrigger id={`command-${input.key}`} className="text-sm"><SelectValue placeholder="Choose…" /></SelectTrigger>
                      <SelectContent>{input.options?.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
                    </Select>
                  )}
                  {input.type === "aspect" && (
                    <Select value={String(values[input.key] ?? "square")} onValueChange={(value) => set(input.key, value)}>
                      <SelectTrigger id={`command-${input.key}`} className="text-sm"><SelectValue /></SelectTrigger>
                      <SelectContent>{ASPECTS.map((option) => <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>)}</SelectContent>
                    </Select>
                  )}
                  {input.type === "count" && (
                    <Input id={`command-${input.key}`} type="number" className="w-24 text-sm"
                      min={input.min ?? 1} max={input.max ?? 6}
                      value={Number(values[input.key] ?? input.defaultValue ?? 1)}
                      onChange={(event) => set(input.key, Math.max(input.min ?? 1, Math.min(input.max ?? 6, Number(event.target.value) || 1)))} />
                  )}
                  {input.type === "toggle" && (
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" checked={values[input.key] !== false} onChange={(event) => set(input.key, event.target.checked)} />
                      <span className="text-muted-foreground">{input.help ?? "Enabled"}</span>
                    </label>
                  )}
                  {input.help && input.type !== "toggle" && <p className="text-[10px] leading-4 text-muted-foreground">{input.help}</p>}
                </div>
              ))}
            </div>
          ))}

          {command.framePlan && onPlan && (
            <section aria-label="Frame plan" className="space-y-2.5 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[10px] font-semibold uppercase tracking-[.14em] text-muted-foreground">Frame plan</p>
                <span className="flex gap-1.5">
                  {plan && <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-[11px]" disabled={planning || running} onClick={() => { setPlan(null); setPlanError(null); setPlanCost(null); }}>Clear</Button>}
                  <Button type="button" size="sm" variant="outline" className="h-7 text-[11px]" disabled={!direction || planning || running} onClick={() => void makePlan()}>
                    {planning ? <Loader2 size={12} className="mr-1.5 animate-spin" /> : <ListChecks size={12} className="mr-1.5" />}
                    {planning ? "Planning…" : plan ? "Plan again" : `Plan the ${runs} frame${runs === 1 ? "" : "s"}`}
                  </Button>
                </span>
              </div>
              {!plan && !planning && (
                <p className="text-[11px] leading-4 text-muted-foreground">
                  Optional. Claude reads {pictures.length ? "the pictures and " : ""}your direction and gives each frame its own idea{pictures.length ? " and only the pictures it needs" : ""}, for about 2¢. You can edit every frame before you run. Without a plan, every frame gets the same brief.
                  {!direction && " Write the direction first."}
                </p>
              )}
              {planError && <p role="alert" className="flex items-start gap-1.5 text-[11px] leading-4 text-destructive"><AlertTriangle size={12} className="mt-0.5 shrink-0" />{planError}</p>}
              {plan && (
                <>
                  {plan.summary && <p className="rounded-md bg-muted/60 px-2.5 py-2 text-[11px] leading-4 text-muted-foreground">{plan.summary}</p>}
                  <ol className="space-y-2">
                    {plan.frames.map((frame, index) => (
                      <li key={index} className="space-y-1.5 rounded-md border p-2.5">
                        <div className="flex items-center gap-2">
                          <span className="w-4 shrink-0 text-center text-[11px] font-semibold tabular-nums text-muted-foreground">{index + 1}</span>
                          <Input aria-label={`Frame ${index + 1} title`} value={frame.title} maxLength={60} disabled={running} className="h-7 text-xs font-medium"
                            onChange={(event) => editFrame(index, { title: event.target.value })} />
                        </div>
                        <Textarea aria-label={`Frame ${index + 1} brief`} value={frame.brief} maxLength={MAX_BRIEF_CHARS} disabled={running} className="min-h-[68px] text-xs leading-5"
                          onChange={(event) => editFrame(index, { brief: event.target.value })} />
                        {pictures.length > 0 && (
                          <div role="group" aria-label={`Pictures for frame ${index + 1}`} className="flex flex-wrap items-center gap-1.5">
                            {pictures.map(({ item }) => {
                              const on = frame.assetIds.includes(item.assetId!);
                              return (
                                <button key={item.id} type="button" role="checkbox" aria-checked={on} disabled={running} onClick={() => togglePicture(index, item.assetId!)}
                                  className={cn("flex max-w-44 items-center gap-1.5 rounded-full border py-0.5 pl-0.5 pr-2 text-[11px] transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                                    on ? "border-[#CB2039]/60 bg-[#CB2039]/10 text-foreground" : "border-dashed text-muted-foreground hover:bg-muted")}>
                                  {item.imageUrl ? <img src={item.imageUrl} alt="" className={cn("h-5 w-5 rounded-full object-cover", !on && "opacity-50")} /> : <span className="h-5 w-5 rounded-full bg-muted" aria-hidden="true" />}
                                  <span className="truncate">{item.title || "Picture"}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </li>
                    ))}
                  </ol>
                  <p className="text-[10px] leading-4 text-muted-foreground">
                    {pictures.length > 0 && "Highlighted pictures go to that frame. "}{planCost != null && `Planned for ${formatUsd(planCost)} in Canvas AI.`}
                  </p>
                </>
              )}
            </section>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="command-provider" className="text-xs">Provider</Label>
            <Select value={provider} onValueChange={(value) => setProvider(value as CreativeProvider)}>
              <SelectTrigger id="command-provider" className="text-sm"><SelectValue /></SelectTrigger>
              <SelectContent>{command.providers.map((item) => <SelectItem key={item} value={item}>{PROVIDER_LABELS[item] ?? item}</SelectItem>)}</SelectContent>
            </Select>
          </div>

          {consent && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
              <p className="flex items-center gap-1.5 text-xs font-medium"><ShieldCheck size={13} className="text-amber-600 dark:text-amber-400" />{consent.title}</p>
              <label className="mt-2 flex items-start gap-2 text-[11px] leading-4">
                <input type="checkbox" className="mt-0.5" checked={permission} onChange={(event) => setPermission(event.target.checked)} />
                <span>{consent.confirmation}</span>
              </label>
              <p className="mt-2 text-[10px] leading-4 text-muted-foreground">{consent.note}</p>
              {command.disclosure && (
                <p className="mt-2 rounded bg-background/60 px-2 py-1.5 text-[10px] leading-4">
                  <span className="font-medium">Travels with the result:</span> “{command.disclosure}”
                </p>
              )}
            </div>
          )}

          {readiness && !readiness.ok && (
            <ul className="space-y-1 rounded-lg border border-[#CB2039]/40 bg-[#CB2039]/5 p-3">
              {readiness.problems.map((problem) => (
                <li key={problem} className="flex items-start gap-2 text-[11px] leading-4">
                  <AlertTriangle size={12} className="mt-0.5 shrink-0 text-[#CB2039]" />{problem}
                </li>
              ))}
            </ul>
          )}
        </div>

        <DialogFooter className="items-center gap-2 border-t pt-4 sm:justify-between">
          <span className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <CircleDollarSign size={13} />
            {cost > 0
              ? <>about <strong className="font-medium text-foreground">${cost.toFixed(2)}</strong> · {runs} generation{runs === 1 ? "" : "s"}</>
              : <>text only · negligible cost</>}
          </span>
          <span className="flex gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="button" size="sm" className="bg-[#CB2039]" disabled={!readiness?.ok || running || planning}
              onClick={() => onRun(values, provider, permission, plan)}>
              {running && <Loader2 size={13} className="mr-1.5 animate-spin" />}
              {running && progress ? `${progress.done} of ${progress.total}…` : `Run ${command.name}`}
            </Button>
          </span>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

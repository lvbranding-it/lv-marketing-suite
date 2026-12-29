import { useMemo, useState } from "react";
import { Bot, CalendarDays, ChevronRight, Link2, Loader2, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { useCopyWriter, usePieces, type PlannerChanges, type PlannerData } from "@/hooks/useMasterPlanner";
import { useReferenceChoice } from "@/hooks/useProjectReferences";
import type { SocialPost } from "@/hooks/useSocialPublisher";
import { dayLabel, matchPosts, periodLabel, timeLabel, postTime, type PieceFields, type Plan, type PlanNode, type PlanPiece, type Progress } from "@/lib/planner/plan";
import type { SocialBrand } from "@/lib/socialBrands";
import { addDays, daysBetween, type PlanLevel } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import type { PlannerReply } from "../../../../supabase/functions/_shared/social-planner.ts";
import BossDialog, { type PlanningTask } from "./BossDialog";
import CopyPanel, { WriterStatus } from "./CopyPanel";
import { NetworkChips } from "./networks";
import PieceEditor from "./PieceEditor";
import PieceTable from "./PieceTable";
import { LEVELS } from "./PlanDialog";
import SavedText from "./SavedText";

const DIRECTION = [
  { field: "objective", label: "Objective", placeholder: "What should change for people, and for the brand" },
  { field: "audience", label: "Audience", placeholder: "Who it speaks to, and what they are living now" },
  { field: "message", label: "Key message", placeholder: "The one thing to remember" },
  { field: "success", label: "Success looks like", placeholder: "What you will look at to know it worked" },
] as const;

/** How far a plan has come, in words and as a bar. */
export function ProgressLine({ progress, bar = true }: { progress: Progress; bar?: boolean }) {
  const { total, ready, scheduled, published } = progress;
  if (!total) return <p className="text-xs text-muted-foreground">Nothing planned yet</p>;
  const part = (count: number) => `${(count / total) * 100}%`;
  return (
    <div className="space-y-1">
      {bar && (
        <div aria-hidden className="relative h-1.5 overflow-hidden rounded-full bg-muted">
          <span className="absolute inset-y-0 left-0 bg-amber-300" style={{ width: part(ready) }} /><span className="absolute inset-y-0 left-0 bg-blue-400" style={{ width: part(scheduled) }} /><span className="absolute inset-y-0 left-0 bg-emerald-500" style={{ width: part(published) }} />
        </div>
      )}
      <p className="text-xs tabular-nums text-muted-foreground">
        {total} {total === 1 ? "piece" : "pieces"}{published ? `, ${published} published` : ""}{scheduled > published ? `, ${scheduled - published} scheduled` : ""}{ready > scheduled ? `, ${ready - scheduled} ready` : ""}
      </p>
    </div>
  );
}

/** One plan: its direction, and what is inside it. */
export default function PlanView({ node, trail, data, changes, brand, projectId, posts, timezone, canManage, progressOf, onSelect, onNew, onEdit, onRemoved, onCreatePost, onOpenPost }: {
  node: PlanNode;
  /** The plans above this one, the furthest first. */
  trail: Plan[];
  data: PlannerData; changes: PlannerChanges; brand: SocialBrand; projectId: string | null;
  posts: SocialPost[]; timezone: string; canManage: boolean;
  progressOf: (node: PlanNode) => Progress;
  onSelect: (id: string) => void; onNew: (level: PlanLevel, parentId: string | null) => void; onEdit: () => void; onRemoved: () => void;
  onCreatePost: (piece: PlanPiece, plan: Plan) => void; onOpenPost: (post: SocialPost) => void;
}) {
  const { toast } = useToast();
  const isBatch = node.level === "batch";
  const pieces = usePieces(isBatch ? node.id : null);
  const writer = useCopyWriter(node, changes);
  const choice = useReferenceChoice(isBatch ? projectId : null);
  const [view, setView] = useState<"schedule" | "copy">("schedule");
  const [openPiece, setOpenPiece] = useState<string | null>(null);
  const [asking, setAsking] = useState<PlanningTask | null>(null);
  const [writing, setWriting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [linking, setLinking] = useState(false);
  // Once a batch has pieces, they are the work: its direction folds away until it is asked for.
  const [direction, setDirection] = useState<boolean | null>(null);
  const showDirection = direction ?? !(isBatch && data.pieces.some((item) => item.plan_id === node.id));

  const list = useMemo(() => pieces.data ?? [], [pieces.data]);
  const postById = useMemo(() => new Map(posts.map((post) => [post.id, post])), [posts]);
  const matches = useMemo(() => matchPosts(list, posts, brand.accountIds, new Set(data.pieces.flatMap((piece) => piece.post_id ?? [])), timezone), [brand.accountIds, data.pieces, list, posts, timezone]);
  const piece = list.find((item) => item.id === openPiece) ?? null;
  const at = list.findIndex((item) => item.id === openPiece);
  const { columns } = data.setup;
  const freeDays = daysBetween(node.starts_on, node.ends_on).filter((day) => !list.some((item) => item.day === day)).length;

  const fail = (problem: unknown) => toast({ variant: "destructive", description: problem instanceof Error ? problem.message : "This could not be saved." });
  const savePlan = (fields: Partial<Plan>) => { changes.savePlan.mutateAsync({ id: node.id, ...fields }).catch(fail); };
  const savePiece = (id: string, fields: PieceFields) => { changes.savePiece.mutateAsync({ planId: node.id, id, fields }).catch(fail); };
  const addPiece = async (fields: PieceFields & { day: string }) => {
    try { setOpenPiece((await changes.addPieces.mutateAsync({ planId: node.id, pieces: [fields] }))[0].id); } catch (problem) { fail(problem); }
  };
  const addNext = () => {
    const last = list[list.length - 1];
    const free = daysBetween(node.starts_on, node.ends_on).find((day) => !list.some((item) => item.day === day));
    void addPiece({ day: free ?? last?.day ?? node.starts_on, at: last?.at ?? null, format: last?.format ?? "reel" });
  };
  const duplicate = (item: PlanPiece) => {
    const { id: _id, plan_id: _plan, written: _written, post_id: _post, posted_on: _posted, day, ...fields } = item;
    const extra = { ...fields } as Record<string, unknown>;
    // The database fills these in for a new row.
    for (const name of ["org_id", "created_by", "created_at", "updated_at"]) delete extra[name];
    const next = addDays(day, 1);
    void addPiece({ ...(extra as PieceFields), day: next <= node.ends_on ? next : day });
  };
  const remove = async () => {
    try { await changes.removePlan.mutateAsync(node.id); onRemoved(); } catch (problem) { fail(problem); }
  };
  const linkPosts = async () => {
    setLinking(true);
    try {
      for (const { piece: item, post } of matches) await changes.savePiece.mutateAsync({ planId: node.id, id: item.id, fields: { post_id: post.id } });
      toast({ description: `${matches.length} ${matches.length === 1 ? "post" : "posts"} linked to this plan.` });
    } catch (problem) { fail(problem); } finally { setLinking(false); }
  };
  const remember = async (rule: string) => {
    if (data.setup.rules.toLowerCase().includes(rule.toLowerCase())) return;
    await changes.saveSetup.mutateAsync({ rules: [data.setup.rules.trim(), rule].filter(Boolean).join("\n") });
  };
  const keep = async (reply: PlannerReply) => {
    if (reply.task === "direction") { await changes.savePlan.mutateAsync({ id: node.id, ...reply.direction }); setDirection(true); }
    else if (reply.task === "themes" || reply.task === "batches") await changes.addPlans.mutateAsync(reply.plans.map((plan) => ({ ...plan, level: reply.task === "themes" ? "theme" as const : "batch" as const, parent_id: node.id, networks: node.networks })));
    else if (reply.task === "pieces") await changes.addPieces.mutateAsync({ planId: node.id, pieces: reply.pieces.map((item) => ({ ...item, category: item.category as PieceFields["category"] })) });
  };
  const inside: { level: PlanLevel; task: PlanningTask; empty: string; ask: string } | null = node.level === "goal"
    ? { level: "theme", task: "themes", empty: "Give each month its own theme, so the goal moves forward step by step.", ask: "Plan the months with BOSS" }
    : node.level === "theme" ? { level: "batch", task: "batches", empty: "Divide the month into batches of days that you produce together.", ask: "Plan the weeks with BOSS" } : null;

  return (
    <div className="min-w-0 space-y-4">
      <section className="space-y-4 rounded-xl border bg-background p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <nav aria-label="Where this plan sits" className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
              {trail.map((plan) => <span key={plan.id} className="flex items-center gap-1"><button type="button" className="rounded hover:text-foreground hover:underline" onClick={() => onSelect(plan.id)}>{plan.name}</button><ChevronRight className="h-3 w-3" /></span>)}
              <span>{LEVELS[node.level].label}</span>
            </nav>
            <h2 className="mt-1 text-lg font-semibold leading-snug">{node.name}</h2>
            <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground"><CalendarDays className="h-3.5 w-3.5 shrink-0" />{periodLabel(node.starts_on, node.ends_on)}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button size="sm" variant="outline" onClick={() => setAsking("direction")}><Bot className="h-4 w-4 sm:mr-1.5" /><span className="hidden sm:inline">Write the direction</span><span className="sr-only sm:hidden">Write the direction with BOSS</span></Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-9 w-9" aria-label="More for this plan"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align="end"><DropdownMenuItem onSelect={onEdit}><Pencil className="mr-2 h-4 w-4" />Name, dates and place</DropdownMenuItem><DropdownMenuItem className="text-destructive" onSelect={() => setRemoving(true)}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem></DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
        {isBatch && (
          <button type="button" aria-expanded={showDirection} aria-controls="plan-direction" onClick={() => setDirection(!showDirection)} className="flex w-full items-start gap-2 rounded-lg text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronRight className={`mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform ${showDirection ? "rotate-90" : ""}`} />
            <span className="min-w-0 flex-1"><span className="font-medium">Direction and notes</span>{!showDirection && <span className="line-clamp-2 text-muted-foreground">{node.objective || "No objective yet. With one, BOSS knows what these pieces are for."}</span>}</span>
          </button>
        )}
        {showDirection && (
          <div id="plan-direction" className="space-y-3">
            <div className="grid gap-x-4 gap-y-3 sm:grid-cols-2">
              {DIRECTION.map(({ field, label, placeholder }) => (
                <div key={field} className="space-y-1"><Label htmlFor={`plan-${field}`} className="text-xs font-normal text-muted-foreground">{label}</Label><SavedText key={node.id} id={`plan-${field}`} rows={2} value={node[field]} maxLength={field === "objective" ? 4_000 : 2_000} placeholder={placeholder} onSave={(value) => savePlan({ [field]: value })} /></div>
              ))}
            </div>
            <div className="space-y-1"><Label htmlFor="plan-notes" className="text-xs font-normal text-muted-foreground">Production notes</Label><SavedText key={node.id} id="plan-notes" rows={1} value={node.notes} maxLength={8_000} placeholder="Templates, music, what is paused" onSave={(notes) => savePlan({ notes })} /></div>
          </div>
        )}
        <NetworkChips value={node.networks} onChange={(networks) => savePlan({ networks })} />
      </section>

      {inside && (
        <section className="space-y-3 rounded-xl border bg-background p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h3 className="text-sm font-medium">{node.level === "goal" ? "Months and batches" : "Batches"}</h3><ProgressLine progress={progressOf(node)} bar={false} /></div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => onNew(inside.level, node.id)}><Plus className="mr-1.5 h-4 w-4" />{LEVELS[inside.level].label}</Button>
              <Button size="sm" onClick={() => setAsking(inside.task)}><Bot className="mr-1.5 h-4 w-4" />{inside.ask}</Button>
            </div>
          </div>
          {node.inside.length ? (
            <ul className="grid gap-3 sm:grid-cols-2">
              {node.inside.map((child) => (
                <li key={child.id}>
                  <button type="button" onClick={() => onSelect(child.id)} className="flex h-full w-full flex-col gap-2 rounded-xl border p-4 text-left transition-colors hover:border-primary/50 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="text-xs text-muted-foreground">{periodLabel(child.starts_on, child.ends_on)}</span>
                    <span className="font-medium">{child.name}</span>
                    {child.objective && <span className="line-clamp-3 text-sm text-muted-foreground">{child.objective}</span>}
                    <span className="mt-auto block w-full pt-1"><ProgressLine progress={progressOf(child)} /></span>
                  </button>
                </li>
              ))}
            </ul>
          ) : <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{inside.empty}</p>}
        </section>
      )}

      {isBatch && (
        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Tabs value={view} onValueChange={(value) => setView(value as typeof view)}><TabsList><TabsTrigger value="schedule">Schedule</TabsTrigger><TabsTrigger value="copy">Copy</TabsTrigger></TabsList></Tabs>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" className="bg-background" onClick={addNext} disabled={changes.addPieces.isPending}><Plus className="mr-1.5 h-4 w-4" />Piece</Button>
              <Button size="sm" variant={list.length ? "outline" : "default"} className={list.length ? "bg-background" : ""} onClick={() => setAsking("pieces")}><Bot className="mr-1.5 h-4 w-4" />Plan with BOSS</Button>
              {list.length > 0 && <Button size="sm" onClick={() => setWriting(true)} disabled={writer.progress !== null}><Bot className="mr-1.5 h-4 w-4" />Write copy with BOSS</Button>}
            </div>
          </div>
          <WriterStatus writer={writer} />
          {matches.length > 0 && (
            <div className="space-y-2 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900 dark:border-blue-400/30 dark:bg-blue-400/10 dark:text-blue-100">
              <div className="flex flex-wrap items-center gap-2">
                <Link2 className="h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 basis-60">{matches.length === 1 ? "One post is already made for a day in this plan." : `${matches.length} posts are already made for days in this plan.`} Link them to see how they are going.</span>
                <Button size="sm" variant="outline" className="bg-background text-foreground" disabled={linking} onClick={() => void linkPosts()}>{linking && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}Link {matches.length === 1 ? "it" : `all ${matches.length}`}</Button>
              </div>
              <details><summary className="cursor-pointer text-xs">See which ones</summary>
                <ul className="mt-1.5 space-y-1 text-xs">{matches.map(({ piece: item, post }) => { const time = postTime(post, timezone)?.slice(11); return <li key={item.id}>{dayLabel(item.day)}: {item.theme || "No theme"} with the post "{post.title}"{time && `, ${timeLabel(time)}`}</li>; })}</ul>
              </details>
            </div>
          )}
          {pieces.isLoading ? <div className="grid min-h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>
            : pieces.isError ? <p role="alert" className="rounded-xl border bg-background p-4 text-sm text-destructive">{(pieces.error as Error).message}</p>
              : list.length ? <PieceTable plan={node} pieces={list} posts={postById} columns={columns} timezone={timezone} view={view} onOpen={setOpenPiece} />
                : <p className="rounded-xl border border-dashed bg-background p-8 text-center text-sm text-muted-foreground">No pieces yet. Let BOSS propose them from the objective, or add the first one yourself.</p>}
        </section>
      )}

      <PieceEditor plan={node} piece={piece} post={piece?.post_id ? postById.get(piece.post_id) : undefined} columns={columns} types={[...new Set(list.map((item) => item.type).filter(Boolean))]}
        timezone={timezone} canManage={canManage} writer={writer} projectId={projectId} choice={choice} previous={list[at - 1]?.id ?? null} next={at < 0 ? null : list[at + 1]?.id ?? null}
        onMove={setOpenPiece} onClose={() => setOpenPiece(null)} onSave={(fields) => piece && savePiece(piece.id, fields)} onDuplicate={() => piece && duplicate(piece)}
        onRemove={() => { if (!piece) return; setOpenPiece(null); changes.removePieces.mutateAsync({ planId: node.id, ids: [piece.id] }).catch(fail); }}
        onCreatePost={() => piece && onCreatePost(piece, node)} onOpenPost={() => { const post = piece?.post_id && postById.get(piece.post_id); if (post) onOpenPost(post); }} onRemember={remember} />
      <BossDialog task={asking ?? "direction"} open={asking !== null} onOpenChange={(open) => { if (!open) setAsking(null); }} brandKey={brand.key} brandName={brand.name} plan={node} columns={columns} projectId={projectId} freeDays={freeDays || 1} onKeep={keep} />
      <Dialog open={writing} onOpenChange={setWriting}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader className="text-left"><DialogTitle>Write copy with BOSS</DialogTitle><DialogDescription>For the {list.length} {list.length === 1 ? "piece" : "pieces"} in this batch. You can keep editing while it writes. Stay in this batch to follow it and to undo it.</DialogDescription></DialogHeader>
          <CopyPanel plan={node} pieces={list} writer={writer} projectId={projectId} choice={choice} onRemember={remember} onStart={() => setWriting(false)} />
        </DialogContent>
      </Dialog>
      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent>
          <AlertDialogHeader><AlertDialogTitle>Delete "{node.name}"?</AlertDialogTitle><AlertDialogDescription>{isBatch ? `Its ${list.length} ${list.length === 1 ? "piece" : "pieces"} and their copy go with it, and cannot be brought back. Posts already made stay in Content.` : "What is inside it stays, on its own. This cannot be undone."}</AlertDialogDescription></AlertDialogHeader>
          <AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => void remove()}>Delete</AlertDialogAction></AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

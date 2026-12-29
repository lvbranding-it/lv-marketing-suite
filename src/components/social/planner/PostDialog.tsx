import { useEffect, useRef, useState, type ReactNode } from "react";
import { Bot, Check, ChevronLeft, ChevronRight, CopyPlus, Loader2, MoreHorizontal, Pencil, Radio, Send, Trash2, Unlink } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { usePieces, useReviewComment } from "@/hooks/useMasterPlanner";
import { shortPeriod } from "@/lib/planner/calendar";
import { dayLabel, networkState, onAir, textsOf, timeLabel, type PieceFields, type Plan, type PlanPiece } from "@/lib/planner/plan";
import { SOCIAL_CATEGORIES, type SocialCategory } from "@/lib/socialCategories";
import { canEditPost } from "@/lib/socialPublisher";
import { cn } from "@/lib/utils";
import { addDays, isDay, NETWORK_NAME, PLAN_NETWORKS, PUBLISHED_HERE, type PlanFormat } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import type { CopyPart } from "../../../../supabase/functions/_shared/social-planner.ts";
import CopyEditor from "./CopyEditor";
import { WriterStatus } from "./CopyPanel";
import CopyPopover from "./CopyPopover";
import { LookBadge } from "./looks";
import { NETWORK_ICON } from "./networks";
import { PostCaption } from "./PostCaption";
import SavedText from "./SavedText";
import { isNamed, type Board, type Card } from "./usePlannerBoard";

const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const FORMATS: Record<PlanFormat, { label: string; screen: string }> = {
  reel: { label: "Reel or video", screen: "On the video" }, carousel: { label: "Carousel", screen: "On the slides" },
  image: { label: "Picture", screen: "On the picture" }, text: { label: "Text only", screen: "On screen" },
};
const NONE = "none";

/** A date that is taken once it is complete: moving a post after each key would send it to days nobody meant. */
function DayField({ value, onSave, ...rest }: { value: string; onSave: (day: string) => void; id: string; disabled: boolean; title?: string }) {
  const [day, setDay] = useState(value);
  const timer = useRef(0);
  const take = (next: string) => { window.clearTimeout(timer.current); if (isDay(next) && next >= "2020" && next !== value) onSave(next); };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return <Input {...rest} type="date" value={day} onChange={(event) => { const next = event.target.value; setDay(next); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => take(next), 1_200); }} onBlur={() => take(day)} onKeyDown={(event) => { if (event.key === "Enter") take(day); }} />;
}

const whenLabel = (card: Card) => `${dayLabel(card.day)}${card.at ? `, ${timeLabel(card.at)}` : ""}`;

/** From preview to program: the one step this post needs next, and who takes it. Always in sight at the foot of the window. */
function NextStep({ board, card, piece, week }: { board: Board; card: Card; piece: PlanPiece; week: Plan }) {
  const { needsApproval, canApprove, canManage } = board;
  const { post } = card;
  const comment = useReviewComment(post);
  const [busy, setBusy] = useState(false);
  const here = week.networks.filter((network) => PUBLISHED_HERE.includes(network));
  const editable = Boolean(post && canEditPost(post.workflow_status, post.social_post_variants.some((variant) => variant.provider_post_id), canManage));
  const open = editable && <Button variant="outline" onClick={() => board.onOpenPost(post!)}><Pencil className="mr-1.5 h-4 w-4" />Open the post</Button>;
  const foot = (text: ReactNode, actions?: ReactNode) => (
    <section aria-label="Next step" className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-t bg-muted/30 px-4 py-3 sm:px-6">
      <div className="min-w-0 flex-1 basis-64 text-sm">{text}</div>{actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </section>
  );
  const when = whenLabel(card);

  if (!post) {
    if (piece.post_id) return foot(<span className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Loading its post</span>);
    if (!week.networks.length) return foot("This week has no networks yet. Choose them in the week.");
    if (!here.length) return card.status.look === "published" ? null : foot("Copy each text, post it by hand, and mark it as posted.");
    const missing = here.filter((network) => !piece.written.includes(network)).map((network) => NETWORK_NAME[network]);
    return foot(missing.length ? `${missing.join(" and ")} ${missing.length === 1 ? "has" : "have"} no copy yet.`
      : needsApproval ? "Add the picture or the video and send it. Once an owner or an admin approves it, it goes to the Calendar." : "Next, add the picture or the video, and it goes to the Calendar.",
      <Button variant={missing.length ? "outline" : "default"} onClick={() => board.onCreatePost({ ...piece, day: card.day, at: card.at }, week)}><Send className="mr-1.5 h-4 w-4" />{needsApproval ? "Send for approval" : "Send to the Calendar"}</Button>);
  }
  const submit = <Button disabled={busy} onClick={() => { setBusy(true); void board.submitPost(post).finally(() => setBusy(false)); }}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}Send for approval</Button>;
  const send = <Button onClick={() => board.setSending(card)}><Radio className="mr-1.5 h-4 w-4" />Send to the Calendar</Button>;
  switch (card.status.look) {
    case "ready": return foot("The post is made, with its media. It is not in the Calendar yet.", <>{open}{needsApproval ? submit : send}</>);
    case "review": return canApprove ? foot(`It waits for your approval. Once approved, it goes to the Calendar for ${when}.`, <>{open}<Button onClick={() => board.setSending(card)}><Check className="mr-1.5 h-4 w-4" />Review it</Button></>) : foot(`An owner or an admin has to approve it. Then it goes to the Calendar for ${when}.`);
    case "changes": return foot(<>It came back with changes.{comment.data && <span className="mt-1 block max-h-24 overflow-y-auto whitespace-pre-line border-l-2 border-orange-400 pl-2">{comment.data}</span>}</>, <>{open}{needsApproval ? submit : send}</>);
    case "approved": return foot("It is approved, but it is not in the Calendar yet.", canApprove ? <>{open}{send}</> : undefined);
    case "air": return foot(`On air: it is in the Calendar and goes out on ${when}.`, open);
    case "published": return null;
    default: return foot(`${card.status.label}. Open the post, or look at it in Content, to see what it needs.`, open);
  }
}

/** When it goes out and what it is made of. */
function Details({ board, card, piece }: { board: Board; card: Card; piece: PlanPiece }) {
  const { setup } = board;
  const save = (fields: PieceFields) => board.savePiece(piece, fields);
  const live = Boolean(card.post && onAir(card.post));
  const stuck = board.blocked(card);
  const types = [...new Set(board.pieces.map((item) => item.type).filter(Boolean))];
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1"><Label htmlFor="piece-day" className="text-xs">Day</Label><DayField id="piece-day" key={`${card.day}-${board.moving ? "moving" : ""}`} value={card.day} disabled={Boolean(stuck)} title={stuck ?? undefined} onSave={(day) => { board.moveCard(card, day); if (!live) board.showDay(day); }} /></div>
        <div className="space-y-1"><Label htmlFor="piece-at" className="text-xs">Time</Label><Input id="piece-at" type="time" value={card.at?.slice(0, 5) ?? ""} disabled={live} title={live ? "Open the post to change its time" : undefined} onChange={(event) => save({ at: event.target.value || null })} /></div>
      </div>
      <div className="space-y-1"><Label htmlFor="piece-type" className="text-xs">Type</Label><SavedText id="piece-type" list="piece-types" value={piece.type} maxLength={80} placeholder="Tip, story, offer" onSave={(type) => save({ type })} /><datalist id="piece-types">{types.map((type) => <option key={type} value={type} />)}</datalist></div>
      <div className="space-y-1"><Label htmlFor="piece-format" className="text-xs">Format</Label><Select value={piece.format} onValueChange={(format) => save({ format: format as PlanFormat })}><SelectTrigger id="piece-format"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(FORMATS).map(([id, { label }]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent></Select></div>
      {setup.columns.map((column) => <div key={column.id} className="space-y-1"><Label htmlFor={`piece-${column.id}`} className="text-xs">{column.label}</Label><SavedText id={`piece-${column.id}`} rows={1} oneLine value={piece.extras[column.id] ?? ""} maxLength={500} placeholder={column.hint} onSave={(value) => save({ extras: { ...piece.extras, [column.id]: value } })} /></div>)}
      <div className="space-y-1"><Label htmlFor="piece-cover" className="text-xs">Cover</Label><SavedText id="piece-cover" rows={2} value={piece.cover} maxLength={1_000} placeholder="What the picture or the first frame shows" onSave={(cover) => save({ cover })} /></div>
      <label className="flex w-fit cursor-pointer items-center gap-2 text-sm"><Switch checked={piece.needs_art} onCheckedChange={(needs_art) => save({ needs_art })} />Something new has to be made for it</label>
      <div className="space-y-1"><Label htmlFor="piece-category" className="text-xs">Content category</Label>
        <Select value={piece.category ?? NONE} onValueChange={(value) => save({ category: value === NONE ? null : value as SocialCategory })}><SelectTrigger id="piece-category"><SelectValue /></SelectTrigger>
          <SelectContent><SelectItem value={NONE}>Unassigned</SelectItem>{SOCIAL_CATEGORIES.map((category) => <SelectItem key={category.id} value={category.id}><span className="flex items-center gap-2"><span aria-hidden className="h-2 w-2 rounded-full" style={{ backgroundColor: category.color }} />{category.label}</span></SelectItem>)}</SelectContent>
        </Select>
      </div>
    </div>
  );
}

/** All the copy of the post, one network under the other. */
function PostCopy({ board, card, piece, week, start }: { board: Board; card: Card; piece: PlanPiece; week: Plan; start?: CopyPart }) {
  const { post } = card;
  const box = useRef<HTMLDivElement>(null);
  const parts: CopyPart[] = [...(piece.format === "text" ? [] : ["screen" as const]), ...PLAN_NETWORKS.filter((network) => week.networks.includes(network))];
  const nameOf = (part: CopyPart) => (part === "screen" ? FORMATS[piece.format].screen : NETWORK_NAME[part]);
  const done = (part: CopyPart) => (part === "screen" ? Boolean(piece.on_screen_text.trim()) : networkState(piece, post, part) !== "empty");
  const goTo = (part: CopyPart) => box.current?.querySelector(`[data-part="${part}"]`)?.scrollIntoView({ block: "start" });
  // Only where it opens: after that, the person scrolls.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (start) goTo(start); }, [start]);
  return (
    <div ref={box} className="space-y-6">
      <div className="flex flex-wrap items-center gap-2">
        <nav aria-label="Go to a network" className="mr-auto flex flex-wrap gap-1.5">
          {parts.length > 2 && parts.map((part) => { const Icon = part === "screen" ? null : NETWORK_ICON[part]; return <button key={part} type="button" onClick={() => goTo(part)} className={cn("inline-flex items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 text-xs font-medium transition-colors hover:bg-muted", ring)}>{Icon && <Icon className="h-3.5 w-3.5" />}{nameOf(part)}{done(part) && <Check aria-label="written" className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />}</button>; })}
        </nav>
        {week.networks.length > 0 && <CopyPopover board={board} plan={week} pieceId={piece.id}><Button size="sm" variant="outline" className="h-8 text-xs" title="BOSS writes or changes every network at once" disabled={board.writer.progress !== null}><Bot className="mr-1.5 h-3.5 w-3.5 text-primary" />Whole post</Button></CopyPopover>}
      </div>
      <WriterStatus writer={board.writer} />
      {parts.map((part) => {
        const Icon = part === "screen" ? null : NETWORK_ICON[part];
        const texts = textsOf(part);
        const byHand = part !== "screen" && !PUBLISHED_HERE.includes(part);
        return (
          <section key={part} data-part={part} aria-label={nameOf(part)} className="scroll-mt-4 space-y-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h3 className="mr-auto flex items-center gap-2 text-sm font-semibold">{Icon && <Icon className="h-4 w-4" />}{nameOf(part)}</h3>
              {byHand && <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">Post it by hand, then mark it here<Switch aria-label={`Posted on ${NETWORK_NAME[part]}`} checked={piece.posted_on.includes(part)} onCheckedChange={(on) => board.savePiece(piece, { posted_on: PLAN_NETWORKS.filter((item) => (item === part ? on : piece.posted_on.includes(item))) })} /></label>}
            </div>
            {texts.map((field, index) => <CopyEditor key={field} board={board} plan={week} piece={piece} field={field}>{part !== "screen" && index === texts.length - 1 && <PostCaption board={board} card={card} piece={piece} network={part} />}</CopyEditor>)}
            {part === "youtube" && <div className="flex items-center gap-3"><Label htmlFor="piece-playlist" className="shrink-0 text-xs font-normal text-muted-foreground">Playlist</Label><SavedText id="piece-playlist" value={piece.youtube_playlist} maxLength={200} onSave={(youtube_playlist) => board.savePiece(piece, { youtube_playlist })} /></div>}
          </section>
        );
      })}
    </div>
  );
}

/**
 * One post of the plan in its own window: its copy in full, its details beside
 * it, and at the foot the step that takes it to the Calendar. What is typed
 * saves itself, so closing it never loses anything.
 */
export default function PostDialog({ board }: { board: Board }) {
  const { opened } = board;
  const card = opened ? board.cards.find((item) => item.piece && item.id === opened.id) : undefined;
  const from = useRef<HTMLElement | null>(null);
  return (
    <Dialog open={Boolean(card)} onOpenChange={(open) => { if (!open) board.closePost(); }}>
      {card && (
        <DialogContent aria-describedby={undefined} className="flex h-[min(92dvh,60rem)] max-w-5xl flex-col gap-0 overflow-hidden p-0 outline-none max-sm:!h-dvh max-sm:!max-h-dvh max-sm:!w-screen max-sm:!rounded-none"
          onOpenAutoFocus={(event) => { event.preventDefault(); from.current = document.activeElement as HTMLElement | null; (event.currentTarget as HTMLElement).focus(); }}
          onCloseAutoFocus={(event) => { event.preventDefault(); from.current?.focus(); }}>
          <DialogTitle className="sr-only">{card.title}</DialogTitle>
          <Content board={board} card={card} start={opened?.part} />
        </DialogContent>
      )}
    </Dialog>
  );
}

function Content({ board, card, start }: { board: Board; card: Card; start?: CopyPart }) {
  const summary = card.piece!;
  const { post } = card;
  const week = board.planById.get(summary.plan_id);
  const loaded = usePieces(summary.plan_id);
  const found = loaded.data?.find((item) => item.id === summary.id);
  const piece = found && board.free(found);
  const [removing, setRemoving] = useState(false);
  const order = board.cards.filter((item) => item.piece);
  const at = order.findIndex((item) => item.id === summary.id);
  const goTo = (item: Card | undefined) => { if (!item) return; board.showDay(item.day); board.openPost(item.id); };
  const duplicate = () => {
    if (!piece) return;
    const { id: _id, plan_id: _plan, written: _written, post_id: _post, posted_on: _posted, day: _day, ...fields } = piece;
    const extra = { ...fields } as Record<string, unknown>;
    // The database fills these in for a new row.
    for (const name of ["org_id", "created_by", "created_at", "updated_at"]) delete extra[name];
    void board.addPost(addDays(card.day, 1), extra as PieceFields);
  };
  return (
    <>
      <header className="shrink-0 space-y-1 border-b px-4 py-3 sm:px-6">
        <div className="flex items-center gap-1 pr-8">
          <div className="mr-auto flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1"><LookBadge status={card.status} /><span className="text-xs text-muted-foreground">{whenLabel(card)}{week && isNamed(week) ? `, in "${week.name}"` : week ? `, week of ${shortPeriod(week)}` : ""}</span></div>
          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Previous post" title="Previous post" disabled={at <= 0} onClick={() => goTo(order[at - 1])}><ChevronLeft className="h-4 w-4" /></Button>
          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Next post" title="Next post" disabled={at < 0 || at === order.length - 1} onClick={() => goTo(order[at + 1])}><ChevronRight className="h-4 w-4" /></Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-8 w-8" aria-label="More for this post" disabled={!piece}><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={duplicate}><CopyPlus className="mr-2 h-4 w-4" />Duplicate</DropdownMenuItem>
              {post && <DropdownMenuItem onSelect={() => board.savePiece(summary, { post_id: null })}><Unlink className="mr-2 h-4 w-4" />Unlink from its real post</DropdownMenuItem>}
              <DropdownMenuItem className="text-destructive" onSelect={() => setRemoving(true)}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        {piece && <SavedText key={piece.id} bare oneLine rows={1} aria-label="What the post says" value={piece.theme} maxLength={300} placeholder="What does this post say?" onSave={(theme) => board.savePiece(piece, { theme })} className={cn("-mx-1.5 rounded-md px-1.5 py-0.5 text-lg font-semibold leading-snug hover:bg-muted/60 focus:bg-muted/60", ring)} />}
      </header>
      {piece && week ? (
        <div key={piece.id} className="min-h-0 flex-1 overflow-y-auto scroll-smooth motion-reduce:scroll-auto md:grid md:grid-cols-[minmax(0,1fr)_18rem] md:overflow-hidden">
          <div className="scroll-smooth px-4 py-4 motion-reduce:scroll-auto sm:px-6 md:min-h-0 md:overflow-y-auto"><PostCopy board={board} card={card} piece={piece} week={week} start={start} /></div>
          <aside aria-label="Details" className="border-t px-4 py-4 sm:px-6 md:min-h-0 md:overflow-y-auto md:border-l md:border-t-0 md:px-5"><Details board={board} card={card} piece={piece} /></aside>
        </div>
      ) : loaded.isError ? <p role="alert" className="flex-1 p-6 text-sm text-destructive">{(loaded.error as Error).message}</p> : <div className="grid flex-1 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>}
      {piece && week && <NextStep board={board} card={card} piece={piece} week={week} />}

      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete this post from the plan?</AlertDialogTitle><AlertDialogDescription>Its copy goes with it and cannot be brought back.{post && onAir(post) ? " The real post stays in the Calendar and still goes out." : post ? " The real post stays in Content." : ""}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => board.removePiece(summary)}>Delete</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>
    </>
  );
}

import { useEffect, useRef, useState } from "react";
import { AlertCircle, Check, ChevronLeft, ChevronRight, Copy, CopyPlus, ExternalLink, Loader2, MoreHorizontal, Pencil, Radio, Send, Trash2, Unlink } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import { usePieces, useReviewComment } from "@/hooks/useMasterPlanner";
import type { SocialPost } from "@/hooks/useSocialPublisher";
import { SOCIAL_CATEGORIES, type SocialCategory } from "@/lib/socialCategories";
import { canEditPost, postLink } from "@/lib/socialPublisher";
import { copyProblem, dayLabel, networkState, onAir, timeLabel, type PieceFields, type PieceSummary, type PlanPiece } from "@/lib/planner/plan";
import { cn } from "@/lib/utils";
import { addDays, COPY_FIELDS, COPY_LIMIT, isDay, NETWORK_NAME, PLAN_NETWORKS, PUBLISHED_HERE, type CopyField, type PlanFormat, type PlanNetwork } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import CopyPanel, { WriterStatus } from "./CopyPanel";
import { LookBadge } from "./looks";
import { NETWORK_ICON } from "./networks";
import SavedText from "./SavedText";
import type { Board, Card } from "./usePlannerBoard";

const ring = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const FORMATS: Record<PlanFormat, { label: string; screen: string }> = {
  reel: { label: "Reel or video", screen: "Text on the video" }, carousel: { label: "Carousel", screen: "Text on the slides" },
  image: { label: "Picture", screen: "Text on the picture" }, text: { label: "Text only", screen: "On-screen text" },
};
const FIELD_NAME: Record<CopyField, string> = {
  instagram_caption: "Caption", facebook_caption: "Caption", linkedin_caption: "Post", tiktok_caption: "Caption", tiktok_cover: "Grid cover",
  youtube_title: "Title", youtube_description: "Description", youtube_tags: "Tags",
};
const ONE_LINE: CopyField[] = ["youtube_title", "tiktok_cover"];
const NONE = "none";

function CopyButton({ text, what }: { text: string; what: string }) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); window.setTimeout(() => setCopied(false), 1_500); }
    catch { toast({ variant: "destructive", description: "The text could not be copied. Select it and copy it by hand." }); }
  };
  return <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={!text.trim()} aria-label={`Copy ${what}`} onClick={() => void copy()}>{copied ? <Check className="mr-1 h-3.5 w-3.5 text-emerald-600" /> : <Copy className="mr-1 h-3.5 w-3.5" />}{copied ? "Copied" : "Copy"}</Button>;
}

function NetworkCopy({ network, piece, post, onSave }: { network: PlanNetwork; piece: PlanPiece; post: SocialPost | undefined; onSave: (fields: PieceFields) => void }) {
  const byHand = !PUBLISHED_HERE.includes(network);
  const caption = `${network}_caption` as CopyField;
  const variant = post?.social_post_variants.find((item) => item.platform === network);
  const inPost = variant?.caption;
  const link = variant && postLink(variant.provider_permalink, variant.platform);
  return (
    <div className="space-y-3">
      {byHand && <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs"><span>You post this one by hand. Mark it once it is out.</span><Switch aria-label={`Posted on ${NETWORK_NAME[network]}`} checked={piece.posted_on.includes(network)} onCheckedChange={(on) => onSave({ posted_on: PLAN_NETWORKS.filter((item) => (item === network ? on : piece.posted_on.includes(item))) })} /></label>}
      {COPY_FIELDS[network].map((field) => {
        const text = piece[field];
        const problem = copyProblem(field, text);
        const limit = COPY_LIMIT[field];
        return (
          <div key={field} className="space-y-1">
            <div className="flex items-center justify-between gap-2"><Label htmlFor={`${piece.id}-${field}`} className="text-xs font-normal text-muted-foreground">{FIELD_NAME[field]}</Label><CopyButton text={text} what={`${NETWORK_NAME[network]} ${FIELD_NAME[field].toLowerCase()}`} /></div>
            <SavedText key={piece.id} id={`${piece.id}-${field}`} value={text} rows={ONE_LINE.includes(field) ? undefined : field === "youtube_tags" ? 2 : 5} maxLength={field === "youtube_title" ? 300 : field === "tiktok_cover" ? 1_000 : field === "youtube_tags" ? 2_000 : 10_000} onSave={(value) => onSave({ [field]: value })} />
            {problem ? <p className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400"><AlertCircle className="h-3.5 w-3.5 shrink-0" />{problem}</p>
              : limit && text.length > limit * 0.8 ? <p className="text-xs tabular-nums text-muted-foreground">{text.length.toLocaleString("en-US")} of {limit.toLocaleString("en-US")} characters</p> : null}
          </div>
        );
      })}
      {network === "youtube" && <div className="space-y-1"><Label htmlFor={`${piece.id}-playlist`} className="text-xs font-normal text-muted-foreground">Playlist</Label><SavedText key={piece.id} id={`${piece.id}-playlist`} value={piece.youtube_playlist} maxLength={200} onSave={(youtube_playlist) => onSave({ youtube_playlist })} /></div>}
      {inPost !== undefined && inPost.trim() !== piece[caption].trim() && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs"><span className="min-w-0 flex-1 basis-40">{link ? "It was published with a different caption." : "The post has a different caption. The post's caption is what gets published."}</span><Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => onSave({ [caption]: inPost })}>Bring it here</Button></div>
      )}
      {link && <a href={link} target="_blank" rel="noreferrer" className={cn("inline-flex items-center gap-1 rounded text-xs text-primary hover:underline", ring)}>See it published<ExternalLink className="h-3 w-3" /></a>}
    </div>
  );
}

/** A date that is taken once it is complete: moving a post after each key would send it to days nobody meant. */
function DayField({ value, onSave, ...rest }: { value: string; onSave: (day: string) => void; id: string; disabled: boolean; title?: string }) {
  const [day, setDay] = useState(value);
  const timer = useRef(0);
  const take = (next: string) => { window.clearTimeout(timer.current); if (isDay(next) && next >= "2020" && next !== value) onSave(next); };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  return <Input {...rest} type="date" value={day} onChange={(event) => { const next = event.target.value; setDay(next); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => take(next), 1_200); }} onBlur={() => take(day)} onKeyDown={(event) => { if (event.key === "Enter") take(day); }} />;
}

/** From preview to program: the one step this post needs next, and who takes it. */
function NextStep({ board, card, piece }: { board: Board; card: Card; piece: PlanPiece }) {
  const { needsApproval, canApprove, canManage } = board;
  const { post } = card;
  const comment = useReviewComment(post);
  const [busy, setBusy] = useState(false);
  const week = board.planById.get(piece.plan_id);
  const networks = week?.networks ?? [];
  const here = networks.filter((network) => PUBLISHED_HERE.includes(network));
  const editable = Boolean(post && canEditPost(post.workflow_status, post.social_post_variants.some((variant) => variant.provider_post_id), canManage));
  const open = editable && <Button variant="outline" className="bg-background" onClick={() => board.onOpenPost(post!)}><Pencil className="mr-1.5 h-4 w-4" />Open the post</Button>;
  const box = (text: React.ReactNode, actions?: React.ReactNode) => <section aria-label="Next step" className="space-y-3 rounded-xl border bg-muted/40 p-3"><p className="text-sm">{text}</p>{actions && <div className="flex flex-wrap gap-2">{actions}</div>}</section>;
  const when = `${dayLabel(card.day)}${card.at ? `, ${timeLabel(card.at)}` : ""}`;

  if (!post) {
    if (piece.post_id) return box(<span className="flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" />Loading its post</span>);
    if (!here.length) return networks.length ? null : box("This week has no networks yet. Choose them in the week.");
    const ready = here.every((network) => piece.written.includes(network));
    return box(needsApproval ? "Add the picture or the video and send it. Once an owner or an admin approves it, it goes to the Calendar." : "Add the picture or the video, and it goes to the Calendar.",
      <Button variant={ready ? "default" : "outline"} className={ready ? "" : "bg-background"} disabled={!week} onClick={() => week && board.onCreatePost({ ...piece, day: card.day, at: card.at }, week)}><Send className="mr-1.5 h-4 w-4" />{needsApproval ? "Send for approval" : "Send to the Calendar"}</Button>);
  }
  const submit = <Button disabled={busy} onClick={() => { setBusy(true); void board.submitPost(post).finally(() => setBusy(false)); }}>{busy ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : <Send className="mr-1.5 h-4 w-4" />}Send for approval</Button>;
  const send = <Button onClick={() => board.setSending(card)}><Radio className="mr-1.5 h-4 w-4" />Send to the Calendar</Button>;
  switch (card.status.look) {
    case "ready": return box("The post is made, with its media. It is not in the Calendar yet.", <>{needsApproval ? submit : send}{open}</>);
    case "review": return canApprove ? box(`It waits for your approval. Once approved, it goes to the Calendar for ${when}.`, <><Button onClick={() => board.setSending(card)}><Check className="mr-1.5 h-4 w-4" />Review it</Button>{open}</>) : box(`An owner or an admin has to approve it. Then it goes to the Calendar for ${when}.`);
    case "changes": return box(<>It came back with changes.{comment.data && <span className="mt-2 block whitespace-pre-line border-l-2 border-orange-400 pl-2">{comment.data}</span>}</>, <>{open}{needsApproval ? submit : send}</>);
    case "approved": return box("It is approved, but it is not in the Calendar yet.", canApprove ? <>{send}{open}</> : undefined);
    case "air": return box(`On air: it is in the Calendar and goes out on ${when}.`, open);
    case "published": return null;
    default: return box(`${card.status.label}. Open the post, or look at it in Content, to see what it needs.`, open);
  }
}

/** Everything about one post of the plan. What is typed saves itself. */
export default function PostPanel({ board, card, piece: summary }: { board: Board; card: Card; piece: PieceSummary }) {
  const { writer, setup, projectId, choice } = board;
  const week = board.planById.get(summary.plan_id);
  const loaded = usePieces(summary.plan_id);
  const found = loaded.data?.find((item) => item.id === summary.id);
  const [tab, setTab] = useState<PlanNetwork | "screen" | null>(null);
  const [details, setDetails] = useState(false);
  const [removing, setRemoving] = useState(false);
  if (!found || !week) return loaded.isError ? <p role="alert" className="text-sm text-destructive">{(loaded.error as Error).message}</p> : <div className="grid min-h-40 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  const piece = board.free(found);
  const { post } = card;
  const save = (fields: PieceFields) => board.savePiece(piece, fields);
  const live = Boolean(post && onAir(post));
  const stuck = board.blocked(card);
  const order = board.cards.filter((item) => item.piece);
  const at = order.findIndex((item) => item.id === piece.id);
  const goTo = (item: Card | undefined) => { if (!item) return; board.showDay(item.day); board.select({ kind: "post", id: item.id }); };
  const networks = PLAN_NETWORKS.filter((network) => week.networks.includes(network));
  const tabs = [...(piece.format === "text" ? [] : ["screen" as const]), ...networks];
  const chosen = tab && tabs.includes(tab) ? tab : networks[0] ?? tabs[0];
  const types = [...new Set(board.pieces.map((item) => item.type).filter(Boolean))];
  const filled = [...setup.columns.map((column) => piece.extras[column.id]), piece.cover].filter(Boolean).join(", ");
  const duplicate = () => {
    const { id: _id, plan_id: _plan, written: _written, post_id: _post, posted_on: _posted, day: _day, ...fields } = piece;
    const extra = { ...fields } as Record<string, unknown>;
    // The database fills these in for a new row.
    for (const name of ["org_id", "created_by", "created_at", "updated_at"]) delete extra[name];
    void board.addPost(addDays(card.day, 1), extra as PieceFields);
  };
  return (
    <>
      <div className="space-y-2">
        <div className="flex items-center gap-1">
          <LookBadge status={card.status} className="mr-auto" />
          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Previous post" disabled={at <= 0} onClick={() => goTo(order[at - 1])}><ChevronLeft className="h-4 w-4" /></Button>
          <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Next post" disabled={at < 0 || at === order.length - 1} onClick={() => goTo(order[at + 1])}><ChevronRight className="h-4 w-4" /></Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="h-7 w-7" aria-label="More for this post"><MoreHorizontal className="h-4 w-4" /></Button></DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={duplicate}><CopyPlus className="mr-2 h-4 w-4" />Duplicate</DropdownMenuItem>
              {post && <DropdownMenuItem onSelect={() => save({ post_id: null })}><Unlink className="mr-2 h-4 w-4" />Unlink from its real post</DropdownMenuItem>}
              <DropdownMenuItem className="text-destructive" onSelect={() => setRemoving(true)}><Trash2 className="mr-2 h-4 w-4" />Delete</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <SavedText aria-label="What the post says" value={piece.theme} maxLength={300} rows={1} placeholder="What does this post say?" onSave={(theme) => save({ theme })} className="-mx-2 w-[calc(100%+1rem)] border-transparent px-2 py-1 text-lg font-semibold leading-snug shadow-none hover:border-input focus-visible:border-input" />
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1"><Label htmlFor="piece-day" className="text-xs">Day</Label><DayField id="piece-day" key={`${card.day}-${board.moving ? "moving" : ""}`} value={card.day} disabled={Boolean(stuck)} title={stuck ?? undefined} onSave={(day) => { board.moveCard(card, day); if (!live) board.showDay(day); }} /></div>
          <div className="space-y-1"><Label htmlFor="piece-at" className="text-xs">Time</Label><Input id="piece-at" type="time" value={card.at?.slice(0, 5) ?? ""} disabled={live} title={live ? "Open the post to change its time" : undefined} onChange={(event) => save({ at: event.target.value || null })} /></div>
          <div className="space-y-1"><Label htmlFor="piece-type" className="text-xs">Type</Label><SavedText id="piece-type" list="piece-types" value={piece.type} maxLength={80} placeholder="Tip, story, offer" onSave={(type) => save({ type })} /><datalist id="piece-types">{types.map((type) => <option key={type} value={type} />)}</datalist></div>
          <div className="space-y-1"><Label htmlFor="piece-format" className="text-xs">Format</Label><Select value={piece.format} onValueChange={(format) => save({ format: format as PlanFormat })}><SelectTrigger id="piece-format"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(FORMATS).map(([id, { label }]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent></Select></div>
        </div>
      </div>

      <NextStep board={board} card={card} piece={piece} />

      <section className="space-y-3 border-t pt-3">
        <button type="button" aria-expanded={details} onClick={() => setDetails(!details)} className={cn("flex w-full items-start gap-2 rounded-lg text-left text-sm", ring)}>
          <ChevronRight className={cn("mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform", details && "rotate-90")} />
          <span className="min-w-0 flex-1"><span className="font-medium">Details</span>{!details && <span className="line-clamp-2 text-muted-foreground">{filled || [...setup.columns.map((column) => column.label), "cover", "category"].join(", ")}</span>}</span>
        </button>
        {details && (
          <div className="space-y-3">
            {setup.columns.map((column) => <div key={column.id} className="space-y-1"><Label htmlFor={`piece-${column.id}`} className="text-xs">{column.label}</Label><SavedText id={`piece-${column.id}`} value={piece.extras[column.id] ?? ""} maxLength={500} placeholder={column.hint} onSave={(value) => save({ extras: { ...piece.extras, [column.id]: value } })} /></div>)}
            <div className="space-y-1"><Label htmlFor="piece-cover" className="text-xs">Cover</Label><SavedText id="piece-cover" rows={2} value={piece.cover} maxLength={1_000} placeholder="What the picture or the first frame shows" onSave={(cover) => save({ cover })} /></div>
            <label className="flex w-fit cursor-pointer items-center gap-2 text-sm"><Switch checked={piece.needs_art} onCheckedChange={(needs_art) => save({ needs_art })} />Something new has to be made for it</label>
            <div className="space-y-1"><Label htmlFor="piece-category" className="text-xs">Content category</Label>
              <Select value={piece.category ?? NONE} onValueChange={(value) => save({ category: value === NONE ? null : value as SocialCategory })}><SelectTrigger id="piece-category"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={NONE}>Unassigned</SelectItem>{SOCIAL_CATEGORIES.map((category) => <SelectItem key={category.id} value={category.id}><span className="flex items-center gap-2"><span aria-hidden className="h-2 w-2 rounded-full" style={{ backgroundColor: category.color }} />{category.label}</span></SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
        )}
      </section>

      <section aria-label="Copy" className="space-y-3 border-t pt-3">
        <h3 className="text-sm font-medium">Copy</h3>
        {tabs.length > 0 && (
          <div role="tablist" aria-label="Copy for each network" className="flex flex-wrap gap-1.5">
            {tabs.map((item) => {
              const Icon = item === "screen" ? null : NETWORK_ICON[item];
              const done = item === "screen" ? Boolean(piece.on_screen_text.trim()) : networkState(piece, post, item) !== "empty";
              return <button key={item} type="button" role="tab" aria-selected={chosen === item} onClick={() => setTab(item)} className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors", ring, chosen === item ? "border-foreground bg-foreground text-background" : "bg-background hover:bg-muted")}>{Icon && <Icon className="h-3.5 w-3.5" />}{item === "screen" ? "On screen" : NETWORK_NAME[item]}{done && <Check aria-label="written" className="h-3 w-3" />}</button>;
            })}
          </div>
        )}
        {chosen === "screen" ? (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2"><Label htmlFor="piece-screen" className="text-xs font-normal text-muted-foreground">{FORMATS[piece.format].screen}</Label><CopyButton text={piece.on_screen_text} what="on-screen text" /></div>
            <SavedText id="piece-screen" rows={5} value={piece.on_screen_text} maxLength={6_000} onSave={(on_screen_text) => save({ on_screen_text })} />
          </div>
        ) : chosen && <NetworkCopy key={chosen} network={chosen} piece={piece} post={post} onSave={save} />}
      </section>

      <section aria-label="Write with BOSS" className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-3">
        <h3 className="text-sm font-medium">Write with BOSS</h3>
        <CopyPanel plan={week} pieces={[piece]} writer={writer} projectId={projectId} choice={choice} onRemember={board.remember} />
        <WriterStatus writer={writer} />
      </section>

      <AlertDialog open={removing} onOpenChange={setRemoving}>
        <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete this post from the plan?</AlertDialogTitle><AlertDialogDescription>Its copy goes with it and cannot be brought back.{live ? " The real post stays in the Calendar and still goes out." : post ? " The real post stays in Content." : ""}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={() => board.removePiece(piece)}>Delete</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
      </AlertDialog>
    </>
  );
}

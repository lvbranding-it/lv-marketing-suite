import { useState } from "react";
import { AlertCircle, Check, ChevronLeft, ChevronRight, Clock3, Copy, CopyPlus, ExternalLink, Loader2, Send, Trash2 } from "lucide-react";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";
import type { CopyWriter } from "@/hooks/useMasterPlanner";
import type { ReferenceChoice } from "@/hooks/useProjectReferences";
import type { SocialPost } from "@/hooks/useSocialPublisher";
import { SOCIAL_CATEGORIES, type SocialCategory } from "@/lib/socialCategories";
import { canEditPost, postLink } from "@/lib/socialPublisher";
import { copyProblem, dayLabel, pieceStatus, timeDrift, timeLabel, type PieceFields, type Plan, type PlanPiece } from "@/lib/planner/plan";
import { COPY_FIELDS, COPY_LIMIT, isDay, NETWORK_NAME, PLAN_NETWORKS, PUBLISHED_HERE, type CopyField, type PlanColumn, type PlanFormat, type PlanNetwork } from "../../../../supabase/functions/_shared/social-plan-rules.ts";
import CopyPanel, { WriterStatus } from "./CopyPanel";
import { NETWORK_ICON } from "./networks";
import SavedText from "./SavedText";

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
  const Icon = NETWORK_ICON[network];
  const byHand = !PUBLISHED_HERE.includes(network);
  const caption = `${network}_caption` as CopyField;
  const variant = post?.social_post_variants.find((item) => item.platform === network);
  const inPost = variant?.caption;
  const link = variant && postLink(variant.provider_permalink, variant.platform);
  return (
    <section aria-label={NETWORK_NAME[network]} className="space-y-3 rounded-xl border p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-medium"><Icon className="h-4 w-4" />{NETWORK_NAME[network]}</h3>
        {link && <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded text-xs text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">See it published<ExternalLink className="h-3 w-3" /></a>}
        {byHand && <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"><Switch checked={piece.posted_on.includes(network)} onCheckedChange={(on) => onSave({ posted_on: PLAN_NETWORKS.filter((item) => (item === network ? on : piece.posted_on.includes(item))) })} />Posted</label>}
      </div>
      {COPY_FIELDS[network].map((field) => {
        const text = piece[field];
        const problem = copyProblem(field, text);
        const limit = COPY_LIMIT[field];
        return (
          <div key={field} className="space-y-1">
            <div className="flex items-center justify-between gap-2"><Label htmlFor={`${piece.id}-${field}`} className="text-xs font-normal text-muted-foreground">{FIELD_NAME[field]}</Label><CopyButton text={text} what={`${NETWORK_NAME[network]} ${FIELD_NAME[field].toLowerCase()}`} /></div>
            <SavedText key={piece.id} id={`${piece.id}-${field}`} value={text} rows={ONE_LINE.includes(field) ? undefined : field === "youtube_tags" ? 2 : 4} maxLength={field === "youtube_title" ? 300 : field === "tiktok_cover" ? 1_000 : field === "youtube_tags" ? 2_000 : 10_000} onSave={(value) => onSave({ [field]: value })} />
            {problem ? <p className="flex items-center gap-1 text-xs text-amber-700 dark:text-amber-400"><AlertCircle className="h-3.5 w-3.5 shrink-0" />{problem}</p>
              : limit && text.length > limit * 0.8 ? <p className="text-xs tabular-nums text-muted-foreground">{text.length.toLocaleString("en-US")} of {limit.toLocaleString("en-US")} characters</p> : null}
          </div>
        );
      })}
      {network === "youtube" && <div className="space-y-1"><Label htmlFor={`${piece.id}-playlist`} className="text-xs font-normal text-muted-foreground">Playlist</Label><SavedText key={piece.id} id={`${piece.id}-playlist`} value={piece.youtube_playlist} maxLength={200} onSave={(youtube_playlist) => onSave({ youtube_playlist })} /></div>}
      {inPost !== undefined && inPost.trim() !== piece[caption].trim() && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/60 px-3 py-2 text-xs"><span className="min-w-0 flex-1 basis-48">{link ? "It was published with a different caption." : "The post has a different caption. The post's caption is what gets published."}</span><Button type="button" size="sm" variant="outline" className="h-7 text-xs" onClick={() => onSave({ [caption]: inPost })}>Bring it here</Button></div>
      )}
    </section>
  );
}

/** Everything about one piece. What is typed saves itself. */
export default function PieceEditor({ plan, piece, post, columns, types, timezone, canManage, writer, projectId, choice, previous, next, onMove, onClose, onSave, onDuplicate, onRemove, onCreatePost, onOpenPost, onRemember }: {
  plan: Plan; piece: PlanPiece | null; post: SocialPost | undefined; columns: PlanColumn[];
  /** The kinds already used in this plan, offered while typing. */
  types: string[];
  timezone: string; canManage: boolean; writer: CopyWriter; projectId: string | null; choice: ReferenceChoice;
  previous: string | null; next: string | null; onMove: (id: string) => void; onClose: () => void;
  onSave: (fields: PieceFields) => void; onDuplicate: () => void; onRemove: () => void;
  onCreatePost: () => void; onOpenPost: () => void; onRemember: (rule: string) => Promise<unknown>;
}) {
  if (!piece) return null;
  const status = pieceStatus(piece, post, plan.networks);
  const drift = timeDrift(piece, post, timezone);
  const editable = Boolean(post && canEditPost(post.workflow_status, post.social_post_variants.some((variant) => variant.provider_post_id), canManage));
  const networks = PLAN_NETWORKS.filter((network) => plan.networks.includes(network));
  const publishes = networks.some((network) => PUBLISHED_HERE.includes(network));
  return (
    <Sheet open onOpenChange={(open) => { if (!open) onClose(); }}>
      <SheetContent className="flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl" onOpenAutoFocus={(event) => event.preventDefault()}>
        <div className="border-b px-4 py-4 pr-12 sm:px-6">
          <div className="flex items-center gap-1">
            <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Previous piece" disabled={!previous} onClick={() => previous && onMove(previous)}><ChevronLeft className="h-4 w-4" /></Button>
            <Button size="icon" variant="ghost" className="h-7 w-7" aria-label="Next piece" disabled={!next} onClick={() => next && onMove(next)}><ChevronRight className="h-4 w-4" /></Button>
            <SheetDescription className="ml-1">{dayLabel(piece.day)}{piece.at && `, ${timeLabel(piece.at)}`}</SheetDescription>
            <Badge variant="outline" className={`ml-2 ${status.className}`}>{status.label}</Badge>
          </div>
          <SheetTitle className="mt-1 text-lg">{piece.theme || "New piece"}</SheetTitle>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6">
          {drift && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-400/30 dark:bg-amber-400/10 dark:text-amber-200">
              <Clock3 className="h-4 w-4 shrink-0" /><span className="min-w-0 flex-1 basis-56">The post is scheduled for {dayLabel(drift.slice(0, 10))}, {timeLabel(drift.slice(11))}.</span>
              <Button size="sm" variant="outline" className="h-8 bg-background text-foreground" onClick={() => onSave({ day: drift.slice(0, 10), at: drift.slice(11) })}>Use that time here</Button>
              {editable && <Button size="sm" variant="outline" className="h-8 bg-background text-foreground" onClick={onOpenPost}>Change the post</Button>}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="space-y-1"><Label htmlFor="piece-day" className="text-xs">Day</Label><Input id="piece-day" type="date" value={piece.day} onChange={(event) => { if (isDay(event.target.value)) onSave({ day: event.target.value }); }} /></div>
            <div className="space-y-1"><Label htmlFor="piece-at" className="text-xs">Time</Label><Input id="piece-at" type="time" value={piece.at?.slice(0, 5) ?? ""} onChange={(event) => onSave({ at: event.target.value || null })} /></div>
            <div className="space-y-1"><Label htmlFor="piece-type" className="text-xs">Type</Label><SavedText key={piece.id} id="piece-type" list="piece-types" value={piece.type} maxLength={80} placeholder="Tip, story, offer" onSave={(type) => onSave({ type })} /><datalist id="piece-types">{types.map((type) => <option key={type} value={type} />)}</datalist></div>
            <div className="space-y-1"><Label htmlFor="piece-format" className="text-xs">Format</Label><Select value={piece.format} onValueChange={(format) => onSave({ format: format as PlanFormat })}><SelectTrigger id="piece-format"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(FORMATS).map(([id, { label }]) => <SelectItem key={id} value={id}>{label}</SelectItem>)}</SelectContent></Select></div>
          </div>
          <div className="space-y-1"><Label htmlFor="piece-theme" className="text-xs">Theme</Label><SavedText key={piece.id} id="piece-theme" value={piece.theme} maxLength={300} placeholder="What this piece says" onSave={(theme) => onSave({ theme })} /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            {columns.map((column) => <div key={column.id} className="space-y-1"><Label htmlFor={`piece-${column.id}`} className="text-xs">{column.label}</Label><SavedText key={piece.id} id={`piece-${column.id}`} value={piece.extras[column.id] ?? ""} maxLength={500} placeholder={column.hint} onSave={(value) => onSave({ extras: { ...piece.extras, [column.id]: value } })} /></div>)}
            <div className="space-y-1"><Label htmlFor="piece-category" className="text-xs">Content category</Label>
              <Select value={piece.category ?? NONE} onValueChange={(value) => onSave({ category: value === NONE ? null : value as SocialCategory })}><SelectTrigger id="piece-category"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={NONE}>Unassigned</SelectItem>{SOCIAL_CATEGORIES.map((category) => <SelectItem key={category.id} value={category.id}><span className="flex items-center gap-2"><span aria-hidden className="h-2 w-2 rounded-full" style={{ backgroundColor: category.color }} />{category.label}</span></SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <div className="space-y-1"><Label htmlFor="piece-cover" className="text-xs">Cover</Label><SavedText key={piece.id} id="piece-cover" rows={2} value={piece.cover} maxLength={1_000} placeholder="What the picture or the first frame shows" onSave={(cover) => onSave({ cover })} /></div>
            <label className="flex w-fit cursor-pointer items-center gap-2 text-sm"><Switch checked={piece.needs_art} onCheckedChange={(needs_art) => onSave({ needs_art })} />Something new has to be made for it</label>
          </div>

          <section aria-label="Write with BOSS" className="space-y-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
            <h3 className="text-sm font-medium">Write with BOSS</h3>
            <CopyPanel key={piece.id} plan={plan} pieces={[piece]} writer={writer} projectId={projectId} choice={choice} onRemember={onRemember} />
            <WriterStatus writer={writer} />
          </section>

          {piece.format !== "text" && (
            <section className="space-y-1 rounded-xl border p-4">
              <div className="flex items-center justify-between gap-2"><Label htmlFor="piece-screen" className="text-sm font-medium">{FORMATS[piece.format].screen}</Label><CopyButton text={piece.on_screen_text} what="on-screen text" /></div>
              <SavedText key={piece.id} id="piece-screen" rows={3} value={piece.on_screen_text} maxLength={6_000} onSave={(on_screen_text) => onSave({ on_screen_text })} />
            </section>
          )}
          {networks.length ? networks.map((network) => <NetworkCopy key={network} network={network} piece={piece} post={post} onSave={onSave} />)
            : <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">This batch has no networks yet. Choose them at the top of the batch.</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t px-4 py-3 sm:px-6">
          <AlertDialog>
            <AlertDialogTrigger asChild><Button size="icon" variant="ghost" aria-label="Delete piece"><Trash2 className="h-4 w-4" /></Button></AlertDialogTrigger>
            <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>Delete this piece?</AlertDialogTitle><AlertDialogDescription>Its copy goes with it and cannot be brought back.{post ? " The post stays in Content." : ""}</AlertDialogDescription></AlertDialogHeader><AlertDialogFooter><AlertDialogCancel>Cancel</AlertDialogCancel><AlertDialogAction onClick={onRemove}>Delete piece</AlertDialogAction></AlertDialogFooter></AlertDialogContent>
          </AlertDialog>
          <Button size="icon" variant="ghost" aria-label="Duplicate piece" onClick={onDuplicate}><CopyPlus className="h-4 w-4" /></Button>
          <span className="flex-1" />
          {post && <Button variant="ghost" onClick={() => onSave({ post_id: null })}>Unlink the post</Button>}
          {post ? editable && <Button variant="outline" onClick={onOpenPost}>Open the post</Button>
            : piece.post_id ? <Button variant="outline" disabled><Loader2 className="mr-1.5 h-4 w-4 animate-spin" />Loading the post</Button>
              : publishes && <Button onClick={onCreatePost}><Send className="mr-1.5 h-4 w-4" />Create post</Button>}
        </div>
      </SheetContent>
    </Sheet>
  );
}

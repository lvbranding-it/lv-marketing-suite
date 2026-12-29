import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router";
import {
  AlertCircle, CalendarDays, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight,
  CircleDot, Clock3, Copy, ExternalLink, Facebook, Instagram,
  LayoutGrid, Link2, ListFilter, Loader2, MoreHorizontal, Plus, RefreshCw,
  Pencil, RotateCcw, Send, Settings2, ShieldCheck, Sparkles, Trash2, X,
} from "lucide-react";
import { format } from "date-fns";
import AppShell from "@/components/layout/AppShell";
import Header from "@/components/layout/Header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/hooks/use-toast";
import { useOrg } from "@/hooks/useOrg";
import { usePermissions } from "@/hooks/usePermissions";
import {
  draftFromPost, loadPostCover, loadPostMedia,
  useCreateSocialPost, useSocialAction, useSocialPublisherData,
  type ComposerDraft, type SocialAccount, type SocialPost, type SocialVariant,
} from "@/hooks/useSocialPublisher";
import {
  canEditPost, defaultScheduleValue, formatSocialDate, formatsForMedia, postLink, META_PERMISSIONS, MIN_SCHEDULE_LEAD_MINUTES, minutesUntil, SOCIAL_STATUS_META,
  validateSocialDraft, type SocialPlatform, type SocialWorkflowStatus,
} from "@/lib/socialPublisher";
import { socialBrands, type SocialBrand } from "@/lib/socialBrands";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import BrandChips from "@/components/social/BrandChips";
import CaptionWriter from "@/components/social/CaptionWriter";
import CreativeBoard from "@/components/social/CreativeBoard";
import EditorialCalendar from "@/components/social/EditorialCalendar";
import { CategorySelect, CategoryBadge } from "@/components/social/SocialCategorySelect";
import SocialPostPreview from "@/components/social/SocialPostPreview";
import MasterPlanner from "@/components/social/planner/MasterPlanner";
import { plannedTime, useLinkPiece, useSendToCalendar } from "@/hooks/useMasterPlanner";
import { dayLabel, draftFromPiece, onAir, timeLabel } from "@/lib/planner/plan";
import ComposerMediaPicker from "@/components/social/ComposerMediaPicker";
import CoverPicker, { useFileUrl } from "@/components/social/CoverPicker";
import { useMediaPreviews } from "@/hooks/useMediaPreviews";

const TIMEZONE = "America/Chicago";
const EMPTY_DRAFT: ComposerDraft = {
  category: null, title: "", notes: "", accountIds: [], facebookCaption: "", instagramCaption: "",
  facebookFormat: "image", instagramFormat: "image", linkUrl: "",
  scheduledLocal: defaultScheduleValue(), timezone: TIMEZONE, files: [], cover: null, audioName: "",
};

function PlatformIcon({ platform, className }: { platform: SocialPlatform; className?: string }) {
  return platform === "facebook"
    ? <Facebook className={cn("text-[#1877F2]", className)} />
    : <Instagram className={cn("text-[#C13584]", className)} />;
}

function StatusBadge({ status }: { status: string }) {
  const meta = SOCIAL_STATUS_META[status as SocialWorkflowStatus] || SOCIAL_STATUS_META.draft;
  return <Badge variant="outline" className={cn("font-medium", meta.className)}>{meta.label}</Badge>;
}

function Metric({ label, value, detail, tone = "default" }: { label: string; value: number; detail: string; tone?: "default" | "red" | "green" }) {
  return (
    <Card className="overflow-hidden shadow-none">
      <CardContent className="p-5">
        <div className="flex items-start justify-between">
          <div>
            <p className="text-xs font-medium uppercase tracking-[0.12em] text-muted-foreground">{label}</p>
            <p className={cn("mt-2 text-3xl font-semibold tracking-tight", tone === "red" && "text-red-600", tone === "green" && "text-emerald-600")}>{value}</p>
          </div>
          <span className={cn("mt-1 h-2.5 w-2.5 rounded-full", tone === "red" ? "bg-red-500" : tone === "green" ? "bg-emerald-500" : "bg-blue-500")} />
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{detail}</p>
      </CardContent>
    </Card>
  );
}

function AccountPill({ account }: { account: SocialAccount }) {
  return (
    <div className="flex items-center gap-2 min-w-0">
      <div className="relative grid h-8 w-8 shrink-0 place-items-center overflow-hidden rounded-full bg-muted">
        {account.profile_image_url ? <img src={account.profile_image_url} alt="" className="h-full w-full object-cover" /> : <PlatformIcon platform={account.platform} className="h-4 w-4" />}
        <span className="absolute -bottom-0.5 -right-0.5 grid h-4 w-4 place-items-center rounded-full border-2 border-background bg-background">
          <PlatformIcon platform={account.platform} className="h-3 w-3" />
        </span>
      </div>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{account.display_name}</p>
        <p className="truncate text-[11px] text-muted-foreground">{account.username ? `@${account.username}` : account.platform === "facebook" ? "Facebook Page" : "Instagram professional"}</p>
      </div>
    </div>
  );
}

function VariantPreview({ variant, compact = false }: { variant: SocialVariant; compact?: boolean }) {
  const asset = variant.social_post_assets?.[0];
  if (compact) return (
    <div className="flex min-w-0 gap-2 rounded-lg bg-muted/40 p-2">
      <PlatformIcon platform={variant.platform} className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <div className="min-w-0">
        <p className="truncate text-xs font-medium" title={variant.social_accounts.display_name}>{variant.social_accounts.display_name}</p>
        <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap break-words text-xs text-muted-foreground">{variant.caption || "No caption"}</p>
      </div>
    </div>
  );
  return (
    <div className={cn("overflow-hidden rounded-xl border bg-card", compact ? "p-2" : "p-4")}>
      <div className="flex items-center justify-between gap-2">
        <AccountPill account={variant.social_accounts} />
        <PlatformIcon platform={variant.platform} className="h-4 w-4 shrink-0" />
      </div>
      {asset && !compact && (
        <div className="mt-3 aspect-[16/9] overflow-hidden rounded-lg bg-muted">
          {asset.media_type === "video" ? <video src={asset.public_url} className="h-full w-full object-cover" muted /> : <img src={asset.public_url} alt="Post media" className="h-full w-full object-cover" />}
        </div>
      )}
      <p className={cn("whitespace-pre-wrap text-sm leading-relaxed", compact ? "mt-2 line-clamp-2 text-xs" : "mt-3 line-clamp-4")}>{variant.caption || <span className="text-muted-foreground">No caption</span>}</p>
      {!compact && <div className="mt-3 flex items-center justify-between text-[11px] text-muted-foreground"><span className="capitalize">{variant.format}</span><span>{variant.caption.length} characters</span></div>}
    </div>
  );
}

/** A post of the Master Planner on its way to the composer; `when` is its day and time in words. */
interface PlannedStart { pieceId: string; draft: Partial<ComposerDraft>; schedule: boolean; when: string }

function ComposerDialog({ open, onOpenChange, accounts, timezone, approvalRequired, canSchedule = false, canLinkProjects = false, editing = null, starting = null, reviewed = false, onCreated }: {
  open: boolean; onOpenChange: (open: boolean) => void; accounts: SocialAccount[]; timezone: string; approvalRequired: boolean; canSchedule?: boolean; canLinkProjects?: boolean;
  /** A post to edit; without one, the composer makes a new post. */
  editing?: SocialPost | null;
  /** A piece of the Master Planner to make a new post from. */
  starting?: PlannedStart | null;
  /** A planned post that someone else has to approve before it goes to the Calendar. */
  reviewed?: boolean;
  /** The new post, once it is saved, and whether it goes on to be approved. */
  onCreated?: (postId: string, submit: boolean) => void;
}) {
  const { org } = useOrg();
  const { toast } = useToast();
  const createPost = useCreateSocialPost();
  const storageKey = `lv-social-composer:${org?.id || "unknown"}`;
  // EMPTY_DRAFT's time was worked out when the page loaded; a new draft gets a fresh one.
  const [draft, setDraft] = useState<ComposerDraft>(() => ({ ...EMPTY_DRAFT, scheduledLocal: defaultScheduleValue(), timezone }));
  const [schedule, setSchedule] = useState(false);
  const [submitting, setSubmitting] = useState(true);
  const forReview = reviewed && submitting;
  const [errors, setErrors] = useState<string[]>([]);
  const [loadingMedia, setLoadingMedia] = useState(false);
  // The share of the media uploaded while saving; null when nothing is uploading.
  const [uploadShare, setUploadShare] = useState<number | null>(null);
  const uploadStop = useRef<AbortController | null>(null);
  const uploading = createPost.isPending && uploadShare !== null && uploadShare < 1;

  // A large video takes minutes; closing the tab would lose it without a word.
  useEffect(() => {
    if (!createPost.isPending) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [createPost.isPending]);

  // Editing fills the composer from the post, its media loaded as files.
  useEffect(() => {
    if (!open || !editing) return;
    let cancelled = false;
    const filled = draftFromPost(editing, timezone);
    const available = new Set(accounts.map((account) => account.id));
    setDraft({ ...filled, accountIds: filled.accountIds.filter((id) => available.has(id)) });
    setSchedule(editing.workflow_status === "scheduled" && canSchedule && !approvalRequired);
    setErrors([]);
    setLoadingMedia(true);
    Promise.all([loadPostMedia(editing), loadPostCover(editing)])
      .then(([files, cover]) => { if (!cancelled) setDraft((current) => ({ ...current, files, cover })); })
      .catch((error) => { if (!cancelled) setErrors([error instanceof Error ? error.message : "The post's media could not be loaded."]); })
      .finally(() => { if (!cancelled) setLoadingMedia(false); });
    return () => { cancelled = true; };
    // Filled once per post opened; later changes to the list do not reset the edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id]);

  useEffect(() => {
    if (!open || editing) return;
    // A new post starts from its saved draft or from nothing, never from a
    // post that was opened for editing and closed.
    setSchedule(false);
    setErrors([]);
    if (starting) {
      setDraft({ ...EMPTY_DRAFT, scheduledLocal: defaultScheduleValue(), ...starting.draft, timezone });
      setSchedule(starting.schedule && canSchedule && !approvalRequired && !reviewed);
      setSubmitting(true);
      return;
    }
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved) setDraft({ ...EMPTY_DRAFT, ...JSON.parse(saved), files: [], cover: null, timezone });
      else setDraft({ ...EMPTY_DRAFT, scheduledLocal: defaultScheduleValue(), timezone });
    } catch { setDraft({ ...EMPTY_DRAFT, scheduledLocal: defaultScheduleValue(), timezone }); }
    // Filled once each time it opens, like an edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, storageKey, timezone, editing, starting?.pieceId]);
  // The unsaved new post is kept between visits; an edit or a planned piece is
  // not, so it never overwrites that draft.
  useEffect(() => {
    if (!open || editing || starting) return;
    const timer = window.setTimeout(() => {
      localStorage.setItem(storageKey, JSON.stringify({ ...draft, files: [], cover: null }));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [draft, open, storageKey, editing, starting]);

  const selected = accounts.filter((account) => draft.accountIds.includes(account.id));
  const formats = Object.fromEntries(selected.map((account) => [account.platform, account.platform === "facebook" ? draft.facebookFormat : draft.instagramFormat]));
  const mediaPreviews = useMediaPreviews(draft.files);
  const hasInstagram = selected.some((account) => account.platform === "instagram");
  // The cover goes with the first video, to a Facebook video and an Instagram Reel.
  const videoIndex = draft.files.findIndex((file) => file.type.startsWith("video/"));
  const coverFacebook = videoIndex >= 0 && selected.some((account) => account.platform === "facebook") && draft.facebookFormat === "video";
  const coverInstagram = videoIndex >= 0 && hasInstagram && draft.instagramFormat === "reel";
  const coverUrl = useFileUrl(coverFacebook || coverInstagram ? draft.cover : null);
  const previews = coverUrl ? mediaPreviews.map((preview, index) => (index === videoIndex ? { ...preview, poster: coverUrl } : preview)) : mediaPreviews;
  // The time the previews show: the scheduled one, read as written, or "Just now".
  const previewWhen = (() => {
    const match = schedule && /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(draft.scheduledLocal);
    if (!match) return "Just now";
    const [, year, month, day, hour, minute] = match.map(Number);
    return format(new Date(year, month - 1, day, hour, minute), "MMM d 'at' h:mm a");
  })();
  const submit = async () => {
    const validation = validateSocialDraft({
      title: draft.title, accountIds: draft.accountIds,
      captions: { facebook: draft.facebookCaption, instagram: draft.instagramCaption },
      formats, files: draft.files, sizes: previews.map((preview) => preview.size),
      scheduledLocal: schedule ? draft.scheduledLocal : undefined, timezone: draft.timezone,
    });
    if (validation.length) return setErrors(validation);
    const stop = new AbortController();
    uploadStop.current = stop;
    try {
      const saved = await createPost.mutateAsync({ draft, schedule, postId: editing?.id, signal: stop.signal, onUpload: setUploadShare });
      if (!editing && !starting) localStorage.removeItem(storageKey);
      if (!editing) onCreated?.(saved.id, forReview);
      setDraft({ ...EMPTY_DRAFT, scheduledLocal: defaultScheduleValue(), timezone });
      setErrors([]);
      onOpenChange(false);
      if (saved.notScheduled) toast({ variant: "destructive", title: "Saved as a draft, not scheduled", description: saved.notScheduled });
      else if (!forReview) toast({ description: editing ? (schedule ? "Changes saved and scheduled." : "Changes saved as a draft.") : schedule ? (starting ? "It is in the Calendar now." : "Post scheduled for both channels.") : "Draft saved." });
    } catch (error) {
      toast({ variant: stop.signal.aborted ? "default" : "destructive", description: error instanceof Error ? error.message : "Unable to save this post." });
    } finally {
      uploadStop.current = null;
      setUploadShare(null);
    }
  };
  const toggleAccount = (id: string) => setDraft((current) => ({
    ...current, accountIds: current.accountIds.includes(id) ? current.accountIds.filter((value) => value !== id) : [...current.accountIds, id],
  }));

  return (
    <Dialog open={open} onOpenChange={(next) => { if (next || !createPost.isPending) onOpenChange(next); }}>
      <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto p-0">
        <DialogHeader className="border-b px-6 py-5">
          <DialogTitle className="flex items-center gap-2">{editing ? <Pencil className="h-5 w-5 text-primary" /> : <Sparkles className="h-5 w-5 text-primary" />}{editing ? "Edit social post" : "Create social post"}</DialogTitle>
          <DialogDescription>One idea, tailored independently for every destination.</DialogDescription>
        </DialogHeader>
        {editing && !["draft", "changes_requested"].includes(editing.workflow_status) && (
          <p className="border-b bg-amber-50 px-6 py-2.5 text-xs text-amber-800">
            {approvalRequired
              ? "Saving takes this post back to draft. It needs approval again before it can be scheduled."
              : "Saving replaces the version that was " + (editing.workflow_status === "scheduled" ? "scheduled" : editing.workflow_status.replace("_", " ")) + ". Keep scheduling on below to schedule the new version."}
          </p>
        )}
        {/* minmax(0, …) columns: on a phone the previews and long captions widened
            the single column past the dialog, which then scrolled sideways. */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,.9fr)]">
          <div className="min-w-0 space-y-6 p-4 sm:p-6 lg:border-r">
            <div className="space-y-2"><Label htmlFor="social-title">Internal title</Label><Input id="social-title" value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="September brand story" /></div>
            <CategorySelect value={draft.category ?? null} onChange={(category) => setDraft({ ...draft, category })} />
            <div className="space-y-2">
              <Label>Destinations</Label>
              {accounts.length ? <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{accounts.filter((account) => account.status === "active").map((account) => (
                <button type="button" key={account.id} onClick={() => toggleAccount(account.id)} className={cn("flex min-w-0 items-center justify-between gap-2 rounded-xl border p-3 text-left transition", draft.accountIds.includes(account.id) ? "border-primary bg-primary/5 ring-1 ring-primary" : "hover:bg-muted/50")}>
                  <AccountPill account={account} />{draft.accountIds.includes(account.id) && <Check className="h-4 w-4 text-primary" />}
                </button>
              ))}</div> : <div className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">Connect Meta to choose a Page or Instagram account.</div>}
            </div>
            <CaptionWriter
              selected={selected}
              accounts={accounts}
              formats={formats}
              media={previews}
              value={{ title: draft.title, facebookCaption: draft.facebookCaption, instagramCaption: draft.instagramCaption }}
              onChange={(text) => setDraft((current) => ({ ...current, ...text }))}
              canLink={canLinkProjects}
            />
            {selected.some((account) => account.platform === "facebook") && (
              <div className="space-y-3 rounded-xl border p-4">
                <div className="flex items-center justify-between"><Label className="flex items-center gap-2"><Facebook className="h-4 w-4 text-[#1877F2]" />Facebook version</Label><Select value={draft.facebookFormat} onValueChange={(value) => setDraft({ ...draft, facebookFormat: value })}><SelectTrigger className="w-32"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="text">Text</SelectItem><SelectItem value="link">Link</SelectItem><SelectItem value="image">Image</SelectItem><SelectItem value="video">Video</SelectItem></SelectContent></Select></div>
                <Textarea value={draft.facebookCaption} onChange={(event) => setDraft({ ...draft, facebookCaption: event.target.value })} rows={5} placeholder="Write the Facebook caption…" />
                {draft.facebookFormat === "link" && <Input type="url" value={draft.linkUrl} onChange={(event) => setDraft({ ...draft, linkUrl: event.target.value })} placeholder="https://…" />}
              </div>
            )}
            {selected.some((account) => account.platform === "instagram") && (
              <div className="space-y-3 rounded-xl border p-4">
                <div className="flex items-center justify-between"><Label className="flex items-center gap-2"><Instagram className="h-4 w-4 text-[#C13584]" />Instagram version</Label><Select value={draft.instagramFormat} onValueChange={(value) => setDraft({ ...draft, instagramFormat: value })}><SelectTrigger className="w-32"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="image">Feed image</SelectItem><SelectItem value="carousel">Carousel</SelectItem><SelectItem value="reel">Reel</SelectItem></SelectContent></Select></div>
                <Textarea value={draft.instagramCaption} onChange={(event) => setDraft({ ...draft, instagramCaption: event.target.value })} rows={5} placeholder="Write the Instagram caption and hashtags…" />
                {draft.instagramFormat === "reel" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="reel-audio-name" className="text-xs">Audio name <span className="font-normal text-muted-foreground">(optional)</span></Label>
                    <Input id="reel-audio-name" value={draft.audioName} maxLength={100} onChange={(event) => setDraft({ ...draft, audioName: event.target.value })} placeholder="LV Branding · Brand story" />
                    <p className="text-[11px] text-muted-foreground">Shown on the Reel instead of "Original audio". Instagram lets it be set only once.</p>
                  </div>
                )}
              </div>
            )}
            <div className="space-y-2">
              <Label>Media</Label>
              <ComposerMediaPicker
                files={draft.files}
                previews={previews}
                onChange={(files) => setDraft((current) => {
                  const fitting = formatsForMedia(files, { facebook: current.facebookFormat, instagram: current.instagramFormat });
                  return { ...current, files, facebookFormat: fitting.facebook, instagramFormat: fitting.instagram };
                })}
                instagram={hasInstagram}
                instagramFeed={hasInstagram && ["image", "carousel"].includes(draft.instagramFormat)}
              />
            </div>
            {(coverFacebook || coverInstagram) && (
              <CoverPicker
                videoUrl={mediaPreviews[videoIndex]?.url ?? null}
                cover={draft.cover}
                onChange={(cover) => setDraft((current) => ({ ...current, cover }))}
                facebook={coverFacebook}
                instagram={coverInstagram}
              />
            )}
            <div className="space-y-2"><Label>Internal notes</Label><Textarea value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} rows={2} placeholder="Context for reviewers (never published)" /></div>
          </div>
          <div className="min-w-0 space-y-5 bg-muted/30 p-4 sm:p-6">
            <div><p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">Live preview</p><p className="mt-1 text-sm text-muted-foreground">How each destination will show it. Meta may compress or crop media slightly.</p></div>
            {selected.length ? selected.map((account) => (
              <div key={account.id} className="space-y-1.5">
                <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground"><PlatformIcon platform={account.platform} className="h-3.5 w-3.5" />{account.display_name}</p>
                <SocialPostPreview
                  account={account}
                  format={account.platform === "facebook" ? draft.facebookFormat : draft.instagramFormat}
                  caption={account.platform === "facebook" ? draft.facebookCaption : draft.instagramCaption}
                  linkUrl={draft.linkUrl}
                  media={previews}
                  when={previewWhen}
                />
              </div>
            )) : <div className="grid min-h-48 place-items-center rounded-xl border border-dashed bg-background p-6 text-center"><div><LayoutGrid className="mx-auto h-8 w-8 text-muted-foreground/50" /><p className="mt-3 text-sm text-muted-foreground">Select a destination to see its preview.</p></div></div>}
            {reviewed ? (
              <div className="rounded-xl border bg-background p-4">
                <div className="flex items-center justify-between gap-3"><div><Label htmlFor="social-submit" className="text-sm font-medium">Send it for approval</Label><p className="mt-1 text-xs text-muted-foreground">{starting?.when ? `Planned for ${starting.when}. ` : ""}Once an owner or an admin approves it, it goes to the Calendar{starting?.when ? " at that time" : ""}.</p></div><Switch id="social-submit" checked={submitting} onCheckedChange={setSubmitting} /></div>
              </div>
            ) : <div className="rounded-xl border bg-background p-4">
              <div className="flex items-center justify-between"><div><p className="text-sm font-medium">Schedule this post</p><p className="text-xs text-muted-foreground">Times shown in {timezone}</p></div><Switch checked={schedule} disabled={approvalRequired || !canSchedule} onCheckedChange={(on) => {
                setSchedule(on);
                // The time is set when the composer first loads and kept with
                // the draft, so it can be in the past by the time it is used.
                if (on) setDraft((current) => minutesUntil(current.scheduledLocal, current.timezone) < 5 ? { ...current, scheduledLocal: defaultScheduleValue() } : current);
              }} /></div>
              {(approvalRequired || !canSchedule) && <p className="mt-2 text-xs text-amber-700">{approvalRequired ? "Approval is required. Save and submit the draft before scheduling." : "A manager or administrator must schedule the draft."}</p>}
              {schedule && (
                <div className="mt-3 space-y-2">
                  <Input type="datetime-local" value={draft.scheduledLocal} onChange={(event) => setDraft({ ...draft, scheduledLocal: event.target.value })} />
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs text-muted-foreground">At least {MIN_SCHEDULE_LEAD_MINUTES} minutes from now.</p>
                    <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => setDraft((current) => ({ ...current, scheduledLocal: defaultScheduleValue(5, 1) }))}>
                      <Clock3 className="mr-1.5 h-3.5 w-3.5" />In 5 minutes
                    </Button>
                  </div>
                </div>
              )}
            </div>}
            {errors.length > 0 && <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{errors.map((error) => <p key={error} className="flex gap-2"><AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />{error}</p>)}</div>}
          </div>
        </div>
        <DialogFooter className="border-t px-6 py-4 sm:items-center">{uploading && <div role="status" className="mb-3 min-w-0 flex-1 space-y-1 sm:mb-0 sm:mr-4"><p className="text-xs tabular-nums text-muted-foreground">Uploading media, {Math.floor(uploadShare * 100)}%. Keep this tab open.</p><Progress value={uploadShare * 100} className="h-1.5" /></div>}{uploading ? <Button variant="outline" onClick={() => uploadStop.current?.abort()}>Stop upload</Button> : <Button variant="outline" disabled={createPost.isPending} onClick={() => onOpenChange(false)}>Cancel</Button>}<Button onClick={submit} disabled={createPost.isPending || loadingMedia || !accounts.length}>{(createPost.isPending || loadingMedia) && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{loadingMedia ? "Loading media…" : editing ? (schedule ? "Save and schedule" : "Save changes") : forReview ? "Send for approval" : schedule ? (starting ? "Send to the Calendar" : "Schedule post") : "Save draft"}</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ScheduleDialog({ post, open, onOpenChange, onSchedule, pending }: { post: SocialPost | null; open: boolean; onOpenChange: (open: boolean) => void; onSchedule: (value: string) => void; pending: boolean }) {
  const [value, setValue] = useState(defaultScheduleValue());
  useEffect(() => { if (open) setValue(defaultScheduleValue()); }, [open]);
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent><DialogHeader><DialogTitle>Schedule “{post?.title}”</DialogTitle><DialogDescription>Every channel gets an independent job at this time. Times are shown in {post?.scheduled_timezone || TIMEZONE}.</DialogDescription></DialogHeader><div className="py-3"><Label htmlFor="approved-schedule">Publish date and time</Label><Input id="approved-schedule" type="datetime-local" className="mt-2" value={value} onChange={(event) => setValue(event.target.value)} /></div><DialogFooter><Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button><Button onClick={() => onSchedule(value)} disabled={pending}>{pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Schedule channels</Button></DialogFooter></DialogContent></Dialog>;
}

// A post can be canceled until it is fully published. The page had no way to
// do it, so a scheduled post could not be stopped from here.
const CANCELABLE = ["draft", "in_review", "changes_requested", "approved", "scheduled", "failed", "connection_required", "partially_published"];

function CancelPostButton({ post, onCancel }: { post: SocialPost; onCancel: () => void }) {
  const scheduled = post.workflow_status === "scheduled";
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive"><X className="mr-1.5 h-3.5 w-3.5" />Cancel post</Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Cancel "{post.title}"?</AlertDialogTitle>
          <AlertDialogDescription>
            {scheduled ? "It will not be published. " : ""}Channels already published stay online. A canceled post cannot be scheduled again; duplicate it to start over.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep it</AlertDialogCancel>
          <AlertDialogAction onClick={onCancel} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">Cancel post</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function PostCard({ post, canApprove, canSchedule, onAction, onDuplicate, onSchedule, onRetry, onEdit }: {
  post: SocialPost; canApprove: boolean; canSchedule: boolean; onAction: (action: string) => void; onDuplicate: () => void; onSchedule: () => void; onRetry: (jobId: string) => void; onEdit: () => void;
}) {
  const editable = canEditPost(post.workflow_status, post.social_post_variants.some((variant) => variant.provider_post_id), canApprove);
  const next = post.social_post_variants.map((variant) => variant.scheduled_for_utc).filter(Boolean).sort()[0];
  const failedJob = post.social_post_variants.flatMap((variant) => variant.social_publish_jobs || []).find((job) => job.status === "failed");
  return (
    <Card className="group min-w-0 shadow-none transition hover:border-foreground/20 hover:shadow-sm">
      <CardHeader className="p-3 pb-2">
        <div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><StatusBadge status={post.workflow_status} /><CategoryBadge value={post.category} /><span className="text-[11px] text-muted-foreground">Updated {format(new Date(post.updated_at), "MMM d")}</span></div><CardTitle className="mt-2 line-clamp-2 break-words text-sm">{post.title}</CardTitle></div><Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={onDuplicate} aria-label={`Duplicate ${post.title}`} title="Duplicate"><Copy className="h-4 w-4" /></Button></div>
      </CardHeader>
      <CardContent className="space-y-2.5 p-3 pt-0">
        <div className="grid gap-2">{post.social_post_variants.map((variant) => <VariantPreview key={variant.id} variant={variant} compact />)}</div>
        {next && <p className="flex items-center gap-2 text-xs text-muted-foreground"><Clock3 className="h-3.5 w-3.5" />{formatSocialDate(next, post.scheduled_timezone)} · {post.scheduled_timezone}</p>}
        {failedJob?.last_error_message_safe && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-700"><p className="font-medium">{failedJob.last_error_category === "authentication" ? "Reconnect Meta to continue" : "Publishing failed"}</p><p className="mt-1">{failedJob.last_error_message_safe}</p></div>}
        <div className="flex flex-wrap gap-1.5 border-t pt-2 [&_button]:h-8 [&_button]:px-2 [&_button]:text-xs [&_a]:h-8 [&_a]:px-2 [&_a]:text-xs">
          {editable && <Button size="sm" variant="outline" onClick={onEdit}><Pencil className="mr-1.5 h-3.5 w-3.5" />Edit</Button>}
          {["draft", "changes_requested"].includes(post.workflow_status) && <Button size="sm" variant="outline" onClick={() => onAction("submit")}><Send className="mr-1.5 h-3.5 w-3.5" />Submit for review</Button>}
          {post.workflow_status === "in_review" && canApprove && <><Button size="sm" onClick={() => onAction("approve")}><Check className="mr-1.5 h-3.5 w-3.5" />Approve</Button><Button size="sm" variant="outline" onClick={() => onAction("request_changes")}>Request changes</Button></>}
          {["approved", "draft", "changes_requested"].includes(post.workflow_status) && canSchedule && <Button size="sm" variant="outline" onClick={onSchedule}><CalendarDays className="mr-1.5 h-3.5 w-3.5" />Schedule</Button>}
          {failedJob && canApprove && <Button size="sm" variant="outline" onClick={() => onRetry(failedJob.id)}><RotateCcw className="mr-1.5 h-3.5 w-3.5" />Retry failed channel</Button>}
          {/* One link per published channel; a single "Open post" reached only the first. */}
          {post.social_post_variants.filter((variant) => variant.provider_permalink).map((variant) => (
            <Button key={variant.id} size="sm" variant="ghost" asChild>
              <a href={postLink(variant.provider_permalink, variant.platform) ?? "#"} target="_blank" rel="noreferrer">
                <PlatformIcon platform={variant.platform} className="mr-1.5 h-3.5 w-3.5" />Open on {variant.platform === "facebook" ? "Facebook" : "Instagram"}<ExternalLink className="ml-1.5 h-3.5 w-3.5" />
              </a>
            </Button>
          ))}
          {CANCELABLE.includes(post.workflow_status) && canApprove && <CancelPostButton post={post} onCancel={() => onAction("cancel")} />}
        </div>
      </CardContent>
    </Card>
  );
}

const byAccountName = (a: SocialAccount, b: SocialAccount) =>
  a.display_name.localeCompare(b.display_name, undefined, { sensitivity: "base" }) || a.platform.localeCompare(b.platform);

function AccountRow({ account, canManage, onAccountSelection }: { account: SocialAccount; canManage: boolean; onAccountSelection: (accountId: string, selected: boolean) => void }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl border p-3">
      <AccountPill account={account} />
      <div className="flex items-center gap-2">
        {/* "active" only says Meta's link works, which is true of nearly every row. */}
        {account.status !== "active" && <Badge variant="outline" className="border-amber-200 text-amber-700">{account.status.replace("_", " ")}</Badge>}
        {canManage && <Switch aria-label={`Use ${account.display_name}`} checked={account.is_selected} disabled={account.status !== "active"} onCheckedChange={(selected) => onAccountSelection(account.id, selected)} />}
      </div>
    </div>
  );
}

/**
 * The accounts switched on for publishing first; the rest folded away below.
 * A connection can bring in every Page someone manages, most of which a team
 * never posts to, and they buried the few it does.
 */
function AccountList({ accounts, canManage, onAccountSelection }: { accounts: SocialAccount[]; canManage: boolean; onAccountSelection: (accountId: string, selected: boolean) => void }) {
  const [showOthers, setShowOthers] = useState(false);
  const on = accounts.filter((account) => account.is_selected).sort(byAccountName);
  const others = accounts.filter((account) => !account.is_selected).sort(byAccountName);
  // With nothing switched on yet, the list is where to choose, so it starts open.
  const othersOpen = showOthers || on.length === 0;
  return (
    <div className="space-y-4">
      {on.length > 0 && (
        <div className="space-y-2">
          <p className="text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Switched on · {on.length}</p>
          {on.map((account) => <AccountRow key={account.id} account={account} canManage={canManage} onAccountSelection={onAccountSelection} />)}
        </div>
      )}
      {others.length > 0 && (
        <div className="space-y-2">
          {on.length > 0 && (
            <button
              type="button"
              onClick={() => setShowOthers((open) => !open)}
              aria-expanded={othersOpen}
              className="flex w-full items-center justify-between gap-2 rounded-lg px-1 py-1.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span>{othersOpen ? "Hide" : "Show"} {others.length} switched-off account{others.length === 1 ? "" : "s"}</span>
              <ChevronDown className={cn("h-4 w-4 transition-transform", othersOpen && "rotate-180")} />
            </button>
          )}
          {othersOpen && others.map((account) => <AccountRow key={account.id} account={account} canManage={canManage} onAccountSelection={onAccountSelection} />)}
        </div>
      )}
    </div>
  );
}

function ConnectionsPanel({ accounts, connection, canManage, approvalRequired, onApprovalChange, onAccountSelection, onConnect, onSync, onDisconnect, busy }: { accounts: SocialAccount[]; connection: any; canManage: boolean; approvalRequired: boolean; onApprovalChange: (value: boolean) => void; onAccountSelection: (accountId: string, selected: boolean) => void; onConnect: () => void; onSync: () => void; onDisconnect: () => void; busy: boolean }) {
  return <div className="grid gap-6 lg:grid-cols-[1.2fr_.8fr]"><Card className="shadow-none"><CardHeader><div className="flex items-start justify-between gap-4"><div><CardTitle className="text-base">Meta connection</CardTitle><p className="mt-1 text-sm text-muted-foreground">Official Facebook and Instagram publishing access</p></div>{connection ? <Badge variant="outline" className={cn("gap-1.5", connection.status === "active" ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-red-200 bg-red-50 text-red-700")}><CircleDot className="h-3 w-3" />{connection.status === "active" ? "Healthy" : "Action required"}</Badge> : <Badge variant="outline">Not connected</Badge>}</div></CardHeader><CardContent className="space-y-5">{connection ? <><div className="grid gap-3 rounded-xl border bg-muted/20 p-4 sm:grid-cols-3"><div><p className="text-[10px] uppercase tracking-wider text-muted-foreground">Last verified</p><p className="mt-1 text-sm font-medium">{connection.last_verified_at ? format(new Date(connection.last_verified_at), "MMM d, h:mm a") : "Pending"}</p></div><div><p className="text-[10px] uppercase tracking-wider text-muted-foreground">Token health</p><p className="mt-1 text-sm font-medium">{connection.token_expires_at ? `Expires ${format(new Date(connection.token_expires_at), "MMM d, yyyy")}` : "Long-lived"}</p></div><div><p className="text-[10px] uppercase tracking-wider text-muted-foreground">Destinations</p><p className="mt-1 text-sm font-medium">{accounts.filter((account) => account.is_selected).length} selected</p></div></div><AccountList accounts={accounts} canManage={canManage} onAccountSelection={onAccountSelection} />{canManage && <div className="flex flex-wrap gap-2"><Button onClick={onSync} disabled={busy}><RefreshCw className={cn("mr-2 h-4 w-4", busy && "animate-spin")} />Sync accounts</Button><Button variant="outline" onClick={onConnect} disabled={busy}>Reconnect</Button><Button variant="ghost" className="text-destructive" onClick={onDisconnect} disabled={busy}><Trash2 className="mr-2 h-4 w-4" />Disconnect</Button></div>}</> : <div className="rounded-xl border border-dashed p-8 text-center"><div className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-blue-50"><Link2 className="h-5 w-5 text-blue-600" /></div><h3 className="mt-4 font-semibold">Connect your Meta business assets</h3><p className="mx-auto mt-2 max-w-md text-sm text-muted-foreground">Discover managed Facebook Pages and linked professional Instagram accounts. Tokens remain encrypted and server-side.</p>{canManage && <Button className="mt-5" onClick={onConnect} disabled={busy}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Connect Meta</Button>}</div>}</CardContent></Card><div className="space-y-6"><Card className="shadow-none"><CardHeader><CardTitle className="text-base">Workflow</CardTitle></CardHeader><CardContent><div className="flex items-center justify-between gap-4"><div><p className="text-sm font-medium">Require approval</p><p className="mt-1 text-xs text-muted-foreground">Drafts must be approved before scheduling.</p></div><Switch checked={approvalRequired} disabled={!canManage} onCheckedChange={onApprovalChange} /></div><div className="mt-4 rounded-lg bg-muted p-3 text-xs text-muted-foreground"><Clock3 className="mb-2 h-4 w-4 text-foreground" />Workspace timezone: America/Chicago. All publishing timestamps are stored in UTC.</div></CardContent></Card><Card className="shadow-none"><CardHeader><CardTitle className="text-base">Permissions requested</CardTitle></CardHeader><CardContent className="space-y-4">{META_PERMISSIONS.map((permission) => <div key={permission.scope} className="flex gap-3"><div className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-emerald-50"><Check className="h-3.5 w-3.5 text-emerald-600" /></div><div><p className="font-mono text-xs font-medium">{permission.scope}</p><p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{permission.reason}</p></div></div>)}<div className="rounded-lg bg-muted p-3 text-xs leading-relaxed text-muted-foreground"><ShieldCheck className="mb-2 h-4 w-4 text-foreground" />Access tokens never enter the browser, URLs, analytics, or client-visible database records.</div></CardContent></Card></div></div>;
}

/** The statuses the Calendar does not show, so its filter does not offer them. */
const PREPARING = ["draft", "in_review", "approved"];

export default function SocialPublisher() {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const { isAdmin, isManagerOrAbove } = usePermissions();
  const data = useSocialPublisherData();
  const actions = useSocialAction();
  const [composerOpen, setComposerOpen] = useState(false);
  const [editPost, setEditPost] = useState<SocialPost | null>(null);
  const [planned, setPlanned] = useState<PlannedStart | null>(null);
  const linkPiece = useLinkPiece();
  const sendToCalendar = useSendToCalendar();
  const [schedulePost, setSchedulePost] = useState<SocialPost | null>(null);
  const [statusFilter, setStatusFilter] = useState("all");
  const [channelFilter, setChannelFilter] = useState("all");
  const [tab, setTab] = useState("content");
  // One choice for Content, Calendar and Creative Board.
  const [brandKey, setBrandKey] = useState("all");
  const [contentPage, setContentPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const value = data.data;
  const posts = useMemo(() => value?.posts || [], [value?.posts]);
  // The brands with posts, and any switched on for publishing, so a new client
  // shows before its first post.
  const brands = useMemo(() => {
    const used = new Set(posts.flatMap((post) => post.social_post_variants.map((variant) => variant.social_account_id)));
    return socialBrands((value?.accounts || []).filter((account) => used.has(account.id) || account.is_selected));
  }, [posts, value?.accounts]);
  const brand = brands.find((item) => item.key === brandKey);
  const timezone = value?.settings?.timezone || TIMEZONE;
  const inChannel = (post: SocialPost) => channelFilter === "all" || post.social_post_variants.some((variant) => variant.platform === channelFilter);
  const filtered = posts.filter((post) => (statusFilter === "all" || post.workflow_status === statusFilter) && inChannel(post));
  // The Calendar is what goes on air. What is still being prepared is in Content and in the Master Planner.
  const onCalendar = PREPARING.includes(statusFilter) ? posts.filter((post) => onAir(post) && inChannel(post)) : filtered.filter(onAir);
  // The channel and the brand have to match on the same version of a post: with
  // Instagram and a brand chosen, that brand's Facebook-only posts do not show.
  const forBrand = (post: SocialPost, item: SocialBrand) => post.social_post_variants.some((variant) =>
    item.accountIds.includes(variant.social_account_id) && (channelFilter === "all" || variant.platform === channelFilter));
  const content = brand ? filtered.filter((post) => forBrand(post, brand)) : filtered;
  const pageCount = Math.max(1, Math.ceil(content.length / pageSize));
  const currentPage = Math.min(contentPage, pageCount);
  const pageStart = (currentPage - 1) * pageSize;
  const visiblePosts = content.slice(pageStart, pageStart + pageSize);

  useEffect(() => { setContentPage(1); }, [statusFilter, channelFilter, brandKey, value?.settings?.org_id]);
  useEffect(() => { setContentPage((page) => Math.min(page, pageCount)); }, [pageCount]);

  const pagination = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="text-xs text-muted-foreground" role="status">
        {pageStart + 1}–{Math.min(pageStart + pageSize, content.length)} of {content.length} posts
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Select value={String(pageSize)} onValueChange={(size) => { setPageSize(Number(size)); setContentPage(1); }}>
          <SelectTrigger aria-label="Posts per page" className="h-8 w-32 bg-background text-xs"><SelectValue /></SelectTrigger>
          <SelectContent>{[12, 24, 48].map((size) => <SelectItem key={size} value={String(size)}>{size} per page</SelectItem>)}</SelectContent>
        </Select>
        <nav aria-label="Content pagination" className="flex items-center gap-2">
          <Button size="icon" variant="outline" className="h-8 w-8" aria-label="Previous page" disabled={currentPage === 1} onClick={() => setContentPage(currentPage - 1)}><ChevronLeft className="h-4 w-4" /></Button>
          <span className="text-xs tabular-nums">Page {currentPage} of {pageCount}</span>
          <Button size="icon" variant="outline" className="h-8 w-8" aria-label="Next page" disabled={currentPage === pageCount} onClick={() => setContentPage(currentPage + 1)}><ChevronRight className="h-4 w-4" /></Button>
        </nav>
      </div>
    </div>
  );
  const counts = {
    scheduled: posts.filter((post) => post.workflow_status === "scheduled").length,
    review: posts.filter((post) => post.workflow_status === "in_review").length,
    published: posts.filter((post) => post.workflow_status === "published").length,
    attention: posts.filter((post) => ["failed", "partially_published", "connection_required"].includes(post.workflow_status)).length,
  };

  useEffect(() => {
    const meta = searchParams.get("meta");
    if (!meta) return;
    toast({ variant: meta === "connected" ? "default" : "destructive", description: meta === "connected" ? "Meta connected and accounts synchronized." : meta === "expired" ? "The Meta authorization expired. Please try again." : "Meta could not be connected." });
    searchParams.delete("meta"); setSearchParams(searchParams, { replace: true }); data.refetch();
  }, [data, searchParams, setSearchParams, toast]);

  const run = async (promise: Promise<unknown>, success: string) => { try { await promise; toast({ description: success }); } catch (error) { toast({ variant: "destructive", description: error instanceof Error ? error.message : "The action failed." }); } };
  // The posts of a plan go straight to the Calendar only when an owner or an admin makes them.
  const needsApproval = !isAdmin || Boolean(value?.settings?.approval_required);
  /** Ties a new post to its place in the plan, and sends it for approval when it has to be. */
  const placePlanned = async (pieceId: string, postId: string, submit: boolean) => {
    const problem = (title: string, error: unknown) => toast({ variant: "destructive", title, description: error instanceof Error ? error.message : undefined });
    try { await linkPiece.mutateAsync({ pieceId, postId }); } catch (error) { problem("The post was saved, but not linked to its plan", error); }
    if (!submit) return;
    try { await actions.transition.mutateAsync({ postId, action: "submit" }); toast({ description: "Sent for approval. Once approved, it goes to the Calendar." }); }
    catch (error) { problem("The post was saved, but not sent for approval", error); }
  };
  /** Approves a post. One from a plan goes on to the Calendar at the time it was planned for. */
  const approve = async (post: SocialPost) => {
    try {
      const when = await plannedTime(post.id);
      if (when && minutesUntil(when, timezone) >= MIN_SCHEDULE_LEAD_MINUTES) {
        await sendToCalendar.mutateAsync({ post, scheduledLocal: when, timezone });
        return toast({ description: `Approved. It is in the Calendar for ${dayLabel(when.slice(0, 10))}, ${timeLabel(when.slice(11))}.` });
      }
      await actions.transition.mutateAsync({ postId: post.id, action: "approve" });
      toast({ description: "Post approved. Schedule it to put it in the Calendar." });
    } catch (error) { toast({ variant: "destructive", description: error instanceof Error ? error.message : "The action failed." }); }
  };
  const setApprovalRequired = async (approvalRequired: boolean) => {
    if (!value?.settings?.org_id) return;
    await run((supabase as any).from("social_publisher_settings").upsert({ org_id: value.settings.org_id, timezone, approval_required: approvalRequired }).then(({ error }: any) => { if (error) throw error; return data.refetch(); }), approvalRequired ? "Approval is now required." : "Direct scheduling is now allowed.");
  };

  return <AppShell><div className="flex min-h-full flex-col bg-muted/20"><Header title="Social Publisher" subtitle="Plan once. Adapt each message. Publish with control." actions={<Button onClick={() => setComposerOpen(true)}><Plus className="mr-2 h-4 w-4" />Create post</Button>} /><main className="flex-1 space-y-6 p-4 sm:p-6">
    {/* The planner opens on its calendar. These numbers are about what is already on its way. */}
    {tab !== "planner" && <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Metric label="Scheduled" value={counts.scheduled} detail="Queued across all channels" /><Metric label="Awaiting review" value={counts.review} detail="Ready for an approver" /><Metric label="Published" value={counts.published} detail="Completed publishing sets" tone="green" /><Metric label="Needs attention" value={counts.attention} detail="Failures or reconnects" tone={counts.attention ? "red" : "default"} /></div>}
    <Tabs value={tab} onValueChange={setTab} className="space-y-4"><div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center"><TabsList className="h-auto flex-wrap justify-start"><TabsTrigger value="content">Content</TabsTrigger><TabsTrigger value="calendar">Calendar</TabsTrigger><TabsTrigger value="board">Creative Board</TabsTrigger><TabsTrigger value="planner">Master Planner</TabsTrigger><TabsTrigger value="operations">Operations</TabsTrigger><TabsTrigger value="connections">Connections</TabsTrigger></TabsList>{["content", "calendar"].includes(tab) && <div className="flex gap-2"><Select value={channelFilter} onValueChange={setChannelFilter}><SelectTrigger className="w-36 bg-background"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All channels</SelectItem><SelectItem value="facebook">Facebook</SelectItem><SelectItem value="instagram">Instagram</SelectItem></SelectContent></Select><Select value={tab === "calendar" && PREPARING.includes(statusFilter) ? "all" : statusFilter} onValueChange={setStatusFilter}><SelectTrigger className="w-40 bg-background"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All statuses</SelectItem>{tab !== "calendar" && <><SelectItem value="draft">Draft</SelectItem><SelectItem value="in_review">In review</SelectItem><SelectItem value="approved">Approved</SelectItem></>}<SelectItem value="scheduled">Scheduled</SelectItem><SelectItem value="published">Published</SelectItem><SelectItem value="failed">Failed</SelectItem></SelectContent></Select></div>}</div>
      <TabsContent value="content" className="space-y-3"><BrandChips brands={brands} value={brandKey} onChange={setBrandKey} count={(item) => filtered.filter((post) => forBrand(post, item)).length} countLabel="Posts" />{!data.isLoading && content.length > 0 && pagination}<div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">{data.isLoading ? <div className="col-span-full grid min-h-52 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div> : content.length ? visiblePosts.map((post) => <PostCard key={post.id} post={post} canApprove={isManagerOrAbove} canSchedule={isManagerOrAbove && (!value?.settings?.approval_required || post.workflow_status === "approved")} onAction={(action) => action === "approve" ? void approve(post) : void run(actions.transition.mutateAsync({ postId: post.id, action }), action === "submit" ? "Post submitted for review." : action === "cancel" ? "Post canceled." : "Changes requested.")} onDuplicate={() => run(actions.duplicate.mutateAsync(post), "Draft duplicated.")} onSchedule={() => setSchedulePost(post)} onRetry={(jobId) => run(actions.retry.mutateAsync(jobId), "Failed channel processed again.")} onEdit={() => setEditPost(post)} />) : <div className="col-span-full rounded-2xl border border-dashed bg-background p-12 text-center"><Sparkles className="mx-auto h-9 w-9 text-muted-foreground/50" /><h3 className="mt-4 font-semibold">{posts.length ? "No matching posts" : "Your content calendar starts here"}</h3><p className="mt-2 text-sm text-muted-foreground">{posts.length ? "Try another brand, channel or status to find your content." : "Create separate Facebook and Instagram versions under one post."}</p>{posts.length ? <Button variant="outline" className="mt-5" onClick={() => { setChannelFilter("all"); setStatusFilter("all"); setBrandKey("all"); }}>Clear filters</Button> : <Button className="mt-5" onClick={() => setComposerOpen(true)}><Plus className="mr-2 h-4 w-4" />Create first post</Button>}</div>}</div>{!data.isLoading && content.length > pageSize && pagination}</TabsContent>
      <TabsContent value="calendar"><EditorialCalendar posts={onCalendar} brands={brands} brandKey={brandKey} onBrandChange={setBrandKey} timezone={timezone} canManage={isManagerOrAbove} onEdit={setEditPost} /></TabsContent>
      <TabsContent value="board">{data.isLoading ? <div className="grid min-h-52 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div> : <CreativeBoard posts={posts} accounts={value?.accounts || []} brands={brands} brandKey={brandKey} onBrandChange={setBrandKey} timezone={timezone} canManage={isManagerOrAbove} onEdit={setEditPost} />}</TabsContent>
      <TabsContent value="planner">{data.isLoading ? <div className="grid min-h-52 place-items-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div> : <MasterPlanner brands={brands} brandKey={brandKey} onBrandChange={setBrandKey} accounts={value?.accounts || []} posts={posts} timezone={timezone} canManage={isManagerOrAbove} canApprove={isAdmin} needsApproval={needsApproval} canLinkProjects={isAdmin} onOpenPost={setEditPost}
        onCreatePost={(piece, plan, item) => setPlanned({ pieceId: piece.id, when: `${dayLabel(piece.day)}${piece.at ? `, ${timeLabel(piece.at)}` : ""}`, ...draftFromPiece(piece, plan, (value?.accounts || []).filter((account) => account.is_selected && account.status === "active" && item.accountIds.includes(account.id)), timezone) })} />}</TabsContent>
      <TabsContent value="operations"><div className="grid gap-4 lg:grid-cols-[1.2fr_.8fr]"><Card className="shadow-none"><CardHeader><CardTitle className="text-base">Publishing jobs</CardTitle></CardHeader><CardContent className="space-y-2">{posts.flatMap((post) => post.social_post_variants.flatMap((variant) => (variant.social_publish_jobs || []).map((job) => ({ post, variant, job })))).sort((a, b) => b.job.id.localeCompare(a.job.id)).map(({ post, variant, job }) => <div key={job.id} className="flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between"><div className="flex items-center gap-3"><PlatformIcon platform={variant.platform} className="h-5 w-5" /><div><p className="text-sm font-medium">{post.title}</p><p className="text-xs text-muted-foreground">Attempt {job.attempt_count} · <span className="capitalize">{job.status}</span></p></div></div>{job.status === "failed" && isManagerOrAbove && <Button size="sm" variant="outline" onClick={() => run(actions.retry.mutateAsync(job.id), "Channel retried.")}><RotateCcw className="mr-2 h-3.5 w-3.5" />Retry</Button>}</div>)}{!posts.some((post) => post.social_post_variants.some((variant) => variant.social_publish_jobs?.length)) && <p className="py-10 text-center text-sm text-muted-foreground">No publishing jobs yet.</p>}</CardContent></Card><Card className="shadow-none"><CardHeader><CardTitle className="text-base">Recent activity</CardTitle></CardHeader><CardContent className="space-y-4">{(value?.activity || []).map((event: any) => <div key={event.id} className="flex gap-3"><div className="mt-1 h-2 w-2 shrink-0 rounded-full bg-primary" /><div><p className="text-sm font-medium capitalize">{String(event.action).replaceAll("_", " ")}</p><p className="text-xs text-muted-foreground">{format(new Date(event.created_at), "MMM d, h:mm a")}</p></div></div>)}{!value?.activity?.length && <p className="text-sm text-muted-foreground">Activity appears here as your team works.</p>}</CardContent></Card></div></TabsContent>
      <TabsContent value="connections"><ConnectionsPanel accounts={value?.accounts || []} connection={value?.connection} canManage={isAdmin} approvalRequired={value?.settings?.approval_required || false} onApprovalChange={setApprovalRequired} onAccountSelection={(accountId, selected) => run(actions.selectAccount.mutateAsync({ accountId, selected }), selected ? "Destination enabled." : "Destination disabled.")} busy={actions.connect.isPending || actions.sync.isPending || actions.disconnect.isPending} onConnect={() => run(actions.connect.mutateAsync(), "Opening Meta authorization…")} onSync={() => run(actions.sync.mutateAsync(), "Meta accounts synchronized.")} onDisconnect={() => run(actions.disconnect.mutateAsync(), "Meta disconnected.")} /></TabsContent>
    </Tabs>
  </main></div><ComposerDialog open={composerOpen || !!editPost || !!planned} onOpenChange={(open) => { setComposerOpen(open && !editPost && !planned); if (!open) { setEditPost(null); setPlanned(null); } }} editing={editPost} starting={planned}
    reviewed={Boolean(planned) && needsApproval} onCreated={(postId, submit) => { if (planned) void placePlanned(planned.pieceId, postId, submit); }} accounts={(value?.accounts || []).filter((account) => account.is_selected)} timezone={timezone} approvalRequired={value?.settings?.approval_required || false} canSchedule={isManagerOrAbove} canLinkProjects={isAdmin} /><ScheduleDialog post={schedulePost} open={Boolean(schedulePost)} onOpenChange={(open) => !open && setSchedulePost(null)} pending={actions.schedule.isPending} onSchedule={(scheduledLocal) => schedulePost && run(actions.schedule.mutateAsync({ postId: schedulePost.id, scheduledLocal, timezone: schedulePost.scheduled_timezone }), "Post scheduled.").then(() => setSchedulePost(null))} /></AppShell>;
}

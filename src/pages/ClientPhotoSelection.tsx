import { useState, useEffect } from "react";
import { useParams } from "react-router-dom";
import { CheckCircle2, Loader2, Receipt, ExternalLink, Download, Archive, RotateCcw, Link2Off, Camera, WifiOff, Expand, CircleCheck, MessageCircle, Target } from "lucide-react";
import JSZip from "jszip";
import LVLogo from "@/components/LVLogo";
import ClientPhotoCard from "@/components/photo-sessions/ClientPhotoCard";
import ClientLightbox from "@/components/photo-sessions/ClientLightbox";
import PhotoCommentPanel from "@/components/photo-sessions/PhotoCommentPanel";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import {
  useSessionByShareToken,
  useClientSessionPhotos,
  useClientSessionComments,
  useSetClientPhotoSelection,
  useFinalizeSession,
  useAdvanceRound,
  type ClientPhoto,
} from "@/hooks/usePhotoSessions";
import { toast } from "@/hooks/use-toast";
import { withRetries } from "@/lib/photo-sessions/retry";
import { photoCharges } from "../../supabase/functions/_shared/photo-pricing.ts";

/** Image links last an hour; they are renewed before that, so a long visit keeps its pictures. */
const LINK_REFRESH_MS = 45 * 60 * 1000;
/** How many photos after the opened one have their large version loaded ahead. */
const LARGE_AHEAD = 3;
/** Roughly how much of a delivery one ZIP holds before the next part starts. */
const ZIP_PART_BYTES = 300 * 1024 * 1024;

// Deliverable signed URLs — fetched via Edge Function for anon clients
async function fetchDeliverableUrls(
  shareToken: string
): Promise<{ id: string; file_name: string; quality: string; signed_url: string }[]> {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
  const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

  const res = await fetch(`${supabaseUrl}/functions/v1/get-deliverable-urls`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` },
    body: JSON.stringify({ share_token: shareToken }),
  });
  if (!res.ok) return [];
  const json = await res.json() as { files: { id: string; file_name: string; quality: string; signed_url: string }[] };
  return json.files ?? [];
}

// Signed URLs fetched via Edge Function for anon clients. "large" is for the
// photo opened on its own; the gallery uses the small grid preview.
async function fetchSignedUrls(
  shareToken: string,
  photoIds: string[],
  size: "grid" | "large" = "grid"
): Promise<Record<string, string>> {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string;
  const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string;

  const res = await fetch(`${supabaseUrl}/functions/v1/get-photo-urls`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: supabaseKey,
      Authorization: `Bearer ${supabaseKey}`,
    },
    body: JSON.stringify({ share_token: shareToken, photo_ids: photoIds, size }),
  });

  if (!res.ok) throw new Error(`Photo links failed (${res.status})`);
  const json = (await res.json()) as {
    urls: { photo_id: string; signed_url: string | null }[];
  };
  if (!json.urls?.length) throw new Error("No photo links came back");
  return Object.fromEntries(
    json.urls.map((u) => [u.photo_id, u.signed_url ?? ""])
  );
}

export default function ClientPhotoSelection() {
  const { shareToken } = useParams<{ shareToken: string }>();

  const {
    data: session,
    isLoading: sessionLoading,
    isError: sessionFailed,
    isFetching: sessionRetrying,
    refetch: retrySession,
  } = useSessionByShareToken(shareToken);
  const {
    data: photos = [],
    isLoading: photosLoading,
    isError: photosFailed,
    isFetching: photosRetrying,
    refetch: retryPhotos,
  } = useClientSessionPhotos(session ? shareToken : undefined);
  const { data: allComments = [] } = useClientSessionComments(session ? shareToken : undefined);
  const setSelection = useSetClientPhotoSelection(shareToken);
  const finalizeSession = useFinalizeSession();
  const advanceRound = useAdvanceRound();

  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [urlsLoading, setUrlsLoading] = useState(false);
  // Large versions for the opened photo, fetched as they are needed.
  const [largeLinks, setLargeLinks] = useState<Record<string, { url: string; at: number }>>({});

  const [lightboxPhoto, setLightboxPhoto] = useState<ClientPhoto | null>(null);
  const [commentPhoto, setCommentPhoto] = useState<ClientPhoto | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pendingAddition, setPendingAddition] = useState<ClientPhoto | null>(null);
  const [submitDone, setSubmitDone] = useState(false);
  const [invoiceUrl, setInvoiceUrl] = useState<string | null>(null);
  const [roundBanner, setRoundBanner] = useState<{ round: number; selectedCount: number } | null>(null);

  // Deliverables / download
  type DeliverableFile = { id: string; file_name: string; quality: string; signed_url: string };
  const [deliverableFiles, setDeliverableFiles] = useState<DeliverableFile[]>([]);
  const [delivFilesLoading, setDelivFilesLoading] = useState(false);
  const [zipProgress, setZipProgress] = useState(0);
  const [zipping, setZipping] = useState(false);

  const currentRound = session?.current_round ?? 1;
  const maxRounds = session?.max_rounds ?? 1;
  const multiRoundEnabled = session?.multi_round_enabled ?? false;
  const isFinalRound = !multiRoundEnabled || currentRound >= maxRounds;

  // Every round keeps the full gallery available, including earlier rejected photos.
  const galleryPhotos = photos;

  // Fetch signed URLs once photos load, and renew them before they expire.
  // They last an hour; choosing from a large session can take longer, and a
  // tab left open would otherwise come back to a page of broken pictures.
  // A fetch that fails is tried again for about 15 seconds. After that the
  // page offers Try again, and tries by itself when the connection or the
  // tab comes back: one failure used to leave the photos blank until a reload.
  const [linksFetchedAt, setLinksFetchedAt] = useState(0);
  const [linksFailed, setLinksFailed] = useState(false);
  const [linksAttempt, setLinksAttempt] = useState(0);
  const galleryPhotoIds = galleryPhotos.map((p) => p.id).join(",");
  useEffect(() => {
    if (!shareToken || !galleryPhotoIds) return;
    let cancelled = false;
    let renewAgain: number | undefined;
    const load = (quiet: boolean) => {
      if (!quiet) { setUrlsLoading(true); setLinksFailed(false); }
      withRetries(() => fetchSignedUrls(shareToken, galleryPhotoIds.split(",")))
        .then((urls) => {
          if (cancelled) return;
          setSignedUrls(urls);
          setLinksFetchedAt(Date.now());
          setLinksFailed(false);
        })
        .catch(() => {
          if (cancelled) return;
          // A renewal that fails leaves the links on screen, which still
          // have a quarter of an hour, and tries again in two minutes.
          if (quiet) renewAgain = window.setTimeout(() => load(true), 2 * 60 * 1000);
          else setLinksFailed(true);
        })
        .finally(() => { if (!quiet && !cancelled) setUrlsLoading(false); });
    };
    load(false);
    const timer = window.setInterval(() => load(true), LINK_REFRESH_MS);
    return () => { cancelled = true; window.clearInterval(timer); window.clearTimeout(renewAgain); };
  }, [shareToken, galleryPhotoIds, currentRound, linksAttempt]);

  // A laptop that slept through the renewal comes back with expired links,
  // and a phone that lost its connection comes back to photos that failed.
  useEffect(() => {
    if (!shareToken || !galleryPhotoIds) return;
    const onReturn = () => {
      if (document.visibilityState !== "visible") return;
      if (linksFailed) { setLinksAttempt((n) => n + 1); return; }
      if (Date.now() - linksFetchedAt < LINK_REFRESH_MS) return;
      fetchSignedUrls(shareToken, galleryPhotoIds.split(","))
        .then((urls) => { setSignedUrls(urls); setLinksFetchedAt(Date.now()); })
        .catch(() => {});
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("online", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("online", onReturn);
    };
  }, [shareToken, galleryPhotoIds, linksFetchedAt, linksFailed]);

  // The opened photo in its large size, with the next few and the one before
  // fetched and loaded alongside it, so moving through them does not wait.
  const lightboxIndex = lightboxPhoto ? galleryPhotos.findIndex((p) => p.id === lightboxPhoto.id) : -1;
  useEffect(() => {
    if (!shareToken || lightboxIndex < 0) return;
    const nearby = galleryPhotos.slice(Math.max(0, lightboxIndex - 1), lightboxIndex + LARGE_AHEAD + 1);
    const missing = nearby
      .map((p) => p.id)
      .filter((id) => !largeLinks[id] || Date.now() - largeLinks[id].at > LINK_REFRESH_MS);
    if (!missing.length) return;
    let cancelled = false;
    fetchSignedUrls(shareToken, missing, "large")
      .then((urls) => {
        if (cancelled) return;
        const at = Date.now();
        const fetched = Object.entries(urls).filter(([, url]) => url);
        fetched.forEach(([, url]) => { new Image().src = url; });
        setLargeLinks((links) => ({ ...links, ...Object.fromEntries(fetched.map(([id, url]) => [id, { url, at }])) }));
      })
      // Without the large version the opened photo shows its grid preview.
      .catch(() => {});
    return () => { cancelled = true; };
    // Only a move to another photo asks for more; largeLinks changing does not.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shareToken, lightboxIndex, galleryPhotoIds]);
  const largeUrls = Object.fromEntries(Object.entries(largeLinks).map(([id, link]) => [id, link.url]));

  // Keep lightbox photo in sync with latest status from the query cache
  useEffect(() => {
    if (!lightboxPhoto) return;
    const updated = galleryPhotos.find((p) => p.id === lightboxPhoto.id);
    if (updated) setLightboxPhoto(updated);
  }, [galleryPhotos]);

  // If session was already finalized on a prior visit, show done state immediately.
  // If a photographer re-opens the session for another round, finalized_at is
  // cleared server-side — reset back to the active selection view.
  useEffect(() => {
    if (session?.finalized_at) {
      setSubmitDone(true);
      setInvoiceUrl(session.wave_invoice_url ?? null);
    } else {
      setSubmitDone(false);
    }
  }, [session?.finalized_at]);

  // Fetch deliverable signed URLs when published
  useEffect(() => {
    if (!shareToken || !session?.deliverables_ready_at || !session?.allow_zip_download) return;
    setDelivFilesLoading(true);
    fetchDeliverableUrls(shareToken)
      .then(setDeliverableFiles)
      .finally(() => setDelivFilesLoading(false));
  }, [shareToken, session?.deliverables_ready_at, session?.allow_zip_download]);

  const handleDownloadZip = async (quality: "hd" | "lr" | "all") => {
    const files = quality === "all"
      ? deliverableFiles
      : deliverableFiles.filter((f) => f.quality === quality);

    if (files.length === 0) return;
    setZipping(true);
    setZipProgress(0);

    // The ZIP is built in the browser, so everything in it sits in memory at
    // once. A whole delivery in one ZIP could run a phone out of memory; past
    // ZIP_PART_BYTES the ZIP is saved and a new part started. Photos are
    // already compressed, so they are stored rather than squeezed again.
    const folderName = quality === "all" ? "photos" : quality === "hd" ? "photos-hd" : "photos-lr";
    const baseName = `${session?.name ?? "photos"}-${quality}`;
    let zip = new JSZip();
    let partBytes = 0;
    let part = 1;

    const savePart = async (isLast: boolean) => {
      const zipBlob = await zip.generateAsync({ type: "blob", compression: "STORE" });
      const url = URL.createObjectURL(zipBlob);
      const a = document.createElement("a");
      a.href = url;
      a.download = isLast && part === 1 ? `${baseName}.zip` : `${baseName}-part-${part}.zip`;
      a.click();
      // Revoked after the browser has started the save.
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    };

    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const blob = await fetch(f.signed_url).then((r) => r.blob());
        zip.folder(folderName)!.file(f.file_name, blob);
        partBytes += blob.size;
        setZipProgress(Math.round(((i + 1) / files.length) * 100));

        const moreToCome = i < files.length - 1;
        if (moreToCome && partBytes >= ZIP_PART_BYTES) {
          await savePart(false);
          zip = new JSZip();
          partBytes = 0;
          part += 1;
        }
      }
      await savePart(true);
    } catch {
      toast({
        variant: "destructive",
        title: "The download stopped",
        description: "Some files could not be fetched. Check your connection and try again.",
      });
    } finally {
      setZipping(false);
      setZipProgress(0);
    }
  };

  // Build comment count map: photo_id → count
  const commentCountByPhotoId = allComments.reduce<Record<string, number>>(
    (acc, c) => {
      acc[c.photo_id] = (acc[c.photo_id] ?? 0) + 1;
      return acc;
    },
    {}
  );

  // Photos are protected (no right-click / long-press save) until editing is complete
  const protectImages = !session?.deliverables_ready_at;

  const selectedCount = galleryPhotos.filter((p) => p.status !== "not_selected").length;
  // What the picks cost: those past the package, or every one when the session
  // bills each photo. Show the estimate in every round; billing happens on finalization.
  const charges = photoCharges(session ?? {}, selectedCount);
  const photoLimit = charges.included;
  const extraPrice = Number(session?.extra_photo_price ?? 0);
  const payPerPhoto = charges.everyPhoto && extraPrice > 0;
  const overLimit = charges.billed;
  const extraTotal = charges.total;

  // Read-only while finalized, or while waiting on the client to start the next round
  const readOnly = submitDone || roundBanner !== null;

  const handleToggle = (photo: ClientPhoto) => {
    if (isDisabled(photo)) return;
    if (submitDone) {
      setLightboxPhoto(null);
      setPendingAddition(photo);
      return;
    }
    setSelection.mutate(
      { photoId: photo.id, selected: photo.status !== "selected" },
      {
        onError: (error) => toast({
          variant: "destructive",
          title: "That change was not saved",
          description: error instanceof Error ? error.message : "Check your connection and try again.",
        }),
      },
    );
  };

  // Soft limit: only disable photos after the client has confirmed (read-only).
  // Selecting beyond the limit is always allowed — extras are invoiced.
  const isDisabled = (photo: ClientPhoto) => roundBanner !== null || setSelection.isPending
    || (submitDone ? photo.status !== "not_selected" : !["selected", "not_selected"].includes(photo.status));
  const additionPrice = Math.max(0, photoCharges(session ?? {}, selectedCount + 1).total - extraTotal);
  const confirmAddition = async () => {
    if (!pendingAddition) return;
    try {
      await setSelection.mutateAsync({ photoId: pendingAddition.id, selected: true });
      setPendingAddition(null);
      toast({ description: "Additional photo confirmed. Our team will review any additional balance." });
    } catch (error) {
      toast({ variant: "destructive", title: "That photo was not added", description: error instanceof Error ? error.message : "Please try again." });
    }
  };

  const handleConfirmSubmit = async () => {
    if (!shareToken) return;
    try {
      if (isFinalRound) {
        const result = await finalizeSession.mutateAsync(shareToken);
        setInvoiceUrl(result.wave_invoice_url);
        setSubmitDone(true);
      } else {
        const result = await advanceRound.mutateAsync(shareToken);
        setRoundBanner({ round: result.current_round, selectedCount: result.selected_count });
      }
      setConfirmOpen(false);
    } catch (error) {
      // Keep the dialog open so they can try again.
      toast({
        variant: "destructive",
        title: "Your selection was not confirmed",
        description: error instanceof Error ? error.message : "Check your connection and try again.",
      });
    }
  };

  // From the round-confirmed banner: client chooses to keep narrowing
  const handleNarrowDown = () => {
    setRoundBanner(null);
  };

  // From the round-confirmed banner: client is satisfied, finalize now
  const handleFinalizeNow = async () => {
    if (!shareToken) return;
    try {
      const result = await finalizeSession.mutateAsync(shareToken);
      setInvoiceUrl(result.wave_invoice_url);
      setSubmitDone(true);
      setRoundBanner(null);
    } catch (error) {
      toast({
        variant: "destructive",
        title: "Your selection was not confirmed",
        description: error instanceof Error ? error.message : "Check your connection and try again.",
      });
    }
  };

  // ── Loading state ──────────────────────────────────────────────────────────
  if (sessionLoading) {
    return (
      <div className="min-h-screen bg-background">
        <div className="border-b px-4 py-3 flex items-center gap-3">
          <LVLogo size={32} />
        </div>
        <div className="p-4 sm:p-6 max-w-6xl mx-auto">
          <Skeleton className="h-8 w-48 mb-6" />
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <Skeleton key={i} className="aspect-square w-full rounded-xl" />
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ── Could not load ─────────────────────────────────────────────────────────
  // Only after about 15 seconds of tries. This used to say the link had
  // expired, though the link was fine and the connection was the problem.
  if (!session && sessionFailed) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center text-center p-6">
        <LVLogo size={32} />
        <LoadProblem
          className="mt-8"
          title="We couldn't open your gallery"
          retrying={sessionRetrying}
          onRetry={() => retrySession()}
        />
      </div>
    );
  }

  // ── Not found state ────────────────────────────────────────────────────────
  if (!session) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center text-center p-6">
        <LVLogo size={32} />
        <span className="mx-auto mt-8 mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><Link2Off size={22} aria-hidden /></span>
        <p className="text-lg font-semibold mb-1">Session Not Found</p>
        <p className="text-muted-foreground text-sm">
          This link may have expired or is no longer available. Please contact us if you believe this is an error.
        </p>
      </div>
    );
  }

  // ── Main view ──────────────────────────────────────────────────────────────
  return (
    <>
      <div className="min-h-screen bg-background pb-24">
        {/* Sticky top bar */}
        <div className="border-b px-4 py-3 flex items-center justify-between bg-background/80 backdrop-blur sticky top-0 z-10">
          <div className="flex items-center gap-3">
            <LVLogo size={32} />
            <div className="hidden sm:block border-l pl-3">
              <p className="font-semibold text-sm">{session.name}</p>
              <p className="text-xs text-muted-foreground">For {session.client_name}</p>
            </div>
          </div>

          {/* Selection counter */}
          <div className="text-right">
            {multiRoundEnabled && (
              <p className="text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-full px-2 py-0.5 inline-block mb-0.5">
                Round {currentRound} of {maxRounds}
              </p>
            )}
            <p className="text-sm font-semibold">
              {selectedCount}
              {photoLimit > 0 ? ` / ${photoLimit}` : ""} selected
            </p>
            {overLimit > 0 && extraPrice > 0 && (
              <p className="text-xs text-amber-600 font-medium">
                {payPerPhoto ? `$${extraTotal.toFixed(2)} total` : `+${overLimit} extra · $${extraTotal.toFixed(2)}`}
              </p>
            )}
            {photoLimit > 0 && selectedCount < photoLimit && (
              <p className="text-xs text-muted-foreground">
                {photoLimit - selectedCount} remaining
              </p>
            )}
          </div>
        </div>

        <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-4">
          {/* Session title on mobile */}
          <div className="sm:hidden">
            <p className="font-semibold">{session.name}</p>
            <p className="text-sm text-muted-foreground">For {session.client_name}</p>
          </div>

          {/* ── Persistent "new round" indicator — visible on fresh loads/reloads, not just right after confirming ── */}
          {multiRoundEnabled && currentRound > 1 && !submitDone && !roundBanner && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex items-start gap-3">
              <RotateCcw size={20} className="text-blue-600 shrink-0 mt-0.5" />
              <div className="space-y-1 flex-1">
                <p className="font-semibold text-blue-800 text-sm">Round {currentRound} of {maxRounds} — review your selection</p>
                <p className="text-blue-700 text-xs">
                  All photos are available below. Keep your previous picks, remove any you no longer want, or add more, then confirm
                  {isFinalRound ? " your final selection" : " this round"} when you're ready.
                </p>
              </div>
            </div>
          )}

          {/* ── Round confirmed banner — offer to narrow further or finalize ── */}
          {roundBanner && !submitDone && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-3">
              <div className="flex items-start gap-3">
                <CheckCircle2 size={20} className="text-blue-600 shrink-0 mt-0.5" />
                <div className="space-y-1 flex-1">
                  <p className="font-semibold text-blue-800 text-sm">Round {roundBanner.round - 1} confirmed!</p>
                  <p className="text-blue-700 text-xs">
                    You have selected {roundBanner.selectedCount} photo{roundBanner.selectedCount !== 1 ? "s" : ""}.
                    Keep browsing all photos, or finalize this selection.
                  </p>
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" className="flex-1" onClick={handleNarrowDown}>
                  Continue selecting
                </Button>
                <Button
                  size="sm"
                  className="flex-1 gap-1.5"
                  disabled={finalizeSession.isPending}
                  onClick={handleFinalizeNow}
                >
                  {finalizeSession.isPending
                    ? <><Loader2 size={14} className="animate-spin" /> Finalizing…</>
                    : <>I'm done, finalize selection</>
                  }
                </Button>
              </div>
            </div>
          )}

          {/* ── Finalized banner ── */}
          {submitDone && (
            <div className="bg-green-50 border border-green-200 rounded-xl p-4 flex items-start gap-3">
              <CheckCircle2 size={20} className="text-green-600 shrink-0 mt-0.5" />
              <div className="space-y-1 flex-1">
                <p className="font-semibold text-green-800 text-sm">Selection received — thank you!</p>
                <p className="text-green-700 text-xs">
                  Your confirmed photos are saved. You can still browse the full gallery and add more photos below. Confirmed photos cannot be removed.
                </p>
                {overLimit > 0 && extraPrice > 0 && (
                  <p className="text-amber-700 text-xs font-medium">
                    Your selection includes {overLimit} additional photo{overLimit !== 1 ? "s" : ""} beyond your package (+${extraTotal.toFixed(2)} total). Photos added after submission are recorded separately for our team to invoice; any existing invoice stays unchanged.
                  </p>
                )}
                {invoiceUrl && (
                  <a
                    href={invoiceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-blue-600 hover:underline mt-1"
                  >
                    <Receipt size={12} />
                    View invoice
                    <ExternalLink size={11} />
                  </a>
                )}
              </div>
            </div>
          )}

          {/* ── Deliverables download section ── */}
          {session.deliverables_ready_at && session.allow_zip_download && (
            <div className="border border-border rounded-xl overflow-hidden">
              <div className="flex items-center gap-2 px-4 py-3 bg-muted/40 border-b border-border">
                <Archive size={15} className="text-muted-foreground" />
                <span className="text-sm font-semibold">Your Edited Photos Are Ready</span>
              </div>
              <div className="p-4 space-y-3">
                {delivFilesLoading ? (
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 size={14} className="animate-spin" /> Loading download links…
                  </div>
                ) : deliverableFiles.length === 0 ? (
                  <p className="text-sm text-muted-foreground">Files are being prepared. Please check back shortly.</p>
                ) : (
                  <>
                    <p className="text-sm text-muted-foreground">
                      Your edited photos are available for download. Choose your preferred resolution below.
                    </p>

                    {zipping && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-xs text-muted-foreground">
                          <span>Preparing ZIP…</span>
                          <span>{zipProgress}%</span>
                        </div>
                        <Progress value={zipProgress} className="h-1.5" />
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                      {deliverableFiles.some((f) => f.quality === "hd") && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5"
                          disabled={zipping}
                          onClick={() => handleDownloadZip("hd")}
                        >
                          <Download size={13} />
                          Download HD ({deliverableFiles.filter(f => f.quality === "hd").length} files)
                        </Button>
                      )}
                      {deliverableFiles.some((f) => f.quality === "lr") && (
                        <Button
                          size="sm"
                          variant="outline"
                          className="gap-1.5"
                          disabled={zipping}
                          onClick={() => handleDownloadZip("lr")}
                        >
                          <Download size={13} />
                          Download Low-res ({deliverableFiles.filter(f => f.quality === "lr").length} files)
                        </Button>
                      )}
                      {deliverableFiles.some((f) => f.quality === "hd") && deliverableFiles.some((f) => f.quality === "lr") && (
                        <Button
                          size="sm"
                          className="gap-1.5"
                          disabled={zipping}
                          onClick={() => handleDownloadZip("all")}
                        >
                          <Download size={13} />
                          Download All ({deliverableFiles.length} files)
                        </Button>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Files will be bundled into a ZIP. This may take a moment depending on your connection.
                    </p>
                  </>
                )}
              </div>
            </div>
          )}

          {/* ── Additional photos notice (soft limit) ── */}
          {!submitDone && overLimit > 0 && extraPrice > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm space-y-1">
              <p className="font-semibold text-amber-800">
                {payPerPhoto ? "Your selection so far" : "Additional photos selected"}
              </p>
              {payPerPhoto ? (
                <p className="text-amber-700 text-xs">
                  Each photo is <strong>${extraPrice.toFixed(2)}</strong>. Your <strong>{overLimit} photo{overLimit !== 1 ? "s" : ""}</strong> come
                  to <strong>${extraTotal.toFixed(2)}</strong>, which will be invoiced when you confirm.
                </p>
              ) : (
                <p className="text-amber-700 text-xs">
                  You have selected <strong>{overLimit} photo{overLimit !== 1 ? "s" : ""}</strong> beyond your included package.
                  At <strong>${extraPrice.toFixed(2)}</strong> per additional photo, the extra balance is{" "}
                  <strong>${extraTotal.toFixed(2)}</strong>. This amount will be reflected in your invoice upon confirmation.
                </p>
              )}
            </div>
          )}

          {/* ── Instruction banner (always shown, never changes) ── */}
          <div className="bg-muted rounded-xl p-4 text-sm space-y-1">
            <p className="font-medium text-foreground">How to select your photos:</p>
            <ul className="text-muted-foreground space-y-0.5 text-xs list-none">
              <li className="flex items-start gap-1.5"><Expand size={12} className="mt-0.5 shrink-0" aria-hidden /><span><strong className="text-foreground">Tap a photo</strong> to open it full-size</span></li>
              <li className="flex items-start gap-1.5"><CircleCheck size={12} className="mt-0.5 shrink-0" aria-hidden /><span><strong className="text-foreground">Tap "Select"</strong> inside the photo to add it to your selection</span></li>
              <li className="flex items-start gap-1.5"><MessageCircle size={12} className="mt-0.5 shrink-0" aria-hidden /><span><strong className="text-foreground">Tap the chat icon</strong> to leave a comment on any photo</span></li>
              {payPerPhoto && (
                <li className="flex items-start gap-1.5">
                  <Target size={12} className="mt-0.5 shrink-0" aria-hidden />
                  <span>
                  Each photo you select is <strong className="text-foreground">${extraPrice.toFixed(2)}</strong> and will be invoiced when you confirm.
                  </span>
                </li>
              )}
              {photoLimit > 0 && (
                <li className="flex items-start gap-1.5">
                  <Target size={12} className="mt-0.5 shrink-0" aria-hidden />
                  <span>
                  Your package includes{" "}
                  <strong className="text-foreground">{photoLimit} photos</strong>
                  {extraPrice > 0 && `. You can select more — extra photos are $${extraPrice.toFixed(2)} each and will be invoiced.`}
                  </span>
                </li>
              )}
            </ul>
          </div>

          {/* ── Price strip, when every photo is billed ── */}
          {payPerPhoto && (
            <div className="grid grid-cols-3 divide-x divide-border border border-border rounded-xl overflow-hidden text-center text-sm">
              <div className="px-4 py-3 space-y-0.5">
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium">Per photo</p>
                <p className="font-bold text-foreground text-base">${extraPrice.toFixed(2)}</p>
                <p className="text-xs text-muted-foreground">each one you select</p>
              </div>
              <div className="px-4 py-3 space-y-0.5">
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium">Selected</p>
                <p className="font-bold text-foreground text-base">{selectedCount}</p>
                <p className="text-xs text-muted-foreground">photo{selectedCount !== 1 ? "s" : ""}</p>
              </div>
              <div className="px-4 py-3 space-y-0.5">
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium">Total</p>
                <p className={`font-bold text-base ${overLimit > 0 ? "text-amber-600" : "text-muted-foreground"}`}>${extraTotal.toFixed(2)}</p>
                <p className="text-xs text-muted-foreground">invoiced on confirming</p>
              </div>
            </div>
          )}

          {/* ── Package info strip ── */}
          {photoLimit > 0 && (
            <div className="grid grid-cols-3 divide-x divide-border border border-border rounded-xl overflow-hidden text-center text-sm">
              <div className="px-4 py-3 space-y-0.5">
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium">Package</p>
                <p className="font-bold text-foreground text-base">{photoLimit}</p>
                <p className="text-xs text-muted-foreground">photos included</p>
              </div>
              <div className="px-4 py-3 space-y-0.5">
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium">Selected</p>
                <p className={`font-bold text-base ${overLimit > 0 ? "text-amber-600" : "text-foreground"}`}>
                  {selectedCount}
                </p>
                <p className="text-xs text-muted-foreground">
                  {overLimit > 0 ? `${overLimit} extra` : `${Math.max(0, photoLimit - selectedCount)} remaining`}
                </p>
              </div>
              <div className="px-4 py-3 space-y-0.5">
                {extraPrice > 0 ? (
                  <>
                    <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium">Extras</p>
                    <p className={`font-bold text-base ${overLimit > 0 ? "text-amber-600" : "text-muted-foreground"}`}>
                      {overLimit > 0 ? `$${extraTotal.toFixed(2)}` : `$${extraPrice.toFixed(2)}`}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {overLimit > 0 ? `${overLimit} × $${extraPrice.toFixed(2)}` : "per extra photo"}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-xs text-muted-foreground uppercase tracking-wide font-medium">Extras</p>
                    <p className="font-bold text-base text-muted-foreground">∞</p>
                    <p className="text-xs text-muted-foreground">no extra charge</p>
                  </>
                )}
              </div>
            </div>
          )}

          {/* Photo grid */}
          {photosFailed && !photos.length ? (
            <LoadProblem
              className="py-16"
              title="We couldn't load your photos"
              retrying={photosRetrying}
              onRetry={() => retryPhotos()}
            />
          ) : photosLoading || urlsLoading ? (
            <div className="space-y-4">
              <div className="flex flex-col items-center justify-center py-6 gap-2">
                <LVLogo size={40} className="animate-pulse" />
                <p className="text-xs text-muted-foreground">Loading your photos…</p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2 sm:gap-3">
                {[1, 2, 3, 4, 5, 6].map((i) => (
                  <Skeleton key={i} className="aspect-square w-full rounded-xl" />
                ))}
              </div>
            </div>
          ) : galleryPhotos.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-24 text-center">
              <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><Camera size={22} aria-hidden /></span>
              <p className="text-muted-foreground text-sm">No images are available for this session yet. Please check back shortly.</p>
            </div>
          ) : (
            <>
            {linksFailed && (
              <LoadProblem
                className="mb-4 rounded-xl border bg-muted/40 py-6"
                title="Your photos didn't load"
                retrying={urlsLoading}
                onRetry={() => setLinksAttempt((n) => n + 1)}
              />
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-2 sm:gap-3">
              {galleryPhotos.map((photo) => (
                <ClientPhotoCard
                  key={photo.id}
                  photo={photo}
                  onToggle={handleToggle}
                  onViewPhoto={setLightboxPhoto}
                  onComment={(p) => {
                    setLightboxPhoto(null);
                    setCommentPhoto(p);
                  }}
                  disabled={isDisabled(photo)}
                  signedUrl={signedUrls[photo.id] ?? null}
                  commentCount={commentCountByPhotoId[photo.id] ?? 0}
                  protectImages={protectImages}
                />
              ))}
            </div>
            </>
          )}
        </div>

        {/* ── Sticky bottom CTA — Confirm Selection ── */}
        {!readOnly && selectedCount > 0 && !photosLoading && !urlsLoading && (
          <div className="fixed bottom-0 left-0 right-0 z-20 bg-background/95 backdrop-blur border-t px-4 py-3 flex items-center justify-between gap-3">
            <div className="text-sm">
              <span className="font-semibold">{selectedCount} photo{selectedCount !== 1 ? "s" : ""} selected</span>
              {overLimit > 0 && extraPrice > 0 && (
                <span className="text-amber-600 ml-1.5 text-xs font-medium">
                  · +${extraTotal.toFixed(2)} additional
                </span>
              )}
            </div>
            <Button size="sm" onClick={() => setConfirmOpen(true)} className="gap-1.5 shrink-0">
              <CheckCircle2 size={15} />
              {isFinalRound ? "Confirm My Selection" : `Confirm Round ${currentRound}`}
            </Button>
          </div>
        )}
      </div>

      <Sheet open={!!pendingAddition} onOpenChange={(open) => { if (!open && !setSelection.isPending) setPendingAddition(null); }}>
        <SheetContent side="bottom" className="max-w-lg mx-auto rounded-t-2xl">
          <SheetHeader className="mb-4">
            <SheetTitle>Add this photo to your confirmed selection?</SheetTitle>
            <SheetDescription>
              {pendingAddition?.file_name}. Additional charge: ${additionPrice.toFixed(2)}.
              Your existing selections and invoice stay unchanged. Our team will review the additional balance for invoicing.
            </SheetDescription>
          </SheetHeader>
          <Button onClick={confirmAddition} disabled={setSelection.isPending} className="w-full">
            {setSelection.isPending ? "Saving…" : "Confirm additional photo"}
          </Button>
        </SheetContent>
      </Sheet>

      {/* ── Confirmation Sheet ── */}
      <Sheet open={confirmOpen} onOpenChange={setConfirmOpen}>
        <SheetContent side="bottom" className="rounded-t-2xl px-4 pb-8 pt-4 max-h-[80vh] overflow-y-auto">
          <SheetHeader className="text-left mb-4">
            <SheetTitle>
              {isFinalRound ? "Review & Confirm Your Selection" : `Review & Confirm Round ${currentRound}`}
            </SheetTitle>
            <SheetDescription>
              {isFinalRound
                ? "Please review the summary below before submitting. Once confirmed, our team will begin processing your photos."
                : "Please review your picks for this round. After confirming, you can keep reviewing all photos and add or remove picks before finalizing."}
            </SheetDescription>
          </SheetHeader>

          {/* Summary table */}
          <div className="bg-muted rounded-xl p-4 space-y-2 text-sm mb-4">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Total photos selected</span>
              <span className="font-semibold">{selectedCount}</span>
            </div>
            {photoLimit > 0 && (
              <div className="flex justify-between">
                <span className="text-muted-foreground">Included in your package</span>
                <span className="font-semibold">{Math.min(selectedCount, photoLimit)}</span>
              </div>
            )}
            {overLimit > 0 && extraPrice > 0 && (
              <>
                <div className="border-t pt-2 flex justify-between text-amber-700">
                  <span>{payPerPhoto ? "Photos" : "Additional photos"} ({overLimit} × ${extraPrice.toFixed(2)})</span>
                  <span className="font-semibold">${extraTotal.toFixed(2)}</span>
                </div>
                <p className="text-xs text-amber-600 pt-1">
                  An invoice for the {payPerPhoto ? "" : "additional "}photos will be sent to your registered email address when you finalize your selection.
                </p>
              </>
            )}
          </div>

          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={() => setConfirmOpen(false)}>
              Go Back
            </Button>
            <Button
              className="flex-1 gap-1.5"
              disabled={finalizeSession.isPending || advanceRound.isPending}
              onClick={handleConfirmSubmit}
            >
              {finalizeSession.isPending || advanceRound.isPending
                ? <><Loader2 size={14} className="animate-spin" /> Submitting…</>
                : isFinalRound
                  ? <><CheckCircle2 size={15} /> Confirm &amp; Submit</>
                  : <><CheckCircle2 size={15} /> Confirm Round {currentRound}</>
              }
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      {/* Lightbox — full-screen photo viewer */}
      <ClientLightbox
        photo={lightboxPhoto}
        photos={galleryPhotos}
        signedUrls={signedUrls}
        largeUrls={largeUrls}
        commentCountByPhotoId={commentCountByPhotoId}
        onClose={() => setLightboxPhoto(null)}
        onNavigate={setLightboxPhoto}
        onToggle={handleToggle}
        onComment={(p) => {
          setLightboxPhoto(null);
          setCommentPhoto(p);
        }}
        disabled={lightboxPhoto ? isDisabled(lightboxPhoto) : false}
        protectImages={protectImages}
      />

      {/* Comment panel — side sheet */}
      <PhotoCommentPanel
        photo={commentPhoto}
        shareToken={shareToken}
        imageUrl={commentPhoto ? signedUrls[commentPhoto.id] ?? null : null}
        onClose={() => setCommentPhoto(null)}
      />
    </>
  );
}

/** A request that kept failing: what happened, and a way to try again. */
function LoadProblem({
  title,
  retrying,
  onRetry,
  className = "",
}: {
  title: string;
  retrying: boolean;
  onRetry: () => void;
  className?: string;
}) {
  return (
    <div className={`flex flex-col items-center justify-center text-center ${className}`} role="alert">
      <span className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <WifiOff size={22} aria-hidden />
      </span>
      <p className="text-lg font-semibold mb-1">{title}</p>
      <p className="text-muted-foreground text-sm max-w-sm">
        Your link is fine. This is usually a short connection problem; the page tries again when your connection comes back.
      </p>
      <Button variant="outline" size="sm" className="mt-4 gap-1.5" onClick={onRetry} disabled={retrying}>
        {retrying ? <Loader2 size={14} className="animate-spin" /> : <RotateCcw size={14} />}
        {retrying ? "Trying again…" : "Try again"}
      </Button>
    </div>
  );
}

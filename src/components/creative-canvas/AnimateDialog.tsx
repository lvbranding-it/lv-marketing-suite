import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, Clapperboard, Film, Gem, Loader2, Minus, PenLine, Plus, RefreshCw, ShieldCheck, Smartphone, UserRound, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useDirectShots, useVideoModels } from "@/hooks/useCreativeCanvas";
import { formatUsd, lowestPerSecond, videoEstimate, videoHasAudio } from "@/lib/creative-canvas/video";
import { MAX_CHARACTER_SHEETS, MAX_FRAMES, VIDEO_APPROACHES, VIDEO_SHAPES, approachOption, evenShots, keyframeSeconds, mergedShotLength, type AnimateCharacter, type AnimateNote, type ShotMode, type VideoApproach, type VideoShape } from "@/lib/creative-canvas/video-approaches";
import { visionImage } from "@/lib/creative-canvas/vision-image";

export interface AnimateFrame { id: string; assetId: string; title: string; notes: string; imageUrl: string }
export interface ShotDraft { prompt: string; dialogue: string; speaker: string; durationSeconds: number }

export interface AnimatePlan {
  approach: VideoApproach;
  mode: ShotMode;
  model: string;
  /** Each clip's length; for a multi-shot clip, its total. */
  durationSeconds: number;
  resolution: string;
  audio: boolean;
  /** One per clip for a single shot or a storyboard; the clip's shots for multi-shot. */
  shots: ShotDraft[];
  /** Sheets the model holds the characters to, when it can. */
  lockedCharacters: Array<{ assetId: string; name: string }>;
  /** The clip's shape, when it starts from the character sheets with no picture. */
  aspectRatio?: VideoShape;
}

const APPROACH_ICONS: Record<VideoApproach, typeof Smartphone> = { ugc: Smartphone, storyboard: Film, commercial: Gem };
/** The wording the synthetic UGC commands carry (commands/ugc.ts), so a UGC clip says the same thing. */
const SYNTHETIC_DISCLOSURE = "Created with AI. Not a real customer or a record of a real experience.";
const MAX_SHOTS = 5;
const blankShot = (durationSeconds: number): ShotDraft => ({ prompt: "", dialogue: "", speaker: "", durationSeconds });

/** Shots reshaped for a mode, keeping what is written where it still fits. */
function reshape(shots: ShotDraft[], mode: ShotMode, frames: number, durationSeconds: number): ShotDraft[] {
  if (mode === "single" || mode === "keyframes") return [{ ...(shots[0] ?? blankShot(durationSeconds)), durationSeconds }];
  if (mode === "frames") return Array.from({ length: frames }, (_, index) => ({ ...(shots[index] ?? blankShot(durationSeconds)), durationSeconds }));
  const count = Math.min(MAX_SHOTS, Math.max(2, shots.length));
  const lengths = evenShots(count, durationSeconds);
  return Array.from({ length: count }, (_, index) => ({ ...(shots[index] ?? blankShot(0)), durationSeconds: lengths[index] }));
}

/**
 * Animates pictures from the canvas in one of three approaches: UGC product,
 * a storyboard with characters, or a commercial ad.
 *
 * The shot writer looks at the pictures, the character sheets, the brand and
 * the cards connected to them, and drafts each shot as a director would; the
 * drafts are editable, and nothing goes to fal until Generate. Every choice
 * changes the price, so the total is on the button.
 *
 * Nothing is written until someone chooses an approach and asks for it. The
 * dialog used to draft as soon as it opened, for an approach it had guessed,
 * and again at every change: a few cents each for shots nobody had asked for.
 *
 * With no pictures, only character sheets, the clip starts from the
 * characters: a model that can builds the scene around them.
 *
 * Several frames become either one clip each, or one continuous clip that
 * passes through them all in order, the model making the motion between.
 */
export default function AnimateDialog({
  open, onOpenChange, projectId, orgId, canvasId, defaultLanguage, frames, characters, notes, brandReady, onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId?: string;
  orgId?: string;
  canvasId?: string;
  defaultLanguage: "en" | "es";
  /** The pictures to animate, in the order the clips play. */
  frames: AnimateFrame[];
  characters: AnimateCharacter[];
  notes: AnimateNote[];
  brandReady: boolean;
  onSubmit: (plan: AnimatePlan, onProgress: (done: number, total: number) => void) => Promise<void>;
}) {
  const catalog = useVideoModels(projectId, orgId, open);
  const direct = useDirectShots();
  const several = frames.length > 1;
  const fromCharacters = frames.length === 0;
  const [approach, setApproach] = useState<VideoApproach | null>(null);
  const [shape, setShape] = useState<VideoShape>("16:9");
  const [singleMode, setSingleMode] = useState<"single" | "multishot">("single");
  const [severalMode, setSeveralMode] = useState<"keyframes" | "frames">("keyframes");
  const [modelId, setModelId] = useState("kling-4");
  const [durationSeconds, setDurationSeconds] = useState(10);
  const [resolution, setResolution] = useState("1080p");
  const [audio, setAudio] = useState(true);
  const [language, setLanguage] = useState<"en" | "es">(defaultLanguage);
  const [shots, setShots] = useState<ShotDraft[]>([blankShot(10)]);
  const [summary, setSummary] = useState("");
  const [edited, setEdited] = useState(false);
  const [writtenFor, setWrittenFor] = useState<string | null>(null);
  const [writing, setWriting] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [disclosed, setDisclosed] = useState(false);
  const writeToken = useRef(0);
  const pictures = useRef(new Map<string, Promise<string>>());

  const allModels = catalog.data?.models ?? [];
  const keyframeModels = allModels.filter((item) => (item.keyframes ?? 1) >= frames.length);
  // Past eight frames, one clip through them is the only way to use them all.
  const isKeyframes = several && (frames.length > MAX_FRAMES || (severalMode === "keyframes" && keyframeModels.length > 0));
  // Without a picture, only a model that can start from the characters; through several, only one that holds them all.
  const models = allModels.filter((item) => (!fromCharacters || item.fromCharacters) && (!isKeyframes || (item.keyframes ?? 1) >= frames.length));
  const model = models.find((item) => item.id === modelId) ?? models[0];
  const mode: ShotMode = isKeyframes ? "keyframes" : several ? "frames" : singleMode === "multishot" && model?.multiShot ? "multishot" : "single";
  const withSound = model ? videoHasAudio(model, audio) : false;
  const sheets = characters.filter((character) => character.assetId && character.imageUrl).slice(0, MAX_CHARACTER_SHEETS);
  const sheetNames = sheets.map((character) => character.name).join(" and ");
  const locked = model?.characterLock ? sheets.map((character) => ({ assetId: character.assetId!, name: character.name })) : [];
  const lockingModels = (catalog.data?.models ?? []).filter((item) => item.characterLock).map((item) => item.label);
  // What a draft is written for; a draft for anything else offers a rewrite.
  const writeKey = approach ? `${approach}|${mode}` : null;

  /**
   * Chooses an approach and its starting model, length and shape. With none
   * chosen yet, the settings start from the approach the selection most likely
   * wants: several frames, or characters alone, are a storyboard.
   */
  const applyApproach = (id: VideoApproach | null) => {
    const option = approachOption(id ?? (several || fromCharacters ? "storyboard" : "ugc"));
    setApproach(id);
    setModelId(option.model);
    setSingleMode(option.singleMode);
    setDurationSeconds(several ? (isKeyframes ? keyframeSeconds(frames.length) : option.frameSeconds) : option.durationSeconds);
    setShape(option.shape);
    return option;
  };

  // A new selection starts with no approach chosen and nothing written.
  const framesKey = frames.map((frame) => frame.id).join(",");
  useEffect(() => {
    if (!open) return;
    const option = applyApproach(null);
    const seconds = several ? option.frameSeconds : option.durationSeconds;
    setResolution("1080p"); setAudio(true); setLanguage(defaultLanguage);
    setShots(reshape([], several ? "frames" : option.singleMode, frames.length, seconds));
    setSummary(""); setEdited(false); setWrittenFor(null); setSeveralMode("keyframes");
    setWriteError(null); setError(null); setProgress(null); setWriting(false); setDisclosed(false);
    writeToken.current += 1;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, framesKey]);

  // One clip per frame and one clip through them all mean different lengths.
  useEffect(() => {
    if (!open || !several) return;
    setDurationSeconds(isKeyframes ? keyframeSeconds(frames.length) : approachOption(approach ?? "storyboard").frameSeconds);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, isKeyframes, frames.length]);

  useEffect(() => { setShots((current) => reshape(current, mode, frames.length, durationSeconds)); }, [mode, durationSeconds, frames.length]);

  // Keep the length and resolution valid for the model.
  useEffect(() => {
    if (!model) return;
    if (!model.durations.includes(durationSeconds)) setDurationSeconds(model.durations.includes(10) ? 10 : model.durations[0]);
    if (!model.resolutions.includes(resolution)) setResolution(model.resolutions[model.resolutions.length - 1]);
  }, [durationSeconds, model, resolution]);

  const write = async () => {
    if (!approach || !model || !projectId || !orgId || !canvasId) return;
    const token = ++writeToken.current;
    const key = writeKey;
    setWriting(true); setWriteError(null);
    try {
      const shrink = (assetId: string, url: string) => {
        let cached = pictures.current.get(assetId);
        if (!cached) {
          cached = visionImage(url);
          pictures.current.set(assetId, cached);
          cached.catch(() => pictures.current.delete(assetId));
        }
        return cached;
      };
      const images = await Promise.all([
        ...frames.map((frame) => shrink(frame.assetId, frame.imageUrl)),
        ...sheets.map((character) => shrink(character.assetId!, character.imageUrl!)),
      ]);
      const result = await direct.mutateAsync({
        projectId, orgId, canvasId, idempotencyKey: `${canvasId}:direct_video:${crypto.randomUUID()}`,
        approach, mode, model: model.id, durationSeconds, audio: withSound, language,
        frames: frames.map((frame) => ({ title: frame.title, notes: frame.notes })),
        characters: characters.map((character) => ({ name: character.name, notes: character.notes, hasSheet: sheets.includes(character) })),
        notes, images,
      });
      if (token !== writeToken.current) return;
      setShots(result.direction.shots.map((shot) => ({ prompt: shot.prompt, dialogue: shot.dialogue ?? "", speaker: shot.speaker ?? "", durationSeconds: shot.durationSeconds })));
      setSummary(result.direction.summary);
      setEdited(false);
      setWrittenFor(key);
    } catch (writeFailure) {
      if (token === writeToken.current) setWriteError(writeFailure instanceof Error ? writeFailure.message : "The directions could not be written.");
    } finally {
      if (token === writeToken.current) setWriting(false);
    }
  };

  const updateShot = (index: number, values: Partial<ShotDraft>) => {
    setShots((current) => current.map((shot, position) => (position === index ? { ...shot, ...values } : shot)));
    setEdited(true);
  };

  const clips = mode === "frames" ? frames.length : 1;
  const perClip = model ? videoEstimate(model, durationSeconds, resolution, audio) : 0;
  const estimate = Math.round(perClip * clips * 100) / 100;
  const budget = catalog.data?.budget;
  const committed = budget ? budget.spentUsd + budget.pendingUsd : 0;
  const overBudget = Boolean(budget && committed + estimate > budget.softLimitUsd);
  const shotTotal = shots.reduce((sum, shot) => sum + shot.durationSeconds, 0);

  const blocker = useMemo(() => {
    if (catalog.isError && !catalog.data) return catalog.error instanceof Error ? catalog.error.message : "The video models could not be loaded.";
    if (catalog.data && !catalog.data.enabled) return "Video is not connected yet. Add the FAL_KEY secret to the Supabase project, then open this again.";
    if (catalog.data && !models.length) return isKeyframes
      ? `One clip through ${frames.length} pictures needs the latest Canvas video function. Deploy creative-canvas-video, then open this again${frames.length > MAX_FRAMES ? `, or select up to ${MAX_FRAMES} frames for one clip each` : ""}.`
      : "Starting a clip from a character sheet needs the latest Canvas video function. Deploy creative-canvas-video, then open this again.";
    if (overBudget && budget) return `${clips > 1 ? "These clips" : "This clip"} would pass this month's Canvas budget: ${formatUsd(committed)} of ${formatUsd(budget.softLimitUsd)} is already used or rendering.`;
    return null;
  }, [budget, catalog.data, catalog.error, catalog.isError, clips, committed, frames.length, isKeyframes, models.length, overBudget]);

  const shotProblem = useMemo(() => {
    if (!model || writing) return null;
    const empty = shots.findIndex((shot) => !shot.prompt.trim());
    if (empty >= 0) return shots.length > 1 ? `Shot ${empty + 1} needs a direction` : "Describe what happens in the shot";
    const limit = mode === "multishot" ? model.shotPromptLimit : model.promptLimit;
    const long = shots.findIndex((shot) => mergedShotLength(shot) > limit);
    if (long >= 0) return `${shots.length > 1 ? `Shot ${long + 1}` : "The shot"} is too long for ${model.label}: keep it, with its line, under ${limit.toLocaleString()} characters`;
    if (mode === "multishot" && shotTotal !== durationSeconds) return `The shots add up to ${shotTotal} seconds; make them ${durationSeconds}`;
    return null;
  }, [durationSeconds, mode, model, shotTotal, shots, writing]);

  // A generated creator talking about a product reads as a real customer; that has to be disclosed.
  const needsDisclosure = approach === "ugc" && !disclosed;

  const submit = async () => {
    if (!approach || !model || blocker || shotProblem || writing || needsDisclosure) return;
    setSubmitting(true); setError(null);
    try {
      await onSubmit({
        approach, mode, model: model.id, durationSeconds, resolution, audio: withSound,
        shots: shots.map((shot) => (withSound ? shot : { ...shot, dialogue: "", speaker: "" })),
        lockedCharacters: locked,
        aspectRatio: fromCharacters ? shape : undefined,
      }, (done, total) => setProgress({ done, total }));
    } catch (submitFailure) {
      setError(submitFailure instanceof Error ? submitFailure.message : "The clip could not be started.");
    } finally {
      setSubmitting(false); setProgress(null);
    }
  };

  const busy = submitting || writing;
  const rewriteLabel = !writtenFor ? "Write the shots" : approach && writtenFor !== writeKey ? `Rewrite for ${approachOption(approach).label}` : "Rewrite";
  // The button leads while the shots on screen were not written for what is chosen now.
  const writeWanted = Boolean(approach) && writtenFor !== writeKey;
  const settingLabel = "text-[11px] font-semibold uppercase tracking-[.12em] text-muted-foreground";

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!submitting) onOpenChange(next); }}>
      <DialogContent className="max-h-[92vh] gap-5 overflow-y-auto sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Clapperboard size={17} className="text-primary" />{several ? (isKeyframes ? `One clip through ${frames.length} pictures` : `Animate ${frames.length} frames`) : fromCharacters ? `Make a clip with ${sheetNames || "this character"}` : "Animate this picture"}</DialogTitle>
          <DialogDescription>
            {fromCharacters
              ? `Pick an approach and press Write the shots: the shot writer drafts the scene around ${sheets.length > 1 ? "the characters" : "the character"} from ${sheets.length > 1 ? "their sheets" : "the sheet"} and the cards connected to ${sheets.length > 1 ? "them" : "it"}. Review the shots, then generate; clips render in 2 to 6 minutes.`
              : `Pick an approach and press Write the shots: the shot writer drafts each shot from the ${several ? "frames" : "picture"} and the cards connected to ${several ? "them" : "it"}. Review the shots, then generate; clips render in 2 to 6 minutes.`}
          </DialogDescription>
        </DialogHeader>

        {catalog.isLoading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"><Loader2 size={16} className="animate-spin" />Loading the video models…</div>
        ) : (
          <div className="space-y-5">
            <div role="radiogroup" aria-label="Approach" className="grid gap-2 sm:grid-cols-3">
              {VIDEO_APPROACHES.map((option) => {
                const Icon = APPROACH_ICONS[option.id];
                const chosen = option.id === approach;
                return (
                  <button key={option.id} type="button" role="radio" aria-checked={chosen} aria-label={option.label} disabled={busy} onClick={() => applyApproach(option.id)}
                    className={cn("flex flex-col gap-1 rounded-lg border px-3.5 py-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60",
                      chosen ? "border-primary bg-primary/5" : "hover:bg-muted")}>
                    <span className="flex items-center gap-2 text-sm font-semibold"><Icon size={15} className={chosen ? "text-primary" : "text-muted-foreground"} />{option.label}</span>
                    <span className="text-[11px] leading-4 text-muted-foreground">{option.description}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_272px]">
              <section aria-label="Shots" className="min-w-0 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h3 className="text-sm font-semibold">Shots</h3>
                    {several
                      ? keyframeModels.length > 0 || frames.length > MAX_FRAMES
                        ? (
                          <div role="radiogroup" aria-label="How the frames become video" className="flex rounded-md border p-0.5">
                            {([["keyframes", "One clip through them"], ["frames", "One clip per frame"]] as const).map(([value, label]) => {
                              const unavailable = value === "frames" ? frames.length > MAX_FRAMES : !keyframeModels.length;
                              return (
                                <button key={value} type="button" role="radio" aria-checked={(value === "keyframes") === isKeyframes} disabled={busy || unavailable} onClick={() => setSeveralMode(value)}
                                  title={unavailable ? (value === "frames" ? `One clip per frame takes up to ${MAX_FRAMES} frames` : "No model here passes through this many pictures") : undefined}
                                  className={cn("rounded px-2.5 py-1 text-xs transition disabled:opacity-60", (value === "keyframes") === isKeyframes ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>{label}</button>
                              );
                            })}
                          </div>
                        )
                        : <span className="text-xs text-muted-foreground">One clip per frame, in this order</span>
                      : model?.multiShot && (
                        <div role="radiogroup" aria-label="Shots in the clip" className="flex rounded-md border p-0.5">
                          {([["single", "One shot"], ["multishot", "Several in one clip"]] as const).map(([value, label]) => (
                            <button key={value} type="button" role="radio" aria-checked={mode === value} disabled={busy} onClick={() => setSingleMode(value)}
                              className={cn("rounded px-2.5 py-1 text-xs transition disabled:opacity-60", mode === value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground")}>{label}</button>
                          ))}
                        </div>
                      )}
                  </div>
                  {writing
                    ? <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 size={13} className="animate-spin" />Writing from the {several ? "frames" : fromCharacters ? (sheets.length > 1 ? "sheets" : "sheet") : "picture"}…</span>
                    : <Button type="button" size="sm" variant={writeWanted ? "default" : "outline"} className="h-8 text-xs" title={approach ? undefined : "Choose an approach first"}
                        disabled={!approach || !model || submitting || Boolean(catalog.data && !catalog.data.enabled)} onClick={() => void write()}>
                        {writtenFor ? <RefreshCw size={12} className="mr-1.5" /> : <PenLine size={12} className="mr-1.5" />}{rewriteLabel}
                      </Button>}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  <span>Reading</span>
                  {!fromCharacters && <span className="rounded-full bg-muted px-2 py-0.5 text-foreground/80">{several ? `${frames.length} frames` : "the picture"}</span>}
                  {characters.map((character) => (
                    <span key={character.id} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-foreground/80"><UserRound size={11} />{character.name}{character.assetId ? " · sheet" : ""}</span>
                  ))}
                  {brandReady && <span className="rounded-full bg-muted px-2 py-0.5 text-foreground/80">Brand context</span>}
                  {notes.map((note, index) => <span key={`${note.title}-${index}`} className="max-w-48 truncate rounded-full bg-muted px-2 py-0.5 text-foreground/80">{note.title || note.type.replace(/_/g, " ")}</span>)}
                </div>
                {!approach && (
                  <p className="rounded-md border border-dashed px-3 py-2 text-xs leading-5 text-muted-foreground">
                    Choose UGC product, Storyboard or Commercial ad above, then press <span className="font-medium text-foreground">Write the shots</span>. The writer drafts every shot for that approach, for about 1 to 3¢. Or write the shots yourself.
                  </p>
                )}
                {approach === "storyboard" && !sheets.length && (
                  <p className="text-[11px] leading-4 text-muted-foreground">To keep a character identical in every shot, connect their Character sheet to the frames, or select it with them.</p>
                )}
                {sheets.length > 0 && model && (
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    {fromCharacters
                      ? `No picture to start from: ${model.label} builds the scene around ${sheetNames} from ${sheets.length === 1 ? "the sheet" : "their sheets"}, so the shots set the place, the framing and the light.`
                      : model.characterLock
                        ? `${model.label} holds ${sheetNames} to ${sheets.length === 1 ? "the sheet" : "their sheets"} in every shot.`
                        : `The writer describes ${sheetNames} from ${sheets.length === 1 ? "the sheet" : "their sheets"}.${lockingModels.length ? ` For a firmer lock on face and wardrobe, choose ${lockingModels.join(" or ")}.` : ""}`}
                  </p>
                )}
                {isKeyframes && model && (
                  <p className="text-[11px] leading-4 text-muted-foreground">
                    {model.label} moves through the {frames.length} pictures in this order, about {(durationSeconds / (frames.length - 1)).toFixed(1)} seconds from one to the next, as one continuous clip. Pictures that share a place and light flow best; set the order with Then arrows.
                  </p>
                )}
                {summary && <p className="rounded-md bg-muted/60 px-3 py-2 text-xs leading-5 text-muted-foreground">{summary}</p>}
                {writeError && <p role="alert" className="flex items-start gap-1.5 text-[11px] text-destructive"><AlertTriangle size={13} className="mt-px shrink-0" />{writeError}{/[.!?]$/.test(writeError) ? "" : "."} You can also write the shots yourself.</p>}

                <div className="space-y-3">
                  {shots.map((shot, index) => (
                    <div key={index} className="space-y-2 rounded-lg border p-3">
                      <div className="flex items-center gap-2.5">
                        {mode === "frames" && frames[index] && <img src={frames[index].imageUrl} alt="" className="h-9 w-9 shrink-0 rounded border bg-muted object-cover" />}
                        {mode === "keyframes" && index === 0 && (
                          <span className="flex shrink-0 -space-x-1.5" aria-label={`${frames.length} pictures, in order`}>
                            {frames.map((frame) => <img key={frame.id} src={frame.imageUrl} alt="" className="h-8 w-8 rounded border-2 border-background bg-muted object-cover" />)}
                          </span>
                        )}
                        {mode !== "frames" && mode !== "keyframes" && index === 0 && (frames[0]?.imageUrl ?? sheets[0]?.imageUrl) && <img src={frames[0]?.imageUrl ?? sheets[0]?.imageUrl} alt="" className="h-9 w-9 shrink-0 rounded border bg-muted object-cover" />}
                        <p className="min-w-0 flex-1 truncate text-xs font-semibold">
                          {shots.length > 1 ? `Shot ${index + 1}` : mode === "keyframes" ? "The clip" : "The shot"}
                          {mode === "frames" && frames[index]?.title ? <span className="font-normal text-muted-foreground"> · {frames[index].title}</span> : null}
                        </p>
                        {mode === "multishot" && (
                          <div className="flex items-center gap-1">
                            <Button type="button" size="icon" variant="outline" className="h-6 w-6" aria-label={`Shorten shot ${index + 1}`} disabled={busy || shot.durationSeconds <= 1} onClick={() => updateShot(index, { durationSeconds: shot.durationSeconds - 1 })}><Minus size={11} /></Button>
                            <span className="w-7 text-center text-xs tabular-nums">{shot.durationSeconds}s</span>
                            <Button type="button" size="icon" variant="outline" className="h-6 w-6" aria-label={`Lengthen shot ${index + 1}`} disabled={busy} onClick={() => updateShot(index, { durationSeconds: shot.durationSeconds + 1 })}><Plus size={11} /></Button>
                            {shots.length > 2 && <Button type="button" size="sm" variant="ghost" className="h-6 px-1.5 text-[11px]" disabled={busy} onClick={() => { setShots((current) => current.filter((_, position) => position !== index)); setEdited(true); }}>Remove</Button>}
                          </div>
                        )}
                      </div>
                      <Textarea aria-label={shots.length > 1 ? `Shot ${index + 1} direction` : "Shot direction"} value={shot.prompt} disabled={writing} className="min-h-[84px] text-xs leading-5"
                        placeholder={writing ? "" : fromCharacters ? "Place, camera, action beat by beat, light, sound. Name the character." : mode === "keyframes" ? "How the camera and the subject move from each picture to the next, light, sound." : "Camera, action beat by beat, light, sound. The picture already sets the look."}
                        onChange={(event) => updateShot(index, { prompt: event.target.value })} />
                      {withSound && (
                        <div className="grid gap-2 sm:grid-cols-[150px_1fr]">
                          <Input aria-label={`Who speaks in ${shots.length > 1 ? `shot ${index + 1}` : "the shot"}`} value={shot.speaker} disabled={writing} maxLength={80} className="h-8 text-xs" placeholder="Who speaks" onChange={(event) => updateShot(index, { speaker: event.target.value })} />
                          <Input aria-label={`Spoken line in ${shots.length > 1 ? `shot ${index + 1}` : "the shot"}`} value={shot.dialogue} disabled={writing} maxLength={300} className="h-8 text-xs" placeholder="Spoken line (optional)" onChange={(event) => updateShot(index, { dialogue: event.target.value })} />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
                {mode === "multishot" && (
                  <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                    <span className={cn("tabular-nums", shotTotal !== durationSeconds && "text-destructive")}>Shots add up to {shotTotal} of {durationSeconds} seconds</span>
                    {shots.length < MAX_SHOTS && <Button type="button" size="sm" variant="ghost" className="h-6 px-1.5 text-[11px]" disabled={busy} onClick={() => { setShots((current) => [...current, blankShot(1)]); setEdited(true); }}><Plus size={11} className="mr-1" />Add a shot</Button>}
                  </div>
                )}
                <p className="text-[11px] text-muted-foreground">Drafts use Canvas AI, about 1 to 3¢ each. Nothing reaches fal until you generate.</p>
              </section>

              <aside aria-label="Video settings" className="space-y-5 lg:border-l lg:pl-6">
                <div className="space-y-2">
                  <p className={settingLabel}>Model</p>
                  <div role="radiogroup" aria-label="Video model" className="space-y-1.5">
                    {models.map((item) => {
                      const chosen = item.id === model?.id;
                      return (
                        <button key={item.id} type="button" role="radio" aria-checked={chosen} aria-label={`${item.label}, from ${formatUsd(lowestPerSecond(item))} per second`} disabled={busy} onClick={() => setModelId(item.id)}
                          className={cn("flex w-full items-center justify-between gap-2 rounded-md border px-3 py-2 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60", chosen ? "border-primary bg-primary/5" : "hover:bg-muted")}>
                          <span className="text-sm font-medium">{item.label}</span>
                          <span className="text-[11px] tabular-nums text-muted-foreground">from {formatUsd(lowestPerSecond(item))}/s</span>
                        </button>
                      );
                    })}
                  </div>
                  {model && <p className="text-[11px] leading-4 text-muted-foreground">{model.description}{model.caveat && <span className="block pt-1 text-amber-700 dark:text-amber-400">{model.caveat}</span>}</p>}
                  {fromCharacters && models.length > 0 && <p className="text-[11px] leading-4 text-muted-foreground">Only {models.map((item) => item.label).join(" and ")} can start a clip without a picture.</p>}
                </div>

                {fromCharacters && model && (
                  <div className="space-y-2">
                    <p className={settingLabel} id="animate-shape">Shape</p>
                    <div role="radiogroup" aria-labelledby="animate-shape" className="grid grid-cols-3 gap-1">
                      {VIDEO_SHAPES.map((option) => (
                        <Button key={option.value} type="button" size="sm" role="radio" aria-checked={option.value === shape} aria-label={`${option.label}, ${option.value}`} disabled={busy}
                          variant={option.value === shape ? "default" : "outline"} className="h-8 px-0 text-xs" title={option.value} onClick={() => setShape(option.value)}>{option.label}</Button>
                      ))}
                    </div>
                  </div>
                )}

                {model && (
                  <div className="space-y-2">
                    <p className={settingLabel} id="animate-length">{mode === "multishot" || mode === "keyframes" ? "Clip length" : several ? "Each clip" : "Length"}</p>
                    <div role="radiogroup" aria-labelledby="animate-length" className="grid grid-cols-4 gap-1">
                      {model.durations.map((seconds) => (
                        <Button key={seconds} type="button" size="sm" role="radio" aria-checked={seconds === durationSeconds} disabled={busy}
                          variant={seconds === durationSeconds ? "default" : "outline"} className="h-8 px-0 tabular-nums" onClick={() => setDurationSeconds(seconds)}>{seconds}s</Button>
                      ))}
                    </div>
                  </div>
                )}

                {model && (
                  <div className="space-y-2">
                    <p className={settingLabel} id="animate-resolution">Resolution</p>
                    <div role="radiogroup" aria-labelledby="animate-resolution" className="grid grid-cols-2 gap-1">
                      {model.resolutions.map((value) => (
                        <Button key={value} type="button" size="sm" role="radio" aria-checked={value === resolution} disabled={busy}
                          variant={value === resolution ? "default" : "outline"} className="h-8" onClick={() => setResolution(value)}>{value}</Button>
                      ))}
                    </div>
                  </div>
                )}

                {model && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className={cn(settingLabel, "flex items-center gap-1.5")}><Volume2 size={13} />Sound</p>
                      {model.audio === "optional" ? <Switch checked={audio} onCheckedChange={setAudio} disabled={busy} aria-label="Sound" /> : <span className="text-[11px] text-muted-foreground">{model.audio === "always" ? "Always on, with lip-sync" : "Silent"}</span>}
                    </div>
                    {withSound && (
                      <div role="radiogroup" aria-label="Language of the spoken lines" className="grid grid-cols-2 gap-1">
                        {(["en", "es"] as const).map((value) => (
                          <Button key={value} type="button" size="sm" role="radio" aria-checked={value === language} disabled={busy}
                            variant={value === language ? "default" : "outline"} className="h-8 text-xs" onClick={() => setLanguage(value)}>{value === "en" ? "Lines in English" : "En español"}</Button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {approach === "ugc" && (
                  <div className="rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
                    <p className="flex items-center gap-1.5 text-xs font-medium"><ShieldCheck size={13} className="text-amber-600 dark:text-amber-400" />Synthetic UGC</p>
                    <label className="mt-2 flex items-start gap-2 text-[11px] leading-4">
                      <input type="checkbox" className="mt-0.5" checked={disclosed} disabled={submitting} onChange={(event) => setDisclosed(event.target.checked)} />
                      <span>Confirm this will be published as AI-generated, not as a real customer.</span>
                    </label>
                    <p className="mt-2 rounded bg-background/60 px-2 py-1.5 text-[10px] leading-4"><span className="font-medium">Disclose it as:</span> “{SYNTHETIC_DISCLOSURE}”</p>
                  </div>
                )}

                <div className={cn("rounded-lg border p-3", overBudget ? "border-destructive/50 bg-destructive/5" : "bg-muted/40")}>
                  <p className={settingLabel}>Estimated cost</p>
                  <p className="mt-1 text-2xl font-semibold tabular-nums">{formatUsd(estimate)}</p>
                  {model && <p className="text-[11px] leading-4 text-muted-foreground">{clips > 1 ? `${clips} clips × ${formatUsd(perClip)}, ${durationSeconds} s each` : `${durationSeconds} seconds`} at {resolution}{withSound ? ", with sound" : ""}</p>}
                  {budget && <p className="mt-2 border-t pt-2 text-[11px] leading-4 tabular-nums text-muted-foreground">This month: {formatUsd(committed)} of {formatUsd(budget.softLimitUsd)} used or rendering. Estimates; fal's invoice is final.</p>}
                </div>
              </aside>
            </div>

            {(blocker || error || (shotProblem && !writing && (writtenFor || edited))) && (
              <p role="alert" className="flex items-start gap-2 text-xs text-destructive"><AlertTriangle size={14} className="mt-px shrink-0" />{error ?? blocker ?? shotProblem}</p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" disabled={submitting} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" title={approach ? undefined : "Choose an approach first"} disabled={!approach || !model || Boolean(blocker) || Boolean(shotProblem) || busy || needsDisclosure} onClick={() => void submit()}>
            {submitting ? <Loader2 size={14} className="mr-2 animate-spin" /> : <Clapperboard size={14} className="mr-2" />}
            {submitting ? (progress && progress.total > 1 ? `Starting clip ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…` : "Starting…") : `Generate ${clips > 1 ? `${clips} clips` : "clip"} · ${formatUsd(estimate)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Clapperboard, Loader2, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { useVideoModels } from "@/hooks/useCreativeCanvas";
import { formatUsd, lowestPerSecond, videoEstimate, videoHasAudio } from "@/lib/creative-canvas/video";

export interface AnimateValues {
  model: string;
  shot: string;
  dialogue?: string;
  speaker?: string;
  durationSeconds: number;
  resolution: string;
  audio: boolean;
}

export interface AnimateSource {
  /** The card's id. Its signed image URL changes hourly, so it cannot say which picture this is. */
  id: string;
  title: string;
  imageUrl: string;
}

const DEFAULT_MODEL = "kling-4";

/**
 * Turns one picture on the canvas into a video clip.
 *
 * Every choice here changes the price, so the estimate is worked out as the
 * choices are made and printed on the button itself: a clip is the most
 * expensive thing Canvas makes, and nobody should learn its cost afterwards.
 */
export default function AnimateDialog({
  open, onOpenChange, projectId, orgId, source, onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId?: string;
  orgId?: string;
  source: AnimateSource | null;
  onSubmit: (values: AnimateValues) => Promise<void>;
}) {
  const catalog = useVideoModels(projectId, orgId, open);
  const [modelId, setModelId] = useState(DEFAULT_MODEL);
  const [durationSeconds, setDurationSeconds] = useState(5);
  const [resolution, setResolution] = useState("1080p");
  const [audio, setAudio] = useState(true);
  const [shot, setShot] = useState("");
  const [speaker, setSpeaker] = useState("");
  const [dialogue, setDialogue] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A new picture starts a new shot.
  useEffect(() => {
    if (!open) return;
    setShot(""); setSpeaker(""); setDialogue(""); setError(null);
  }, [open, source?.id]);

  const models = catalog.data?.models ?? [];
  const model = models.find((item) => item.id === modelId) ?? models[0];
  // Keep the length and resolution valid when the model changes.
  useEffect(() => {
    if (!model) return;
    if (!model.durations.includes(durationSeconds)) setDurationSeconds(model.durations[0]);
    if (!model.resolutions.includes(resolution)) setResolution(model.resolutions[model.resolutions.length - 1]);
  }, [durationSeconds, model, resolution]);

  const withSound = model ? videoHasAudio(model, audio) : false;
  const estimate = model ? videoEstimate(model, durationSeconds, resolution, audio) : 0;
  const budget = catalog.data?.budget;
  const committed = budget ? budget.spentUsd + budget.pendingUsd : 0;
  const overBudget = Boolean(budget && committed + estimate > budget.softLimitUsd);
  const blocker = useMemo(() => {
    // A background refresh that fails keeps the list it already has.
    if (catalog.isError && !catalog.data) return catalog.error instanceof Error ? catalog.error.message : "The video models could not be loaded.";
    if (catalog.data && !catalog.data.enabled) return "Video is not connected yet. Add the FAL_KEY secret to the Supabase project, then open this again.";
    if (overBudget && budget) return `This clip would pass this month's Canvas budget: ${formatUsd(committed)} of ${formatUsd(budget.softLimitUsd)} is already used or rendering.`;
    return null;
  }, [budget, catalog.data, catalog.error, catalog.isError, committed, overBudget]);

  const submit = async () => {
    if (!model || !shot.trim() || blocker) return;
    setSubmitting(true); setError(null);
    try {
      await onSubmit({
        model: model.id, shot: shot.trim(), durationSeconds, resolution, audio: withSound,
        dialogue: withSound && dialogue.trim() ? dialogue.trim() : undefined,
        speaker: withSound && dialogue.trim() && speaker.trim() ? speaker.trim() : undefined,
      });
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "The clip could not be started.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!submitting) onOpenChange(next); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Clapperboard size={17} className="text-primary" />Animate this picture</DialogTitle>
          <DialogDescription>
            The clip renders at fal in the background, usually in 2 to 6 minutes, and takes the picture's shape: a vertical picture makes a vertical clip.
          </DialogDescription>
        </DialogHeader>

        {catalog.isLoading ? (
          <div className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground"><Loader2 size={16} className="animate-spin" />Loading the video models…</div>
        ) : (
          <div className="space-y-5">
            <div className="flex gap-4">
              {source && <img src={source.imageUrl} alt="" className="h-28 w-28 shrink-0 rounded-md border bg-muted object-contain" />}
              <div className="min-w-0 flex-1 space-y-1.5">
                <Label htmlFor="animate-shot">What happens in the shot</Label>
                <Textarea id="animate-shot" value={shot} onChange={(event) => setShot(event.target.value)} maxLength={2000} className="min-h-24"
                  placeholder="Slow push-in. She looks up from the cup, smiles at camera and lifts it toward the lens. Warm morning light." />
                <p className="text-[11px] text-muted-foreground">Describe the movement, the action and the camera. The picture already sets the look.</p>
              </div>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Model</legend>
              <div role="radiogroup" aria-label="Video model" className="grid gap-2 sm:grid-cols-3">
                {models.map((item) => {
                  const chosen = item.id === model?.id;
                  return (
                    <button key={item.id} type="button" role="radio" aria-checked={chosen} aria-label={`${item.label}, from ${formatUsd(lowestPerSecond(item))} per second`} onClick={() => setModelId(item.id)}
                      className={cn("flex flex-col gap-1 rounded-lg border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        chosen ? "border-primary bg-primary/5" : "hover:bg-muted")}>
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="text-sm font-semibold">{item.label}</span>
                        <span className="text-[11px] tabular-nums text-muted-foreground">from {formatUsd(lowestPerSecond(item))}/s</span>
                      </span>
                      <span className="text-[11px] leading-4 text-muted-foreground">{item.description}</span>
                      {item.caveat && <span className="text-[11px] leading-4 text-amber-700 dark:text-amber-400">{item.caveat}</span>}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {model && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <p className="text-sm font-medium" id="animate-length">Length</p>
                  <div role="radiogroup" aria-labelledby="animate-length" className="flex gap-1.5">
                    {model.durations.map((seconds) => (
                      <Button key={seconds} type="button" size="sm" role="radio" aria-checked={seconds === durationSeconds}
                        variant={seconds === durationSeconds ? "default" : "outline"} className="flex-1 tabular-nums" onClick={() => setDurationSeconds(seconds)}>
                        {seconds}s
                      </Button>
                    ))}
                  </div>
                </div>
                <div className="space-y-1.5">
                  <p className="text-sm font-medium" id="animate-resolution">Resolution</p>
                  <div role="radiogroup" aria-labelledby="animate-resolution" className="flex gap-1.5">
                    {model.resolutions.map((value) => (
                      <Button key={value} type="button" size="sm" role="radio" aria-checked={value === resolution}
                        variant={value === resolution ? "default" : "outline"} className="flex-1" onClick={() => setResolution(value)}>
                        {value}
                      </Button>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {model && (
              <div className="space-y-3 rounded-lg border p-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Volume2 size={15} className="text-muted-foreground" />
                    <div>
                      <p className="text-sm font-medium">Sound</p>
                      <p className="text-[11px] text-muted-foreground">
                        {model.audio === "always" ? `${model.label} always makes sound, speech and lip-sync with the clip.` : model.audio === "none" ? `${model.label} makes silent clips.` : "Ambient sound and speech, made with the clip."}
                      </p>
                    </div>
                  </div>
                  {model.audio === "optional" && <Switch checked={audio} onCheckedChange={setAudio} aria-label="Sound" />}
                </div>
                {withSound && (
                  <div className="grid gap-2 sm:grid-cols-[160px_1fr]">
                    <div className="space-y-1">
                      <Label htmlFor="animate-speaker" className="text-xs">Who speaks (optional)</Label>
                      <Input id="animate-speaker" value={speaker} onChange={(event) => setSpeaker(event.target.value)} maxLength={80} placeholder="Ana" />
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor="animate-line" className="text-xs">Spoken line (optional)</Label>
                      <Input id="animate-line" value={dialogue} onChange={(event) => setDialogue(event.target.value)} maxLength={500} placeholder="This is the coffee I wait all week for." />
                    </div>
                    <p className="text-[11px] text-muted-foreground sm:col-span-2">The model chooses the voice. Keep the line short enough to say in {durationSeconds} seconds.</p>
                  </div>
                )}
              </div>
            )}

            <div className={cn("rounded-lg border p-3 text-xs", overBudget ? "border-destructive/50 bg-destructive/5" : "bg-muted/40")}>
              {model && <p><strong className="tabular-nums">About {formatUsd(estimate)}</strong> for this {durationSeconds}-second clip at {resolution}{withSound ? " with sound" : ""}.</p>}
              {budget && <p className="mt-1 tabular-nums text-muted-foreground">This month: {formatUsd(committed)} of the {formatUsd(budget.softLimitUsd)} Canvas budget used or rendering. Estimates; fal's invoice is the final figure.</p>}
            </div>

            {(blocker || error) && (
              <p role="alert" className="flex items-start gap-2 text-xs text-destructive"><AlertTriangle size={14} className="mt-px shrink-0" />{error ?? blocker}</p>
            )}
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" disabled={submitting} onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button type="button" disabled={!model || !shot.trim() || Boolean(blocker) || submitting} onClick={() => void submit()}>
            {submitting ? <Loader2 size={14} className="mr-2 animate-spin" /> : <Clapperboard size={14} className="mr-2" />}
            {submitting ? "Starting…" : `Generate clip · ${formatUsd(estimate)}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

import { useEffect, useRef, useState } from "react";
import { Film, ImagePlus, Loader2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

interface CoverPickerProps {
  /** The local address of the post's video, to choose a frame from. */
  videoUrl: string | null;
  cover: File | null;
  onChange: (cover: File | null) => void;
  /** Which destinations show the cover: Facebook's video thumbnail, Instagram's Reel cover. */
  facebook: boolean;
  instagram: boolean;
}

const IMAGE_TYPES = "image/jpeg,image/png,image/webp";

/** A local address for a file, released when the file changes. */
export function useFileUrl(file: File | null) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setUrl(null); return; }
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  return url;
}

/**
 * The cover of the post's video: an image of its own, or a frame chosen from
 * the video. Without one, Instagram and Facebook show the first frame, which
 * is often a fade or a blur.
 */
export default function CoverPicker({ videoUrl, cover, onChange, facebook, instagram }: CoverPickerProps) {
  const coverUrl = useFileUrl(cover);
  const video = useRef<HTMLVideoElement>(null);
  const [choosing, setChoosing] = useState(false);
  const [duration, setDuration] = useState(0);
  const [time, setTime] = useState(0);
  const [capturing, setCapturing] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const seek = (seconds: number) => {
    setTime(seconds);
    if (video.current) video.current.currentTime = seconds;
  };

  // The frame on screen, drawn at the video's own size; Instagram's JPEG copy is made when the post is saved.
  const takeFrame = async () => {
    const element = video.current;
    if (!element?.videoWidth) return;
    setCapturing(true);
    setProblem(null);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = element.videoWidth;
      canvas.height = element.videoHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("This browser cannot capture a frame.");
      context.drawImage(element, 0, 0);
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
      if (!blob) throw new Error("The frame could not be captured.");
      onChange(new File([blob], `cover-${time.toFixed(1)}s.jpg`, { type: "image/jpeg", lastModified: Date.now() }));
      setChoosing(false);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The frame could not be captured.");
    } finally {
      setCapturing(false);
    }
  };

  const where = [instagram && "Instagram shows it on the Reels tab and your grid (9:16 works best)", facebook && "Facebook uses it as the video's thumbnail"].filter(Boolean).join("; ");

  return (
    <div className="space-y-2 rounded-xl border p-3">
      <Label>Cover image <span className="font-normal text-muted-foreground">(optional)</span></Label>
      <div className="flex gap-3">
        <div className="grid aspect-[9/16] w-20 shrink-0 place-items-center overflow-hidden rounded-lg border bg-muted">
          {coverUrl
            ? <img src={coverUrl} alt="Chosen cover" className="h-full w-full object-cover" />
            : <span className="px-1 text-center text-[10px] leading-tight text-muted-foreground">First frame</span>}
        </div>
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap gap-1.5">
            <Button type="button" size="sm" variant="outline" className="h-8 text-xs" asChild>
              <label className="cursor-pointer">
                <ImagePlus className="mr-1.5 h-3.5 w-3.5" />Upload image
                <input type="file" accept={IMAGE_TYPES} className="sr-only" onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (file) { setProblem(null); onChange(file); }
                }} />
              </label>
            </Button>
            <Button type="button" size="sm" variant="outline" className="h-8 text-xs" disabled={!videoUrl} onClick={() => setChoosing((open) => !open)} aria-expanded={choosing}>
              <Film className="mr-1.5 h-3.5 w-3.5" />Choose a frame
            </Button>
            {cover && (
              <Button type="button" size="sm" variant="ghost" className="h-8 text-xs" onClick={() => onChange(null)}>
                <X className="mr-1 h-3.5 w-3.5" />Remove
              </Button>
            )}
          </div>
          <p className="text-[11px] leading-4 text-muted-foreground">{where}. Not used for videos inside a carousel.</p>
        </div>
      </div>
      {choosing && videoUrl && (
        <div className="space-y-2 rounded-lg bg-muted/40 p-2">
          <video
            ref={video} src={videoUrl} muted playsInline preload="auto"
            className="mx-auto max-h-64 rounded-md bg-black"
            onLoadedMetadata={(event) => { setDuration(event.currentTarget.duration || 0); seek(0); }}
          />
          <input
            type="range" min={0} max={Math.max(0, duration - 0.05)} step={0.05} value={time}
            aria-label="Frame of the video" className="w-full accent-primary"
            onChange={(event) => seek(Number(event.target.value))}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] tabular-nums text-muted-foreground">{time.toFixed(1)} s of {duration.toFixed(1)} s</span>
            <span className="flex gap-1.5">
              <Button type="button" size="sm" variant="ghost" className="h-7 text-xs" onClick={() => setChoosing(false)}>Cancel</Button>
              <Button type="button" size="sm" className="h-7 text-xs" disabled={capturing || !duration} onClick={() => void takeFrame()}>
                {capturing && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}Use this frame
              </Button>
            </span>
          </div>
        </div>
      )}
      {problem && <p role="alert" className="text-[11px] text-destructive">{problem}</p>}
    </div>
  );
}

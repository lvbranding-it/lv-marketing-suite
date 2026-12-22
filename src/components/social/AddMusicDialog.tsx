import { useEffect, useState } from "react";
import { Loader2, Music } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { addMusicToVideo, MUSIC_TYPES } from "@/lib/socialAudio";
import { useFileUrl } from "./CoverPicker";

interface AddMusicDialogProps {
  /** The video to add music to; the dialog is open while there is one. */
  video: File | null;
  onClose: () => void;
  /** The video with the music in it, to use in place of the original. */
  onDone: (mixed: File) => void;
}

/**
 * Adds a music track to a post's video, mixed in this browser.
 *
 * Meta's API cannot add a song from its own music library, so the song has to
 * be in the file. The mixed video can be heard here before it replaces the
 * original in the post.
 */
export default function AddMusicDialog({ video, onClose, onDone }: AddMusicDialogProps) {
  const [music, setMusic] = useState<File | null>(null);
  const [keepOriginal, setKeepOriginal] = useState(true);
  const [volume, setVolume] = useState(35);
  const [mixing, setMixing] = useState(false);
  const [status, setStatus] = useState("");
  const [progress, setProgress] = useState(0);
  const [mixed, setMixed] = useState<File | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const mixedUrl = useFileUrl(mixed);

  useEffect(() => {
    if (!video) return;
    setMusic(null); setKeepOriginal(true); setVolume(35); setMixing(false);
    setStatus(""); setProgress(0); setMixed(null); setProblem(null);
  }, [video]);

  const mix = async () => {
    if (!video || !music) return;
    setMixing(true); setProblem(null); setMixed(null); setProgress(0);
    try {
      const result = await addMusicToVideo(video, music, { keepOriginal, musicVolume: volume / 100 }, setStatus, setProgress);
      setMixed(result);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The music could not be mixed in.");
    } finally {
      setMixing(false); setStatus("");
    }
  };

  return (
    <Dialog open={Boolean(video)} onOpenChange={(open) => { if (!open && !mixing) onClose(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Music className="h-5 w-5 text-primary" />Add music to the video</DialogTitle>
          <DialogDescription>
            Instagram and Facebook do not let apps add songs from their music library, so the track is mixed into {video?.name ?? "the video"} here, before you save.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="music-file">Music track</Label>
            <input
              id="music-file" type="file" accept={MUSIC_TYPES.join(",")} disabled={mixing}
              className="block w-full text-sm file:mr-3 file:rounded-md file:border file:bg-background file:px-3 file:py-1.5 file:text-sm file:font-medium hover:file:bg-muted"
              onChange={(event) => { setMusic(event.target.files?.[0] ?? null); setMixed(null); setProblem(null); }}
            />
            <p className="text-[11px] text-muted-foreground">MP3, M4A or WAV. A short track loops to the end of the video and fades out over the last second and a half.</p>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <div>
              <p className="text-sm font-medium">Keep the video's own sound</p>
              <p className="text-[11px] text-muted-foreground">On: the music plays under voices and sound. Off: the music replaces them.</p>
            </div>
            <Switch checked={keepOriginal} disabled={mixing} aria-label="Keep the video's own sound"
              onCheckedChange={(on) => { setKeepOriginal(on); setVolume(on ? 35 : 100); setMixed(null); }} />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <Label htmlFor="music-volume">Music volume</Label>
              <span className="text-xs tabular-nums text-muted-foreground">{volume}%</span>
            </div>
            <input id="music-volume" type="range" min={5} max={100} step={5} value={volume} disabled={mixing}
              className="w-full accent-primary" onChange={(event) => { setVolume(Number(event.target.value)); setMixed(null); }} />
          </div>

          {mixing && (
            <div className="space-y-1.5" role="status">
              <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3.5 w-3.5 animate-spin" />{status || "Working…"}</p>
              <Progress value={Math.round(progress * 100)} className="h-1.5" />
            </div>
          )}
          {problem && <p role="alert" className="text-xs text-destructive">{problem}</p>}
          {mixedUrl && (
            <div className="space-y-1.5">
              <p className="text-xs font-medium">Listen before you use it</p>
              <video src={mixedUrl} controls playsInline className="max-h-72 w-full rounded-lg bg-black" />
            </div>
          )}
        </div>

        <DialogFooter className="gap-2">
          <Button type="button" variant="outline" disabled={mixing} onClick={onClose}>Cancel</Button>
          {mixed ? (
            <>
              <Button type="button" variant="outline" onClick={() => void mix()}>Mix again</Button>
              <Button type="button" onClick={() => onDone(mixed)}>Use this version</Button>
            </>
          ) : (
            <Button type="button" disabled={!music || mixing} onClick={() => void mix()}>
              {mixing && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Mix music in
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

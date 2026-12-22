// Music for a post's video, mixed in the browser before the post is saved.
//
// Meta's publishing API has no way to add a song from the Instagram or
// Facebook music library; the only sound a Reel or video can carry is what is
// in the file. So the track is mixed into the file here, with ffmpeg compiled
// to WebAssembly: the picture is copied as it is, and only the sound is made
// again. The tool is about 30 MB, downloaded from the jsDelivr CDN the first
// time someone adds music and cached by the browser after that.

/** The ffmpeg build the tool loads: the core matching @ffmpeg/ffmpeg 0.12. */
const CORE_URL = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm";

/** The music fades out over the video's last seconds rather than stopping mid-note. */
export const MUSIC_FADE_SECONDS = 1.5;

export const MUSIC_TYPES = ["audio/mpeg", "audio/mp3", "audio/mp4", "audio/x-m4a", "audio/aac", "audio/wav", "audio/x-wav", "audio/wave"];

export interface MusicMix {
  /** Keep the video's own sound under the music, or replace it. */
  keepOriginal: boolean;
  /** The music's level, 0 to 1. */
  musicVolume: number;
  /** The video's length in seconds; the result is cut to it. */
  duration: number;
  /** Whether the video has a sound track to keep. */
  videoHasAudio: boolean;
}

const level = (value: number) => Math.max(0, Math.min(1, value)).toFixed(2);

/**
 * The ffmpeg arguments for one mix. The music loops if it is shorter than the
 * video, fades out at the end, and the result is cut to the video's length.
 * The picture is copied, not re-encoded, so mixing is quick and the video
 * looks exactly as it did; the sound is AAC at 48 kHz, which Meta asks for.
 */
export function mixArguments(video: string, music: string, output: string, mix: MusicMix) {
  const duration = Math.max(0.1, mix.duration);
  const fadeStart = Math.max(0, duration - MUSIC_FADE_SECONDS).toFixed(2);
  const fadeLength = Math.min(MUSIC_FADE_SECONDS, duration).toFixed(2);
  const musicChain = `[1:a]volume=${level(mix.musicVolume)},afade=t=out:st=${fadeStart}:d=${fadeLength}`;
  const filter = mix.keepOriginal && mix.videoHasAudio
    ? `${musicChain}[music];[0:a][music]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[sound]`
    : `${musicChain}[sound]`;
  return [
    "-i", video,
    "-stream_loop", "-1", "-i", music,
    "-filter_complex", filter,
    "-map", "0:v:0", "-map", "[sound]",
    "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-ar", "48000", "-ac", "2",
    "-t", duration.toFixed(2), "-movflags", "+faststart",
    output,
  ];
}

/** Whether ffmpeg's description of a file lists a sound track. */
export const logHasAudio = (log: string) => /Stream #0:\d+.*: Audio:/.test(log);

/** The name of the mixed video: the original's, marked, as an MP4. */
export const mixedFileName = (name: string) => `${name.replace(/\.[^./]+$/, "") || "video"}-with-music.mp4`;

const extension = (file: File, fallback: string) => (file.name.match(/\.([a-z0-9]{2,4})$/i)?.[1] ?? fallback).toLowerCase();

type FFmpegInstance = import("@ffmpeg/ffmpeg").FFmpeg;
let loading: Promise<FFmpegInstance> | null = null;

/** ffmpeg, loaded once per page; a failed load is tried again next time. */
function loadFfmpeg(onStatus: (status: string) => void): Promise<FFmpegInstance> {
  if (!loading) {
    loading = (async () => {
      onStatus("Loading the audio tool (about 30 MB the first time)…");
      const [{ FFmpeg }, { toBlobURL }] = await Promise.all([import("@ffmpeg/ffmpeg"), import("@ffmpeg/util")]);
      const ffmpeg = new FFmpeg();
      await ffmpeg.load({
        coreURL: await toBlobURL(`${CORE_URL}/ffmpeg-core.js`, "text/javascript"),
        wasmURL: await toBlobURL(`${CORE_URL}/ffmpeg-core.wasm`, "application/wasm"),
      });
      return ffmpeg;
    })();
    loading.catch(() => { loading = null; });
  }
  return loading;
}

/** The video's length in seconds, read by the browser. */
function videoDuration(file: File): Promise<number> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const element = document.createElement("video");
    element.preload = "metadata";
    element.onloadedmetadata = () => { URL.revokeObjectURL(url); resolve(element.duration); };
    element.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`${file.name} could not be read as a video.`)); };
    element.src = url;
  });
}

/**
 * The video with the music mixed in, as a new MP4 file. The original file is
 * not changed. `onStatus` gets a line to show, `onProgress` a share from 0 to 1.
 */
export async function addMusicToVideo(
  video: File,
  music: File,
  options: { keepOriginal: boolean; musicVolume: number },
  onStatus: (status: string) => void,
  onProgress: (share: number) => void,
): Promise<File> {
  const duration = await videoDuration(video);
  if (!Number.isFinite(duration) || duration <= 0) throw new Error(`${video.name} has no length the browser can read.`);
  const ffmpeg = await loadFfmpeg(onStatus);
  const { fetchFile } = await import("@ffmpeg/util");
  const input = `input.${extension(video, "mp4")}`;
  const track = `music.${extension(music, "mp3")}`;
  const output = "output.mp4";

  let log = "";
  const listen = ({ message }: { message: string }) => { log += `${message}\n`; };
  const progress = ({ progress: share }: { progress: number }) => onProgress(Math.max(0, Math.min(1, share)));
  ffmpeg.on("log", listen);
  try {
    onStatus("Reading the video…");
    await ffmpeg.writeFile(input, await fetchFile(video));
    await ffmpeg.writeFile(track, await fetchFile(music));
    // Asked to describe the video, ffmpeg lists its tracks and stops with an
    // error, as there is nothing to write; only the list is wanted.
    await ffmpeg.exec(["-hide_banner", "-i", input]);
    const videoHasAudio = logHasAudio(log);

    onStatus("Mixing the music in…");
    log = "";
    ffmpeg.on("progress", progress);
    const code = await ffmpeg.exec(mixArguments(input, track, output, { ...options, duration, videoHasAudio }));
    if (code !== 0) {
      const reason = log.split("\n").reverse().find((line) => /error|invalid|could not|not supported/i.test(line));
      throw new Error(`The music could not be mixed in${reason ? `: ${reason.trim()}` : "."} Try an MP4 video and an MP3, M4A or WAV track.`);
    }
    const data = await ffmpeg.readFile(output);
    if (!(data instanceof Uint8Array) || !data.byteLength) throw new Error("The mixed video came out empty. Try again.");
    // Copied out of ffmpeg's memory, which the next mix reuses.
    return new File([new Uint8Array(data)], mixedFileName(video.name), { type: "video/mp4", lastModified: Date.now() });
  } finally {
    ffmpeg.off("log", listen);
    ffmpeg.off("progress", progress);
    for (const name of [input, track, output]) await ffmpeg.deleteFile(name).catch(() => undefined);
  }
}

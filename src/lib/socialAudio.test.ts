import { describe, expect, it } from "vitest";
import { logHasAudio, mixArguments, mixedFileName, MUSIC_FADE_SECONDS } from "./socialAudio";

const joined = (args: string[]) => args.join(" ");

describe("mixing music into a post's video", () => {
  it("lays the music under the video's own sound, fading out at the end", () => {
    const args = mixArguments("input.mp4", "music.mp3", "output.mp4", { keepOriginal: true, musicVolume: 0.35, duration: 12, videoHasAudio: true });
    const filter = args[args.indexOf("-filter_complex") + 1];
    expect(filter).toBe(`[1:a]volume=0.35,afade=t=out:st=${(12 - MUSIC_FADE_SECONDS).toFixed(2)}:d=1.50[music];[0:a][music]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[sound]`);
    // The picture is copied as it is; only the sound is made again, as Meta asks for it.
    expect(joined(args)).toContain("-map 0:v:0 -map [sound] -c:v copy -c:a aac -b:a 192k -ar 48000 -ac 2 -t 12.00");
    // A short track loops to the end of the video.
    expect(joined(args)).toContain("-stream_loop -1 -i music.mp3");
  });

  it("replaces the sound when asked, or when the video has none", () => {
    for (const mix of [{ keepOriginal: false, videoHasAudio: true }, { keepOriginal: true, videoHasAudio: false }]) {
      const args = mixArguments("input.mov", "music.wav", "output.mp4", { ...mix, musicVolume: 1, duration: 8 });
      const filter = args[args.indexOf("-filter_complex") + 1];
      expect(filter).toBe("[1:a]volume=1.00,afade=t=out:st=6.50:d=1.50[sound]");
      expect(filter).not.toContain("amix");
    }
  });

  it("keeps the fade inside a very short video and the level between 0 and 1", () => {
    const args = mixArguments("a.mp4", "b.mp3", "c.mp4", { keepOriginal: false, musicVolume: 4, duration: 1, videoHasAudio: false });
    const filter = args[args.indexOf("-filter_complex") + 1];
    expect(filter).toBe("[1:a]volume=1.00,afade=t=out:st=0.00:d=1.00[sound]");
  });

  it("reads whether a video has sound from ffmpeg's description of it", () => {
    expect(logHasAudio("  Stream #0:0[0x1](und): Video: h264 (High)\n  Stream #0:1[0x2](und): Audio: aac (LC), 48000 Hz, stereo")).toBe(true);
    expect(logHasAudio("  Stream #0:0[0x1](und): Video: h264 (High), yuv420p, 1080x1920")).toBe(false);
  });

  it("names the mixed video after the original, as an MP4", () => {
    expect(mixedFileName("brand-story.MOV")).toBe("brand-story-with-music.mp4");
    expect(mixedFileName("clip")).toBe("clip-with-music.mp4");
  });
});

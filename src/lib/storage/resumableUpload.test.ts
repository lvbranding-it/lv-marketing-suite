import { beforeEach, describe, expect, it, vi } from "vitest";

const started: { options: Record<string, (...args: unknown[]) => void>; abort: ReturnType<typeof vi.fn>; start: ReturnType<typeof vi.fn> }[] = [];
vi.mock("tus-js-client", () => ({
  Upload: class {
    abort = vi.fn(async () => undefined);
    start = vi.fn();
    options: Record<string, (...args: unknown[]) => void>;
    constructor(_file: File, options: Record<string, (...args: unknown[]) => void>) {
      this.options = options;
      started.push(this);
    }
  },
}));

import { UPLOAD_STOPPED, uploadResumable } from "./resumableUpload";

const file = new File(["x"], "reel.mp4", { type: "video/mp4" });
const send = (signal?: AbortSignal, onProgress?: (sent: number) => void) =>
  uploadResumable({ bucket: "social-media", objectName: "org/post/reel.mp4", file, contentType: file.type, auth: { accessToken: "token" }, signal, onProgress });

describe("stopping a resumable upload", () => {
  beforeEach(() => { started.length = 0; });

  it("discards what was sent and says it was stopped", async () => {
    const stop = new AbortController();
    const upload = send(stop.signal);
    stop.abort();
    await expect(upload).rejects.toThrow(UPLOAD_STOPPED);
    // true asks the server to delete the unfinished upload.
    expect(started[0].abort).toHaveBeenCalledWith(true);
  });

  it("does not begin once it has been stopped", async () => {
    const stop = new AbortController();
    stop.abort();
    await expect(send(stop.signal)).rejects.toThrow(UPLOAD_STOPPED);
    expect(started).toHaveLength(0);
  });

  it("finishes and reports progress when nobody stops it", async () => {
    const sent: number[] = [];
    const upload = send(new AbortController().signal, (bytes) => sent.push(bytes));
    started[0].options.onProgress(6);
    started[0].options.onSuccess();
    await expect(upload).resolves.toBeUndefined();
    expect(sent).toEqual([6]);
  });
});

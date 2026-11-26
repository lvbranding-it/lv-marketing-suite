import type { VideoModelOption } from "./types";

/** Whether a clip from this model will have sound. */
export const videoHasAudio = (model: Pick<VideoModelOption, "audio">, requested: boolean) =>
  model.audio === "always" ? true : model.audio === "none" ? false : requested;

/**
 * The estimated cost of a clip in dollars, rounded up to the cent.
 *
 * The same sum `creative-canvas-video` charges to the ledger (estimateVideoCost
 * in its model catalog), worked from the prices it sends, so the figure on the
 * button is the figure recorded.
 */
export function videoEstimate(model: VideoModelOption, durationSeconds: number, resolution: string, audio: boolean) {
  const price = model.prices[resolution];
  if (!price) return 0;
  const cents = (videoHasAudio(model, audio) ? price.withAudio : price.withoutAudio) * durationSeconds * 100;
  return Math.ceil(Math.round(cents * 1e6) / 1e6) / 100;
}

/** The lowest per-second price a model is offered at, for "from $0.16/s". */
export const lowestPerSecond = (model: VideoModelOption) =>
  Math.min(...Object.values(model.prices).flatMap((price) => model.audio === "always" ? [price.withAudio] : model.audio === "none" ? [price.withoutAudio] : [price.withAudio, price.withoutAudio]));

export const formatUsd = (value: number) => `$${value.toFixed(2)}`;

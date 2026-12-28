/**
 * A picture shrunk for the shot writer to look at: about 1024 px on its long
 * edge, as a JPEG data URL.
 *
 * The writer only needs to see what is in the frame. A full-size upload can be
 * 25 MB, past what a vision model accepts per image, and eight frames at full
 * size would be a very slow request. fal still receives the originals.
 */
export async function visionImage(url: string, maxEdge = 1024): Promise<string> {
  // Through a blob, so the signed URL never taints the canvas.
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("A picture could not be read for the shot writer.");
  return shrinkPicture(await response.blob(), maxEdge);
}

/** An SVG only opens as an image element; everything else also as a bitmap, which turns phone photos upright. */
async function openPicture(blob: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; vector: boolean; close: () => void }> {
  if (!blob.type.includes("svg")) {
    const bitmap = await createImageBitmap(blob);
    return { source: bitmap, width: bitmap.width, height: bitmap.height, vector: false, close: () => bitmap.close() };
  }
  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.src = url;
  try { await image.decode(); } catch (error) { URL.revokeObjectURL(url); throw error; }
  return { source: image, width: image.naturalWidth || 1024, height: image.naturalHeight || 1024, vector: true, close: () => URL.revokeObjectURL(url) };
}

/** A picture as a JPEG data URL, at most `maxEdge` px on its long edge. */
export async function shrinkPicture(blob: Blob, maxEdge: number): Promise<string> {
  const picture = await openPicture(blob);
  const fit = maxEdge / Math.max(picture.width, picture.height);
  const scale = picture.vector ? fit : Math.min(1, fit);
  const surface = document.createElement("canvas");
  surface.width = Math.max(1, Math.round(picture.width * scale));
  surface.height = Math.max(1, Math.round(picture.height * scale));
  const context = surface.getContext("2d");
  if (!context) { picture.close(); throw new Error("This browser cannot prepare the pictures."); }
  context.imageSmoothingQuality = "high";
  context.drawImage(picture.source, 0, 0, surface.width, surface.height);
  picture.close();
  // JPEG has no transparency, so what is see-through needs a color behind it.
  context.globalCompositeOperation = "destination-over";
  context.fillStyle = backdrop(surface);
  context.fillRect(0, 0, surface.width, surface.height);
  return surface.toDataURL("image/jpeg", 0.85);
}

/** White, or dark gray behind a light logo, which would vanish on white. */
function backdrop(surface: HTMLCanvasElement): string {
  const sample = document.createElement("canvas");
  sample.width = sample.height = 48;
  const context = sample.getContext("2d");
  if (!context) return "#ffffff";
  context.drawImage(surface, 0, 0, 48, 48);
  return backdropFor(context.getImageData(0, 0, 48, 48).data);
}

export function backdropFor(pixels: ArrayLike<number>): string {
  let light = 0, solid = 0, clear = 0;
  for (let at = 0; at < pixels.length; at += 4) {
    const alpha = pixels[at + 3] / 255;
    light += alpha * (0.299 * pixels[at] + 0.587 * pixels[at + 1] + 0.114 * pixels[at + 2]);
    solid += alpha;
    clear += 1 - alpha;
  }
  return clear > 1 && solid > 0 && light / solid > 200 ? "#3f3f46" : "#ffffff";
}

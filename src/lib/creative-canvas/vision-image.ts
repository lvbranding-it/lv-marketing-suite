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
  const bitmap = await createImageBitmap(await response.blob());
  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const surface = document.createElement("canvas");
  surface.width = Math.max(1, Math.round(bitmap.width * scale));
  surface.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = surface.getContext("2d");
  if (!context) { bitmap.close(); throw new Error("This browser cannot prepare the pictures."); }
  // JPEG has no transparency; a transparent PNG would otherwise turn black.
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, surface.width, surface.height);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, surface.width, surface.height);
  bitmap.close();
  return surface.toDataURL("image/jpeg", 0.85);
}

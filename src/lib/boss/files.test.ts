import { deflateSync } from "node:zlib";
import { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import { backdropFor } from "@/lib/creative-canvas/vision-image";
import { MAX_PDF_BYTES } from "../../../supabase/functions/_shared/boss-file-rules.ts";
import { centsLabel, inspectPdf, readyFile } from "./files";

const bytes = (...parts: (string | Uint8Array)[]) => new Uint8Array(Buffer.concat(parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part)))));

describe("reading a PDF", () => {
  it("counts the pages of an ordinary one", async () => {
    const pdf = new jsPDF();
    pdf.addPage();
    pdf.addPage();
    expect(await inspectPdf(new Uint8Array(pdf.output("arraybuffer")))).toEqual({ valid: true, locked: false, pages: 3 });
  });

  it("counts pages packed in compressed streams, as InDesign and Word export them", async () => {
    const packed = deflateSync(Buffer.from("1 0 2 40 <</Type/Pages/Count 2>> <</Type/Page/Parent 1 0 R>> <</Type /Page /Parent 1 0 R>>"));
    const file = bytes("%PDF-1.7\n5 0 obj\n<</Type/ObjStm/N 3/First 10/Filter/FlateDecode/Length ", String(packed.length), ">>stream\r\n", packed, "\r\nendstream\nendobj\n%%EOF");
    expect(await inspectPdf(file)).toEqual({ valid: true, locked: false, pages: 2 });
  });

  it("notices a protected one, one it cannot count, and one that is no PDF", async () => {
    expect(await inspectPdf(bytes("%PDF-1.4\n<</Type/Page>>\ntrailer <</Encrypt 9 0 R>>"))).toMatchObject({ locked: true });
    expect(await inspectPdf(bytes("%PDF-1.7\nnothing here"))).toEqual({ valid: true, locked: false, pages: null });
    expect(await inspectPdf(bytes("<html>"))).toMatchObject({ valid: false });
  });
});

describe("what is turned away, and why", () => {
  const huge = new File(["x"], "guide.pdf", { type: "application/pdf" });
  Object.defineProperty(huge, "size", { value: MAX_PDF_BYTES + 1 });
  it.each([
    ["an empty file", new File([], "a.txt"), "empty"],
    ["a Word document", new File(["x"], "Brief.docx"), "word"],
    ["a PDF over the limit", huge, "large"],
    ["a protected PDF", new File(["%PDF-1.4 /Encrypt 9 0 R"], "a.pdf"), "locked"],
    ["a video", new File(["x"], "a.mp4", { type: "video/mp4" }), "type"],
  ])("%s", async (_name, file, problem) => { await expect(readyFile(file)).rejects.toMatchObject({ problem, file: file.name }); });

  it("takes notes in any text format as plain text", async () => {
    const ready = await readyFile(new File(["Tono cálido"], "voz.md"));
    expect(ready).toMatchObject({ type: "text/plain", pages: null });
    expect(await ready.blob.text()).toBe("Tono cálido");
  });
});

it("puts a dark background behind a white logo only", () => {
  const picture = (shade: number, clear: boolean) => Array.from({ length: 16 }, (_, index) => [shade, shade, shade, clear && index % 2 ? 0 : 255]).flat();
  expect(backdropFor(picture(255, true))).toBe("#3f3f46");
  expect(backdropFor(picture(20, true))).toBe("#ffffff");
  expect(backdropFor(picture(255, false))).toBe("#ffffff");
});

it("words small, normal and large amounts", () => {
  expect([0.6, 1.8, 48, 120].map(centsLabel)).toEqual([null, "2¢", "48¢", "$1.20"]);
});

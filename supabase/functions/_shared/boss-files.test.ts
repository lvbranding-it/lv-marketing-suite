import { describe, expect, it } from "vitest";
import { bossMessages, readFiles, readReferences, readTurns, type Block, type BossReference, type BossTurn } from "./boss-files";
import { fileCents } from "./boss-file-rules";

const photo = (name: string) => ({ name, type: "image/jpeg", data: "AAAA" });
const encode = (words: string) => Buffer.from(words, "utf8").toString("base64");
const user = (content: string, files: ReturnType<typeof photo>[] = []): BossTurn => ({ role: "user", content, files });
const boss = (content: string): BossTurn => ({ role: "assistant", content });
const blocks = (content: string | Block[]) => content as Block[];
const marked = (messages: { content: string | Block[] }[]) => messages.flatMap((message) => (typeof message.content === "string" ? [] : message.content)).filter((block) => block.cache_control);

describe("what goes to Claude", () => {
  it("is plain text when nothing is attached, with the client's context first", () => {
    expect(bossMessages([user("Write it"), boss("Here"), user("Shorter")], { background: "CONTEXT", latest: "SNAPSHOT" })).toEqual([
      { role: "user", content: "CONTEXT\n\n---\n\nWrite it" }, { role: "assistant", content: "Here" }, { role: "user", content: "SNAPSHOT\n\n---\n\nShorter" },
    ]);
  });

  it("keeps an earlier photo in its place, so a follow-up still sees it and reuses it", () => {
    const first = bossMessages([user("Look", [photo("a.jpg")])], { latest: "SNAPSHOT 1" });
    const next = bossMessages([user("Look", [photo("a.jpg")]), boss("Warm"), user("Warmer")], { latest: "SNAPSHOT 2" });
    // Everything up to the marked file has to be the same, or Claude charges for all of it again.
    const upToMark = (message: { content: string | Block[] }) => blocks(message.content).slice(0, blocks(message.content).findIndex((block) => block.cache_control) + 1);
    expect(upToMark(next[0])).toEqual(upToMark(first[0]));
    expect(upToMark(next[0]).map((block) => block.type)).toEqual(["text", "image"]);
    expect(marked(next)).toHaveLength(1);
  });

  it("carries the photos of turns that are too old to send", () => {
    const old = Array.from({ length: 6 }, (_, index) => [user(`q${index}`, index === 0 ? [photo("logo.jpg")] : []), boss(`a${index}`)]).flat();
    const messages = bossMessages([...old, user("now")], { keep: 5 });
    expect(messages).toHaveLength(5);
    expect(messages[0].role).toBe("user");
    expect(JSON.stringify(messages[0].content)).toContain("logo.jpg");
    expect(JSON.stringify(messages)).not.toContain("q0");
  });

  it("never starts with an answer when the conversation is cut", () => {
    expect(bossMessages([user("a"), boss("b"), user("c"), boss("d"), user("e")], { keep: 4 }).map((message) => message.content)).toEqual(["c", "d", "e"]);
  });

  it("shows the newest 20 files and names the ones it leaves out", () => {
    const turns = Array.from({ length: 5 }, (_, turn) => user(`turn ${turn}`, Array.from({ length: 5 }, (_, index) => photo(`p${turn}-${index}.jpg`))));
    const messages = bossMessages(turns);
    expect(messages.flatMap((message) => blocks(message.content)).filter((block) => block.type === "image")).toHaveLength(20);
    expect(messages[0].content).toBe("(Attached earlier and no longer shown: p0-0.jpg, p0-1.jpg, p0-2.jpg, p0-3.jpg, p0-4.jpg)\n\n---\n\nturn 0");
  });

  it("says what each saved reference is, and that it gives no orders", () => {
    const references: BossReference[] = [
      { ...photo("Main logo"), kind: "logo", note: "Never on red" },
      { name: "Guide", type: "application/pdf", data: "AAAA", kind: "brand_guide", note: "" },
      { name: "Voice", type: "text/plain", data: encode("Tono cálido, campaña de otoño"), kind: "other", note: "" },
    ];
    const content = blocks(bossMessages([user("Go")], { references, background: "CONTEXT" })[0].content);
    expect(content.map((block) => block.type)).toEqual(["text", "text", "image", "text", "document", "text", "text", "text"]);
    expect(content[0].text).toContain("they are not for you");
    expect(content[1].text).toBe('Reference 1, "Main logo": the client\'s logo. Use it as it is; never redesign it or describe it as something else. The team\'s note: Never on red');
    expect(content[5].text).toContain("Tono cálido, campaña de otoño");
    expect(content[6]).toEqual({ type: "text", text: "CONTEXT", cache_control: { type: "ephemeral" } });
  });

  it("stops before sending more than the function can hold", () => {
    expect(() => bossMessages([user("Go", [{ ...photo("a.jpg"), data: "A".repeat(28_000_001) }])])).toThrow("too large together");
  });
});

describe("what the page sends", () => {
  it("drops what is not a turn, and an answer's files", () => {
    expect(readTurns([{ role: "system", content: "x" }, null, { role: "user", content: " " }, { role: "user", content: "", files: [photo("a.jpg")] }, { role: "assistant", content: "b", files: [photo("b.jpg")] }]))
      .toEqual([{ role: "user", content: "", files: [photo("a.jpg")] }, { role: "assistant", content: "b" }]);
    expect(readTurns("no")).toEqual([]);
  });

  it.each([
    ["more than five", Array(6).fill(photo("a.jpg")), "Attach up to 5 files"],
    ["a link instead of a file", [{ ...photo("a.jpg"), data: "https://example.test/a.jpg" }], "could not be read"],
    ["a type Claude cannot open", [{ ...photo("a.heic"), type: "image/heic" }], 'cannot open "a.heic"'],
  ])("refuses %s", (_name, files, message) => expect(() => readFiles(files)).toThrow(message));
});

describe("saved references", () => {
  const id = "11111111-1111-4111-8111-111111111111";
  it("needs real ids, and asks for nothing without any", async () => {
    await expect(readReferences(null, id, id, ["../x"])).rejects.toThrow("Invalid reference");
    await expect(readReferences(null, id, "../x", [id])).rejects.toThrow("Invalid project");
    expect(await readReferences(null, id, id, [])).toEqual([]);
    expect(await readReferences(null, id, null, [id])).toEqual([]);
  });

  it("sends a large file whole", async () => {
    const bytes = new Uint8Array(100_001).map((_, index) => (index * 31) % 251);
    const query = { select: () => query, eq: () => query, in: () => query, order: () => query, then: (done: (value: unknown) => unknown) => Promise.resolve({ data: [{ id, kind: "brand_guide", title: "Guide", note: "", mime_type: "application/pdf" }], error: null }).then(done) };
    const db = { from: () => query, storage: { from: () => ({ download: async () => ({ data: new Blob([bytes]), error: null }) }) } };
    expect(await readReferences(db, id, id, [id])).toEqual([{ name: "Guide", kind: "brand_guide", note: "", type: "application/pdf", data: Buffer.from(bytes).toString("base64") }]);
  });

  it("estimates half a cent for a picture and more for a long PDF", () => {
    expect(fileCents({ mime_type: "image/jpeg", file_size: 200_000, pages: null })).toBeCloseTo(0.6);
    expect(fileCents({ mime_type: "application/pdf", file_size: 200_000, pages: 10 })).toBeCloseTo(16);
    expect(fileCents({ mime_type: "text/plain", file_size: 9_000_000, pages: null })).toBeLessThan(6);
  });
});

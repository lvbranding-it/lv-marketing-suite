import { describe, expect, it } from "vitest";
import type { ClientPost } from "../../../supabase/functions/_shared/social-client.ts";
import { plain, wordParts, writable } from "./pdf";
import { clientGrid, firstMonth, mergedTexts, postGroups, type ClientFeed } from "./view";
import { dayBrief, dayName, listNames, monthName, spanName, timeName, weekdays, WORDS, zoneName } from "./words";

const post = (id: string, day: string, more: Partial<ClientPost> = {}): ClientPost => ({ id, day, at: "07:30", title: id, format: "reel", state: "scheduled", networks: [{ network: "instagram", state: "scheduled", link: null }], media: [{ type: "image", url: `https://cdn.test/${id}.jpg`, cover: null }], texts: [], ...more });
const out = (id: string, day: string) => post(id, day, { state: "published", networks: [{ network: "instagram", state: "published", link: `https://instagram.com/p/${id}` }] });

describe("the words around the plan", () => {
  it("writes dates the way each language does", () => {
    expect([monthName("2027-01", "en"), monthName("2027-01", "es")]).toEqual(["January 2027", "Enero de 2027"]);
    expect([dayName("2027-01-04", "en"), dayName("2027-01-04", "es")]).toEqual(["Monday, January 4", "Lunes, 4 de enero"]);
    expect([dayBrief("2027-01-04", "en"), dayBrief("2027-01-04", "es")]).toEqual(["Mon, Jan 4", "Lun, 4 de ene"]);
    expect(weekdays("en")).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(weekdays("es")[0]).toBe("Lun");
    expect(timeName("19:30", "en")).toBe("7:30 PM");
    expect(timeName("19:30", "es")).toMatch(/^7:30 p\. ?m\.$/);
    expect([zoneName("America/Chicago", "en"), zoneName("America/Chicago", "es")]).toEqual(["Central Time", "hora central"]);
  });
  it("says a period in full", () => {
    const week = { starts_on: "2027-01-04", ends_on: "2027-01-10" };
    const across = { starts_on: "2027-01-25", ends_on: "2027-02-07" };
    const quarter = { starts_on: "2027-01-01", ends_on: "2027-03-31" };
    expect([spanName(week, "en"), spanName(across, "en"), spanName(quarter, "en", true)]).toEqual(["Jan 4 to 10", "Jan 25 to Feb 7", "Jan 1 to Mar 31, 2027"]);
    expect([spanName(week, "es"), spanName(across, "es"), spanName(quarter, "es", true)]).toEqual(["4 al 10 de enero", "25 de enero al 7 de febrero", "1 de enero al 31 de marzo de 2027"]);
    expect(spanName({ starts_on: "2027-01-04", ends_on: "2027-01-31" }, "en", true)).toBe("Jan 4 to Jan 31, 2027");
    expect(spanName({ starts_on: "2026-12-01", ends_on: "2027-01-31" }, "en", true)).toBe("Dec 1, 2026 to Jan 31, 2027");
  });
  it("lists names, and has no em dash anywhere", () => {
    expect(listNames(["Instagram", "Facebook", "YouTube"], WORDS.es)).toBe("Instagram, Facebook y YouTube");
    const all = JSON.stringify(WORDS, (_, value) => (typeof value === "function" ? value(2, 3) : value));
    expect(all).not.toMatch(/[\u2013\u2014]/);
  });
});

describe("how the plan is laid out", () => {
  const month = { month: "2027-01", theme: null, weeks: [{ name: "Light", starts_on: "2027-01-04", ends_on: "2027-01-10" }] };
  it("puts posts under their week, and the others by calendar week", () => {
    const groups = postGroups(month, [post("a", "2027-01-05"), post("b", "2027-01-10"), post("c", "2027-01-12"), post("d", "2027-02-01")]);
    expect(groups.map((group) => [group.name, group.starts_on, group.posts.map((item) => item.id)])).toEqual([["Light", "2027-01-04", ["a", "b"]], ["", "2027-01-11", ["c"]]]);
  });
  it("writes the same words once, for all the networks that share them", () => {
    const text = (network: "facebook" | "instagram" | "youtube", words: string) => ({ network, title: "", text: words, tags: "" });
    expect(mergedTexts([text("facebook", "Hi "), text("instagram", "Hi"), text("youtube", "")])).toEqual([{ networks: ["instagram", "facebook"], title: "", text: "Hi", tags: "" }]);
  });
  it("opens on this month, or the closest one there is", () => {
    const months = ["2026-11", "2027-01", "2027-03"].map((name) => ({ month: name, theme: null, weeks: [] }));
    expect([firstMonth(months, "2027-01-09"), firstMonth(months, "2027-02-01"), firstMonth(months, "2027-09-01")]).toEqual(["2027-01", "2027-03", "2027-03"]);
  });
});

describe("their Instagram", () => {
  const live = (id: string, more = {}) => ({ id: `m-${id}`, format: "image" as const, imageUrl: `https://ig.test/${id}.jpg`, videoUrl: null, caption: id, permalink: `https://instagram.com/p/${id}`, at: "2027-01-02T10:00:00Z", ...more });
  const feed = (...media: ReturnType<typeof live>[]): ClientFeed => ({ profile: null, media });
  const plan = { today: "2027-01-05", posts: [out("old", "2027-01-02"), out("now", "2027-01-05"), post("next", "2027-01-06"), post("last", "2027-01-09")] };
  it("puts what is coming on top, newest first", () => {
    expect(clientGrid(plan, feed(live("old"))).map((tile) => [tile.key, Boolean(tile.planned)])).toEqual([["last", true], ["next", true], ["now", false], ["m-old", false]]);
  });
  it("uses our picture when Meta gives none, and our posts when Instagram cannot be read", () => {
    expect(clientGrid(plan, feed(live("old", { imageUrl: null })))[3].imageUrl).toBe("https://cdn.test/old.jpg");
    expect(clientGrid(plan, null).map((tile) => tile.key)).toEqual(["last", "next", "now", "old"]);
  });
  it("leaves out posts for other networks", () => {
    expect(clientGrid({ ...plan, posts: [post("fb", "2027-01-06", { networks: [{ network: "facebook", state: "scheduled", link: null }] })] }, null)).toEqual([]);
  });
});

describe("text in the PDF", () => {
  it("writes Spanish and typographic signs with the font, and draws the rest", () => {
    expect(writable("¿Qué día? “Señor” … €5 • ñ")).toBe(true);
    expect(wordParts("paz🙏🏽✨!")).toEqual([{ text: "paz", drawn: false }, { text: "🙏🏽✨", drawn: true }, { text: "!", drawn: false }]);
    expect(wordParts("𝗕𝗼𝗹𝗱")).toEqual([{ text: "𝗕𝗼𝗹𝗱", drawn: true }]);
  });
  it("joins accents typed apart and drops marks nobody sees", () => {
    expect(plain("man\u0303ana\u00a0ya\u200b\r\nfin")).toBe("mañana ya\nfin");
  });
});

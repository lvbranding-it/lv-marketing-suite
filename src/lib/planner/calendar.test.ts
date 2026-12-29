import { describe, expect, it } from "vitest";
import { bandsIn, gapAt, missingCopy, monthLabel, monthRows, monthSpan, nextStep, openWeeks, parentFor, shiftMonth, shortPeriod, strays, weekAt } from "./calendar";
import type { PieceSummary, Plan } from "./plan";

const plan = (id: string, level: Plan["level"], starts_on: string, ends_on: string, parent_id: string | null = null): Plan => ({
  id, level, starts_on, ends_on, parent_id, org_id: "org", brand_key: "page:1", name: id, objective: "", audience: "", message: "", success: "", notes: "", networks: ["instagram", "facebook"],
});
const piece = (id: string, plan_id: string, fields: Partial<PieceSummary> = {}): PieceSummary => ({ id, plan_id, day: "2027-01-05", at: null, type: "", theme: "", format: "reel", category: null, written: [], posted_on: [], post_id: null, ...fields });
const goal = plan("goal", "goal", "2027-01-01", "2027-03-31");
const january = plan("january", "theme", "2027-01-01", "2027-01-31", "goal");
const today = "2026-12-29";

describe("months", () => {
  it("runs from Monday to Sunday and holds the whole month", () => {
    const rows = monthRows("2027-01");
    expect([rows.length, rows[0][0], rows[0][6], rows[4][6]]).toEqual([5, "2026-12-28", "2027-01-03", "2027-01-31"]);
    // February 2027 starts on a Monday and fills four weeks exactly; August starts on a Sunday.
    expect([monthRows("2027-02").length, monthRows("2027-08").length, monthRows("2027-08")[0][0]]).toEqual([4, 6, "2027-07-26"]);
  });
  it("names and moves", () => {
    expect([monthLabel("2027-01"), shiftMonth("2027-01", -1), shiftMonth("2026-11", 3), monthSpan("2028-02").ends_on]).toEqual(["January 2027", "2026-12", "2027-02", "2028-02-29"]);
    expect([shortPeriod({ starts_on: "2027-01-04", ends_on: "2027-01-10" }), shortPeriod({ starts_on: "2027-01-25", ends_on: "2027-02-07" }), shortPeriod({ starts_on: "2027-01-11", ends_on: "2027-01-11" })]).toEqual(["Jan 4 to 10", "Jan 25 to Feb 7", "Jan 11"]);
  });
});

describe("weeks on the calendar", () => {
  const bands = (row: number, plans: Plan[]) => bandsIn(monthRows("2027-01")[row], plans).map((band) => [band.plan?.id ?? "free", band.from, band.to, band.lane]);
  it("draws each week over its own days and leaves the rest to plan", () => {
    const odd = plan("odd", "batch", "2027-01-12", "2027-01-17");
    expect(bands(1, [january])).toEqual([["free", 0, 6, 0]]);
    expect(bands(2, [january, odd])).toEqual([["odd", 1, 6, 0], ["free", 0, 0, 0]]);
    // A theme starts on January 1: the last days of December are another stretch.
    expect(bands(0, [january])).toEqual([["free", 0, 3, 0], ["free", 4, 6, 0]]);
  });
  it("carries a long one into the next row and stacks two over the same days", () => {
    const long = plan("long", "batch", "2027-01-08", "2027-01-13");
    expect([bands(1, [long]), bands(2, [long])]).toEqual([[["long", 4, 6, 0], ["free", 0, 3, 0]], [["long", 0, 2, 0], ["free", 3, 6, 0]]]);
    expect(bands(1, [plan("a", "batch", "2027-01-04", "2027-01-10"), plan("b", "batch", "2027-01-06", "2027-01-07")])).toEqual([["a", 0, 6, 0], ["b", 2, 3, 1]]);
  });
  it("finds the week of a day, or the free days around it", () => {
    const all = [january, plan("whole", "batch", "2027-01-04", "2027-01-10"), plan("short", "batch", "2027-01-06", "2027-01-07")];
    expect([weekAt("2027-01-06", all)?.id, weekAt("2027-01-06", all, "whole")?.id, weekAt("2027-01-12", all)]).toEqual(["short", "whole", null]);
    expect(gapAt("2027-01-13", all)).toEqual({ starts_on: "2027-01-11", ends_on: "2027-01-17" });
    expect(gapAt("2027-01-02", all)).toEqual({ starts_on: "2027-01-01", ends_on: "2027-01-03" });
    expect(gapAt("2027-02-02", all)).toEqual({ starts_on: "2027-02-01", ends_on: "2027-02-07" });
  });
});

describe("where a plan belongs", () => {
  it("goes by its dates", () => {
    const february = plan("february", "theme", "2027-02-01", "2027-02-28", "goal");
    const all = [goal, january, february];
    // Three days in January, four in February.
    expect(parentFor("batch", { starts_on: "2027-01-29", ends_on: "2027-02-04" }, all)?.id).toBe("february");
    expect([parentFor("batch", { starts_on: "2027-03-01", ends_on: "2027-03-07" }, all)?.id, parentFor("theme", { starts_on: "2027-03-01", ends_on: "2027-03-31" }, all)?.id, parentFor("goal", goal, all), parentFor("batch", { starts_on: "2027-05-01", ends_on: "2027-05-02" }, all)]).toEqual(["goal", "goal", null, null]);
  });
  it("takes in what was planned before the goal or the month was", () => {
    expect(strays([goal, plan("january", "theme", "2027-01-01", "2027-01-31"), plan("week", "batch", "2027-01-12", "2027-01-17"), plan("placed", "batch", "2027-01-18", "2027-01-24", "goal"), plan("later", "batch", "2027-06-01", "2027-06-07")]))
      .toEqual([{ id: "january", parent_id: "goal" }, { id: "week", parent_id: "january" }]);
  });
});

describe("what BOSS offers next", () => {
  const both: PieceSummary["written"] = ["instagram", "facebook"];
  const week = (id: string, from: string, to: string) => plan(id, "batch", from, to, "january");
  const full = [goal, january, week("w1", "2027-01-01", "2027-01-10"), week("w2", "2027-01-11", "2027-01-31")];
  it("goes from the top down, one missing part at a time", () => {
    expect(nextStep("goal", goal, [goal, january], [], today)).toEqual({ task: "themes", count: 2 });
    expect(nextStep("theme", january, [goal, january], [], today)).toEqual({ task: "batches", count: 5 });
    expect(nextStep("theme", january, full, [piece("a", "w1")], today)).toMatchObject({ task: "pieces", week: { id: "w2" } });
    expect(nextStep("theme", january, full, [piece("a", "w1", { written: both }), piece("b", "w2")], today)).toMatchObject({ task: "copy", count: 1, week: { id: "w2" } });
    expect(nextStep("theme", january, full, [piece("a", "w1", { written: both }), piece("b", "w2", { written: both })], today)).toBeNull();
  });
  it("looks only at the week that is chosen", () => {
    expect(nextStep("batch", full[3], full, [piece("a", "w1")], today)).toMatchObject({ task: "pieces", week: { id: "w2" } });
    expect(nextStep("batch", full[2], full, [piece("a", "w1", { written: both })], today)).toBeNull();
  });
  it("leaves alone what is over and what already has its post", () => {
    expect(openWeeks(january, [january], "2027-01-20").map((item) => item.starts_on)).toEqual(["2027-01-18", "2027-01-25"]);
    expect(missingCopy([piece("a", "w1"), piece("b", "w1", { post_id: "p" }), piece("c", "w1", { written: ["instagram"] })], both).map((item) => item.id)).toEqual(["a", "c"]);
  });
});

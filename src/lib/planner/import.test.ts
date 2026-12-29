import { describe, expect, it } from "vitest";
import { readDay, readPlan, readTime, sourceFromText, type ImportSource } from "./import";

const today = "2026-12-29";
// The four charts the team writes for a batch, with the same headings.
const charts: ImportSource = {
  title: "Jan 3 to Jan 11, 2027",
  notes: ["All times are CST. TikTok is paused.", "Set each video on the midnight-navy template."],
  tables: [
    [["Date & Day", "Unified Time (IG + FB + YT)", "Type & Theme", "Liturgical / Weekly Anchor", "Portrait / Cover Plan", "YouTube Playlist"],
      ["Sun, Jan 3", "7:30 AM CST", "Prayer: Morning Offering to Christ", "First Sunday of 2027", "NEW Portrait #1 (on request): Christ the Good Shepherd", "Short Catholic Prayers"],
      ["Tue, Jan 5", "7:30 PM CST", "Scripture: Matthew 11:28", "St. John Neumann", "Midnight-navy verse card (frame ~0:05)", "Daily Scripture"]],
    [["Date & Theme", "On-Screen 15s Reel Text", "Instagram Caption (@name)", "Facebook Caption (Name)"],
      ["Sun, Jan 3 Morning Offering", "Lord, I offer You this day.\n\nAmen.", "Start slowly.\n\n#Prayer", "Before the week begins."],
      ["Tue, Jan 5 Rest", "Come and rest.", "Tired?", "Carrying a lot?"]],
    [["Date & Playlist", "YouTube Title", "YouTube Description", "YouTube Tags (<500 chars)"],
      ["Sun, Jan 3 Short Catholic Prayers", "Morning Offering | Start in Peace", "Begin the year. #Shorts", "morning prayer, offering"]],
  ],
};

describe("dates and times as people write them", () => {
  it.each([
    ["Sun, Jan 3", 2027, "2027-01-03", ""], ["Sun, Jan 3 Morning Offering", 2027, "2027-01-03", "Morning Offering"],
    ["January 3rd, 2028: Launch", 2027, "2028-01-03", "Launch"], ["2027-02-09", 2026, "2027-02-09", ""], ["2/9", 2027, "2027-02-09", ""],
    ["dom, 3 de enero", 2027, "2027-01-03", ""], ["3 ene 2027", 2026, "2027-01-03", ""],
    // The weekday says which year it is, whatever the page's title says.
    ["Sat, Dec 26", 2027, "2026-12-26", ""],
  ])("reads %s", (text, year, day, rest) => expect(readDay(text, year)).toEqual({ day, rest }));
  it.each(["", "Weekly", "Feb 30", "Total: 9"])("finds no day in %j", (text) => expect(readDay(text, 2027)).toBeNull());
  it.each([["7:30 AM CST", "07:30"], ["7:30 PM CST", "19:30"], ["12 a.m.", "00:00"], ["12:15 pm", "12:15"], ["18:05", "18:05"], ["morning", null]])("reads %s as %s", (text, time) => expect(readTime(text)).toBe(time));
});

describe("a plan written as tables", () => {
  const plan = readPlan(charts, today)!;

  it("joins the charts by day, with every word as it was", () => {
    expect(plan).toMatchObject({ name: "Jan 3 to Jan 11, 2027", starts_on: "2027-01-03", ends_on: "2027-01-05", networks: ["instagram", "facebook", "youtube"], notes: charts.notes.join("\n\n") });
    expect(plan.pieces).toHaveLength(2);
    expect(plan.pieces[0]).toEqual({
      day: "2027-01-03", at: "07:30", type: "Prayer", theme: "Morning Offering to Christ",
      extras: { "Liturgical / Weekly Anchor": "First Sunday of 2027" }, cover: "NEW Portrait #1 (on request): Christ the Good Shepherd", needs_art: true,
      youtube_playlist: "Short Catholic Prayers", on_screen_text: "Lord, I offer You this day.\n\nAmen.", instagram_caption: "Start slowly.\n\n#Prayer", facebook_caption: "Before the week begins.",
      youtube_title: "Morning Offering | Start in Peace", youtube_description: "Begin the year. #Shorts", youtube_tags: "morning prayer, offering",
    });
  });

  it("keeps a verse's colon in the theme, and makes a column only of what has no place", () => {
    expect(plan.pieces[1]).toMatchObject({ type: "Scripture", theme: "Matthew 11:28", needs_art: false });
    expect(plan.columns).toEqual(["Liturgical / Weekly Anchor"]);
  });

  it("uses the theme beside the date when there is no schedule", () => {
    expect(readPlan({ ...charts, tables: [charts.tables[1]] }, today)!.pieces.map((piece) => piece.theme)).toEqual(["Morning Offering", "Rest"]);
  });

  it("keeps two pieces of the same day apart", () => {
    const twice = readPlan({ title: "", notes: [], tables: [[["Date", "Time", "Theme"], ["Jan 3", "9 am", "A"], ["Jan 3", "6 pm", "B"]], [["Date", "Instagram"], ["Jan 3", "First"], ["Jan 3", "Second"]]] }, today)!;
    expect(twice.pieces.map((piece) => [piece.theme, piece.instagram_caption])).toEqual([["A", "First"], ["B", "Second"]]);
    // In December, a January date with no year is next month's.
    expect(twice.starts_on).toBe("2027-01-03");
  });

  it("says no to tables without dates", () => {
    expect(readPlan({ title: "Prices", notes: [], tables: [[["Item", "Price"], ["Logo", "$5"]]] }, today)).toBeNull();
    expect(readPlan({ title: "Empty", notes: [], tables: [] }, today)).toBeNull();
  });

  it("reads tables pasted as text, from a chat or a spreadsheet", () => {
    const chat = sourceFromText("## Week 1 of 2027\n\n| Date | Time | Theme |\n|---|:---:|---|\n| Jan 5 | 7 PM | **Rest**<br>in peace |\n\nTikTok is paused.");
    expect(chat.notes).toEqual(["Week 1 of 2027", "TikTok is paused."]);
    expect(readPlan(chat, today)!.pieces).toEqual([{ day: "2027-01-05", at: "19:00", theme: "Rest\nin peace" }]);
    expect(readPlan(sourceFromText("Date\tIdea\n1/5/2027\tRest"), today)!.pieces).toEqual([{ day: "2027-01-05", theme: "Rest" }]);
  });
});

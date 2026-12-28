import { describe, expect, it } from "vitest";
import { emDashStream, withoutEmDashes } from "./em-dash";

const cases: [string, string, string][] = [
  ["two complete thoughts", "A brand is not a logo — it's a system.", "A brand is not a logo. It's a system."],
  ["a clause that leans on the next", "When the message is clear — they buy.", "When the message is clear, they buy."],
  ["an added detail", "We build campaigns for both — and it shows.", "We build campaigns for both, and it shows."],
  ["an aside", "Your brand — not your logo — earns trust.", "Your brand, not your logo, earns trust."],
  ["an aside with commas", "Every touchpoint — web, print, social — counts.", "Every touchpoint (web, print, social) counts."],
  ["no spaces around it", "Strategy first—always.", "Strategy first, always."],
  ["a bold label", "**Goal** — more qualified leads", "**Goal**: more qualified leads"],
  ["a label in a list", "- Week 1 — Discovery and audit", "- Week 1: Discovery and audit"],
  ["a heading", "## Phase 2 — Delivery", "## Phase 2: Delivery"],
  ["after a colon", "**Goal:** — more leads", "**Goal:** more leads"],
  ["a range", "Open 9—5, budget $500 — $800", "Open 9-5, budget $500-$800"],
  ["an empty table cell", "| Reels | — | 3 |", "| Reels | - | 3 |"],
  ["a quote's author", "> — Maya Angelou", "> Maya Angelou"],
  ["a thought cut off", "\"But I thought—\"", "\"But I thought.\""],
  ["HTML", "<p>Two languages&mdash;one strategy</p>", "<p>Two languages, one strategy</p>"],
  ["a list of texts in data", '["Bold — not loud","Calm — not cold","—"]', '["Bold, not loud","Calm, not cold","-"]'],
  ["Spanish", "Tu marca — no tu logo — genera confianza.", "Tu marca, no tu logo, genera confianza."],
];

describe("em dashes", () => {
  it.each(cases)("%s", (_name, input, output) => {
    expect(withoutEmDashes(input)).toBe(output);
  });

  it("leaves everything else alone", () => {
    const text = "# Plan\n\n---\n\n| a | b |\n|---|---|\n- 8-15% well-known Q&A\n  Mon – Fri  \n";
    expect(withoutEmDashes(text)).toBe(text);
  });

  it("gives the same text whatever size the pieces arrive in", () => {
    const text = `${cases.map(([, input]) => input).join("\n")}\nQ&A, then R&D \n\nLast line — it's done`;
    for (const size of [1, 2, 3, 7, 40, 5000]) {
      const stream = emDashStream();
      let out = "";
      for (let at = 0; at < text.length; at += size) out += stream.push(text.slice(at, at + size));
      expect(out + stream.end()).toBe(withoutEmDashes(text));
    }
  });

  it("does not hold back text that has none", () => {
    const stream = emDashStream();
    expect(stream.push("Your brand ")).toBe("Your brand");
    expect(stream.push("earns trust")).toBe(" earns trust");
  });
});

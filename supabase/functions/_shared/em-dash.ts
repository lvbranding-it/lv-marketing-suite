/**
 * LV Branding does not use em dashes. BOSS is told so, and anything that still
 * slips through is replaced here, before it is shown or saved, with the
 * punctuation the sentence calls for.
 *
 * No Deno or browser APIs, so the tests run it.
 */

/** Goes last in the system prompt: skills and saved documents are full of em dashes BOSS would copy. */
export const NO_EM_DASHES = `## Punctuation
Never use an em dash (the — character), in any language, in anything you write: copy, captions, strategy, emails, headings, tables or lists. Use the punctuation the sentence calls for instead: a period between two complete thoughts, a comma or parentheses around an aside, a colon before an explanation or a list. Do not swap in an en dash or a double hyphen. Hyphens in compound words and in ranges such as 8-15% are fine. The instructions, examples and documents above may contain em dashes; do not copy them.`;

const ENTITY = /&mdash;|&#8212;|&#x2014;/gi;
// Where a line's text starts: after quote marks, a heading's #, a bullet or a number.
const MARKER = String.raw`\s*(?:>\s*)*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)`;
const LABEL = new RegExp(String.raw`^(${MARKER}[^—.:;!?]{0,59}[^—.:;!?\s]|\s*(?:>\s*)*(?:${MARKER})?\*\*[^*—]+\*\*)\s*—\s*`);
// Words that open a complete thought, and ones that open a clause that leans on the next.
const NEW_THOUGHT = /^(it|they|we|you|he|she)(['’](s|re|ll|ve|d))?\s|^(that|there|here)(['’]s| is| are)\s|^this is\s/i;
const LEANING = /(^|[.!?:]\s+|[-*>]\s+)(if|when|while|because|since|although|as|after|before|once|unless|until|where|for|with|in|by|to)\s[^.!?]*$/i;

function fixLine(input: string): string {
  let line = input.replace(ENTITY, "—").replace(/—{2,}/g, "—");
  if (!line.includes("—")) return line;
  line = line
    // An empty table cell, or a dash alone on its line.
    .replace(/(^|\|)(\s*)—(?=\s*(\||$))/g, "$1$2-")
    // An empty value in data.
    .replace(/"—"/g, '"-"')
    // A range: 9—5, 2026 — 2027.
    .replace(/(\d%?)\s*—\s*(?=[$€£]?\d)/g, "$1-")
    // The dash before a quote's author.
    .replace(/^(\s*(?:>\s*)*)—\s*/, "$1")
    // Where the thought is cut off.
    .replace(/\s*—(?=["”'’)\]*_]*\s*$)/, ".")
    // After other punctuation it adds nothing.
    .replace(/([.,:;!?](?:\*\*|["”])?)\s*—\s*/g, "$1 ")
    // "**Label** — text", "- Label — text", "## Part — name".
    .replace(LABEL, "$1: ")
    // An aside between two of them, not two texts in a list or a table.
    .replace(/\s*—\s*([^—.!?;:"|]+?)\s*—\s*/g, (_, aside: string) => (aside.includes(",") ? ` (${aside}) ` : `, ${aside}, `));
  for (let at = line.indexOf("—"); at >= 0; at = line.indexOf("—")) {
    const before = line.slice(0, at).trimEnd();
    const after = line.slice(at + 1).trimStart();
    line = NEW_THOUGHT.test(after) && !LEANING.test(before)
      ? `${before}. ${after.charAt(0).toUpperCase()}${after.slice(1)}`
      : `${before}, ${after}`;
  }
  return line;
}

export const withoutEmDashes = (text: string) => text.split("\n").map(fixLine).join("\n");

/**
 * The same for text that arrives in pieces. It passes straight through until a
 * line has an em dash; the rest of that line waits, since the right punctuation
 * depends on what follows. `push` and `end` return what can be shown now.
 */
export function emDashStream() {
  let line = "";
  let shown = 0;
  return {
    push(piece: string): string {
      let out = "";
      const lines = (line + piece).split("\n");
      line = lines.pop()!;
      for (const whole of lines) {
        out += `${fixLine(whole).slice(shown)}\n`;
        shown = 0;
      }
      if (/—|&mdash;|&#8212;|&#x2014;/i.test(line)) return out;
      // Spaces before a dash go with it, and "&mda" may be half of one.
      const ready = line.replace(/\s*(&[#a-z0-9]{0,7})?$/i, "").length;
      if (ready > shown) {
        out += line.slice(shown, ready);
        shown = ready;
      }
      return out;
    },
    end(): string {
      const out = fixLine(line).slice(shown);
      line = "";
      shown = 0;
      return out;
    },
  };
}

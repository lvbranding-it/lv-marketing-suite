/**
 * The Claude model behind BOSS, in one place: Agents, Skills, the portal
 * advisor and the other features that write through skill-run.
 *
 * To move to a newer model, change it here, check its migration guide, and
 * deploy agent-run and skill-run.
 *
 * No Deno or browser APIs, so the tests run it.
 */
export const BOSS_MODEL = "claude-opus-5-6";

/** US cents per million tokens, for the usage ledger. */
export const BOSS_PRICE = { input: 400, output: 2000 } as const;

export const bossHeaders = (apiKey: string) => ({
  "x-api-key": apiKey,
  "anthropic-version": "2023-06-01",
  // For `fallbacks` below.
  "anthropic-beta": "server-side-fallback-2026-07-01",
  "content-type": "application/json",
});

/**
 * What every request sets. The model always thinks before it writes, and the
 * thinking counts toward `maxTokens`, so leave room for both; `effort` is how
 * much it thinks. A request its safety filter declines by mistake is answered
 * by the model Anthropic recommends instead.
 */
export const bossRequest = (maxTokens: number, effort: "low" | "medium" | "high") => ({
  model: BOSS_MODEL,
  max_tokens: maxTokens,
  output_config: { effort },
  fallbacks: "default",
});

export const BOSS_DECLINED = "BOSS could not answer this request. Reword it and try again.";

/**
 * Today's date, for the end of every system prompt. A model only knows the
 * world up to its training, and without this BOSS wrote plans for 2024 and
 * 2025 during 2026.
 */
export function todayContext(now = new Date()) {
  const today = now.toLocaleDateString("en-US", { timeZone: "America/Chicago", weekday: "long", year: "numeric", month: "long", day: "numeric" });
  return `## Today's date
Today is ${today} (Houston time). Work out every date, year, season, deadline and calendar from it, including "this year", "next month" and "recent".
What you learned in training ends before today, so the latest year you remember is not the current one. Saved notes, briefs and earlier replies in this conversation can also carry an older date: read it as when they were written. When something may have changed since then, such as a platform's features, prices, statistics or trends, say it needs checking instead of presenting it as current.`;
}

export interface BossUsage { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number }

/** What a request cost, for the usage ledger. Keeping text in the cache costs a quarter more; reading it back, a twentieth. */
export function bossUsage(usage: BossUsage = {}) {
  const input = usage.input_tokens ?? 0;
  const stored = usage.cache_creation_input_tokens ?? 0;
  const reused = usage.cache_read_input_tokens ?? 0;
  const output = usage.output_tokens ?? 0;
  return {
    tokens: input + stored + reused + output,
    cents: Math.ceil(((input + stored * 1.25 + reused * 0.05) * BOSS_PRICE.input + output * BOSS_PRICE.output) / 1_000_000),
  };
}

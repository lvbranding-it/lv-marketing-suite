# LV Branding AI identity guardrail

LV Branding is an independent Houston brand strategy and creative agency. It is not Louis Vuitton or LVMH and is not affiliated with either company. The letters “LV” must not cause an agent or image model to infer Louis Vuitton.

The authoritative server-side rule lives in `supabase/functions/_shared/lv-brand-identity.ts`. It is injected into:

- `agent-run`, covering the project agent workspace;
- `skill-run`, covering the LV Branding Advisor and skill-based assistant;
- `creative-canvas-generate`, covering Creative Canvas text, image generation, and image editing across configured providers;
- `social-writer`, covering the captions BOSS writes in the Social Publisher composer.

The official LV Branding circular mark and “LV BRANDING / Strategy first. Always.” lockups are the visual source of truth. Models must not replace or reinterpret them as Louis Vuitton monograms, motifs, products, fashion styling, or implied affiliation.

After changing this guardrail, redeploy all four Edge Functions. A frontend deployment does not publish server-side prompt changes.

## BOSS's model and date

`supabase/functions/_shared/boss-model.ts` names the Claude model behind BOSS and builds the note that tells it today's date. `agent-run`, `skill-run` and `social-writer` use it. After changing it, deploy those three.

## No em dashes

`supabase/functions/_shared/em-dash.ts` holds the rule BOSS is given and replaces any em dash that still appears in its replies with a period, comma, colon or parentheses. New AI features should use both. After changing it, deploy `agent-run`, `skill-run`, `social-writer` and `creative-canvas-generate`.

The app's own text and the emails it sends follow the same rule. An empty value shows as a hyphen.

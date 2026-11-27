# LV Creative Canvas™

LV Creative Canvas is LV Branding's authenticated creative-direction workspace. Developed by Luis Velasquez. It keeps strategy, brand context, references, copy, imagery, decisions, generation records, and exports together in the existing project and organization boundary. 

Product statement: **From strategic direction to finished creative, in one intelligent workspace.**

## Canvas foundation and license record

Verified from the packages installed in `node_modules` on 2026-09-10:

| Package | Installed version | License | Source repository |
| --- | --- | --- | --- |
| `@xyflow/react` | `12.11.6` | MIT | `https://github.com/xyflow/xyflow` (`packages/react`) |
| `html-to-image` | `1.11.13` | MIT | `https://github.com/bubkoo/html-to-image` |

The bundled `@xyflow/react/LICENSE` identifies the copyright holder as webkid GmbH and contains the standard MIT grant and notice-retention condition. The package's default “React Flow” attribution remains visible in the workspace; no CSS or runtime option hides it. Preserve the package license files and notices in source and redistributed dependency bundles. Direct-dependency notices are copied into [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).

Only React Flow Community APIs are used. There are no Pro packages, paid templates, paid examples, or recurring-license canvas dependencies. If a future requirement exceeds Community capabilities, implement it in LV-owned code or review a permissively licensed supporting library; a commercial canvas SDK requires explicit approval.

### Renderer-independent scene contract

`src/lib/creative-canvas/scene.ts` owns the persisted `CreativeSceneDocument`: semantic nodes, edges, parent grouping, dimensions, ordering, and viewport. It imports no renderer types. `react-flow-adapter.ts` is the only persistence boundary that converts that document to and from React Flow nodes and edges. Signed asset URLs are hydrated at runtime and stripped during serialization. This keeps saved client work portable if the renderer changes later.

The MVP is intentionally a spatial creative-direction workspace. Movable rich-content nodes, selection-based AI work, frames, grouping, history, persistence, and export take priority over freehand drawing or vector-illustration tooling.

## Architecture

The feature follows the current React/Vite/Supabase architecture:

- `/dashboard/creative-canvas` lists Canvas-enabled projects and creates an existing `projects` row plus its first `creative_canvases` row.
- `/dashboard/creative-canvas/:canvasId` loads the React Flow Community workspace. The scene is a versioned, normalized LV JSON document, not a flattened image or a serialized SDK store.
- `projects`, `organizations`, `team_members`, Supabase Auth, and the current app shell are reused. No duplicate client, user, team, or organization tables were introduced.
- `creative-canvas-assets` is private. Object paths are `organization-id/project-id/category/random-file`; RLS validates both path scopes. The browser displays one-hour signed URLs.
- `creative-canvas-generate` is the only provider gateway. Keys remain in Supabase Edge Function secrets. It authenticates the bearer token, verifies project and organization membership, enforces idempotency/concurrency/rate/budget checks, assembles minimal context, selects a capable provider, records the lifecycle, stores image results privately, and writes usage.
- Pure provider, routing, pricing, and context modules live under `supabase/functions/_shared/creative-canvas`. Model IDs and pricing estimates are centralized.

### Data flow

1. The editor selects semantic Canvas shapes.
2. The client sends only selected shape summaries, explicit references, the current instruction, brand context, operation, provider preference, and a unique idempotency key.
3. LV Intelligence excludes objects whose `includeInAiContext` flag is false, caps context size, preserves the original instruction, and records a context manifest.
4. Deterministic routing chooses an enabled provider that declares the required capability. An explicit unsupported provider request fails visibly.
5. A generation moves from queued to processing to completed, failed, or cancelled. Failed records are retained.
6. Visual critique (Analyze direction, and the commands built on it) looks at the selected pictures: the browser shrinks them to about 1024 px and sends them with the request, and the prompt names which card each picture is. A page from before this change gets the stored originals instead, when they fit the model's 5 MB limit.
7. Text results become editable text objects. Image results are stored in the private bucket, registered as assets and versions, signed, then placed on the canvas.

No provider is asked for or returns hidden chain-of-thought. Logs contain request IDs, statuses, codes, and duration, not full client prompts or image payloads.

## Database and security

The candidate migration is:

`supabase/creative-canvas-migrations/202609100001_creative_canvas_foundation.sql`

It adds:

- `creative_project_members`: optional project overrides for owner/admin, creative director, collaborator, and viewer.
- `creative_canvases`: versioned, normalized LV scene documents.
- `brand_contexts`: one versioned structured source of truth per project.
- `creative_assets` and `asset_versions`: private media metadata and non-destructive lineage.
- `creative_directions`: normalized direction metadata for future reporting.
- `ai_generations`: provider/model/operation/status, original instruction, prepared context, manifest, request, outputs, cost, provider request ID, error, and idempotency.
- `creative_decisions`: append-only creative decisions with actor and timestamp.
- `creative_comments`: future-ready basic collaboration records; real-time collaboration is not enabled.
- `ai_usage_ledger`: server-owned estimated usage entries.

Every table has RLS. Existing team roles map as follows when no Canvas-specific override exists: owner/admin → Owner/Admin, manager → Creative Director, member → Collaborator. A Canvas-specific Viewer override is read-only. The Edge Function repeats authorization before provider usage. Browser grants cannot update provider results or write the usage ledger.

The repository has documented local/remote migration-history divergence. Do **not** run a blanket `supabase db push --include-all` against production. Rehearse this exact additive migration on a reconciled staging baseline, record it in the canonical migration history, verify RLS with two organizations, and only then promote it.

For an isolated/staging database using the project CLI, apply the reviewed SQL through the team's migration runner or:

```bash
supabase db query --local --file supabase/creative-canvas-migrations/202609100001_creative_canvas_foundation.sql
```

The optional fictional demo is `supabase/seed_creative_canvas.sql`. Apply it only after an organization and team member exist. The UI creates the demo's two directions, reference placeholders, palettes, notes, and copy on first open, then autosaves the structured scene.

## Storage

The migration creates the private `creative-canvas-assets` bucket with PNG, JPEG, and WebP allowlisting and a 25 MB database-side limit. The client also validates exact MIME/extension pairs, positive size, and raster dimensions. Original uploads are never overwritten. Removing a shape does not remove its asset; metadata supports a future trash/retention job through `deleted_at`.

SVG and PDF uploads are intentionally excluded until a server-side sanitization/rasterization pipeline is approved.

## Provider and model configuration

Set Edge Function secrets, never `VITE_` browser variables:

```bash
supabase secrets set OPENAI_API_KEY=...
supabase secrets set OPENAI_TEXT_MODEL=...
supabase secrets set OPENAI_IMAGE_MODEL=...
supabase secrets set GOOGLE_GENERATIVE_AI_API_KEY=...
supabase secrets set GOOGLE_TEXT_MODEL=...
supabase secrets set GOOGLE_IMAGE_MODEL=...
supabase secrets set ANTHROPIC_API_KEY=...
supabase secrets set ANTHROPIC_TEXT_MODEL=...
supabase secrets set CREATIVE_CANVAS_DEFAULT_TEXT_PROVIDER=anthropic
supabase secrets set CREATIVE_CANVAS_DEFAULT_IMAGE_PROVIDER=openai
```

Claude can reuse the existing `CLAUDE_API_KEY` when `ANTHROPIC_API_KEY` is absent. The defaults in the registry are fallbacks, not model identifiers scattered through workflow code. Override them for the models approved in the target environment.

Operations are routed deterministically:

- Images and edits: configured default image provider, then OpenAI or Google.
- Brand strategy, long synthesis, and copy: configured default text provider, then Anthropic, OpenAI, or Google.
- Visual critique: an enabled vision-capable provider.
- Explicit provider without the required capability: `PROVIDER_UNAVAILABLE`; no silent fallback.

Provider adapters normalize text, images, request IDs, token use, durations, and errors. Calls use a configurable timeout. Automatic retry is intentionally disabled to avoid duplicate billable work; user retry receives a new idempotency key. The function returns signed asset metadata, never raw provider image payloads.

### Pricing and budgets

Estimated prices live in `config.ts` as one updateable table and are never used as final billing. Configure:

- `CREATIVE_CANVAS_MONTHLY_BUDGET_USD`: organization soft stop.
- `CREATIVE_CANVAS_BUDGET_WARNING_PERCENT`: warning threshold.
- `CREATIVE_CANVAS_MAX_CONCURRENT`: simultaneous user requests.
- `CREATIVE_CANVAS_REQUESTS_PER_MINUTE`: basic per-user request limit.
- `CREATIVE_CANVAS_PROVIDER_TIMEOUT_MS`: provider timeout.
- `CREATIVE_CANVAS_MAX_UPLOAD_MB`: operational configuration; keep it aligned with the bucket migration.

## Mood boards from your pictures

`/moodboard` takes up to four selected pictures, uploaded photos and generated ones alike (commands send selected pictures only, not connected ones). The panel lists each with a role: **Product or subject** (copied exactly, label included), **Person or character** (face and wardrobe kept), **Place** (the setting) or **Style only** (colour, light and texture, never copied). A character sheet starts as a person, anything else as the subject. The roles travel in each frame's instruction as "Image 1 is …", numbered in the order the pictures are sent.

**Frame plan.** Optional, before anything is generated: **Plan the frames** sends the direction, what to keep out, the frame count and shape, the pictures shrunk to about 1024 px with their roles, the brand panel and the text of the cards selected or connected to the `plan_frames` action of `creative-canvas-generate`. The vision provider (Claude by default) returns one brief per frame and the pictures each frame needs (`supabase/functions/_shared/creative-canvas/frame-plan.ts`). It is charged to the Canvas AI ledger like the shot writer (`operation = 'plan_frames'`, about 2¢). Titles, briefs and each frame's pictures are editable. Each frame then runs from its own brief with only its pictures, so the board varies hero, detail, in use, ingredients, place and so on instead of repeating one photograph. A plan made for another frame count blocks the run until it is planned again or cleared. Without a plan, every frame gets the same instruction, as before.

## Video clips (fal)

Select one picture on the canvas and press **Animate** in the selection bar. The dialog offers the video models, the length (5, 8, 10 or 15 seconds), the resolution, sound, an optional spoken line, and shows the estimated cost on the Generate button before anything runs. A clip card appears beside the picture at once, joined to it by a made-from arrow, and plays the clip when it is ready (usually 2 to 6 minutes). A clip takes the picture's shape: a vertical picture makes a vertical clip.

How it runs:

- `creative-canvas-video` is the only gateway to fal. `models` lists the catalog and this month's spend; `submit` checks the caller can edit the project, the per-minute limit, the open-clip limit and the monthly budget (spent plus clips still rendering plus this one), records an `ai_generations` row (`provider = 'fal'`, `operation = 'generate_video'`, the estimate in `estimated_cost_usd`), and queues the job at `queue.fal.run` with a three-hour signed link to the picture.
- fal calls the function back when the job ends, at an address carrying the generation id and an HMAC of it. The page also sends `check` every 20 seconds while a clip renders. Either way the call is only a nudge: the function asks fal itself, with `FAL_KEY`, whether the job is done, and downloads the clip from the result fal returns, so a forged callback cannot plant a file. A claim on the row (`job_claimed_at`) lets one finisher through at a time.
- The clip is checked to be an MP4, stored at `org/project/generated/<generation id>.mp4` in the private bucket (a retry overwrites rather than duplicating), registered as a `creative_assets` row whose parent is the picture, and charged once to `ai_usage_ledger` (`usage_type = 'video_generation'`, quantity in seconds). Refusals and failed jobs are not charged.
- fal is asked to keep its own copy for 30 days. Once the clip's address is known it is saved on the job, so a failed copy can be retried after fal's one-hour result window. A job still unfinished after three hours is cancelled and marked failed.

### Approaches and the shot writer

The dialog offers three approaches, each with its own direction guide (`supabase/functions/_shared/creative-canvas/video-direction.ts`):

- **UGC product**: a creator on a phone; handheld, natural light, talking to camera, a hook in the first seconds. Defaults to Kling 4.0, 10 seconds.
- **Storyboard**: shots that tell one story with the same characters. Select several frames (up to 8) for one clip per frame, played in the order of their Then arrows (or left to right); the clips land under their frames, joined by Then arrows. With one picture it plans several shots cut inside one clip (Kling 4.0 or 3.0 Pro).
- **Commercial ad**: controlled camera moves, crafted light, the product as the hero, a held final frame for an end card. Defaults to Kling 4.0, 8 seconds.

The dialog opens with no approach chosen and writes nothing on its own. Once an approach is chosen, **Write the shots** calls the `direct` action: the browser shrinks the frames and any character sheets to about 1024 px, and the enabled vision provider (Claude by default) reads them with the brand context and the text of every card selected with or connected to the frames, then returns camera, action, light, sound and lines per shot. It costs a few cents through the Canvas AI ledger (`operation = 'direct_video'`), never touches fal, and its directions are editable. Changing the approach or how the frames become video never rewrites them by itself: the button turns into **Rewrite for …**. Generate needs an approach.

**Making a character sheet.** The `/charactersheet` command (Commands, or type `/character`) generates one: choose what it is for (Storyboard · story character, UGC product · creator, or Commercial ad · talent), name the character, describe them, and optionally add wardrobe, voice and a style. Each choice asks for the panels that kind of video needs: a full turnaround, head studies, expressions, wardrobe breakdown and palette for a story character; selfie angles, product in hand and talking-to-camera expressions for a creator; a hero portrait, product interaction and campaign styling for talent. It is the one picture Canvas makes as panels: the server swaps its one-picture rule for a sheet rule when the command is `charactersheet` (`context.ts`), and allows the sheet a longer prompt. The result lands as a Character card named after the character, carrying the description, wardrobe and voice as its notes. Selecting a picture to base the character on brings the likeness consent with it; from words alone, none is needed.

**UGC clips are disclosed.** The UGC approach in Animate asks for confirmation that the clip will be published as AI-generated, with the same wording the synthetic UGC commands carry: "Created with AI. Not a real customer or a record of a real experience."

**Characters.** Upload a reference sheet, set it to **Character sheet** in the Object panel (Use this picture as), name the card after the character and note their voice and personality, and connect it to the frames (or select it with them). The writer holds every shot to the sheet. Kling 4.0 and Kling 3.0 Pro also receive up to three sheets as fal elements (`@Element1`, `@Element2`; the writer's names are swapped for them), which locks the face and wardrobe more firmly. Kling 4.0 takes them at its reference-to-video endpoint (`kling/v4/reference-to-video`, same price, the frame's shape kept with `aspect_ratio: "auto"`); Kling 3.0 Pro at its usual endpoint, with speech in English or Chinese only. Seedance gets the writer's description only. A character sheet is artwork, so it also travels as a reference when frames are generated as images.

**A clip from a character sheet alone.** Select only a Character card and choose **Animate**: there is no first frame, so Kling 4.0 (the only model that can) builds the scene around the character from the sheet, and the dialog adds a Shape choice (landscape, vertical or square; vertical by default for UGC). The writer is told there is no starting picture and sets the place, framing and light itself; a sheet that no shot names is brought into the first shot (`Featuring @Element1.`) so the character is not left out. The clip card lands beside the sheet, and the stored clip is registered as made from it.

**One clip through several pictures.** With 2 to 10 frames selected, the Shots header offers **One clip through them** (the default) or **One clip per frame** (up to 8). One clip through them sends the first frame as `start_image_url`, the frames between, in order, as `middle_image_urls` (at most 8) and the last as `end_image_url`; Kling 4.0 holds them as keyframes and makes the motion between, at its usual per-second price. Both Kling 4.0 endpoints take keyframes, so connected character sheets still lock the characters. Kling 3.0 Pro takes a first and last frame only; Seedance takes one picture. The catalog says how many each model holds (`keyframes`), and the dialog offers only models that hold the selection. The writer (`mode: "keyframes"`) writes one continuous shot that moves through each picture in order, and the length starts at 8, 10 or 15 seconds for up to 3, 5 or more pictures. The clip card lands beside the last frame, joined to every frame by made-from arrows; the stored clip's parent is the first. Order comes from the Then arrows, or rows left to right. Pictures that share a place and light flow best; very different pictures morph.

The model catalog, its fal endpoints, fields and per-second prices live in `supabase/functions/_shared/creative-canvas/video-models.ts`. Add or retire a model there; the dialog reads the catalog from the server, and `src/lib/creative-canvas/video.ts` works the price on the button from the same figures (a test keeps the two identical).

Setup:

```bash
supabase secrets set FAL_KEY=...
supabase secrets set CREATIVE_CANVAS_MAX_VIDEO_JOBS=8   # optional: clips rendering at once per organization (default 8, one storyboard)
```

Deploy in this order: `supabase/migrations/20261125120000_creative_canvas_video.sql` (fal provider, job columns, MP4/MP3/WAV assets, bucket up to 300 MB) → `creative-canvas-video` and `creative-canvas-generate` → frontend. The project-wide Storage upload limit (Supabase dashboard, Storage, Settings) also caps every bucket: long 1080p clips can approach a 50 MB limit, so raise it if clips fail with "over the Storage upload limit".

Clips use the same monthly soft budget as the rest of Canvas (`CREATIVE_CANVAS_MONTHLY_BUDGET_USD`, default $100). A 5-second Kling 4.0 clip at 1080p is about $1.18; a 15-second Seedance 2.5 clip at 1080p is about $17.46.

## Local setup

1. Run `npm install`.
2. Configure existing `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in `.env.local`.
3. Apply the Canvas migration to an isolated database.
4. Serve the Edge Function: `supabase functions serve creative-canvas-generate --env-file <server-env-file>`.
5. Run `npm run dev`, sign in with an authorized team account, and open `/dashboard/creative-canvas`.

To test a provider, enable only its credential/model settings, confirm the provider menu reports it available, run a low-cost text action, inspect the generation history, then test its supported image/vision path with non-confidential content. Local automated tests mock all provider calls and never consume credits. Live provider execution was not verified unless credentials were separately supplied in the deployment environment.

## Admin guide

- Disable providers with `CREATIVE_CANVAS_DISABLED_PROVIDERS=openai,google` or remove their credential. Redeploy the Edge Function; the UI marks them off.
- Change model identifiers through the model environment variables and redeploy. No workflow edit is required.
- Update estimated pricing in the single `PRICING_USD` registry after reviewing official provider pricing. Treat historical ledger entries as point-in-time estimates.
- Keep upload limits synchronized between the bucket migration and `CREATIVE_CANVAS_MAX_UPLOAD_MB`.
- Adjust budget and warning variables above. The limit is a soft operational guard, not provider billing enforcement.
- Investigate a failure by generation ID. Review `provider`, `model`, `operation`, `status`, `duration_ms`, `provider_request_id`, `error_code`, and the sanitized `error_message`; use `context_manifest` to confirm which objects were included. Do not copy full confidential prompts into logs or tickets.

## Testing and deployment

```bash
npm test
npm run build
npm run test:browser
```

The unit suite covers scene serialization/restoration, lifecycle transitions, upload validation, context inclusion/exclusion and caps, bilingual adaptation construction, provider-disabled routing, provider normalization/errors, cost estimates, RLS/storage scope, idempotency, lineage, and server-owned usage. Existing browser tests do not authenticate against a deployed Canvas database; complete the manual checklist in `MANUAL_QA.md` in staging.

Deploy in this order: reconciled/additive migration → bucket policies → Edge Function and secrets → frontend → optional demo seed. Verify cross-organization denial before real client work.

## Known MVP limitations

- Generation runs inside one Edge Function request. Records and UI states are durable, but there is no external queue worker; platform execution limits apply to long jobs.
- User cancellation is prepared in the lifecycle but not exposed because provider cancellation and a durable worker are not yet consistently available.
- Canvas autosave uses optimistic scene-version checks, not real-time multiplayer merge semantics.
- React Flow Community provides the viewport, selection, edges, resize handles, controls, and minimap. LV-owned code provides semantic nodes, grouping, ordering, duplicate/copy/paste/delete, undo/redo, persistence, and selection export.
- Export is client-side at visible 2× quality. PDF wraps the lossless PNG render; a server rendering service is future work.
- Structured decisions and version tables are implemented. The first UI surfaces generation lineage/usage but a full visual parent-comparison slider and restore UI remain phase two.
- Video works from pictures already on the canvas: no script-to-scenes planning, fixed character voices, stitched final cut or editing export yet. No public client portal, masking, advanced vector editing, Figma/Adobe sync, autonomous agents, billing, marketplace, or mobile app is included.

## Recommended phase two

Add a durable job queue with cancellation/webhooks, signed-upload completion Edge Function with server raster inspection, server exports and direction-summary templates, full version compare/restore, trash/retention controls, granular member management UI, comments and presence, context summarization for very large projects, final provider billing reconciliation, administrative usage reporting, and authenticated Playwright coverage against staging.

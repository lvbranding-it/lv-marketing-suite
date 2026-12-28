# Social Publisher deployment and operations

The internal vertical slice lives at `/social-publisher`. It supports Meta
account discovery, separate Facebook and Instagram content, approval, UTC-backed
scheduling, independent channel jobs, controlled retries, and audit history.

## Apply and deploy

Apply `supabase/migrations/20260922120000_social_publisher.sql`, then deploy:

```sh
npx supabase functions deploy social-meta-oauth social-publish social-instagram-feed --project-ref kgdeqwjuspiqraxrlcew
```

Configure server-only Edge Function secrets:

```sh
npx supabase secrets set \
  META_APP_ID=... \
  META_APP_SECRET=... \
  META_LOGIN_CONFIG_ID=... \
  META_GRAPH_VERSION=v25.0 \
  SOCIAL_TOKEN_ENCRYPTION_KEY=... \
  SOCIAL_PUBLISHER_WORKER_SECRET=... \
  APP_URL=https://marketing.lvbranding.com \
  --project-ref kgdeqwjuspiqraxrlcew
```

Use a randomly generated value of at least 32 characters for both social
secrets. `SOCIAL_TOKEN_ENCRYPTION_KEY` encrypts Meta tokens with AES-GCM before
database storage. The browser roles have no grants on token tables.

`META_LOGIN_CONFIG_ID` is optional. When set, the login sends that Facebook
Login for Business configuration instead of the permission list, as Meta
recommends; without it, the permissions below are requested directly.

## Meta app setup

The app ("LV Social Publisher") is a Business app using Facebook Login for
Business. It needs three use cases; others only add review requirements:

- **Manage everything on your Page**: `pages_show_list`, `pages_read_engagement`,
  `pages_manage_posts`, `business_management`
- **Manage messaging & content on Instagram**, set up under *API setup with
  Facebook login* (not *Instagram login*, whose `instagram_business_*`
  permissions, app ID and secret this code does not use):
  `instagram_basic`, `instagram_content_publish`
- **Create & manage ads with Marketing API**: `ads_management`, `ads_read`.
  Meta requires these to publish to Instagram when someone's role on the
  linked Page comes through a Business Portfolio.

In Facebook Login for Business:

- **Settings**: add this exact Valid OAuth Redirect URI:

  ```text
  https://kgdeqwjuspiqraxrlcew.supabase.co/functions/v1/social-meta-oauth
  ```

- **Configurations**: create one with token type *User access token* and the
  eight permissions above; its ID is `META_LOGIN_CONFIG_ID`.

In App settings > Basic: app icon, category, privacy policy URL and a data
deletion URL (instructions page or callback). These are required to publish.

Access: whoever clicks Connect Meta needs a role on the app (App roles) and
must manage the Pages in Meta Business Suite; each Instagram account must be a
professional account linked to its Page, and the Page must have completed Page
Publishing Authorization if Meta asks for it. Meta allows 100 API-published
Instagram posts per account in any 24 hours. With Standard Access, which needs no
App Review or business verification, only people with an app role can connect.
Letting anyone else connect needs Advanced Access, App Review and business
verification.

App mode: while the app is unpublished, anything it posts is visible only to
people with a role on the app. Publish the app before posting for real; test
posts made before then become public when it is published, so delete them.

## Creative Board

The Creative Board tab shows one Instagram account's profile grid: the posts
already online with the planned ones on top, where they will land. The online
posts come from `social-instagram-feed`, which reads the profile and its media
with `instagram_basic` for members of the workspace. It is read-only, and it
rebuilds Meta's answer field by field because the original carries the access
token in its next-page link (`_shared/instagram-feed.ts`). The order, and how a
post published here is matched to the one on Instagram, are in
`src/lib/instagramGrid.ts`. When Instagram cannot be read, the board shows the
posts made here and says why. Instagram does not report pinned posts.

## Write with BOSS

The composer's "Write with BOSS" panel calls `social-writer`, which writes the
internal title, the Facebook caption and the Instagram caption (with hashtags)
for the chosen destinations. It fills the composer's own fields: nothing is
saved, scheduled or published until a person does it, and Undo brings back what
was there before.

For each draft BOSS reads:

- the idea or script typed in the panel, the goal and the language;
- up to 10 pictures, shrunk in the browser, including the text on carousel
  slides. For a video it sees only the cover, so paste the script;
- the brand's recent captions, from posts made here and from Instagram;
- the strategy document of the client project linked to the brand. Owners and
  admins choose it once in the panel (`social_accounts.project_id`). A brand
  without a project still works, from its captions alone.

Apply `supabase/migrations/20261228170000_social_brand_project.sql` before
deploying the function, which reads that column:

```sh
npx supabase functions deploy social-writer --project-ref kgdeqwjuspiqraxrlcew
```

The prompt and the reply format are in `_shared/social-writer.ts`. Each draft is
logged in `branch_usage_events` as `social_writer`, with its cost.

## Recurring worker

`20261001200000_social_publisher_worker.sql` installs the one-minute `pg_cron`
task that publishes queued posts. It needs one Vault entry, created in the SQL
editor with the same value as the `SOCIAL_PUBLISHER_WORKER_SECRET` Edge
Function secret:

```sql
select vault.create_secret('<SOCIAL_PUBLISHER_WORKER_SECRET value>', 'social_publisher_worker_secret');
```

The migration stops with an error if that entry is missing, and can be rerun.
(The first migration's version of this block wanted three entries, including
the service role key; none had been added, so it never installed the task.)

## Publishing behavior

- Every destination is a separate variant and queue job.
- Job leasing uses `FOR UPDATE SKIP LOCKED`; stale leases recover after ten minutes.
- Temporary Meta failures retry with bounded exponential backoff, up to five attempts.
- Authentication errors mark the account and connection as action required.
- Permanent and ambiguous errors require administrator review. Ambiguous failures
  do not retry automatically because Meta may have accepted the post before the
  response was lost.
- A recorded provider post ID prevents another publish attempt.
- Instagram creation-container IDs are persisted before `media_publish`.

## Controlled release checklist

1. Connect the LV Branding Meta Business Portfolio from the Connections tab.
2. Confirm one Facebook Page and linked professional Instagram account appear.
3. Enable approval-required workflow if desired.
4. Publish one image post to test accounts, then a carousel and Reel.
5. Confirm both channel IDs/permalinks and the audit timeline are retained.
6. Simulate a revoked token and verify that only the affected channel requests reconnection.
7. Review logs for redaction before enabling production destinations.

Facebook scheduling is executed by the same durable worker as Instagram. This
keeps the product's behavior consistent and makes per-channel recovery visible,
while all timestamps remain stored in UTC and displayed in America/Chicago.


## Calendar organization

Apply `supabase/migrations/20261210175136_social_calendar_categories.sql` before
releasing the updated frontend. It adds the nullable `social_posts.category`
column and the `social_reschedule_post` RPC; existing posts remain Unassigned.

- Choose one primary category in the composer or from a calendar entry's
  **Post options**. Calendar category changes do not reopen approved content.
  Duplicating a post carries its category into the new draft.
- Managers, admins, and owners can drag a scheduled entry to another day or
  choose **Move to date** in Post options (also available by keyboard/touch).
  Every channel moves by the same number of calendar days, preserving each
  channel's local time in the displayed workspace timezone.
- Moving keeps approval intact and validates all destinations, media, token
  lifetimes, and future times again. Queue and date changes commit together;
  a rejected move keeps the original schedule. Started, attempted, or published
  jobs cannot move. Stale calendar data must be refreshed before another move.
- Date grouping follows the displayed timezone, regardless of browser timezone.
  Nonexistent spring-forward times are rejected; repeated fall-back times use
  PostgreSQL's standard-time interpretation.
- The monthly content mix counts each dated post once across channels, includes
  Unassigned in its denominator, and excludes canceled posts. It follows the
  page's channel/status filters; the category filter only filters calendar cards.
  The six suggested targets total 95–100%; other categories have no fixed target.

Validation: `npx vitest run src/lib/socialCategories.test.ts src/lib/socialPublisher.test.ts supabase/tests/social-publisher.test.ts`
and `npx playwright test e2e/social-calendar.browser.ts`. Browser tests intercept
backend requests; database tests run the actual schema and RPC in PGlite.

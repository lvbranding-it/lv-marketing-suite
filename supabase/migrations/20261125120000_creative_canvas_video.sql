-- Creative Canvas video: animate a picture on the canvas into a clip.
--
-- fal becomes a provider. Its video jobs run in fal's queue for minutes, past
-- the request that started them, so each generation keeps where to ask about
-- its job (provider_job) and when it was last claimed and checked: fal's
-- callback and the page's periodic check can both try to finish a job, and
-- the claim keeps the clip from being stored twice.
--
-- Canvas storage holds the finished clips as MP4 (up to 300 MB) and, for the
-- character voices that come next, MP3 and WAV audio (up to 25 MB, like
-- pictures). The project-wide Storage upload limit in the Supabase dashboard
-- also applies, and caps every bucket below it.

begin;

alter table public.ai_generations drop constraint if exists ai_generations_provider_check;
alter table public.ai_generations add constraint ai_generations_provider_check
  check (provider in ('openai', 'google', 'anthropic', 'fal'));

alter table public.ai_generations
  add column if not exists provider_job jsonb,
  add column if not exists job_claimed_at timestamptz,
  add column if not exists job_checked_at timestamptz,
  add column if not exists job_attempts integer not null default 0;

alter table public.ai_generations drop constraint if exists ai_generations_job_attempts_check;
alter table public.ai_generations add constraint ai_generations_job_attempts_check check (job_attempts >= 0);

create index if not exists ai_generations_open_jobs_idx on public.ai_generations(canvas_id)
  where provider = 'fal' and status = 'processing';

alter table public.creative_assets drop constraint if exists creative_assets_mime_type_check;
alter table public.creative_assets add constraint creative_assets_mime_type_check
  check (mime_type in ('image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'audio/mpeg', 'audio/wav'));

alter table public.creative_assets drop constraint if exists creative_assets_extension_matches_mime;
alter table public.creative_assets add constraint creative_assets_extension_matches_mime check (
  (mime_type = 'image/png' and lower(storage_path) ~ '\.png$') or
  (mime_type = 'image/jpeg' and lower(storage_path) ~ '\.(jpg|jpeg)$') or
  (mime_type = 'image/webp' and lower(storage_path) ~ '\.webp$') or
  (mime_type = 'video/mp4' and lower(storage_path) ~ '\.mp4$') or
  (mime_type = 'audio/mpeg' and lower(storage_path) ~ '\.mp3$') or
  (mime_type = 'audio/wav' and lower(storage_path) ~ '\.wav$')
);

alter table public.creative_assets drop constraint if exists creative_assets_file_size_check;
alter table public.creative_assets add constraint creative_assets_file_size_check check (
  file_size > 0 and file_size <= case when mime_type = 'video/mp4' then 314572800 else 26214400 end
);

update storage.buckets
set file_size_limit = 314572800,
    allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'audio/mpeg', 'audio/wav']
where id = 'creative-canvas-assets';

commit;

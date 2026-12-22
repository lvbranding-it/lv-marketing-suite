-- Social Publisher: a cover image for a post's video, and a name for a Reel's
-- sound.
--
-- The cover is kept on the video's asset row in thumbnail_url, which has been
-- there unused since the first Social Publisher migration. social-publish
-- sends it to Instagram as a Reel's cover_url and to Facebook as the video's
-- thumbnail. audio_name is Instagram's name for a Reel's sound, shown instead
-- of "Original audio"; Instagram lets it be set only once.
--
-- Editing a post saves through social_save_post_edit, which named every column
-- it copied, so it is replaced here to carry both. Apply this before pushing
-- the site that sends them.

begin;

alter table public.social_post_variants
  add column if not exists audio_name text
    check (audio_name is null or char_length(audio_name) between 1 and 100);

-- Meta downloads the cover from this link, as it does the media.
alter table public.social_post_assets
  add constraint social_post_assets_thumbnail_url_check
    check (thumbnail_url is null or thumbnail_url ~ '^https://');

create or replace function public.social_save_post_edit(
  p_post_id uuid, p_fields jsonb, p_variants jsonb, p_assets jsonb,
  p_schedule boolean default false
) returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_post public.social_posts;
begin
  select * into v_post from public.social_posts where id = p_post_id for update;
  if v_post.id is null or not public.is_org_member(v_post.org_id) then
    raise exception using errcode = '42501', message = 'NOT_AUTHORIZED';
  end if;
  if jsonb_array_length(p_variants) is null or jsonb_array_length(p_variants) = 0 then
    raise exception using errcode = '22023', message = 'POST_VALIDATION_FAILED';
  end if;
  -- Reuse the existing role, publication and in-flight job guards.
  perform public.social_reopen_post(p_post_id);
  update public.social_posts set
    title = p_fields->>'title', internal_notes = p_fields->>'internal_notes',
    category = p_fields->>'category', scheduled_timezone = p_fields->>'scheduled_timezone'
  where id = p_post_id;
  delete from public.social_post_variants where social_post_id = p_post_id;
  insert into public.social_post_variants
    (id, org_id, social_post_id, social_account_id, platform, format, caption, link_url, scheduled_for_utc, audio_name)
  select x.id, v_post.org_id, p_post_id, x.social_account_id, x.platform,
    x.format, x.caption, x.link_url, x.scheduled_for_utc, nullif(btrim(x.audio_name), '')
  from jsonb_to_recordset(p_variants) as x(
    id uuid, social_account_id uuid, platform text, format text, caption text,
    link_url text, scheduled_for_utc timestamptz, audio_name text
  );
  -- Assets must belong to one of this edit's replacement variants.
  if exists (
    select 1 from jsonb_to_recordset(p_assets) as x(post_variant_id uuid)
    where not exists (select 1 from public.social_post_variants v
      where v.id = x.post_variant_id and v.social_post_id = p_post_id)
  ) then
    raise exception using errcode = '22023', message = 'POST_VALIDATION_FAILED';
  end if;
  insert into public.social_post_assets
    (org_id, post_variant_id, storage_path, public_url, position, media_type, mime_type, file_size_bytes, thumbnail_url)
  select v_post.org_id, x.post_variant_id, x.storage_path, x.public_url,
    x.position, x.media_type, x.mime_type, x.file_size_bytes, x.thumbnail_url
  from jsonb_to_recordset(p_assets) as x(
    post_variant_id uuid, storage_path text, public_url text, position integer,
    media_type text, mime_type text, file_size_bytes bigint, thumbnail_url text
  );
  if p_schedule then perform public.social_schedule_post(p_post_id); end if;
  return p_post_id;
end
$$;
revoke all on function public.social_save_post_edit(uuid,jsonb,jsonb,jsonb,boolean) from public;
grant execute on function public.social_save_post_edit(uuid,jsonb,jsonb,jsonb,boolean) to authenticated;

commit;

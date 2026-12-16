-- Replace existing channel variants without violating their account uniqueness.
-- Reopening, saving and scheduling share a transaction so failures preserve jobs.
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
    (id, org_id, social_post_id, social_account_id, platform, format, caption, link_url, scheduled_for_utc)
  select x.id, v_post.org_id, p_post_id, x.social_account_id, x.platform,
    x.format, x.caption, x.link_url, x.scheduled_for_utc
  from jsonb_to_recordset(p_variants) as x(
    id uuid, social_account_id uuid, platform text, format text, caption text,
    link_url text, scheduled_for_utc timestamptz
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
    (org_id, post_variant_id, storage_path, public_url, position, media_type, mime_type, file_size_bytes)
  select v_post.org_id, x.post_variant_id, x.storage_path, x.public_url,
    x.position, x.media_type, x.mime_type, x.file_size_bytes
  from jsonb_to_recordset(p_assets) as x(
    post_variant_id uuid, storage_path text, public_url text, position integer,
    media_type text, mime_type text, file_size_bytes bigint
  );
  if p_schedule then perform public.social_schedule_post(p_post_id); end if;
  return p_post_id;
end
$$;
revoke all on function public.social_save_post_edit(uuid,jsonb,jsonb,jsonb,boolean) from public;
grant execute on function public.social_save_post_edit(uuid,jsonb,jsonb,jsonb,boolean) to authenticated;

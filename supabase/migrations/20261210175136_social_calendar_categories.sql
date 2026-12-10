-- A single primary category makes the content mix additive. Existing posts stay unassigned.
alter table public.social_posts add column category text
  check (category in ('educational','entertainment','inspirational','promotional','social_proof','community',
    'behind_scenes','personal','trending','evergreen','collaboration','ugc'));

-- Queue writes require elevated privileges; authenticate and authorize explicitly.
-- Lock jobs before changing dates so the worker cannot lease the old schedule.
create or replace function public.social_reschedule_post(
  p_post_id uuid, p_anchor_variant_id uuid, p_target_date date, p_timezone text, p_expected_updated_at timestamptz
) returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_post public.social_posts;
  v_anchor timestamptz;
  v_days integer;
  v_count integer;
  v_before jsonb;
begin
  select * into v_post from public.social_posts where id = p_post_id for update;
  if auth.uid() is null or v_post.id is null or not coalesce(public.org_role(v_post.org_id) in ('owner','admin','manager'), false) then
    raise exception using errcode = '42501', message = 'NOT_AUTHORIZED';
  end if;
  if p_expected_updated_at is distinct from v_post.updated_at then
    raise exception using errcode = '22023', message = 'POST_CHANGED';
  end if;
  if p_target_date is null or p_timezone is null or not exists (select 1 from pg_catalog.pg_timezone_names where name = p_timezone) then
    raise exception using errcode = '22023', message = 'INVALID_CALENDAR_DATE';
  end if;
  perform j.id from public.social_publish_jobs j join public.social_post_variants v on v.id = j.post_variant_id
    where v.social_post_id = p_post_id order by j.id for update of j nowait;
  perform id from public.social_post_variants where social_post_id = p_post_id order by id for update;
  if v_post.workflow_status <> 'scheduled' or exists (
    select 1 from public.social_post_variants v where v.social_post_id = p_post_id and (
      v.publication_status <> 'scheduled' or v.provider_post_id is not null or v.provider_container_id is not null
      or v.scheduled_for_utc is null
      or not exists (select 1 from public.social_publish_jobs j where j.post_variant_id = v.id)
    )
  ) or exists (
    select 1 from public.social_publish_jobs j join public.social_post_variants v on v.id = j.post_variant_id
    where v.social_post_id = p_post_id and (j.status <> 'queued' or j.attempt_count <> 0)
  ) then
    raise exception using errcode = '22023', message = 'POST_NOT_MOVABLE';
  end if;
  select scheduled_for_utc into v_anchor from public.social_post_variants where id = p_anchor_variant_id and social_post_id = p_post_id;
  if v_anchor is null then raise exception using errcode = '22023', message = 'POST_NOT_MOVABLE'; end if;
  v_days := p_target_date - (v_anchor at time zone p_timezone)::date;
  if v_days = 0 then return 0; end if;
  -- Reject nonexistent daylight-saving clock times instead of silently changing the hour.
  if exists (
    select 1 from public.social_post_variants where social_post_id = p_post_id
    and (((scheduled_for_utc at time zone p_timezone) + v_days * interval '1 day') at time zone p_timezone) at time zone p_timezone
      <> (scheduled_for_utc at time zone p_timezone) + v_days * interval '1 day'
  ) then raise exception using errcode = '22023', message = 'INVALID_CALENDAR_TIME'; end if;
  select jsonb_agg(jsonb_build_object('variant_id', id, 'scheduled_for_utc', scheduled_for_utc)) into v_before
    from public.social_post_variants where social_post_id = p_post_id;
  delete from public.social_publish_jobs j using public.social_post_variants v where v.id = j.post_variant_id and v.social_post_id = p_post_id;
  update public.social_post_variants set scheduled_for_utc =
    ((scheduled_for_utc at time zone p_timezone) + v_days * interval '1 day') at time zone p_timezone
    where social_post_id = p_post_id;
  -- Content is unchanged: retain its approval, and reuse all connection/media/time validation.
  update public.social_posts set workflow_status = 'approved' where id = p_post_id;
  v_count := public.social_schedule_post(p_post_id);
  insert into public.social_activity_log(org_id, actor_user_id, entity_type, entity_id, action, metadata)
    values(v_post.org_id, auth.uid(), 'social_post', p_post_id, 'rescheduled',
      jsonb_build_object('previous', v_before, 'target_date', p_target_date, 'timezone', p_timezone));
  return v_count;
exception when lock_not_available then
  raise exception using errcode = '22023', message = 'POST_NOT_MOVABLE';
end $$;
revoke all on function public.social_reschedule_post(uuid, uuid, date, text, timestamptz) from public, anon;
grant execute on function public.social_reschedule_post(uuid, uuid, date, text, timestamptz) to authenticated;

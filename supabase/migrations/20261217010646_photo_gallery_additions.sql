-- Keep confirmed sessions intact while recording each later addition separately.
begin;

create table if not exists public.photo_selection_additions (
  photo_id uuid primary key references public.session_photos(id) on delete cascade,
  session_id uuid not null references public.photo_sessions(id) on delete cascade,
  amount numeric(10,2) not null check (amount >= 0),
  created_at timestamptz not null default now()
);
alter table public.photo_selection_additions enable row level security;
drop policy if exists additions_member_read on public.photo_selection_additions;
create policy additions_member_read on public.photo_selection_additions for select to authenticated
using (exists (select 1 from public.photo_sessions s where s.id = session_id and public.is_org_member(s.org_id)));
revoke all on public.photo_selection_additions from public, anon, authenticated;
grant select on public.photo_selection_additions to authenticated;
grant all on public.photo_selection_additions to service_role;

create or replace function public.set_client_photo_selection(p_token uuid, p_photo_id uuid, p_selected boolean)
returns text language plpgsql security definer set search_path = '' as $$
declare
  s public.photo_sessions;
  p public.session_photos;
  v_count integer;
  v_amount numeric := 0;
begin
  -- Serialize additions and finalization against this session.
  select * into s from public.photo_sessions where share_token = p_token for update;
  if s.id is null or s.status <> 'active' or p_selected is null then
    raise exception 'This selection is unavailable.' using errcode = 'P0001';
  end if;
  select * into p from public.session_photos where id = p_photo_id and session_id = s.id for update;
  if p.id is null then
    raise exception 'This photo is unavailable.' using errcode = 'P0001';
  end if;
  if s.finalized_at is not null then
    -- Confirmed work can be added to, but never removed by the client.
    if not p_selected then
      raise exception 'Confirmed photos cannot be removed. Please contact the studio.' using errcode = 'P0001';
    end if;
    if p.status <> 'not_selected' then return p.status::text; end if;
    select count(*) into v_count from public.session_photos where session_id = s.id and status <> 'not_selected';
    if s.charge_every_photo or (s.photo_limit > 0 and v_count >= s.photo_limit) then
      v_amount := s.extra_photo_price;
    end if;
    insert into public.photo_selection_additions(photo_id, session_id, amount)
      values (p.id, s.id, v_amount) on conflict (photo_id) do nothing;
  elsif p.status not in ('selected', 'not_selected') then
    raise exception 'This photo is already being processed.' using errcode = 'P0001';
  end if;
  update public.session_photos set
    status = (case when p_selected then 'selected' else 'not_selected' end)::public.photo_status,
    selection_round = s.current_round, updated_at = now()
  where id = p.id;
  -- Do not clear finalized_at or touch invoices: no repeat finalization/billing.
  return case when p_selected then 'selected' else 'not_selected' end;
end;
$$;
revoke all on function public.set_client_photo_selection(uuid,uuid,boolean) from public;
grant execute on function public.set_client_photo_selection(uuid,uuid,boolean) to anon, authenticated;

commit;

-- Photo sessions: a session can bill every photo the client picks, with no
-- package included. For a client who comes back for more photos after their
-- package was used up in an earlier session (Duplicate on the session page).
--
-- Apply this before deploying finalize-session and create-topup-invoice and
-- before pushing the site that sets it. Until a session turns it on, every
-- session bills exactly as before.

begin;

alter table public.photo_sessions
  add column if not exists charge_every_photo boolean not null default false;

comment on column public.photo_sessions.charge_every_photo is
  'Every photo the client picks is billed at extra_photo_price; photo_limit is not used.';

-- The client page reads its session through this function, so it says how the
-- photos are billed. Its result gains a column, which needs it dropped and
-- made again, with the same rights as before.
drop function if exists public.get_photo_session_by_token(uuid);

create function public.get_photo_session_by_token(p_token uuid)
returns table (
  id uuid,
  name text,
  client_name text,
  status text,
  photo_limit int,
  extra_photo_price numeric,
  allow_zip_download boolean,
  multi_round_enabled boolean,
  max_rounds int,
  current_round int,
  finalized_at timestamptz,
  wave_invoice_url text,
  deliverables_ready_at timestamptz,
  charge_every_photo boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select s.id, s.name, s.client_name, s.status::text,
         s.photo_limit, s.extra_photo_price, s.allow_zip_download,
         s.multi_round_enabled, s.max_rounds, s.current_round,
         s.finalized_at, s.wave_invoice_url, s.deliverables_ready_at,
         s.charge_every_photo
  from public.photo_sessions s
  where s.share_token = p_token
$$;

revoke all on function public.get_photo_session_by_token(uuid) from public;
grant execute on function public.get_photo_session_by_token(uuid) to anon, authenticated;

commit;

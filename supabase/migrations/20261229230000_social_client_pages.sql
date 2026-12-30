-- The page a client opens to see the results of the Master Planner, view only.
--
-- One per brand. Its link holds a secret, and it can also ask for a password.
-- `content` is the version the team last sent: the goal, the months and the copy
-- of posts that were approved or published by then. Dates and whether a post is
-- out come from the real posts each time the page opens.
--
-- Only the social-client function reads or writes this table. Nobody else can:
-- not visitors, and not the team, so a password's hash never reaches a browser.

begin;

create table if not exists public.social_client_pages (
  org_id uuid not null references public.organizations(id) on delete cascade,
  -- 'page:{facebook page id}' or 'account:{social account id}', like the planner's.
  brand_key text not null check (length(brand_key) between 6 and 120),
  -- The secret in the link. Empty while the page is turned off.
  token uuid unique,
  language text not null check (language in ('en', 'es')),
  password_hash text,
  -- Wrong passwords, counted from `tries_from`.
  tries integer not null default 0,
  tries_from timestamptz not null default now(),
  content jsonb not null check (jsonb_typeof(content) = 'object'),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  -- The client's Instagram as it was last read, so a visit does not ask Meta again.
  feed jsonb,
  feed_at timestamptz,
  primary key (org_id, brand_key)
);

alter table public.social_client_pages enable row level security;
revoke all on public.social_client_pages from public, anon, authenticated;
grant select, insert, update, delete on public.social_client_pages to service_role;

-- Counts a password before it is checked, so many at once cannot get past the
-- limit: 10 in 15 minutes. False means to wait.
create or replace function public.social_client_try(p_token uuid)
returns boolean
language plpgsql
set search_path = ''
as $$
begin
  update public.social_client_pages
    set tries = case when tries_from < now() - interval '15 minutes' then 1 else tries + 1 end,
        tries_from = case when tries_from < now() - interval '15 minutes' then now() else tries_from end
    where token = p_token and (tries < 10 or tries_from < now() - interval '15 minutes');
  return found;
end;
$$;
revoke all on function public.social_client_try(uuid) from public, anon, authenticated;
grant execute on function public.social_client_try(uuid) to service_role;

commit;

-- Accounts are by invitation only: a team, branch or portal invitation sent from
-- the Suite. Supabase keeps its own sign-up address open (portal clients opening
-- their first invitation use it), so the rule lives here, where every new account
-- passes. New accounts no longer get a workspace of their own either.

begin;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  -- LV Branding's workspace. Only its invitations count.
  v_agency constant uuid := '0122121e-5dec-446e-92b3-4e85b145910a';
  v_email constant text := lower(trim(new.email));
begin
  if not exists (
    select 1 from public.invitations
    where org_id = v_agency and lower(trim(invited_email)) = v_email
      and accepted_at is null and cancelled_at is null and expires_at > now()
    union all
    select 1 from public.branch_invitations
    where org_id = v_agency and lower(trim(invited_email)) = v_email
      and accepted_at is null and cancelled_at is null and expires_at > now()
    union all
    select 1 from public.portal_invitations
    where org_id = v_agency and lower(trim(invited_email)) = v_email
      and accepted_at is null and cancelled_at is null and expires_at > now()
  ) then
    raise exception using errcode = '42501', message = 'ACCOUNTS_ARE_BY_INVITATION_ONLY';
  end if;

  insert into public.profiles(id, full_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)));
  return new;
end
$$;

-- These let anyone, signed in or not, read every invitation with its secret link.
-- The invitation page does not need them: accept-invitation looks a link up itself.
drop policy if exists "public_can_read_invitation_by_token" on public.invitations;
drop policy if exists "public_can_read_branch_invitation_by_token" on public.branch_invitations;
revoke all on public.invitations, public.branch_invitations from anon;

commit;

-- Files clients send through an upload link could be read by every signed-in
-- account, portal ambassadors included. Only the team of the workspace that
-- received them can now, as with session photos and legal documents.
--
-- Files are stored under {org_id}/{request_id}/. Clients are not affected: they
-- upload with a one-time signature and never read from here.

begin;

-- Made in the dashboard, so no earlier migration has it.
drop policy if exists authenticated_read_client_uploads on storage.objects;
drop policy if exists "org members can read client uploads" on storage.objects;
create policy "org members can read client uploads" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'client-uploads'
    and (storage.foldername(name))[1] in (
      select org_id::text from public.team_members where user_id = auth.uid()
    )
  );

commit;

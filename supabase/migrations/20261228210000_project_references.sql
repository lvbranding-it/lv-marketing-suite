-- References BOSS uses for a client: the logo, the brand guide, product photos,
-- styles they like. Saved once per project and read in Agents, Skills and the
-- Social Publisher. Whoever can open the project can see and change them.
--
-- The file of a reference is always project-references/{project_id}/{id}. The path
-- is not a column on purpose: the server opens these files with full access, and a
-- path typed into a row could point at another client's file.

begin;

create table if not exists public.project_references (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  kind text not null default 'other' check (kind in ('logo', 'brand_guide', 'product', 'style', 'competitor', 'other')),
  title text not null check (length(title) between 1 and 160),
  note text not null default '' check (length(note) <= 500),
  mime_type text not null check (mime_type in ('image/jpeg', 'application/pdf', 'text/plain')),
  file_size integer not null check (file_size > 0),
  pages integer check (pages > 0),
  use_by_default boolean not null default true,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists project_references_project_idx on public.project_references(project_id, created_at);

alter table public.project_references enable row level security;
revoke all on public.project_references from anon, authenticated;
grant select, insert, delete on public.project_references to authenticated;
grant update (kind, title, note, use_by_default) on public.project_references to authenticated;
grant select on public.project_references to service_role;

-- The rules on projects decide which ones this person can see.
drop policy if exists project_references_with_project on public.project_references;
create policy project_references_with_project on public.project_references for all to authenticated
  using (exists (select 1 from public.projects p where p.id = project_references.project_id))
  with check (exists (select 1 from public.projects p where p.id = project_references.project_id));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('project-references', 'project-references', false, 15728640, array['image/jpeg', 'application/pdf', 'text/plain'])
on conflict (id) do nothing;

-- "objects.name" in full: projects has a name column too, and it would win.
drop policy if exists project_references_files_read on storage.objects;
create policy project_references_files_read on storage.objects for select to authenticated
  using (bucket_id = 'project-references' and exists (select 1 from public.projects p where p.id::text = (storage.foldername(objects.name))[1]));
drop policy if exists project_references_files_add on storage.objects;
create policy project_references_files_add on storage.objects for insert to authenticated
  with check (bucket_id = 'project-references' and exists (select 1 from public.projects p where p.id::text = (storage.foldername(objects.name))[1]));
drop policy if exists project_references_files_remove on storage.objects;
create policy project_references_files_remove on storage.objects for delete to authenticated
  using (bucket_id = 'project-references' and exists (select 1 from public.projects p where p.id::text = (storage.foldername(objects.name))[1]));

commit;

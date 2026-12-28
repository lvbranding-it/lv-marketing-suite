-- Social Publisher: the client project whose strategy document BOSS reads when
-- it writes a brand's captions in the composer.
--
-- A brand is a Facebook Page and its linked Instagram account, so both rows
-- carry the same project. Administrators choose it, under the update policy
-- that social_accounts already has. Apply this before deploying social-writer.

alter table public.social_accounts
  add column if not exists project_id uuid references public.projects(id) on delete set null;

create index if not exists social_accounts_project_id_idx on public.social_accounts(project_id);

comment on column public.social_accounts.project_id is
  'The client project BOSS reads when it writes this brand''s captions.';

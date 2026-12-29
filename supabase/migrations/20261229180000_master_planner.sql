-- The Master Planner: what a brand wants to say, and the pieces that say it.
--
-- A goal (a quarter, a year) holds monthly themes, and a theme holds batches of
-- days. A batch holds the pieces: one row per idea, with its copy for each
-- network. A piece becomes a real post in the composer and keeps a link to it.
-- Nothing here publishes, and the publishing tables are not changed.

begin;

-- What stays the same from one plan to the next for a brand. The key is the one
-- the calendar uses: 'page:{facebook page id}' or 'account:{social account id}'.
create table if not exists public.social_plan_brands (
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_key text not null check (length(brand_key) between 6 and 120),
  purpose text not null default '' check (length(purpose) <= 2000),
  -- How this brand writes, one rule per line. BOSS follows them in every piece.
  rules text not null default '' check (length(rules) <= 6000),
  -- The brand's own columns: [{"id", "label", "hint"}].
  columns jsonb not null default '[]' check (jsonb_typeof(columns) = 'array' and jsonb_array_length(columns) <= 6),
  networks text[] not null default '{instagram,facebook}' check (networks <@ array['instagram','facebook','youtube','tiktok','linkedin']),
  updated_at timestamptz not null default now(),
  primary key (org_id, brand_key)
);

create table if not exists public.social_plans (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  brand_key text not null check (length(brand_key) between 6 and 120),
  level text not null check (level in ('goal', 'theme', 'batch')),
  parent_id uuid,
  name text not null check (length(btrim(name)) between 1 and 160),
  objective text not null default '' check (length(objective) <= 4000),
  audience text not null default '' check (length(audience) <= 2000),
  message text not null default '' check (length(message) <= 2000),
  success text not null default '' check (length(success) <= 2000),
  -- For the team making the pieces: templates, music, what is paused.
  notes text not null default '' check (length(notes) <= 8000),
  networks text[] not null default '{instagram,facebook}' check (networks <@ array['instagram','facebook','youtube','tiktok','linkedin']),
  starts_on date not null,
  ends_on date not null,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_on >= starts_on and ends_on - starts_on <= 800),
  check (parent_id is distinct from id),
  unique (id, org_id),
  unique (id, org_id, brand_key),
  -- A plan sits only inside a plan of the same workspace and brand. Removing the
  -- one above keeps the ones below.
  foreign key (parent_id, org_id, brand_key) references public.social_plans(id, org_id, brand_key) on delete set null (parent_id)
);
create index if not exists social_plans_brand_idx on public.social_plans(org_id, brand_key, starts_on);
create index if not exists social_plans_parent_idx on public.social_plans(parent_id);

create table if not exists public.social_plan_items (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  plan_id uuid not null,
  day date not null,
  -- In the workspace's time zone, like the composer's.
  at time,
  type text not null default '' check (length(type) <= 80),
  theme text not null default '' check (length(theme) <= 300),
  category text check (category in ('educational','entertainment','inspirational','promotional','social_proof','community',
    'behind_scenes','personal','trending','evergreen','collaboration','ugc')),
  format text not null default 'reel' check (format in ('reel', 'carousel', 'image', 'text')),
  cover text not null default '' check (length(cover) <= 1000),
  needs_art boolean not null default false,
  on_screen_text text not null default '' check (length(on_screen_text) <= 6000),
  -- The brand's own columns: {column id: text}.
  extras jsonb not null default '{}' check (jsonb_typeof(extras) = 'object'),
  instagram_caption text not null default '' check (length(instagram_caption) <= 10000),
  facebook_caption text not null default '' check (length(facebook_caption) <= 20000),
  linkedin_caption text not null default '' check (length(linkedin_caption) <= 10000),
  youtube_title text not null default '' check (length(youtube_title) <= 300),
  youtube_description text not null default '' check (length(youtube_description) <= 10000),
  youtube_tags text not null default '' check (length(youtube_tags) <= 2000),
  youtube_playlist text not null default '' check (length(youtube_playlist) <= 200),
  tiktok_caption text not null default '' check (length(tiktok_caption) <= 10000),
  tiktok_cover text not null default '' check (length(tiktok_cover) <= 1000),
  -- Networks this app does not publish to, once the team has posted by hand.
  posted_on text[] not null default '{}' check (posted_on <@ array['youtube','tiktok','linkedin']),
  -- The post made from this piece. Deleting the post brings the piece back to the plan.
  post_id uuid references public.social_posts(id) on delete set null,
  -- Which networks have their copy, so progress can be counted without loading it.
  written text[] generated always as (array_remove(array[
    case when btrim(instagram_caption) <> '' then 'instagram' end,
    case when btrim(facebook_caption) <> '' then 'facebook' end,
    case when btrim(linkedin_caption) <> '' then 'linkedin' end,
    case when btrim(youtube_title) <> '' and btrim(youtube_description) <> '' then 'youtube' end,
    case when btrim(tiktok_caption) <> '' then 'tiktok' end
  ]::text[], null)) stored,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (plan_id, org_id) references public.social_plans(id, org_id) on delete cascade
);
create index if not exists social_plan_items_plan_idx on public.social_plan_items(plan_id, day, at);
create unique index if not exists social_plan_items_post_idx on public.social_plan_items(post_id) where post_id is not null;

drop trigger if exists social_plan_brands_updated_at on public.social_plan_brands;
create trigger social_plan_brands_updated_at before update on public.social_plan_brands
  for each row execute function public.update_updated_at_column();
drop trigger if exists social_plans_updated_at on public.social_plans;
create trigger social_plans_updated_at before update on public.social_plans
  for each row execute function public.update_updated_at_column();
drop trigger if exists social_plan_items_updated_at on public.social_plan_items;
create trigger social_plan_items_updated_at before update on public.social_plan_items
  for each row execute function public.update_updated_at_column();

alter table public.social_plan_brands enable row level security;
alter table public.social_plans enable row level security;
alter table public.social_plan_items enable row level security;
revoke all on public.social_plan_brands, public.social_plans, public.social_plan_items from anon, authenticated;
grant select, insert, update, delete on public.social_plan_brands, public.social_plans, public.social_plan_items to authenticated;
grant select on public.social_plan_brands, public.social_plans, public.social_plan_items to service_role;

-- The same people who can work on posts.
drop policy if exists social_plan_brands_team on public.social_plan_brands;
create policy social_plan_brands_team on public.social_plan_brands for all to authenticated
  using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));
drop policy if exists social_plans_team on public.social_plans;
create policy social_plans_team on public.social_plans for all to authenticated
  using (public.is_org_member(org_id)) with check (public.is_org_member(org_id));
drop policy if exists social_plan_items_team on public.social_plan_items;
create policy social_plan_items_team on public.social_plan_items for all to authenticated
  using (public.is_org_member(org_id))
  with check (public.is_org_member(org_id) and (post_id is null
    or exists (select 1 from public.social_posts p where p.id = social_plan_items.post_id and p.org_id = social_plan_items.org_id)));

commit;

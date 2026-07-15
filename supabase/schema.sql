-- Teostusjoonise esimene andmebaasiskeem.
-- Käivita kogu fail Supabase Dashboardi SQL Editoris ühe korraga.

create extension if not exists pgcrypto;

create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'editor' check (role in ('owner', 'editor', 'viewer')),
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create table if not exists public.documents (
  id uuid primary key,
  project_id uuid not null references public.projects(id) on delete cascade,
  name text not null,
  storage_path text not null unique,
  page_count integer not null check (page_count > 0),
  sort_order integer not null default 0,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create table if not exists public.revisions (
  id uuid primary key,
  project_id uuid not null references public.projects(id) on delete cascade,
  number integer not null,
  title text not null,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  unique (project_id, number)
);

create table if not exists public.entries (
  id uuid primary key,
  project_id uuid not null references public.projects(id) on delete cascade,
  revision_id uuid not null references public.revisions(id) on delete cascade,
  document_id uuid not null references public.documents(id) on delete cascade,
  page integer not null check (page > 0),
  code text not null,
  region jsonb not null,
  shapes jsonb not null default '[]'::jsonb,
  comment text not null default '',
  confirmed boolean not null default false,
  region_ready boolean not null default true,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.is_project_member(target_project uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.project_members
    where project_id = target_project and user_id = auth.uid()
  );
$$;

create or replace function public.can_edit_project(target_project uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.project_members
    where project_id = target_project and user_id = auth.uid() and role in ('owner', 'editor')
  );
$$;

create or replace function public.is_project_owner(target_project uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.project_members
    where project_id = target_project and user_id = auth.uid() and role = 'owner'
  );
$$;

create or replace function public.add_project_owner()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.project_members(project_id, user_id, role)
  select new.id, u.id, case when u.id = new.created_by then 'owner' else 'editor' end
  from auth.users u
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists project_owner_after_insert on public.projects;
create trigger project_owner_after_insert
after insert on public.projects
for each row execute function public.add_project_owner();

create or replace function public.add_new_user_to_projects()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.project_members(project_id, user_id, role)
  select p.id, new.id, 'editor'
  from public.projects p
  on conflict do nothing;
  return new;
end;
$$;

drop trigger if exists project_access_after_user_insert on auth.users;
create trigger project_access_after_user_insert
after insert on auth.users
for each row execute function public.add_new_user_to_projects();

-- Annab skeemi käivitamise hetkel olemasolevatele kasutajatele ligipääsu
-- olemasolevatele projektidele. Projekti looja jääb omanikuks.
insert into public.project_members(project_id, user_id, role)
select p.id, u.id, case when u.id = p.created_by then 'owner' else 'editor' end
from public.projects p
cross join auth.users u
on conflict (project_id, user_id) do nothing;

alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.documents enable row level security;
alter table public.revisions enable row level security;
alter table public.entries enable row level security;

drop policy if exists "projects_select" on public.projects;
create policy "projects_select" on public.projects for select to authenticated
using (public.is_project_member(id));
drop policy if exists "projects_insert" on public.projects;
create policy "projects_insert" on public.projects for insert to authenticated
with check (created_by = auth.uid());
drop policy if exists "projects_update" on public.projects;
create policy "projects_update" on public.projects for update to authenticated
using (public.can_edit_project(id)) with check (public.can_edit_project(id));
drop policy if exists "projects_delete" on public.projects;
create policy "projects_delete" on public.projects for delete to authenticated
using (public.is_project_owner(id));

drop policy if exists "members_select" on public.project_members;
create policy "members_select" on public.project_members for select to authenticated
using (public.is_project_member(project_id));
drop policy if exists "members_manage" on public.project_members;
create policy "members_manage" on public.project_members for all to authenticated
using (public.is_project_owner(project_id))
with check (public.is_project_owner(project_id));

drop policy if exists "documents_select" on public.documents;
create policy "documents_select" on public.documents for select to authenticated using (public.is_project_member(project_id));
drop policy if exists "documents_write" on public.documents;
create policy "documents_write" on public.documents for all to authenticated
using (public.can_edit_project(project_id)) with check (public.can_edit_project(project_id));

drop policy if exists "revisions_select" on public.revisions;
create policy "revisions_select" on public.revisions for select to authenticated using (public.is_project_member(project_id));
drop policy if exists "revisions_write" on public.revisions;
create policy "revisions_write" on public.revisions for all to authenticated
using (public.can_edit_project(project_id)) with check (public.can_edit_project(project_id));

drop policy if exists "entries_select" on public.entries;
create policy "entries_select" on public.entries for select to authenticated using (public.is_project_member(project_id));
drop policy if exists "entries_write" on public.entries;
create policy "entries_write" on public.entries for all to authenticated
using (public.can_edit_project(project_id)) with check (public.can_edit_project(project_id));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('drawings', 'drawings', false, 52428800, array['application/pdf'])
on conflict (id) do update set public = false, file_size_limit = 52428800, allowed_mime_types = array['application/pdf'];

drop policy if exists "drawings_select" on storage.objects;
create policy "drawings_select" on storage.objects for select to authenticated
using (bucket_id = 'drawings' and public.is_project_member((storage.foldername(name))[1]::uuid));
drop policy if exists "drawings_insert" on storage.objects;
create policy "drawings_insert" on storage.objects for insert to authenticated
with check (bucket_id = 'drawings' and public.can_edit_project((storage.foldername(name))[1]::uuid));
drop policy if exists "drawings_update" on storage.objects;
create policy "drawings_update" on storage.objects for update to authenticated
using (bucket_id = 'drawings' and public.can_edit_project((storage.foldername(name))[1]::uuid));
drop policy if exists "drawings_delete" on storage.objects;
create policy "drawings_delete" on storage.objects for delete to authenticated
using (bucket_id = 'drawings' and public.can_edit_project((storage.foldername(name))[1]::uuid));

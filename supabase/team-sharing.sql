-- Ühise tööruumi migratsioon olemasolevale Teostusjoonise projektile.
-- Kõik administraatori loodud Auth kasutajad saavad näha samu projekte.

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

insert into public.project_members(project_id, user_id, role)
select p.id, u.id, case when u.id = p.created_by then 'owner' else 'editor' end
from public.projects p
cross join auth.users u
on conflict (project_id, user_id) do nothing;

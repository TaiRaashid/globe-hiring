-- Keep bookmarks when a job expires. Only the live_jobs policy can expose its details.
create table public.orbit_saves (
  owner_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('job','company')),
  item_id text not null check (length(item_id) between 1 and 512),
  saved_at timestamptz not null default now(),
  primary key (owner_id,kind,item_id)
);
alter table public.orbit_saves enable row level security;
revoke all on public.orbit_saves from public, anon, authenticated;
grant select, delete on public.orbit_saves to authenticated;
grant insert(kind,item_id) on public.orbit_saves to authenticated;

create policy read_own on public.orbit_saves for select to authenticated
  using (owner_id = (select auth.uid()));
create policy remove_own on public.orbit_saves for delete to authenticated
  using (owner_id = (select auth.uid()));
create policy add_own on public.orbit_saves for insert to authenticated
  with check (owner_id = (select auth.uid()) and
    ((kind = 'company' and length(item_id) <= 253 and item_id ~ '^[a-z0-9][a-z0-9.-]*[.][a-z0-9-]+$')
     or (kind = 'job' and exists (select 1 from orbit.jobs j where j.id = item_id))));

create function public.orbit_saved_items()
returns table(kind text,item_id text,saved_at timestamptz,listing jsonb)
language sql stable security invoker set search_path = '' as $$
  select s.kind, s.item_id, s.saved_at,
    case when j.id is not null then jsonb_build_object(
      'id', j.id, 'title', j.title, 'company', j.company, 'company_id', j.company_id,
      'location_text', j.location_text, 'apply_url', j.apply_url, 'verified', j.verified
    ) end
  from public.orbit_saves s
  left join orbit.jobs j on s.kind='job' and s.item_id=j.id
  where s.owner_id = (select auth.uid())
  order by s.saved_at desc,s.kind,s.item_id
$$;
revoke all on function public.orbit_saved_items() from public, anon;
grant execute on function public.orbit_saved_items() to authenticated;

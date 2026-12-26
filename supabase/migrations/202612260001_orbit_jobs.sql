-- Keep this schema out of PostgREST's exposed schemas.
create schema orbit;
revoke all on schema orbit from public;
create table orbit.imports (
  id bigint generated always as identity primary key,
  imported_at timestamptz default now() not null,
  snapshot_at timestamptz not null,
  row_count integer not null check (row_count > 0)
);
create table orbit.jobs (
  id text primary key,
  company_id text not null,
  company text not null,
  title text not null,
  location_text text,
  workplace text not null,
  employment text not null,
  seniority text not null,
  india text not null,
  apply_url text not null check (apply_url like 'https://%'),
  source_url text not null check (source_url like 'https://%'),
  verified timestamptz not null,
  expires timestamptz,
  skills text not null,
  published boolean not null default false,
  search_doc tsvector generated always as
    (to_tsvector('simple', title || ' ' || company || ' ' ||
      coalesce(location_text,'') || ' ' || skills)) stored
);
create index orbit_search on orbit.jobs using gin(search_doc);
create index orbit_company on orbit.jobs(company_id, verified desc, id);
create index orbit_recent on orbit.jobs(verified desc, id);
alter table orbit.jobs enable row level security;
alter table orbit.imports enable row level security;
revoke all on all tables in schema orbit from public, anon, authenticated;
grant usage on schema orbit to anon, authenticated;
grant select on orbit.jobs to anon, authenticated;
create policy live_jobs on orbit.jobs for select to anon, authenticated
  using (published and verified >= now() - interval '14 days'
    and verified <= now() and (expires is null or expires > now()));

create function public.orbit_search_jobs(
  q text default '', employer text default null, remote_only boolean default false,
  india_only boolean default false, kind text default null, page integer default 0
) returns table (
  id text, company_id text, company text, title text, location_text text,
  workplace text, employment text, seniority text, india text,
  apply_url text, source_url text, verified timestamptz
) language sql stable security invoker set search_path = '' as $$
  select j.id,j.company_id,j.company,j.title,j.location_text,j.workplace,
    j.employment,j.seniority,j.india,j.apply_url,j.source_url,j.verified
  from orbit.jobs j
  where (employer is null or j.company_id = employer)
    and (not remote_only or j.workplace = 'remote')
    and (not india_only or j.india = 'eligible')
    and (kind is null or j.employment = kind)
    and (trim(q) = '' or j.search_doc @@ plainto_tsquery('simple', left(q,100)))
    and page between 0 and 1999
  order by j.verified desc, j.id limit 20 offset greatest(0, least(page,1999)) * 20
$$;
revoke execute on function public.orbit_search_jobs from public;
grant execute on function public.orbit_search_jobs to anon, authenticated;

-- Keep the existing 20-row endpoint available for older clients.
-- One extra result lets the UI disable Next without counting all matches.
create function public.orbit_jobs_page(
  page_size integer, page integer default 0, q text default '',
  employer text default null, remote_only boolean default false,
  india_only boolean default false, kind text default null
) returns table (
  id text, company_id text, company text, title text, location_text text,
  workplace text, employment text, seniority text, india text,
  apply_url text, source_url text, verified timestamptz
) language sql stable security invoker set search_path = '' as $$
  select j.id,j.company_id,j.company,j.title,j.location_text,j.workplace,
    j.employment,j.seniority,j.india,j.apply_url,j.source_url,j.verified
  from orbit.jobs j
  where page_size in (25,50,100) and page between 0 and 1999
    and (employer is null or j.company_id = employer)
    and (not remote_only or j.workplace = 'remote')
    and (not india_only or j.india = 'eligible')
    and (kind is null or j.employment = kind)
    and (trim(q) = '' or j.search_doc @@ plainto_tsquery('simple', left(q,100)))
  order by j.verified desc, j.id
  limit least(100,greatest(0,page_size)) + 1
  offset greatest(0,least(page,1999)) * least(100,greatest(0,page_size))
$$;
revoke execute on function public.orbit_jobs_page from public;
grant execute on function public.orbit_jobs_page to anon, authenticated;

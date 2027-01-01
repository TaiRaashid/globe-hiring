-- A single public posting with the same fields and visibility rules as search.
create function public.orbit_shared_job(job_id text)
returns table (
  id text, company_id text, company text, title text, location_text text,
  workplace text, employment text, seniority text, india text,
  apply_url text, source_url text, verified timestamptz
) language sql stable security invoker set search_path = '' as $$
  select j.id,j.company_id,j.company,j.title,j.location_text,j.workplace,
    j.employment,j.seniority,j.india,j.apply_url,j.source_url,j.verified
  from orbit.jobs j where j.id = job_id and length(job_id) between 1 and 512
$$;
revoke execute on function public.orbit_shared_job(text) from public;
grant execute on function public.orbit_shared_job(text) to anon, authenticated;

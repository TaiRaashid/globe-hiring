-- Detail is optional and fetched separately from list pages.
alter table orbit.jobs add column detail jsonb
  check (detail is null or jsonb_typeof(detail) = 'object');

create function public.orbit_job_detail(job_id text)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select j.detail from orbit.jobs j where j.id = job_id
$$;
revoke execute on function public.orbit_job_detail(text) from public;
grant execute on function public.orbit_job_detail(text) to anon, authenticated;

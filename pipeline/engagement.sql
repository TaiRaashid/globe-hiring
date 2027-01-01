-- Run privately in the Supabase SQL editor. No individual identifiers in results.
-- Current saves only. These figures exclude bookmarks that were later removed.
with accounts as (
  select id, created_at, last_sign_in_at from auth.users
  where deleted_at is null and not is_anonymous
), bookmarks as (
  select owner_id, count(*) filter(where kind='job') as jobs,
    count(*) filter(where kind='company') as companies
  from public.orbit_saves group by owner_id
)
select count(*) as accounts,
  count(*) filter(where created_at >= now() - interval '7 days') as new_accounts_7d,
  count(*) filter(where last_sign_in_at >= now() - interval '7 days') as signed_in_7d,
  count(b.owner_id) as accounts_with_saves,
  coalesce(sum(jobs),0) as saved_jobs,
  coalesce(sum(companies),0) as saved_companies
from accounts a left join bookmarks b on a.id=b.owner_id;

import {jobDetail} from "./detail.mjs";
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const companies = JSON.parse(readFileSync(new URL('../src/companies.json', import.meta.url)));
const names = new Map(companies.map(c => [c.id, c.name]));

function link(value) {
  const url = new URL(value);
  assert(url.protocol === 'https:' && !url.username && !url.password, 'Invalid job link');
  return url.href;
}

export function prepare(jobs) {
  assert(Array.isArray(jobs) && jobs.length, 'Empty snapshot');
  const ids = new Set();
  const links = new Set();
  return jobs.map(j => {
    const apply_url = link(j.applyUrl);
    assert(j.status === 'open' && names.has(j.companyId), 'Unknown employer or status');
    assert(typeof j.id === 'string' && j.id.trim() && typeof j.title === 'string' && j.title.trim());
    assert(!ids.has(j.id) && !links.has(apply_url), 'Duplicate posting');
    ids.add(j.id);
    links.add(apply_url);
    const verified = new Date(j.lastVerifiedAt);
    assert(j.lastVerifiedAt && verified.getTime() <= Date.now() + 300000, 'Invalid verification time');
    let expires = null;
    if (j.expiresAt) {
      const end = new Date(j.expiresAt);
      if (j.expiresAt.length === 10) end.setUTCDate(end.getUTCDate() + 1);
      expires = end.toISOString();
    }
    return {
      id: j.id, company_id: j.companyId, company: names.get(j.companyId),
      title: j.title, location_text: j.locationText, workplace: j.workplaceType,
      employment: j.employmentType, seniority: j.seniority, india: j.indiaEligibility,
      apply_url, source_url: link(j.sourceUrl), verified: verified.toISOString(), expires,
      detail: jobDetail(j),
      skills: [...(j.requiredSkills ?? []), ...(j.techStack ?? [])].join(' ')
    };
  });
}

// Caller owns the transaction. A rejected snapshot must roll back completely.
export async function publish(db, rows) {
  await db.query('lock table orbit.imports in exclusive mode');
  await db.query('create temporary table incoming as select * from orbit.jobs with no data');
  for (let i = 0; i < rows.length; i += 500) {
    await db.query(`insert into incoming select * from jsonb_populate_recordset(
      null::orbit.jobs, $1::jsonb)`, [JSON.stringify(rows.slice(i,i+500))]);
  }
  const { rows: [result] } = await db.query(`select
    count(*)::int as total,
    count(*) filter(where verified > now() - interval '14 days'
      and (expires is null or expires > now()))::int as fresh,
    (select row_count from orbit.imports order by id desc limit 1) as prior,
    max(verified) < (select max(snapshot_at) from orbit.imports) as older
    from incoming`);
  assert(result.fresh && result.fresh >= result.total * 0.8, 'Stale snapshot');
  assert(!result.older && result.total >= (result.prior ?? 0) * 0.8,
    'Older snapshot or unexpected drop in coverage');
  const fields = Object.keys(rows[0]);
  const columns = fields.join(',');
  await db.query(`update orbit.jobs j set published=false where published
    and not exists (select 1 from incoming i where i.id=j.id)`);
  await db.query(`insert into orbit.jobs as j (${columns},published)
    select ${columns},true from incoming
    on conflict (id) do update set
    ${fields.slice(1).map(f => f+'=excluded.'+f).join(',')},published=true
    where excluded.verified >= j.verified`);
  await db.query('insert into orbit.imports(snapshot_at,row_count) select max(verified),count(*) from incoming');
  await db.query('drop table pg_temp.incoming');
  return result;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {values,positionals} = parseArgs({allowPositionals:true,options:{publish:{type:'boolean'}}});
  assert(positionals.length === 1, 'Provide the full jobs.json path');
  const rows = prepare(JSON.parse(readFileSync(positionals[0], 'utf8')));
  console.log('Validated', rows.length, 'postings');
  if (values.publish) {
    const {Client} = await import('pg');
    const connectionString = process.env.ORBIT_DATABASE_URL;
    assert(connectionString && !new URL(connectionString).search, 'Set a private database URL without query parameters');
    const db = new Client({connectionString, ssl:{rejectUnauthorized:true}});
    await db.connect();
    try {
      await db.query('begin');
      const result = await publish(db, rows);
      await db.query('commit');
      console.log('Published snapshot', result);
    } catch (error) {
      await db.query('rollback');
      throw error;
    } finally {
      await db.end();
    }
  }
}

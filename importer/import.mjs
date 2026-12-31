import {jobDetail} from "./detail.mjs";
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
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

// Absence alone is never evidence of closure.
export function reviewChanges(rows, changes) {
  assert(Array.isArray(changes), 'Expected collector changes array');
  const incoming = new Set(rows.map(row => row.id));
  const seen = new Set();
  const closed = [];
  const missing = new Map();
  for (const c of changes) {
    assert(['added','changed','missing','confirmed-closed'].includes(c.change), 'Unknown change');
    assert(names.has(c.companyId) && typeof c.jobId === 'string' &&
      c.jobId.startsWith(c.companyId + ':') && !seen.has(c.jobId), 'Invalid change identity');
    seen.add(c.jobId);
    const open = c.change === 'added' || c.change === 'changed';
    assert(incoming.has(c.jobId) === open, 'Changes disagree with jobs');
    if (c.change === 'missing') {
      missing.set(c.companyId, (missing.get(c.companyId) ?? 0) + 1);
    }
    if (c.change === 'confirmed-closed') {
      const date = Date.parse(c.detectedAt);
      assert(typeof c.reason === 'string' && c.reason.trim() && date <= Date.now()+300000,
        'Invalid closure evidence');
      closed.push({id:c.jobId, company_id:c.companyId, detected:new Date(date).toISOString()});
    }
  }
  return {closed, missing};
}

// Caller owns the transaction. A rejected snapshot must roll back completely.
export async function publish(db, rows, changes = []) {
  const {closed} = reviewChanges(rows, changes);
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
  const removed = await db.query(`update orbit.jobs j set published=false
    from jsonb_to_recordset($1::jsonb) as c(id text, company_id text, detected timestamptz)
    where j.published and j.id=c.id and j.company_id=c.company_id
      and j.verified < c.detected`, [JSON.stringify(closed)]);
  result.confirmedClosed = removed.rowCount ?? removed.affectedRows;
  const {rows:[held]} = await db.query(`select count(*)::int as retained
    from orbit.jobs j where j.published and not exists
    (select 1 from incoming i where i.id=j.id)`);
  result.retained = held.retained;
  await db.query(`insert into orbit.jobs as j (${columns},published)
    select ${columns},true from incoming
    on conflict (id) do update set
    ${fields.slice(1).map(f => f+'=excluded.'+f).join(',')},published=true
    where excluded.verified > j.verified or (j.published and excluded.verified = j.verified)`);
  await db.query('insert into orbit.imports(snapshot_at,row_count) select max(verified),count(*) from incoming');
  await db.query('drop table pg_temp.incoming');
  return result;
}

// Never treat a failed local receipt as a failed database transaction.
export function recordPublication(folder, started, result) {
  const history = join(folder, 'orbit-review', 'history');
  const stamp = started.toISOString();
  const receipt = {mode:'publish', startedAt:stamp, status:'passed',
    durationSeconds:(Date.now()-started.getTime())/1000, jobs:result.total,
    retained:result.retained, confirmedClosed:result.confirmedClosed, fresh:result.fresh};
  mkdirSync(history, {recursive:true});
  writeFileSync(join(history, stamp.replace(/[-:.Z]/g,'')+'000Z.json'),
    JSON.stringify(receipt), {flag:'wx'});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {values,positionals} = parseArgs({allowPositionals:true,options:{publish:{type:'boolean'},changes:{type:'string'}}});
  assert(positionals.length === 1, 'Provide the full jobs.json path');
  const rows = prepare(JSON.parse(readFileSync(positionals[0], 'utf8')));
  console.log('Validated', rows.length, 'postings');
  if (values.publish) assert(values.changes, 'Publication requires --changes PATH to matching changes.json');
  const changes = values.changes ? JSON.parse(readFileSync(values.changes, 'utf8')) : [];
  const {closed, missing} = reviewChanges(rows, changes);
  if (values.changes) {
    console.log('Confirmed closures:',closed.length,'Missing:',[...missing.values()].reduce((a,b)=>a+b,0));
    console.log('Largest missing counts:',[...missing].sort((a,b)=>b[1]-a[1]).slice(0,10));
  }
  if (values.publish) {
    const started = new Date();
    const {Client} = await import('pg');
    const connectionString = process.env.ORBIT_DATABASE_URL;
    assert(connectionString && !new URL(connectionString).search, 'Set a private database URL without query parameters');
    const db = new Client({connectionString, ssl:{rejectUnauthorized:true}});
    await db.connect();
    try {
      await db.query('begin');
      const result = await publish(db, rows, changes);
      await db.query('commit');
      console.log('Published snapshot', result);
      try {
        recordPublication(dirname(positionals[0]), started, result);
      } catch {
        console.warn('Database committed. Local receipt unavailable. Check orbit.imports before retrying.');
      }
    } catch (error) {
      await db.query('rollback');
      throw error;
    } finally {
      await db.end();
    }
  }
}

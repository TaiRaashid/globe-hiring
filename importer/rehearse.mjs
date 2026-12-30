// Offline rehearsal against the collector's last export, never the live database.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join, basename} from 'node:path';
import {gunzipSync} from 'node:zlib';
import {PGlite} from '@electric-sql/pglite';
import {prepare, publish, reviewChanges} from './import.mjs';

const folder = process.argv[2];
assert(folder, 'Pass the private collector folder');
const read = path => JSON.parse(readFileSync(join(folder,path),'utf8').replace(/^\uFEFF/,''));
const release = read('state/last-release.json');
assert(release.snapshot && basename(release.snapshot) === release.snapshot,
  'Previous snapshot unavailable. Do not export again before comparing.');
const prior = prepare(JSON.parse(gunzipSync(readFileSync(
  join(folder,'state','snapshots',release.snapshot))).toString('utf8')));
const rows = prepare(read('jobs.json'));
const changes = read('changes.json');
const validation = read('validation-report.json');
assert(validation.ok && validation.counts.jobs === rows.length &&
  validation.counts.changeRows === changes.length && release.jobs === prior.length,
  'Check export and validation counts');
const {closed, missing} = reviewChanges(rows, changes);
const old = new Map(prior.map(r=>[r.id,r]));
const current = new Set(rows.map(r=>r.id));
const gone = prior.filter(r=>!current.has(r.id));
const byId = new Map(changes.map(c=>[c.jobId,c]));
assert(gone.every(r=>['missing','confirmed-closed'].includes(byId.get(r.id)?.change)),
  'Unexplained omissions. Compare against the correct baseline.');
assert(rows.every(r=>old.has(r.id) || byId.get(r.id)?.change==='added'),
  'Unexplained additions');
const expired = new Map();
for (const c of changes) {
  if (c.change !== 'missing') continue;
  const previous = old.get(c.jobId);
  assert(previous && previous.company_id===c.companyId, 'Missing ID absent from previous export');
  if (previous.expires && Date.parse(previous.expires)<=Date.parse(c.detectedAt)) {
    expired.set(c.companyId,(expired.get(c.companyId)??0)+1);
  }
}
console.log('Previous export:',release.exportedAt,'Incoming:',rows.length,'Closure records:',closed.length);
console.table([...missing].sort((a,b)=>b[1]-a[1]).slice(0,20).map(([company,count])=>({
  company,missing:count,expiredAtCheck:expired.get(company)??0,unexplained:count-(expired.get(company)??0)
})));
const db = new PGlite();
try {
  await db.exec('create role anon; create role authenticated;');
  for (const file of ['202612260001_orbit_jobs.sql','202612280001_orbit_jobs_page.sql','202612280002_job_detail.sql']) {
    await db.exec(readFileSync(new URL('../supabase/migrations/'+file,import.meta.url),'utf8'));
  }
  await db.transaction(tx=>publish(tx,prior));
  const result = await db.transaction(tx=>publish(tx,rows,changes));
  const saved = new Map((await db.query('select id,verified from orbit.jobs where published')).rows.map(r=>[r.id,r]));
  for (const r of gone) {
    if (byId.get(r.id).change==='missing') {
      assert.equal(saved.get(r.id)?.verified.toISOString(),r.verified,'Lost or re-dated missing job');
    }
  }
  assert(rows.every(r=>saved.has(r.id)), 'Incoming job missing after import');
  console.log('Offline rehearsal passed. Retained:',result.retained,'Unpublished:',result.confirmedClosed);
} finally {
  await db.close();
}

import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { prepare, publish } from './import.mjs';

const db = new PGlite();
await db.exec('create role anon; create role authenticated;');
await db.exec(readFileSync(new URL('../supabase/migrations/202612260001_orbit_jobs.sql', import.meta.url),'utf8'));
const sample = {id:'sample',companyId:'stripe.com',title:'Python Developer',status:'open',
  applyUrl:'https://example.org/apply',sourceUrl:'https://example.org/job',
  workplaceType:'remote',indiaEligibility:'eligible',employmentType:'full-time',
  seniority:'entry',lastVerifiedAt:new Date(Date.now()-10000).toISOString()};
assert.throws(()=>prepare([sample,sample]));
assert.throws(()=>prepare([{...sample,applyUrl:'javascript:void(0)'}]));
const rows = prepare(process.argv[2] ? JSON.parse(readFileSync(process.argv[2],'utf8')) : [sample]);
const run = batch => db.transaction(tx=>publish(tx,batch));
console.log(await run(rows));
await run(rows);
await assert.rejects(run([]));
assert.equal((await db.query('select count(*)::int n from orbit.jobs')).rows[0].n,rows.length);
await db.exec('set role anon');
const find = async(page)=> (await db.query('select * from public.orbit_search_jobs(remote_only=>true,india_only=>true,page=>$1)',[page])).rows;
const a=await find(0), b=await find(1);
assert(a.length && a.length<=20 && a.every(j=>j.india==='eligible' && j.workplace==='remote'));
assert(!b.some(j=>a.some(r=>r.id===j.id)));
await assert.rejects(db.query('delete from orbit.jobs'));
await assert.rejects(db.query('select * from orbit.imports'));
await db.exec("reset role; update orbit.jobs set verified=now()-interval '15 days'; set role authenticated");
assert.equal((await find(0)).length,0);
await db.close();
console.log('Import, replay, rollback, permissions, pagination and expiry passed');

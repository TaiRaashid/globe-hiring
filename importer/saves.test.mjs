import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const db = new PGlite();
const alice = "11111111-1111-4111-8111-111111111111";
const bob = "22222222-2222-4222-8222-222222222222";
await db.exec(`
  create role anon; create role authenticated;
  create schema auth;
  create table auth.users(id uuid primary key);
  insert into auth.users values ('${alice}'), ('${bob}');
  create function auth.uid() returns uuid language sql stable as
    $$ select current_setting('test.uid', true)::uuid $$;
  grant usage on schema auth to authenticated;
`);
const migrations = new URL("../supabase/migrations/", import.meta.url);
for (const name of readdirSync(migrations).filter(n=>n.endsWith(".sql")).sort()) {
  await db.exec(readFileSync(new URL(name,migrations),"utf8"));
}
await db.exec(`insert into orbit.jobs(id,company_id,company,title,workplace,employment,seniority,india,apply_url,source_url,verified,skills,published)
values ('j1','one.test','One','Engineer','remote','full','entry','eligible','https://one.test/apply','https://one.test',now(),'SQL',true);
set role anon;`);
const list = async () => (await db.query('select * from public.orbit_saved_items()')).rows;
const save = (kind,id) => db.query('insert into public.orbit_saves(kind,item_id) values($1,$2)',[kind,id]);
const shared = async () => (await db.query("select id from public.orbit_shared_job('j1')")).rows;
assert.deepEqual(await shared(),[{id:"j1"}]);
await assert.rejects(list(),{code:'42501'});
await assert.rejects(save('job','j1'),{code:'42501'});
await db.exec(`reset role; set role authenticated; set test.uid='${alice}'`);
await save('job','j1');
await save('company','one.test');
await assert.rejects(save('company','one.test'),{code:'23505'});
await assert.rejects(save('job','unknown'),{code:'42501'});
assert.equal((await list()).find(s=>s.kind==='job').listing.title,'Engineer');
await db.exec(`set test.uid='${bob}'`);
assert.equal((await list()).length,0);
assert.equal((await db.query('delete from public.orbit_saves returning *')).rows.length,0);
await assert.rejects(db.exec(`insert into public.orbit_saves(owner_id,kind,item_id) values ('${alice}','company','two.test')`),{code:'42501'});
await save('company','one.test');
await db.exec(`reset role; update orbit.jobs set published=false; set role authenticated; set test.uid='${alice}'`);
assert.deepEqual(await shared(),[]);
assert.equal((await list()).length,2);
assert.equal((await list()).find(s=>s.kind==='job').listing,null);
await db.exec("delete from public.orbit_saves where kind='job'");
assert.equal((await list()).length,1);
await db.exec(`reset role; delete from auth.users where id='${alice}'`);
assert.equal((await db.query("select owner_id from public.orbit_saves")).rows[0].owner_id,bob);
await db.close();
console.log('Passed guest denial, owner isolation, deduplication, expiry, removal and user deletion');

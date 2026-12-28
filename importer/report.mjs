// Read-only, local coverage report. Uses the same validation as publication.
import { readFileSync } from 'node:fs';
import { prepare } from './import.mjs';

const filename = process.argv[2];
if (!filename) throw new Error('Provide the jobs.json path');
const jobs = prepare(JSON.parse(readFileSync(filename, 'utf8')));
const has = field => jobs.filter(j => j.detail[field]?.length).length;
const enriched = jobs.filter(j => Object.keys(j.detail).length).length;
console.table({
  postings: jobs.length,
  employers: new Set(jobs.map(j => j.company_id)).size,
  withDetails: enriched,
  withoutDetails: jobs.length - enriched,
  responsibilities: has('responsibilities'),
  requiredSkills: has('requiredSkills'),
  preferredSkills: has('preferredSkills'),
  education: has('education'),
  languages: has('languages'),
});

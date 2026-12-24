import {readFileSync,writeFileSync,existsSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const read=f=>JSON.parse(readFileSync(f,'utf8').replace(/^\uFEFF/,''))
const save=(f,d)=>writeFileSync(f,JSON.stringify(d,null,2))
const atlas=read('atlas.json')
const domain=s=>{try{const u=new URL(s);return /^https?:$/.test(u.protocol)&&!u.username&&!u.password&&u.hostname.includes('.')?u.hostname.toLowerCase().replace(/^www\./,''):''}catch{return ''}}
const norm=s=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
const [cmd='prepare',arg]=process.argv.slice(2)
const unique=rows=>{
  const domains=new Set(),names=new Set()
  return rows.filter(r=>{
    const d=domain(r.website),n=norm(r.name)
    if(!n||!d||domains.has(d)||names.has(n))return false
    domains.add(d);names.add(n);return true
  })
}
function validate(r){
 if(!r.name?.trim()||!domain(r.website)||!domain(r.evidence)||!r.city?.trim()||!r.country?.trim())throw Error('Name, website, HQ evidence URL, city and country required')
 if(!Number.isFinite(r.lat)||!Number.isFinite(r.lon)||Math.abs(r.lat)>90||Math.abs(r.lon)>180||(!r.lat&&!r.lon))throw Error('Check HQ coordinates')
 if(r.linkedin&&!/^(?:[a-z]+\.)?linkedin\.com$/.test(domain(r.linkedin)))throw Error('Check LinkedIn URL')
 for(const k of ['fundingMn','valuationMn','employees','founded'])if(r[k]!=null&&(!Number.isFinite(r[k])||r[k]<0||!Number.isSafeInteger(k.endsWith('Mn')?Math.round(r[k]*1e6):r[k])))throw Error('Check '+k)
 if(r.founded!=null&&(r.founded<1||r.founded>new Date().getFullYear()))throw Error('Check year')
 if(!r.startup||!r.reviewed||/^(public|listed|acquired|inactive|closed)$/i.test(r.stage?.trim()))throw Error('Only reviewed independent startups')
}
if(cmd==='test'){
 const {default:a}=await import('node:assert/strict')
 a.equal(unique(atlas).length,40);a.equal(atlas.filter(x=>x.stage==='Public').length,9)
 a.equal(unique([...atlas,{...atlas[0],name:'Alias'}]).length,40)
 const ok={...atlas[0],city:'Test',country:'Test',lat:1,lon:2,evidence:'https://example.org',reviewed:true,startup:true}
 validate(ok)
 for(const bad of [{lat:91},{lat:0,lon:0},{stage:'Public'},{reviewed:false},{website:'javascript:void(0)'},{fundingMn:-1},{evidence:''}])a.throws(()=>validate({...ok,...bad}))
 console.log('Workbook, identity and input checks passed')
}else if(['prepare','discover','local'].includes(cmd)){
 let rows=existsSync('queue.json')?read('queue.json'):atlas
 if(cmd==='local'){
  const {config}=await import('dotenv');config({path:'../.env'})
  if(!process.env.DATABASE_URL)throw Error('Missing DATABASE_URL')
  const {createDatabase}=await import('@globe-hiring/database')
  const {client:db}=createDatabase(process.env.DATABASE_URL)
  try{
   const local=await db`select c.name,c.website_url,s.external_id,s.external_url,s.raw_data from companies c join company_source_records s on s.company_id=c.id join data_sources d on d.id=s.source_id where d.key='ycombinator' and c.verification_status='unverified' and s.raw_data->>'status'='Active' order by c.name,c.id`
   rows=unique([...rows,...local.filter(x=>x.external_id&&x.external_id!=='64'&&!x.raw_data.nonprofit).map(x=>({key:'yc-'+x.external_id,name:x.name,website:x.website_url,source:x.external_url,tagline:x.raw_data.one_liner,industries:x.raw_data.industries?.join(', '),employees:x.raw_data.team_size,hq:x.raw_data.all_locations,batch:x.raw_data.batch}))])
  }finally{await db.end()}
 }
 if(cmd==='discover'){
  try{
   const {fetchYcCandidatePage}=await import('../dist/services/ycombinator.js')
   const page=await fetchYcCandidatePage(500,Number(arg||0))
   const active=page.candidates.filter(c=>c.status==='Active'&&c.websiteUrl&&!c.rawData.nonprofit&&c.ycId!==64)
   rows=unique([...rows,...active.map(c=>({key:'yc-'+c.ycId,source:c.externalUrl,name:c.name,website:c.websiteUrl,tagline:c.oneLiner||c.description,industries:c.industries.join(', '),employees:c.teamSize,hq:c.locations.join('; '),hiring:c.isHiring?'YC hiring signal':'Unknown',batch:c.batch}))])
   console.log('Next upstream offset',page.nextOffset)
  }catch(e){console.error('Discovery stopped. Existing queue retained. Check source access or prepare manually.',e.message);process.exitCode=1}
 }
 save('queue.json',rows)
 writeFileSync('review.html',readFileSync('template.html','utf8').replace('/*QUEUE*/',()=>JSON.stringify(rows).replaceAll('<','\\u003c')))
 console.log(rows.length,'candidates in review.html')
}else if(['check','apply','count'].includes(cmd)){
 const {config}=await import('dotenv'); config({path:'../.env'})
 if(!process.env.DATABASE_URL)throw Error('Missing apps/api/.env DATABASE_URL')
 const {createDatabase}=await import('@globe-hiring/database')
 const {client:db}=createDatabase(process.env.DATABASE_URL)
 try{
 if(cmd!=='count'){
 const queue=read('queue.json'), input=read(arg||'reviewed.json').filter(r=>r.reviewed)
 if(new Set(input.map(x=>x.key)).size!==input.length)throw Error('Duplicate review keys')
 if(!input.length||input.length>150||unique(input).length!==input.length)throw Error('Select 1–150 reviewed records with distinct names and domains')
 for(const r of input){try{validate(r)}catch(e){throw Error(r.name+' — '+e.message)}}
 await db.begin(async sql=>{
 if(cmd==='apply'){
 await sql`lock table companies, company_source_records in share row exclusive mode`
 await sql`insert into data_sources(key,name,kind,enabled) values ('startup-map-v1','Startup map review','manual',false) on conflict(key) do nothing`
 }
 const list=await sql`select c.id,c.name,c.website_url,c.verification_status,s.normalized_domain,s.external_id,d.key from companies c left join company_source_records s on s.company_id=c.id left join data_sources d on d.id=s.source_id`
 let inserted=0
 for(const r of input){
 const origin=queue.find(x=>x.key===r.key)
 if(!origin)throw Error('Unknown queue key '+r.key)
 const host=domain(r.website),yc=r.key.startsWith('yc-')?r.key.slice(3):null
 const hits=list.filter(x=>domain(x.website_url)===host||x.normalized_domain===host||norm(x.name)===norm(r.name)||(x.key==='startup-map-v1'&&x.external_id===r.key)||(yc&&x.key==='ycombinator'&&x.external_id===yc))
 const old=hits[0]
 if(old&&(new Set(hits.map(x=>x.id)).size!==1||domain(old.website_url)!==host||norm(old.name)!==norm(r.name)||old.verification_status==='rejected'||list.some(x=>x.id===old.id&&x.key==='startup-map-v1'))){console.log('Skip existing/conflict',r.name);continue}
 if(old&&old.verification_status==='verified'){console.log('Skip previously verified, unverify manually before enrollment',r.name);continue}
 const id=old?.id||randomUUID()
 if(old){
 const [loc]=await sql`select latitude,longitude from company_locations where company_id=${id} and is_headquarters`
 if(loc&&(loc.latitude!==r.lat||loc.longitude!==r.lon)){console.log('Skip HQ conflict',r.name);continue}
 }
 console.log(old?'Link':'Create',r.name)
 if(cmd==='check')continue
 if(!old)await sql`insert into companies(id,slug,name,website_url,description,founded_year,team_size_label,funding_stage,funding_total,funding_valuation,verification_status) values(${id},${'startup-'+id},${r.name},${r.website},${r.tagline||''},${r.founded??null},${r.employees==null?null:String(r.employees)},${r.stage||null},${Math.round((r.fundingMn||0)*1e6)},${r.valuationMn==null?null:Math.round(r.valuationMn*1e6)},'unverified')`
 if(old)await sql`update companies set description=coalesce(nullif(description,''),${r.tagline||''}), funding_stage=coalesce(funding_stage,${r.stage||null}),funding_total=case when funding_total=0 then ${Math.round((r.fundingMn||0)*1e6)} else funding_total end,funding_valuation=coalesce(funding_valuation,${r.valuationMn==null?null:Math.round(r.valuationMn*1e6)}),founded_year=coalesce(founded_year,${r.founded??null}),team_size_label=coalesce(team_size_label,${r.employees==null?null:String(r.employees)}),updated_at=now() where id=${id}`
 await sql`insert into company_locations(company_id,city,country,latitude,longitude,is_headquarters) values(${id},${r.city},${r.country},${r.lat},${r.lon},true) on conflict do nothing`
 for(const label of (r.industries||'').split(',').map(x=>x.trim()).filter(Boolean)){
 const slug=label.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')
 if(!slug)continue
 await sql`insert into industries(name,slug) values(${label},${slug}) on conflict do nothing`
 await sql`insert into company_industries(company_id,industry_id) select ${id},id from industries where slug=${slug} or name=${label} on conflict do nothing`
 }
 await sql`insert into company_source_records(company_id,source_id,external_id,external_url,normalized_domain,raw_data) select ${id},id,${r.key},${r.evidence},${host},${sql.json({origin,profile:r,reviewedAt:new Date().toISOString()})} from data_sources where key='startup-map-v1'`
 inserted++
 }
 if(cmd==='apply')await sql`insert into ingestion_runs(source_id,run_type,status,records_fetched,records_inserted,records_skipped,finished_at) select id,'startup_enrollment','succeeded',${input.length},${inserted},${input.length-inserted},now() from data_sources where key='startup-map-v1'`
 })
 }
 console.table(await db`select c.verification_status,count(distinct c.id) as enrolled,count(distinct c.id) filter(where c.verification_status='verified' and l.latitude between -90 and 90 and l.longitude between -180 and 180 and (l.latitude<>0 or l.longitude<>0)) as map_ready from companies c join company_source_records s on c.id=s.company_id join data_sources d on s.source_id=d.id left join company_locations l on c.id=l.company_id and l.is_headquarters where d.key='startup-map-v1' group by 1`)
 }finally{await db.end()}
}else throw Error('Use prepare, discover, check, apply, count or test')

// Read-only Wikidata suggestions. Never infer a street address from city coordinates.
import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
process.chdir(fileURLToPath(new URL('.',import.meta.url)))
const queue=JSON.parse(readFileSync('queue.json'))
const ua=process.env.WIKIDATA_USER_AGENT
if(!ua)throw Error('Set WIKIDATA_USER_AGENT with your project contact first')
async function api(params){
 await new Promise(r=>setTimeout(r,1100))
 const res=await fetch('https://www.wikidata.org/w/api.php?'+new URLSearchParams({...params,format:'json',maxlag:'5'}),{headers:{'User-Agent':ua},signal:AbortSignal.timeout(20000)})
 if(!res.ok||!res.headers.get('content-type')?.includes('json'))throw Error('HTTP '+res.status+' or challenge')
 const j=await res.json();if(j.error)throw Error(j.error.code);return j
}
const values=(x,p)=>(x?.claims?.[p]||[]).filter(c=>c.rank!=='deprecated'&&!c.qualifiers?.P582).map(c=>c.mainsnak?.datavalue?.value).filter(v=>v!=null)
const host=s=>{try{return new URL(s).hostname.toLowerCase().replace(/^www\./,'')}catch{return ''}}
const entities=async ids=>ids.length?Object.values((await api({action:'wbgetentities',ids:ids.join('|'),props:'claims|labels|descriptions',languages:'en'})).entities):[]
for(const row of queue.filter(r=>!r.checked).slice(0,Number(process.argv[2]||40))){
 try{
 const search=await api({action:'wbsearchentities',language:'en',search:row.name,limit:'4'})
 const matches=(await entities(search.search.map(x=>x.id))).filter(x=>values(x,'P856').some(url=>host(url)===host(row.website)))
 if(matches.length===1){
 const x=matches[0],hq=values(x,'P159'),year=values(x,'P571')[0]
 const linked=await entities([...new Set(['P159','P112','P452','P17'].flatMap(p=>values(x,p).map(v=>v.id)).filter(Boolean))].slice(0,45))
 const entity=id=>linked.find(y=>y.id===id)
 const names=p=>values(x,p).map(v=>entity(v.id)?.labels?.en?.value).filter(Boolean).join(', ')
 const coord=hq.length===1?values(entity(hq[0].id),'P625')[0]:null
 row.suggestion={reference:'https://www.wikidata.org/wiki/'+x.id,industry:names('P452'),founders:names('P112'),country:names('P17'),hq:names('P159'),placeCenterOnly:coord?[coord.latitude,coord.longitude]:null,description:x.descriptions?.en?.value,year:year?.precision>=9?year.time?.slice(1,5):null,linkedin:values(x,'P4264')[0]}
 }else row.suggestion={note:'No unique domain match. Review manually.'}
 row.checked=true;writeFileSync('queue.json',JSON.stringify(queue,null,2));console.log(row.name,row.suggestion.reference||'manual')
 }catch(e){console.warn('Paused at',row.name,e.message,'Review manually or retry later.');process.exitCode=1;break}
}

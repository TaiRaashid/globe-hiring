import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import assert from 'node:assert/strict'
const fields={},el=()=>({append(){},replaceChildren(){}})
const scope={Option:class {},document:{getElementById:k=>fields[k]??=el(),createElement:el}}
const js=readFileSync(new URL('review.html',import.meta.url),'utf8').split('<script>')[1].split('</script>')[0]
vm.runInNewContext(js,scope)
assert.equal(fields.progress.textContent,'1 / 40')
fields.next.onclick();assert.match(fields.site.href,/cred.club/)
fields.startup.checked=true;fields.startup.onchange()
fields.reviewed.checked=true;fields.reviewed.onchange()
assert.match(fields.count.textContent,/^1 /)
fields.prev.onclick();assert.equal(fields.reviewed.checked,false)
fields.next.onclick();assert.equal(fields.reviewed.checked,true)
console.log('Offline review smoke checks passed')

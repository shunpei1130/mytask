import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshness, health, validate, planRows } from '../docs/status.mjs'

const day='2026-12-28', tomorrow='2026-12-29'
const ts=(d,h)=>d+'T'+h+':00+09:00'
const slots=Array.from({length:16},(_,i)=>({time:i%2?'19:00':'11:00',account:'actor'+(i>>1),series:['シリーズ']}))
const exempt=slots.slice(0,2).map(s=>({...s,day:tomorrow,title:'先行予約',verifiedStage:'filed'}))
const calendar={slots,exempt}
const entries=slots.map((s,i)=>({...s,version:'version'+i,folder:'folder'+i,goal:'保存',series:'シリーズ',title:'作品'+i,
  media:'https://drive.google.com/drive/folders/folder'+i,rev:0,score:null,note:'',keep:[],change:[]}))

test('Only invalid entries or ambiguous slots are withheld',()=>{
  const review={day,entries:structuredClone(entries)}
  review.entries[2].media='https://example.test/invalid'
  review.entries.push({...entries[3]})
  const r=validate({day,calendar,review})
  assert.equal(r.entries.length,14)
  assert.equal(r.reviewIssues,3)
  assert.equal(validate({day:tomorrow,calendar,review:{entries}}).entries.length,14)
  assert.equal(validate({day,calendar,review:{entries:null}}).reviewFailed,true)
  assert.equal(validate({day,calendar,plan:{slots:[null]},alert:{items:[null]}}).planFailed,true)
})

test('Pre-booked items count once even before the afternoon ledger arrives',()=>{
  const r=planRows(calendar,tomorrow,null)
  assert.equal(r.length,2)
  assert.ok(r.every(x=>x.stage==='filed'))
  const rows=planRows(calendar,tomorrow,{slots:slots.map((s,i)=>({...s,stage:i===0?'published':'pending'}))})
  assert.equal(rows.length,16)
  assert.equal(rows.filter(x=>x.stage==='filed').length,1)
  assert.equal(rows[0].stage,'published')
  assert.equal(planRows(calendar,day,null).length,0)
  assert.equal(planRows({slots,exempt:exempt.map(x=>({...x,verifiedStage:null}))},tomorrow,null).length,0)
})

test('A preflight does not count as a scheduled run, and old pages do not create alarms',()=>{
  const data={day,calendar,run:{preflight:{checkedAt:ts(day,'11:00')}}}
  assert.deepEqual(health(data,ts(day,'15:29')),[])
  assert.match(health(data,ts(day,'15:30'))[0][0],/開始/)
  assert.deepEqual(health(data,ts(tomorrow,'15:31')),[])
  data.run.afternoon={startedAt:ts(day,'15:01')}
  assert.match(health(data,ts(day,'15:31'))[0][0],/揃って/)
  data.plan={slots,updatedAt:ts(day,'16:30')}
  assert.deepEqual(health(data,ts(day,'17:31')),[])
  assert.match(health(data,ts(day,'18:31'))[0][0],/2時間/)
  data.run.afternoon.finishedAt=ts(day,'17:50')
  assert.deepEqual(health(data,ts(day,'18:31')),[])
  assert.deepEqual(health({...data,day:tomorrow},ts(tomorrow,'08:29')),[])
  assert.match(health({...data,day:tomorrow},ts(tomorrow,'08:30'))[0][0],/メール/)
  data.run.morning={state:'sent'}
  assert.deepEqual(health({...data,day:tomorrow},ts(tomorrow,'08:30')),[])
})

test('Distinguish an unknown send result from a pending response or missing move',()=>{
  const now=ts(day,'17:30')
  const row={stage:'sending',time:'11:00',updatedAt:ts(day,'16:30')}
  assert.match(freshness(row,tomorrow,now),/再送は保留/)
  assert.match(freshness({...row,stage:'sent'},tomorrow,now),/返信/)
  assert.match(freshness({...row,stage:'confirmed'},tomorrow,now),/保管先/)
  assert.equal(freshness({...row,stage:'filed'},tomorrow,now),null)
  assert.equal(freshness({...row,pause:{}},tomorrow,now),null)
  assert.match(freshness({...row,stage:'creating'},day,now),/予定時刻/)
})

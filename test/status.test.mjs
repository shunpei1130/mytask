import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshness, health, validate, planRows, bookingStatus, bookingAlerts, studioObservation } from '../docs/status.mjs'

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
  assert.deepEqual(health({...data,day:tomorrow},ts(tomorrow,'09:29')),[])
  assert.match(health({...data,day:tomorrow},ts(tomorrow,'09:30'))[0][0],/メール/)
  data.run.morning={state:'sent'}
  assert.deepEqual(health({...data,day:tomorrow},ts(tomorrow,'09:30')),[])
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

const jan='2027-01-01', dec='2026-12-31'
const cal={slots:slots.map((s,i)=>({...s,account:i<2?'dachill_club':s.account,slot:i%2?'02':'01',
  time:i===2?'08:00':s.time,name:i===2?'遠征モビー':s.account})),exempt:[]}
const planFor=(d,stage)=>({day:d,slots:cal.slots.map(s=>({...s,stage}))})
const report=(r,result='empty')=>({slot:jan+'/'+r.account+'/'+r.time,result,reportedAt:ts(jan,'06:58')})
test('Studio observations keep empty, inaccessible and missing slots separate from verified bookings',()=>{
  const p=planFor(jan,'planned'),now=ts(jan,'07:05')
  const [a,b,c,d,e]=p.slots
  a.studioCheck=report(a,'unavailable')
  b.studioCheck=report(b)
  c.studioCheck=report(c)
  d.studioCheck=report(d)
  d.stage='sent'
  e.studioCheck=report(e)
  e.stage='filed'
  const counts=bookingStatus(cal,jan,p,now)
  assert.deepEqual(counts.studio,{empty:2,unavailable:1})
  assert.equal(counts.confirmed,1)
  assert.equal(counts.waiting,1)
  const [alert]=bookingAlerts({day:jan,calendar:cal,todayPlan:p},now)
  assert.match(alert.detail,/2枠が空きでした。1枠はStudioで確認できませんでした/)
  assert.equal(studioObservation(c,jan,now).result,'empty')
  assert.equal(studioObservation({...c,claim:'held'},jan,now),null)
  assert.equal(studioObservation({...c,advance:true},jan,now),null)
  p.slots.push({...c})
  assert.deepEqual(bookingStatus(cal,jan,p,now).studio,{empty:1,unavailable:1})
})
test('Untrusted, stale, wrong-account or future observations cannot report an empty slot',()=>{
  const r=planFor(jan,'pending').slots[2],now=ts(jan,'09:00')
  for(const marks of [{slot:jan+'/other/08:00'},{result:'confirmed'},{reportedAt:'bad'},
    {reportedAt:ts(jan,'08:01')},{reportedAt:ts('2026-12-30','23:59')},{reportedAt:ts('2026-12-32','05:30')}]){
    assert.equal(studioObservation({...r,studioCheck:{...report(r),...marks}},jan,now),null)
  }
  assert.equal(studioObservation({...r,studioCheck:report(r)},jan,ts(jan,'06:00')),null)
  assert.equal(studioObservation({...r,studioCheck:report(r)},dec,now),null)
  assert.equal(studioObservation({...r,studioCheck:report(r)},jan,now).result,'empty')
})
test('A completed job with unfinished reservations stays visible across midnight JST',()=>{
  const plan=planFor(jan,'planned')
  for(const [i,r] of plan.slots.entries()){
    if(i<2)r.stage='pending'
    else {r.pause={owner:true};if(i<4)r.stage='creating'}
  }
  const run={afternoon:{finishedAt:ts(dec,'16:39'),state:'paused'}}
  const old={calendar:cal,day:dec,run,plan,todayPlan:planFor(dec,'filed')}
  const [warning]=bookingAlerts(old,ts(dec,'16:40'))
  assert.match(warning.title,/明日の予約確認 0\/16枠.*保留 14枠/)
  assert.equal(bookingAlerts(old,ts(jan,'00:00')).length,0)
  const today={calendar:cal,day:jan,todayPlan:plan}
  const [gap]=bookingAlerts(today,ts(jan,'04:12'))
  assert.match(gap.title,/今日の予約確認 0\/16枠/)
  assert.match(gap.detail,/08:00の遠征モビー.*14枠.*PC開始待ち 2枠/)
  assert.match(bookingAlerts(today,ts(jan,'08:00'))[0].detail,/過ぎた1枠は照合のみ/)
  assert.equal(bookingAlerts({...today,todayPlan:planFor(jan,'confirmed')},ts(jan,'05:00')).length,0)
})
test('Send claims, ID confirmation and published posts stay separate; past times never become next',()=>{
  const p=planFor(jan,'filed')
  for(const [i,stage] of ['confirmed','published','sending','sent','ready','ready'].entries())p.slots[i].stage=stage
  p.slots[4].claim='already-held'
  const now=ts(jan,'11:00')
  const s=bookingStatus(cal,jan,p,now)
  assert.deepEqual([s.confirmed,s.published,s.waiting,s.ready,s.elapsed,s.next.time],[12,1,3,1,2,'19:00'])
  const [alert]=bookingAlerts({calendar:cal,day:jan,todayPlan:p},now)
  assert.match(alert.detail,/再送しません/)
  assert.equal(bookingStatus(cal,jan,p,ts(jan,'23:50')).next,null)
})
test('Missing, failed, mismatched and duplicate data are not proof of a booking or a vacancy',()=>{
  const now=ts(jan,'07:00')
  const data={day:jan,calendar:cal,todayPlanFailed:true}
  assert.match(bookingAlerts(data,now)[0].title,/照合できません/)
  assert.equal(bookingStatus(cal,jan,null,now).unknown,16)
  assert.equal(bookingStatus(cal,jan,planFor(dec,'filed'),now).unknown,16)
  const p=planFor(jan,'filed')
  p.slots.push({...p.slots[1]})
  p.slots[3].slot='01'
  assert.equal(bookingStatus(cal,jan,p,now).unknown,2)
  const checked=validate({calendar:cal,day:jan,todayPlan:p})
  assert.equal(checked.todayPlanFailed,true)
  assert.equal(checked.todayPlan.slots.length,14)
  assert.equal(bookingStatus(calendar,tomorrow,null,ts(day,'16:00')).confirmed,2)
  assert.equal(bookingAlerts({calendar:cal,day:jan,todayPlan:planFor(jan,'filed'),
    plan:planFor('2027-01-02','pending'),run:{afternoon:{startedAt:ts(jan,'15:02')}}},ts(jan,'15:20')).length,0)
})

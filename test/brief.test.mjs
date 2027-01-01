import test from 'node:test'
import assert from 'node:assert/strict'
import {brief,wanted} from '../ops/brief.mjs'
import {slotId} from '../docs/core.mjs'
import {pcNotice} from '../docs/status.mjs'
import {morning,bookingLine} from '../ops/daily.mjs'
import {checkBooking} from '../ops/check-booking.mjs'
const day='2026-12-29',before='2026-12-28'
const slots=Array.from({length:16},(_,i)=>({account:i<2?'dachill_club':'team_'+Math.floor(i/2),slot:i%2?'02':'01',time:i%2?'19:00':'11:00',series:['枠']}))
const calendar={slots,exempt:[[day,0],[day,1],['2026-12-30',0]].map(([day,i])=>({day,...slots[i]}))}
const review={...slots[2],title:'原稿',goal:'保存',series:'枠',folder:'testfolder',version:'drive:testfolder',
  media:'https://drive.google.com/drive/folders/testfolder',rev:1,score:4,note:'評価メモ',keep:[],change:[],updatedAt:day+'T08:14:00+09:00'}
const owner={owner:true,target:'本人',reason:'確認',next:'ログイン'}
const today='2027-01-01',now=today+'T09:01:23+09:00'
function mixedChecks(){
  const doc={day:today,slots:slots.map((s,i)=>({...s,stage:i<2?'pending':'planned',
    studioCheck:{slot:today+'/'+slotId(s),reportedAt:today+'T06:58:22+09:00',result:i<6?'unavailable':'empty'}}))}
  return doc
}

test('朝の集計とメールは同じ行を使い、空き10・確認不能6の取り違えを拒否',async()=>{
  const plan=mixedChecks()
  const line=bookingLine(today,calendar,plan,now)
  assert.match(line,/予約確認 0\/16枠。.*10枠が空きでした。6枠はStudioで確認できませんでした/)
  const m=morning(today,calendar,null,[],'verified_absent',null,plan,now)
  assert.equal(m.body.split('\n')[1],line)
  assert.doesNotThrow(()=>checkBooking(m.body.replaceAll('\n','\r\n'),today,line))
  for(const b of [m.body.replace('10枠','11枠').replace('6枠は','5枠は'),
    m.body.replace('予約確認 0','予約確認 1'),m.body.replace(today,'2027-01-02'),
    m.body+'\n空き確認11枠、照合できず5枠。',m.body+'\n'+line]){
    assert.throws(()=>checkBooking(b,today,line))
  }
  const snapshot=await brief('morning',today,make({['plans/'+today+'.json']:plan}))
  assert.equal(snapshot.bookingLine,bookingLine(today,calendar,plan))
})

test('照合後に依頼した枠や予約が成立した枠を空きに含めない',()=>{
  const plan=mixedChecks()
  for(const [i,stage] of ['sending','sent','confirmed','filed','published'].entries())plan.slots[6+i].stage=stage
  const line=bookingLine(today,calendar,plan,now)
  assert.match(line,/予約確認 3\/16枠。.*5枠が空きでした。6枠はStudioで確認できませんでした。.*確認待ち2枠/)
  assert.match(bookingLine(today,calendar,plan,today+'T20:00:00+09:00'),/過ぎた13枠は照合のみ/)
})

test('欠損や重複は空き件数を推定せず集計不能と知らせる',()=>{
  const plan=mixedChecks()
  const repeated=structuredClone(plan)
  repeated.slots[1]=repeated.slots[0]
  for(const v of [null,undefined,repeated,{day:before,slots:plan.slots},{...plan,slots:plan.slots.slice(1)}]){
    assert.equal(bookingLine(today,calendar,v,now),'予約状況は集計できませんでした。各枠の記録を確認してください。')
  }
})
const make=(extra={},bad=[])=>async name=>{
  if(bad.includes(name))throw Error('unavailable')
  return ({'calendar.json':calendar,'tasks.json':{items:[{status:'完了',title:'済'},{status:'対応待ち',title:'作業',next:'確認'}]},
    'attention.json':{items:[owner,{...owner,resolvedAt:day},{...owner,owner:false}]},
    ['reviews/'+day+'.json']:{day,entries:[review]},...extra})[name]??null
}

test('朝は翌日分だけを案内。先行3本は除外し、レビュー対象と混同しない',async()=>{
  const lead=await brief('morning',before,make())
  assert.equal(lead.windows,null)
  const first=await brief('morning',day,make())
  assert.equal(first.expected,14)
  assert.deepEqual(first.windows.times,['19:00'])
  assert.equal(first.windows.phrase,'ダチルPC 2026-12-30')
  const full=await brief('morning','2026-12-30',make())
  assert.equal(full.expected,15)
  assert.deepEqual(full.windows.times,['11:00','19:00'])
  assert.equal(full.windows.phrase,'ダチルPC 2026-12-31')
  const yearEnd=pcNotice('2026-12-31',calendar,null)
  assert.equal(yearEnd.phrase,'ダチルPC 2027-01-01')
  const email=morning(day,calendar,null,[],'verified_absent',null)
  assert.ok(email.body.startsWith(email.link+'\n'))
  assert.ok(email.body.includes(first.windows.next))
  assert.ok(!email.body.includes('11:00'))
})

test('PCで既に着手・保留・照合した枠の再開を二重で促さない',async()=>{
  const path='plans/2026-12-30.json'
  const plan=(...rows)=>({day:'2026-12-30',slots:rows.map(r=>({...slots[1],environment:'windows',stage:'planned',...r}))})
  const run=async p=>(await brief('morning',day,make({[path]:p}))).windows
  assert.deepEqual((await run(plan({}))).times,['19:00'])
  for(const stage of ['creating','created','checked','ready','sending','sent','confirmed','filed','published'])
    assert.equal(await run(plan({stage})),null)
  for(const prop of [{claim:'seen'},{version:'original'},{pause:owner}])assert.equal(await run(plan(prop)),null)
  const mixed=pcNotice('2026-12-30',calendar,{day:'2026-12-31',slots:[
    {...slots[0],environment:'windows',stage:'filed'},{...slots[1],environment:'windows',stage:'pending'}]})
  assert.deepEqual(mixed.times,['19:00'])
  for(const item of [await run(plan({},{})),await run(plan({environment:'cloud'})),await run(plan()),
    (await brief('morning',day,make({},[path]))).windows]){
    assert.equal(item.verify,true)
    assert.equal(item.phrase,undefined)
  }
  const pause=await brief('morning',day,make({[path]:plan({pause:owner})}))
  assert.equal(pause.owners.length,1)
  assert.ok(pause.owners[0].target.includes('2026-12-30 dachill_club/19:00'))
})

test('朝は本人要対応だけを統合し、登録数、未登録、前日未入力を分離。送信済みは照合のみ',async()=>{
  const data=await brief('morning',day,make({
    ['runs/'+day+'.json']:{day,morning:{state:'sent'}},
    ['plans/'+day+'.json']:{day,slots:[{...slots[2],pause:owner}]},
    ['reviews/'+before+'.json']:{day:before,entries:[{...review,rev:0,score:null,note:''}]}
  }))
  assert.equal(data.expected,14)
  assert.equal(data.registered,1)
  assert.equal(data.filled,1)
  assert.equal(data.missing.length,13)
  assert.equal(data.previousUnfilled,1)
  assert.deepEqual(data.owners,[{reason:owner.reason,next:owner.next,target:['本人',slotId(slots[2])]}])
  assert.equal(data.tasks.length,1)
  assert.equal(data.checkOnly,true)
  assert.equal(data.delivery,'sent')
  assert.ok(!JSON.stringify(data).includes('評価メモ'))
})
test('取得エラー・版の競合・重複を未入力や新規作成扱いしない',async()=>{
  const bad=['runs/'+day+'.json','reviews/'+day+'.json','feedback/'+day+'.json','metrics/'+day+'.json','plans/2026-12-30.json']
  const a=await brief('morning',day,make({},bad))
  assert.equal(a.delivery,'unknown');assert.ok(a.checkOnly);assert.equal(a.registered,null)
  const b=await brief('afternoon',day,make({},bad))
  assert.equal(b.changes,0);assert.equal(b.plan,'unavailable');assert.equal(b.metrics,'unavailable')
  const c=await brief('morning',day,make({['reviews/'+day+'.json']:{day,entries:[review,review]}}))
  assert.equal(c.registered,0);assert.equal(c.invalid,2)
  const d=await brief('afternoon',day,make({['reviews/'+day+'.json']:{day:before,entries:[review]}}))
  assert.equal(d.changes,0);assert.ok(d.unread.includes('reviews/'+day+'.json'))
})
test('午後は新しい変更だけを出力し、7日前より古い記録や他の仕事を読み込まない',async()=>{
  const list=wanted('afternoon','2027-01-08')
  assert.equal(list.filter(s=>s.startsWith('reviews/')).length,7)
  assert.ok(!list.includes('tasks.json'))
  assert.ok(!list.includes('reviews/2027-01-01.json'))
  const a=await brief('afternoon',day,make())
  assert.equal(a.changes,1)
  assert.equal(a.byDay[day][0][3],review.note)
  const b=await brief('afternoon',day,make({['feedback/'+day+'.json']:{day,records:[{...review,idea:'反映済'}]}}))
  assert.equal(b.changes,0);assert.ok(!JSON.stringify(b).includes('評価メモ'))
  assert.throws(()=>wanted('afternoon','../../private'))
})

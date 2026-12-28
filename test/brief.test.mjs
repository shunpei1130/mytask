import test from 'node:test'
import assert from 'node:assert/strict'
import {brief,wanted} from '../ops/brief.mjs'
import {slotId} from '../docs/core.mjs'
const day='2026-12-29',before='2026-12-28'
const slots=Array.from({length:16},(_,i)=>({account:i<2?'dachill_club':'team_'+Math.floor(i/2),slot:i%2?'02':'01',time:i%2?'19:00':'11:00',series:['枠']}))
const calendar={slots,exempt:[[day,0],[day,1],['2026-12-30',0]].map(([day,i])=>({day,...slots[i]}))}
const review={...slots[2],title:'原稿',goal:'保存',series:'枠',folder:'testfolder',version:'drive:testfolder',
  media:'https://drive.google.com/drive/folders/testfolder',rev:1,score:4,note:'評価メモ',keep:[],change:[],updatedAt:day+'T08:14:00+09:00'}
const owner={owner:true,target:'本人',reason:'確認',next:'ログイン'}
const make=(extra={},bad=[])=>async name=>{
  if(bad.includes(name))throw Error('unavailable')
  return ({'calendar.json':calendar,'tasks.json':{items:[{status:'完了',title:'済'},{status:'対応待ち',title:'作業',next:'確認'}]},
    'attention.json':{items:[owner,{...owner,resolvedAt:day},{...owner,owner:false}]},
    ['reviews/'+day+'.json']:{day,entries:[review]},...extra})[name]??null
}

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

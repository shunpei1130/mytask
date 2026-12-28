import test from 'node:test'
import assert from 'node:assert/strict'
import {expected, slotId, change} from '../docs/core.mjs'
import {observations, compare, elapsed, median, rate, lookup} from '../docs/metrics.mjs'
import {register, compareReviews, goal, applyReviews, startPlan, advance, appendBatch, morning} from '../ops/daily.mjs'

const slots=Array.from({length:16},(_,i)=>({account:i<2?'dachill_club':'acct_'+Math.floor(i/2),slot:i%2?'02':'01',time:i%2?'19:00':'11:00',series:['日常']}))
const calendar={slots,exempt:[['2026-12-29',0],['2026-12-29',1],['2026-12-30',0]].map(([day,i])=>({day,...slots[i],title:'先行分'}))}
const d='2026-12-28',t='2026-12-29',now=d+'T15:00:05+09:00',pre=d+'T14:59:59+09:00'
const owner={target:'担当',owner:true,reason:'ログイン切れ',next:'再接続'}
const draft={...slots[2],day:d,title:'確認用',folder:'folder0001',media:'https://drive.google.com/drive/folders/folder0001',checked:true,goal:'保存',series:'日常'}
const review=register(d,calendar,null,[draft]).doc
const row=review.entries[0]
change(review,{...row,kind:'review',day:d,score:5},pre)
const input={day:d,calendar,reviews:{[d]:review},feedback:{}}
const proof=Object.fromEntries('history examples viewerReason oneGoal productionClear materials gemini rendered opening whole audio settings feedback destination drive03 future free unsent sameConversation freshSession sameVersion currentRevision recorded studioId time account drive04 actualPost actualTime'.split(' ').map(k=>[k,true]))
const event={...slots[2],day:t,proof,environment:'cloud',title:'企画',opening:'冒頭と答え',experiment:'改善',goal:'保存',series:'日常',version:'drive:folder12345'}
const snap={...row,postId:'7720000000000001234',kind:'video',source:'studio',workDay:d,matched:true,
  publishedAt:'2026-12-27T11:00:00+09:00',measuredAt:now,views:100,comments:2,saves:null,other:'private'}

test('日本時間の15時前には本番の対象を作らない。再開しても日をずらさない',()=>{
  assert.throws(()=>goal(d,pre))
  assert.throws(()=>applyReviews(input,{},pre))
  assert.throws(()=>startPlan(input,pre))
  assert.equal(goal(d,'2026-12-28T06:00:00Z'),t)
  assert.equal(goal(d,t+'T01:00:00+09:00'),t)
})
test('メロスの例外は3件だけ。先行分は再依頼できず、遅い枠から通常に戻る',()=>{
  for(const [day,n] of [[d,16],[t,14],['2026-12-30',15],['2026-12-31',16]]) assert.equal(expected(calendar,day).length,n)
  const plan=startPlan({...input,verifiedAdvance:[slotId(slots[0]),slotId(slots[1])]},now)
  assert.equal(plan.slots.filter(p=>p.stage==='filed').length,2)
  assert.equal(plan.slots.filter(p=>p.environment==='cloud').length,14)
  assert.equal(advance(plan,calendar,{...event,...slots[0],stage:'sending'},now).effect,null)
  assert.equal(register(t,calendar,null,[{...draft,...slots[0],day:t}]).doc.entries.length,0)
  assert.equal(expected(calendar,'2026-12-30').find(s=>s.account==='dachill_club').time,'19:00')
})
test('追加と訂正の各版を1回だけ取り込み、未入力・未取得でも16枠を保つ',()=>{
  const scan=compareReviews(input)
  assert.equal(scan.changes.length,1)
  const ideas={[scan.changes[0].id]:'冒頭の動作を1秒早める'}
  const first=applyReviews(input,ideas,now)
  assert.equal(first.added,1)
  const again={...input,feedback:first.output}
  assert.equal(applyReviews(again,ideas,now).added,0)
  const next=structuredClone(again)
  change(next.reviews[d],{...row,kind:'review',day:d,note:'訂正'},d+'T15:00:10+09:00')
  assert.equal(compareReviews(next).changes.length,0)
  next.day=t
  assert.equal(compareReviews(next).changes.length,1)
  const id=compareReviews(next).changes[0].id
  assert.equal(applyReviews(next,{[id]:'次の冒頭で比較'},t+'T15:01:00+09:00').output[d].records.length,2)
  next.day='2027-01-04'
  assert.equal(compareReviews(next).changes.length,0)
  const zero=startPlan({day:d,calendar},now)
  assert.equal(zero.slots.length,16)
  assert.equal(zero.slots[2].input,'未確認')
  const blank=register(d,calendar,null,[draft]).doc
  assert.equal(startPlan({...input,reviews:{[d]:blank}},now).slots[2].input,'未入力')
  assert.equal(register(d,calendar,review,[draft]).doc.entries[0].score,5)
  assert.equal(register(d,calendar,review,[{...draft,folder:'other0001'}]).issues.length,1)
})
test('読取中の訂正は翌回へ。締切前の同一作品の評価だけを今回に使用',()=>{
  const x=structuredClone(input)
  x.at15=structuredClone(x.reviews)
  change(x.reviews[d],{...row,kind:'review',day:d,score:3,note:'訂正'},now)
  const ready=compareReviews(x)
  assert.equal(ready.changes.length,1)
  assert.equal(ready.changes[0].entry.score,5)
  const saved=applyReviews(x,{[ready.changes[0].id]:'評価に沿って変更'},now)
  assert.equal(saved.output[d].records[0].rev,1)
  x.feedback=saved.output
  assert.equal(compareReviews(x).changes.length,0)
  const wrong=structuredClone(x)
  wrong.at15[d].entries[0].version='drive:wrong0000'
  assert.ok(compareReviews(wrong).issues.some(r=>r.reason==='締切時点の作品版が不一致'))
  const tomorrow=compareReviews({...x,day:t,at15:{}})
  assert.equal(tomorrow.changes.length,1)
  assert.equal(tomorrow.changes[0].entry.score,3)
  assert.equal(tomorrow.changes[0].entry.note,'訂正')
})
test('合格していない枠、時刻超過、PCでの7担当制作、版違いを止める',()=>{
  let plan=startPlan(input,now)
  assert.throws(()=>advance(plan,calendar,{...event,stage:'ready'},now))
  assert.throws(()=>advance(plan,calendar,{...event,stage:'planned',environment:'windows'},now))
  assert.throws(()=>advance(plan,calendar,{...event,stage:'planned'},t+'T11:00:00+09:00'))
  for(const stage of ['planned','creating','created'])plan=advance(plan,calendar,{...event,stage},now).doc
  assert.throws(()=>advance(plan,calendar,{...event,stage:'checked',proof:{...proof,whole:false}},now))
  assert.throws(()=>advance(plan,calendar,{...event,stage:'checked',version:'drive:wrong0000'},now))
  assert.equal(plan.slots[3].stage,'pending')
})
test('依頼直後の中断、予約ID照合後の04移動失敗から再送せずに復旧',()=>{
  let p=startPlan(input,now)
  const go=stage=>{const res=advance(p,calendar,{...event,stage},now);p=res.doc;return res.effect}
  for(const stage of ['planned','creating','created','checked','ready'])go(stage)
  assert.throws(()=>advance(p,calendar,{...event,stage:'sending',proof:{...proof,free:false}},now))
  assert.equal(go('sending'),'verify_claim_then_send_once')
  p=startPlan({...input,plan:p},t+'T01:00:00+09:00')
  assert.equal(go('sending'),null)
  assert.throws(()=>advance(p,calendar,{...event,stage:'confirmed',proof:{...proof,studioId:false}},now))
  go('confirmed')
  p=advance(p,calendar,{...event,pause:{owner:false,reason:'移動未確認',next:'04を再読'}},now).doc
  assert.equal(go('sending'),null)
  go('filed')
  assert.equal(p.slots[2].pause,undefined)
  assert.equal(p.slots[2].stage,'filed')
  assert.throws(()=>go('published'))
})
test('当日の実測値だけ追記。未取得・ゼロ・経過時間・重複と矛盾を区別',()=>{
  const result=appendBatch(d,null,[snap,snap,{...snap,postId:'1234'}, {...snap,measuredAt:pre}],calendar,now)
  assert.equal(result.appended,1)
  assert.equal(result.issues.length,2)
  assert.equal(result.doc.posts[0].other,undefined)
  assert.equal(appendBatch(d,result.doc,[snap],calendar,now).appended,0)
  assert.ok(elapsed(snap)>28 && elapsed(snap)<29)
  assert.equal(rate(snap),null)
  assert.equal(rate({...snap,saves:0}),0)
  assert.equal(rate({...snap,saves:2,views:0}),null)
  assert.equal(rate(snap,'コメント'),2)
  const found=observations([result.doc])
  assert.ok(lookup(found.groups,row,d))
  assert.equal(lookup(found.groups,row,t),null)
  assert.equal(observations([{day:d,posts:[snap,{...snap,publishedAt:pre}]}]).issues,1)
})
test('公式公開画面の計測と作品照合を分け、略記や内部指標を取り込まない',()=>{
  const pub={account:snap.account,kind:'video',postId:snap.postId,title:snap.title,source:'tiktok',
    publishedAt:snap.publishedAt,measuredAt:d+'T15:11:20+09:00',views:150,likes:0}
  const invalid=[{source:'toString'},{views:'1.2K'},{averageWatchSeconds:3},{publishedAt:d},{likes:null,views:null}]
  for(const patch of invalid)assert.equal(observations([{day:d,posts:[{...pub,...patch}]}]).issues,1)
  const got=observations([{day:d,posts:[snap,pub]}])
  assert.equal(got.issues,0)
  assert.equal(got.groups.length,1)
  assert.equal(got.groups[0][0].views,150)
  assert.equal(lookup(got.groups,row,d).views,100)
})
test('当日朝の記録を残し、午後の中断後は未集計の公開IDだけを追記',()=>{
  const past={...snap,measuredAt:pre}
  const a=appendBatch(d,{day:d,posts:[past]},[snap],calendar,now)
  assert.equal(a.doc.posts.length,2)
  const later=d+'T15:12:00+09:00'
  const other={...snap,postId:'7720000000000000123',version:'drive:otherfolder',measuredAt:later}
  const partial={...a.doc,batch:{startedAt:now}}
  const b=appendBatch(d,partial,[{...snap,measuredAt:later},other],calendar,later)
  assert.equal(b.appended,1)
  assert.equal(b.doc.posts.length,3)
  assert.equal(b.doc.batch.added,2)
  assert.equal(b.doc.batch.startedAt,now)
  assert.equal(appendBatch(d,b.doc,[other],calendar,later).appended,0)
})
test('同経過・同形式・同シリーズの投稿ごとの中央値。5件未満は暫定',()=>{
  const peers=[100,80,10,1000,0,5].map((views,i)=>({...snap,postId:'772000000000000000'+i,version:'drive:sample000'+i,views,saves:1}))
  const near=peers.slice(0,5)
  const extras=[{...peers[5],kind:'photo'},{...peers[5],postId:'7712345678901234000',series:'別枠'}]
  let groups=observations([{day:d,posts:[snap,...near,...near,...extras]}]).groups
  const res=compare(groups,snap)
  assert.equal(res.viewsN,5);assert.equal(res.viewsMedian,80)
  assert.equal(res.rateN,4);assert.ok(res.provisional)
  assert.equal(median([]),null);assert.equal(median([1,7,5,9]),6)
  groups=observations([{day:d,posts:[snap,...peers]}]).groups
  assert.equal(compare(groups,snap).provisional,false)
})
test('朝の案内はリンクを先頭に。未解決のみ、宛先照合不明や送信済みなら再送しない',()=>{
  const m=morning(d,calendar,review,[owner,owner,{...owner,resolvedAt:now},{...owner,owner:false}],'verified_absent')
  assert.equal(m.body.split('\n')[0],m.link)
  assert.equal(m.body.split('要対応').length,2)
  assert.equal(m.maySend,true)
  for(const x of ['unknown','sent','sending','error'])assert.equal(morning(d,calendar,review,[],x).maySend,false)
})

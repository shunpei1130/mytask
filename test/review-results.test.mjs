import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluate, currentPlan, nextPlan, recent, metricDays } from '../docs/decisions.mjs'
import { observations, validatePost } from '../docs/metrics.mjs'
import { evidence } from '../ops/evidence.mjs'
import { wanted } from '../ops/brief.mjs'
import { offset } from '../docs/core.mjs'

const day='2027-01-10'
const item={account:'channel',time:'12:00',version:'drive:folder123',rev:1,title:'お題',series:'シリーズ',goal:'保存',score:3}
const row={...item,workDay:day,postId:'7730000000000000000',source:'muse',kind:'video',views:500,saves:1,
  publishedAt:day+'T12:00:00+09:00',measuredAt:day+'T15:00:00+09:00'}
const peers=Array.from({length:5},(_,i)=>({...row,views:200,saves:3,version:'drive:folder22'+i,postId:'773000000000000001'+i,
  workDay:offset(day,-1-i),publishedAt:offset(day,-1-i)+'T12:00:00+09:00',measuredAt:offset(day,-1-i)+'T15:00:00+09:00'}))
const groups=[[row],...peers.map(p=>[p])]
const calendar={slots:[item]}

test('本人の3点は実績未取得・別版・4本以下なら保留。再生数と保存率を別に判定',()=>{
  assert.ok(evaluate([],item,day).hold)
  assert.ok(evaluate(groups,{...item,version:'other'},day).hold)
  assert.ok(evaluate(groups.slice(0,5),item,day).hold)
  assert.ok(evaluate([[{...row,views:null}],...groups.slice(1)],item,day).hold)
  const a=evaluate(groups,item,day)
  assert.equal(a.hold,false)
  assert.equal(a.view,'上回る')
  assert.equal(a.reaction,'下回る')
  assert.match(a.action,/保存率/)
  assert.equal(item.score,3)
})
test('本人の4種類の確定評価を区別し、未入力の点数は作らない',()=>{
  for(const [score,pattern] of [[1,/ゼロ/],[2,/複数/],[4,/1か所/],[5,/維持/],[null,/未入力/]])
    assert.match(evaluate(groups,{...item,score},day).action,pattern)
})
test('過去の取込済み3点にも後着分を照合し、同じ採点を再追加しない',()=>{
  const next=offset(day,1)
  const input={day:next,calendar,metricDocs:[{day:next,posts:[{...row,measuredAt:next+'T15:00:00+09:00'}]}]}
  const scan={changes:[],eligible:[{day,entry:item}]}
  const data=evidence(input,scan)
  assert.equal(data.later.length,1)
  assert.equal(data.later[0].views,500)
  assert.deepEqual(data.current,{})
  assert.equal(evidence({...input,day:offset(next,1)},scan).later.length,0)
  assert.deepEqual(scan.changes,[])
})
test('本人の版・訂正と翌日の制作実績を取り違えない',()=>{
  const next={...item,version:'new',experiment:'変更',reviewSource:{day,version:item.version,rev:1}}
  const data={day,todayPlan:{day,slots:[item]},plan:{day:offset(day,1),slots:[next]}}
  assert.equal(currentPlan(data,item),item)
  assert.equal(nextPlan(data,item,{idea:'案'}),next)
  assert.equal(nextPlan(data,{...item,rev:2},{idea:'案'}),null)
  assert.equal(currentPlan(data,{...item,title:'別の作品'}),null)
  assert.equal(nextPlan(data,item,null),null)
})
test('14日分の公開実績に限定し、同じIDの重複や担当違いを除く',()=>{
  assert.equal(metricDays(day).length,14)
  assert.equal(wanted('afternoon',day).filter(x=>x.startsWith('metrics/')).length,14)
  assert.equal(wanted('afternoon',day).filter(x=>x.startsWith('reviews/')).length,7)
  const old={...peers[0],publishedAt:offset(day,-14)+'T12:00:00+09:00',measuredAt:row.measuredAt}
  assert.equal(recent([{day,posts:[row,row,old]}],calendar,day).groups.length,1)
  assert.equal(observations([{day,posts:[row,{...row,account:'other'}]}]).groups.length,0)
})
test('写真の平均閲覧枚数・フォロワー増は取得できた範囲のみ',()=>{
  assert.throws(()=>validatePost({...row,averagePhotos:2},day))
  assert.throws(()=>validatePost({...row,newFollowers:1.5},day))
  assert.throws(()=>validatePost({...row,source:'tiktok',newFollowers:1},day))
  assert.equal(validatePost({...row,kind:'photo',averagePhotos:2.5,newFollowers:0},day).averagePhotos,2.5)
})

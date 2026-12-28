import test from 'node:test'
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import worker from '../worker/index.mjs'
import {HOME, SERVICE, change, isDay, allowedPath, driveLink, publicText} from '../docs/core.mjs'

const revEntry={account:'example',time:'10:00',version:'a',score:null,note:'',rev:0,keep:[],change:[]}
const day='2026-12-26'
const review={kind:'review',day,...revEntry}
const request={kind:'task',title:'準備',due:'',next:'確認',status:'未着手',id:'adb3c055-c05b-40d6-99d9-813dab4d5cdf',rev:0}
const fixture=()=>({day,entries:[structuredClone(revEntry)]})
const env={CLIENT_ID:'id',CLIENT_SECRET:'offline-only',SESSION_KEY:randomBytes(32).toString('base64')}
const site=new URL(HOME).origin
async function invoke(route,input,token,origin=site,config=env) {
  const headers={'Origin':origin,'Content-Type':'application/json'}
  if (token)headers.Authorization='Bearer '+token
  const res=await worker.fetch(new Request(SERVICE+'/'+route,{method:'POST',headers,body:JSON.stringify(input)}),config)
  return {status:res.status,data:await res.json()}
}
test('入力と公開範囲の検証',()=>{
  for(const s of ['2026-02-29','2026-12-29/..',null,42,'2026-00-01'])assert.equal(isDay(s),false)
  assert.equal(isDay('2028-02-29'),true)
  for(const s of ['../tasks.json','main','reviews/2026-11-31.json','/tasks.json','attention.json?x','reviews/2026-12-28.json/..'])assert.equal(allowedPath(s),false)
  assert.equal(allowedPath('attention.json'),true)
  assert.equal(driveLink('https://drive.google.com.evil.invalid/file/d/xyz/view'),null)
  assert.equal(driveLink('javascript:alert(1)'),null)
  for (const p of ['a@b.example','090-'+'0000-0000','github_pat_example','x'.repeat(2001)]) assert.throws(()=>publicText(p))
})
test('メモ単独、採点、訂正、旧版と空消去を拒否、同じ内容の再送',()=>{
  const doc=fixture()
  const cmd={...review,note:'第一印象'}
  const x=change(doc,cmd)
  assert.equal(x.row.rev,1)
  assert.equal(x.row.note,'第一印象')
  assert.equal(change(doc,cmd).changed,false)
  assert.throws(()=>change(doc,{...review,rev:1,score:3}))
  assert.equal(change(doc,{...cmd,rev:1,score:5}).row.rev,2)
  assert.throws(()=>change(doc,{...cmd,rev:1,score:1}),{status:409})
  assert.throws(()=>change(doc,{...cmd,rev:2,score:1,version:'b'}),{status:409})
  for(const score of [0,6,1.5,'2',null]) assert.throws(()=>change(doc,{...cmd,rev:2,score}))
  assert.equal(change(doc,{...cmd,rev:2,score:4,note:'訂正'}).row.score,4)
  assert.equal(change(fixture(),{...review,score:1}).row.note,'')
})
test('一般タスクだけを更新。識別子による二重登録防止、完了と再開',()=>{
  const d={items:[]}
  assert.equal(change(d,request).changed,true)
  assert.equal(change(d,request).changed,false)
  assert.equal(d.items.length,1)
  assert.throws(()=>change(d,{...request,title:'古い編集'}),{status:409})
  assert.ok(change(d,{...request,rev:1,status:'完了'}).row.completedAt)
  assert.equal(change(d,{...request,rev:2}).row.completedAt,null)
  assert.throws(()=>change(d,{...request,rev:3,due:'2026-02-29'}))
  assert.throws(()=>change(d,{...request,rev:3,title:' '}))
  assert.throws(()=>change(d,{...request,rev:3,status:'公開済み'}))
})
test('未認証、異なるオリジン、ログイン拒否、認証切れ、同時更新、応答の欠落',async t=>{
  let uid=148405303
  let puts=0, permission=true, repoID=1514462563, sha='1', disk=fixture(),fault=''
  let lastBody=null
  const access=randomBytes(24).toString('hex')
  t.mock.method(globalThis,'fetch',async(url,options)=>{
    if (url==='https://github.com/login/oauth/access_token')return Response.json({access_token:access,expires_in:27000})
    assert.equal(options.headers.Authorization,'Bearer '+access)
    if(url==='https://api.github.com/user')return Response.json({id:uid,login:'shunpei1130'})
    if(url==='https://api.github.com/repos/shunpei1130/mytask')return Response.json({id:repoID,owner:{id:148405303},permissions:{push:permission}})
    const route='https://api.github.com/repos/shunpei1130/mytask/contents/reviews/'+day+'.json'
    if (options.method==='GET') {
      assert.equal(url,route+'?ref=data')
      return Response.json({type:'file',sha,content:Buffer.from(JSON.stringify(disk)).toString('base64'),encoding:'base64'})
    }
    assert.equal(url,route)
    assert.equal(options.method,'PUT')
    puts++
    const body=JSON.parse(options.body)
    assert.equal(body.sha,sha)
    assert.equal(body.branch,'data')
    lastBody=body
    sha=String(+sha+1)
    if(fault==='race-other'){
      disk.entries.push({...revEntry,time:'12:00',version:'b',score:2,rev:1})
      fault=''
      return Response.json({},{status:409})
    }
    if(fault==='race-same'){
      change(disk,{...review,rev:disk.entries[0].rev,score:1,note:'別端末'})
      fault=''
      return Response.json({},{status:409})
    }
    disk=JSON.parse(Buffer.from(body.content,'base64').toString())
    if(fault==='response-lost')throw Error('offline')
    return Response.json({content:{sha}})
  })
  assert.equal((await invoke('save',review,null,'https://example.com')).status,403)
  assert.equal((await invoke('save',review,null)).status,401)
  assert.equal((await invoke('save',review,'expired')).status,401)
  const login=()=>invoke('login',{code:'example-only',verifier:'z'.repeat(43)})
  uid=5;assert.equal((await login()).status,403)
  uid=148405303;repoID=9;assert.equal((await login()).status,403)
  repoID=1514462563;permission=false;assert.equal((await login()).status,403)
  permission=true
  const result=await login()
  assert.equal(result.status,200)
  assert.ok(!JSON.stringify(result).includes(access))
  const token=result.data.session
  assert.equal((await invoke('read',{path:'tasks.json'},token,site,{...env,SESSION_KEY:randomBytes(32).toString('base64')})).status,401)
  assert.equal((await invoke('read',{path:'../file'},token)).status,403)
  assert.equal((await invoke('save',{kind:'plan'},token)).status,400)
  const cmd={...review,score:5,extra:'no'}
  fault='race-other'
  assert.equal((await invoke('save',cmd,token)).status,200)
  assert.equal(puts,2)
  assert.equal(disk.entries[1].score,2)
  assert.equal(disk.entries[0].extra,undefined)
  assert.ok(!lastBody.message.includes('別端末'))
  fault='response-lost'
  const fix={...cmd,score:4,rev:1}
  assert.equal((await invoke('save',fix,token)).status,503)
  assert.equal((await invoke('save',fix,token)).status,200)
  assert.equal(puts,3)
  fault='race-same'
  assert.equal((await invoke('save',{...cmd,rev:2},token)).status,409)
  assert.equal(disk.entries[0].note,'別端末')
  const clock=Date.now()+7*3600000
  t.mock.method(Date,'now',()=>clock)
  assert.equal((await invoke('read',{path:'tasks.json'},token)).status,401)
})

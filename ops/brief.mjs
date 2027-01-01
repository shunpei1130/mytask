// One read-only snapshot for the existing jobs. Never email, post or write to GitHub.
import { ratings } from '../docs/ratings.mjs'
import { metricDays } from '../docs/decisions.mjs'
import { evidence } from './evidence.mjs'
import { readFile } from 'node:fs/promises'
import { join,resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { FIRST_DAY, HOME, allowedPath, expected, filled, isDay, offset, slotId, workId } from '../docs/core.mjs'
import { validate,pcNotice } from '../docs/status.mjs'
import { bookingLine,compareReviews,validateCalendar } from './daily.mjs'

const path=(kind,d)=>kind+'/'+d+'.json'
const need=(v,reason)=>{if(!v)throw Error(reason)}
function safeRows(day,calendar,doc) {
  if(doc!=null)need(doc.day===day&&Array.isArray(doc.entries),'確認日が違います')
  const {entries,reviewIssues}=validate({calendar,day,review:doc})
  return {entries,invalid:reviewIssues}
}

// Return the files needed for this invocation only, never the whole history.
export function wanted(mode,day){
  need(isDay(day)&&day>=FIRST_DAY&&['morning','afternoon'].includes(mode),'morning/afternoon と対象日を確認')
  const set=new Set(['calendar.json','attention.json',path('runs',day)])
  const add=(k,d)=>{if(d>=FIRST_DAY)set.add(path(k,d))}
  if(mode==='morning'){
    set.add('tasks.json')
    add('plans',day)
    add('plans',offset(day,1))
    add('reviews',day)
    add('reviews',offset(day,-1))
    add('runs',offset(day,-1))
  }else{
    add('plans',offset(day,1))
    for (const d of metricDays(day))add('metrics',d)
    for(let i=0;i<7;i++)for(const kind of ['reviews','feedback'])add(kind,offset(day,-i))
  }
  return [...set]
}

export async function brief(mode,day,load,at15={}) {
  const docs={},unread=[],paths=wanted(mode,day)
  for(const name of paths){
    need(allowedPath(name),'対象外')
    try{
      const doc=await load(name)
      if(doc!==null&&name.includes('/'))need(doc?.day===name.split('/')[1].slice(0,10),'対象日を確認')
      docs[name]=doc
    }catch{unread.push(name)}
  }
  const cal=validateCalendar(docs['calendar.json']),att=docs['attention.json']?.items
  if(!Array.isArray(att)&&!unread.includes('attention.json'))unread.push('attention.json')
  const get=(kind,d=day)=>docs[path(kind,d)]
  const run=get('runs'),out={day,unread}
  if(mode==='morning'){
    const prev=offset(day,-1),plan=get('plans'),next=get('plans',offset(day,1))
    const today=safeRows(day,cal,get('reviews')),yday=safeRows(prev,cal,get('reviews',prev))
    const tasks=docs['tasks.json']?.items
    if(!Array.isArray(tasks)&&!unread.includes('tasks.json'))unread.push('tasks.json')
    const pauses=[plan,next].flatMap(p=>Array.isArray(p?.slots)?p.slots.filter(s=>s?.pause).map(s=>({...s.pause,target:(p===plan?'':p.day+' ')+slotId(s)})):[])
    const unique=new Map()
    for(const a of [...(Array.isArray(att)?att:[]),...pauses]){
      if(a?.owner!==true||a.resolvedAt)continue
      const k=JSON.stringify([a.reason,a.next])
      if(!a.reason||!a.next||!a.target){unread.push('要対応の記録');continue}
      if(!unique.has(k))unique.set(k,{target:[],reason:a.reason,next:a.next})
      const t=unique.get(k).target
      if(!t.includes(a.target))t.push(a.target)
    }
    const wantedToday=expected(cal,day)
    const absent=wantedToday.filter(s=>!today.entries.some(r=>slotId(s)===slotId(r))).map(slotId)
    const state=run?.morning?.state
    return {...out,link:HOME+'?date='+day,bookingLine:bookingLine(day,cal,plan),
      expected:wantedToday.length,windows:pcNotice(day,cal,next),
      registered:get('reviews')===undefined?null:today.entries.length,invalid:today.invalid,
      missing:absent,filled:get('reviews')===undefined?null:today.entries.filter(filled).length,
      previousUnfilled:!get('reviews',prev)?null:yday.entries.filter(r=>!filled(r)).length,
      previousRun:get('runs',prev)?.afternoon?.summary||get('runs',prev)?.summary||null,
      owners:[...unique.values()],tasks:(Array.isArray(tasks)?tasks:[]).filter(t=>t?.status==='対応待ち'&&!t.completedAt).map(({title,next})=>({title,next})),
      delivery:unread.includes(path('runs',day))?'unknown':state??(run?.morning?'unknown':'check-gmail'),
      checkOnly:!!run?.morning||unread.includes(path('runs',day))}
  }
  const input={day,calendar:cal,reviews:{},feedback:{},unavailable:[],at15}
  for(let i=0;i<7;i++){
    const d=offset(day,-i)
    if(d<FIRST_DAY)continue
    if(['reviews','feedback'].some(k=>unread.includes(path(k,d))))input.unavailable.push(d)
    input.reviews[d]=get('reviews',d)
    input.feedback[d]=get('feedback',d)
  }
  const scan=compareReviews(input)
  const {changes,issues,inputs}=scan
  input.metricDocs=metricDays(day).map(d=>get('metrics',d)).filter(Boolean)
  for(const doc of input.metricDocs)if(!Array.isArray(doc.posts))unread.push(path('metrics',doc.day))
  const byDay={}
  for (const {day:d,entry:e} of changes) {
    const {rev,score,note,keep,change,title,series,goal}=e
    ;(byDay[d]??=[]).push([workId(e),rev,score,note,keep,change,title,series,goal])
  }
  const t=offset(day,1),plan=get('plans',t),metrics=get('metrics')
  return {...out,target:t,started:run?.afternoon?.startedAt??null,
    metrics:metrics===undefined?'unavailable':metrics?.batch?.finishedAt?'finished':metrics?.batch?.startedAt?'verify':'check',
    plan:plan===undefined?'unavailable':plan===null?'new':'resume',
    scoreGuide:Object.fromEntries(Object.entries(ratings).map(([n,[,meaning]])=>[n,meaning])),
    evidence:evidence(input,scan),changes:changes.length,byDay,inputs,issues}
}

export async function readCutoff(dir,day) {
  let doc
  try{doc=JSON.parse(await readFile(join(dir,'cutoff.json'),'utf8'))}
  catch(err){if(err.code==='ENOENT')return {};throw err}
  need(doc.day===day&&doc.reviews&&/^[a-f0-9]{40}$/.test(doc.head),'締切時点の版を確認')
  return doc.reviews
}
export async function fromDirectory(mode,dir,day) {
  return brief(mode,day,async name=>{
    try{return JSON.parse(await readFile(join(dir,name),'utf8'))}
    catch(err){if(err.code==='ENOENT')return null;throw err}
  },mode==='afternoon'?await readCutoff(dir,day):{})
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  const [mode,dir,day]=process.argv.slice(2)
  const data=dir==='--paths'?wanted(mode,day):await fromDirectory(mode,dir,day)
  process.stdout.write(JSON.stringify(data)+'\n')
}

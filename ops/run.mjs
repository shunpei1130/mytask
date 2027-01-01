#!/usr/bin/env node
// An existing runner supplies the data with file contents or a snapshot from GitHub.
// Writes require a separate GitHub content SHA check. No external side effects.
import {readFile} from 'node:fs/promises'
import {stdin} from 'node:process'
import {join} from 'node:path'
import {readCutoff} from './brief.mjs'
import {metricDays} from '../docs/decisions.mjs'
import {evidence} from './evidence.mjs'
import {allowedPath,isDay,jst,offset,FIRST_DAY} from '../docs/core.mjs'
import {compareReviews,applyReviews,startPlan,advance,register,appendBatch,morning} from './daily.mjs'

export async function loadData(dir,day,mode) {
  if(!isDay(day))throw Error('対象日を確認')
  const get=async path=>{
    if(!allowedPath(path)) throw Error('ファイル不一致')
    try{return JSON.parse(await readFile(join(dir,path),'utf8'))}
    catch(e){ if(e.code==='ENOENT')return null; throw e }
  }
  const input={day,calendar:await get('calendar.json'),reviews:{},feedback:{},unavailable:[]}
  for(let i=0;i<7;i++){
    const d=offset(day,-i)
    if(d<FIRST_DAY)continue
    try {
      input.reviews[d]=await get('reviews/'+d+'.json')
      input.feedback[d]=await get('feedback/'+d+'.json')
    }catch{input.unavailable.push(d)}
  }
  input.plan=await get('plans/'+offset(day,1)+'.json')
  if(mode==='morning')input.todayPlan=await get('plans/'+day+'.json')
  input.metricDocs=await Promise.all(metricDays(day).map(d=>get('metrics/'+d+'.json')))
  input.metrics=input.metricDocs[0]
  input.at15=await readCutoff(dir,day)
  input.attention=(await get('attention.json'))?.items||[]
  return input
}
async function piped(){
  if(stdin.isTTY)return {}
  let text=''
  for await(const chunk of stdin.setEncoding('utf8')) text+=chunk
  return text.trim()?JSON.parse(text):{}
}
const commands={
  scan:x=>{const {eligible,...scan}=compareReviews(x);return scan},
  evidence:x=>evidence(x,compareReviews(x)),
  apply:x=>applyReviews(x,x.ideas),
  plan:x=>startPlan(x),
  transition:x=>advance(x.plan,x.calendar,x.event),
  batch:x=>appendBatch(x.day,x.metrics,x.posts,x.calendar),
  register:x=>register(x.day,x.calendar,x.reviews?.[x.day],x.verified),
  morning:x=>morning(x.day,x.calendar,x.reviews?.[x.day],x.attention,x.delivery,x.plan,x.todayPlan)
}
const [cmd='scan',dir,day=jst()]=process.argv.slice(2)
if(!Object.hasOwn(commands,cmd))throw Error('動作を指定してください')
const source=dir&&dir!=='-'?await loadData(dir,day,cmd):{}
const args=(dir&&dir!=='-'&&['scan','morning','evidence'].includes(cmd))?{}:await piped()
const output=commands[cmd]({...source,...args})
process.stdout.write(JSON.stringify(output,null,2)+'\n')

import { isDay, jst, offset, FIRST_DAY } from './core.mjs'
import { validate } from './status.mjs'
import { session, logout, signIn, finishLogin, read } from './client.mjs'
import { $, el, icon, empty, notice, errorText, fmtDate } from './ui.mjs'
import { reviews, hasDrafts, flushDrafts } from './reviews.mjs'
import { metrics, plan, alerts } from './reports.mjs'
import { tasks, updateCount } from './tasks.mjs'

const params=new URLSearchParams(location.search)
const views={review:reviews,metrics,plan,tasks}
const viewKey=v=>Object.hasOwn(views,v)?v:'review'
let day=isDay(params.get('date'))&&params.get('date')>=FIRST_DAY?params.get('date'):jst()
let view=viewKey(params.get('view'))
let generation=0, model=null, loading=false

function syncURL(){
  const p=new URLSearchParams({date:day})
  if(view!=='review')p.set('view',view)
  history.replaceState(null,'',location.pathname+'?'+p)
}
async function login(){
  $('auth').disabled=true
  try{await signIn(day,view)}catch(e){notice(errorText(e));$('auth').disabled=false}
}
function authButton(){
  const a=$('auth')
  a.disabled=false
  const signed=!!session()
  a.classList.toggle('signed',signed)
  a.replaceChildren(icon(signed?'check':'edit'),signed?'本人 ・ ログアウト':'GitHubでログイン')
  a.onclick=()=>{
    if(!session())return login()
    if(blocked())return
    logout();notice('ログアウトしました。',true);load()
  }
}
function blocked(){
  if(!hasDrafts())return false
  flushDrafts()
  $('pending').scrollIntoView({block:'nearest'})
  return true
}
function dates(){
  $('dayLabel').replaceChildren(fmtDate(day),el('span','',new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',weekday:'long'}).format(new Date(day))))
  $('context').textContent=day===jst()?'今日の仕事':day.slice(0,4)+'年'
  $('dateInput').value=day
  $('prev').disabled=day===FIRST_DAY
  document.title=fmtDate(day)+'のタスク ｜ mytask'
}
function move(d) {
  if(!isDay(d) || d<FIRST_DAY || blocked()) {$('dateInput').value=day;return}
  day=d;view=view==='tasks'?'review':view;notice();load()
}
function menu(){
  for(const node of $('views').children){
    if(node.dataset.view===view)node.setAttribute('aria-current','page')
    else node.removeAttribute('aria-current')
    node.disabled=loading
  }
}
async function render(){
  if(!model||loading)return
  const id=++generation
  const active=()=>id===generation
  syncURL();menu();authButton()
  const panel=$('panel')
  panel.setAttribute('aria-busy','true')
  if(view==='metrics')panel.replaceChildren(empty('実績を照合中…'))
  try{await views[view](model,active)}
  catch {if(active())panel.replaceChildren(empty('表示できませんでした','データ形式をご確認ください。'))}
  finally{if(active())panel.setAttribute('aria-busy','false')}
}
async function load(){
  const id=++generation
  model=null;loading=true
  const panel=$('panel')
  syncURL();menu();dates();authButton()
  $('alerts').replaceChildren()
  $('taskCount').replaceChildren()
  panel.replaceChildren(empty('GitHubから読み込み中…'))
  panel.setAttribute('aria-busy','true')
  const target=offset(day,1)
  const files={
    calendar:'calendar.json',review:'reviews/'+day+'.json',feedback:'feedback/'+day+'.json',plan:'plans/'+target+'.json',
    run:'runs/'+day+'.json',task:'tasks.json',alert:'attention.json',todayPlan:'plans/'+day+'.json'
  }
  const data={day,login,loadedAt:Date.now()}
  try {
    await Promise.all(Object.entries(files).map(async([k,p])=>{
      try {
        const doc=await read(p)
        if (doc && ['review','feedback','plan','run','todayPlan'].includes(k) && doc.day!==(k==='plan'?target:day))throw Error('day')
        if(!doc && ['calendar','task','alert'].includes(k))throw Error('required')
        data[k]=doc
      } catch {data[k+'Failed']=true}
    }))
    if(id!==generation)return
    validate(data)
    data.names=Object.fromEntries(data.calendar.slots.map(s=>[s.account,s.name]))
    model=data
    loading=false
    alerts(data);updateCount(data.tasks)
    await render()
  } catch {
    if(id!==generation)return
    loading=false
    menu()
    panel.replaceChildren(empty('GitHubのデータを確認できませんでした','通信状況を確認し、右上の更新ボタンで再度お試しください。'))
    panel.setAttribute('aria-busy','false')
  }
}
for (const node of $('views').children)node.onclick=()=>{
  if(blocked())return
  view=viewKey(node.dataset.view)
  notice()
  if(!model)load()
  else render()
}
$('refresh').onclick=()=>{if (!blocked()){notice();load()}}
$('prev').onclick=()=>move(offset(day,-1))
$('next').onclick=()=>move(offset(day,1))
$('today').onclick=()=>move(jst())
$('dateInput').onchange=e=>move(e.target.value)
$('dateInput').addEventListener('click',e=>{try{e.target.showPicker()}catch{}})
addEventListener('beforeunload',event=>{
  if(hasDrafts() || $('editor').open){event.preventDefault();event.returnValue=true}
})
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)flushDrafts()
  else {authButton();checkStatus()}
})
addEventListener('online',()=>{if(hasDrafts())notice('接続が戻りました。未保存の入力を確認してください。')})
addEventListener('offline',()=>notice('オフラインです。保存を確認するまで、このタブを閉じないでください。'))
// Read status only, keeping the open editor, review filter and local drafts intact.
async function checkStatus(){
  const snapshot=model
  if (!snapshot || loading || document.hidden || $('editor').open || hasDrafts() || day!==jst()
    || snapshot.refreshing || Date.now()-snapshot.loadedAt<5*60000)return
  snapshot.refreshing=true
  const tomorrow=offset(day,1)
  const priorStatus=JSON.stringify([snapshot.run?.updatedAt,snapshot.run?.afternoon,snapshot.feedback,snapshot.feedbackFailed])
  try{
    const [run,todayPlan,nextPlan,alert,feedback]=await Promise.all([
      read('runs/'+day+'.json'),read('plans/'+day+'.json'),read('plans/'+tomorrow+'.json'),read('attention.json'),
      read('feedback/'+day+'.json').catch(()=>undefined)
    ])
    if(model!==snapshot)return
    if((run && run.day!==day)||(todayPlan && todayPlan.day!==day)||(nextPlan && nextPlan.day!==tomorrow)||!Array.isArray(alert?.items))throw Error()
    const partial=validate({day,calendar:model.calendar,plan:nextPlan,todayPlan,alert})
    if(feedback===undefined || (feedback && feedback.day!==day) || (!feedback && model.feedback.length)){
      model.feedbackFailed=true
    }else{
      const checked=validate({day,calendar:model.calendar,feedback})
      const unchanged=model.feedback.every(prev=>checked.feedback.some(f=>f.account===prev.account &&
        f.time===prev.time && f.version===prev.version && f.rev===prev.rev))
      if(!checked.feedbackFailed && unchanged)model.feedback=checked.feedback
      model.feedbackFailed=!!checked.feedbackFailed || !unchanged
    }
    Object.assign(model,{run,runFailed:false,alertFailed:partial.alertFailed,openIssues:partial.openIssues,plan:partial.plan,planFailed:partial.planFailed,
      todayPlan:partial.todayPlan,todayPlanFailed:partial.todayPlanFailed})
  }catch{if(model===snapshot)model.runFailed=true}
  finally{
    snapshot.refreshing=false
    snapshot.loadedAt=Date.now()
    if(snapshot===model){
      alerts(model)
      const panel=$('panel')
      const changed=priorStatus!==JSON.stringify([model.run?.updatedAt,model.run?.afternoon,model.feedback,model.feedbackFailed])
      if(view==='review' && changed){
        for(const card of panel.querySelectorAll('article.card'))card.dispatchEvent(new Event('feedbackchange'))
      }
      if(!panel.contains(document.activeElement) && !panel.querySelector('details[open]')){
        if(view==='plan')plan(model)
        if(view==='metrics' && changed)await render()
      }
    }
  }
}
setInterval(checkStatus,60000)
try {
  const original=await finishLogin()
  if(original){day=original.day;view=viewKey(original.view);notice('本人としてログインしました。変更内容と履歴は公開されます。',true)}
} catch(e){notice(errorText(e))}
await load()

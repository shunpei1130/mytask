import { jst, offset, slotId, driveLink, isExempt, isDay, STAGES, STATES } from './core.mjs'
const MIN = 60_000
const time = (day,clock)=>Date.parse(day+'T'+clock+':00+09:00')
const object = v=>v!==null && typeof v==='object' && !Array.isArray(v)
const nonBlank = v=>typeof v==='string' && v.trim().length>0
const list = v=>Array.isArray(v) && v.every(nonBlank)
const count = (rows,field,v)=>rows.filter(x=>x?.[field]===v).length

// Keep unambiguous rows available. A duplicate must never "win" by array order.
export function validate(data) {
  const {calendar,day}=data
  if (!Array.isArray(calendar?.slots) || calendar.slots.length!==16 || !Array.isArray(calendar.exempt)
      || calendar.slots.some(s=>!s || !nonBlank(s.account) || !nonBlank(s.time) || !list(s.series))
      || new Set(calendar.slots.map(slotId)).size!==16) throw Error('calendar')
  const known = e=>object(e) && calendar.slots.some(s=>slotId(s)===slotId(e))
  const unique = (rows,e)=>known(e) && rows.filter(x=>x&&slotId(x)===slotId(e)).length===1
  const rows=data.review?.entries
  if(data.review!=null && !Array.isArray(rows))data.reviewFailed=true
  data.entries=Array.isArray(rows)?rows.filter(e=>unique(rows,e) && !isExempt(calendar,day,e)
    && nonBlank(e.version) && count(rows,'version',e.version)===1 && nonBlank(e.folder) && count(rows,'folder',e.folder)===1
    && nonBlank(e.title) && nonBlank(e.series) && ['コメント','保存'].includes(e.goal) && driveLink(e.media)
    && Number.isSafeInteger(e.rev) && e.rev>=0 && (e.score===null || Number.isInteger(e.score) && e.score>0 && e.score<=5)
    && typeof e.note==='string' && list(e.keep??[]) && list(e.change??[])): []
  data.reviewIssues=Array.isArray(rows)?rows.length-data.entries.length:0
  for(const [key,from,field,accept] of [
    ['feedback','feedback','records',r=>known(r) && nonBlank(r.version) && Number.isSafeInteger(r.rev) && nonBlank(r.idea)],
    ['tasks','task','items',r=>object(r)&&nonBlank(r.title)&&nonBlank(r.id)&&STATES.includes(r.status)],
    ['openIssues','alert','items',r=>object(r)&&nonBlank(r.reason)&&nonBlank(r.next)]
  ]) {
    const doc=data[from],src=doc?.[field]
    data[key]=Array.isArray(src)?src.filter(accept):[]
    if(doc && (!Array.isArray(src)||data[key].length!==src.length)) data[from+'Failed']=true
  }
  for(const key of ['plan','todayPlan']){
    const doc=data[key]
    if(!doc)continue
    if(!Array.isArray(doc.slots)){data[key]=null;data[key+'Failed']=true;continue}
    const slots=doc.slots.filter(r=>unique(doc.slots,r) && Object.hasOwn(STAGES,r.stage)
      && calendar.slots.some(s=>slotId(s)===slotId(r) && r.slot===s.slot))
    if(slots.length!==doc.slots.length)data[key+'Failed']=true
    data[key]={...doc,slots}
  }
  return data
}

export function planRows(calendar,day,plan) {
  return calendar.slots.map(s=>{
    const item=plan?.slots.find(r=>slotId(r)===slotId(s))
    const advance=calendar.exempt.find(x=>x.day===day && slotId(x)===slotId(s))
    if(!advance)return item
    if(advance.verifiedStage!=='filed')return item
    return {...s,...item,advance:true,stage:item?.stage==='published'?'published':'filed',title:advance.title}
  }).filter(Boolean)
}

// A read-only Studio observation is historical. It never grants a send claim.
export function studioObservation(row,day,now=Date.now()){
  const check=row?.studioCheck
  if(!object(check) || !isDay(day) || check.slot!==day+'/'+slotId(row) || row.claim || row.advance
    || !['pending','planned','creating','created','checked','ready'].includes(row.stage)
    || !['empty','unavailable'].includes(check.result) || typeof check.reportedAt!=='string')return null
  if(!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?\+09:00$/.test(check.reportedAt)
    || !isDay(check.reportedAt.slice(0,10)))return null
  const stamp=Date.parse(check.reportedAt)
  if(!(stamp<=+new Date(now)) || stamp<time(offset(day,-1),'00:00') || stamp>=time(day,row.time))return null
  return {result:check.result,reportedAt:check.reportedAt}
}

// The calendar is the denominator. Never infer a vacancy from a missing record.
// This reports what is known and cannot grant permission to send or resend.
export function bookingStatus(calendar,day,plan,now=Date.now()) {
  const valid=plan?.day===day && Array.isArray(plan.slots)
  const rows=valid?plan.slots:[]
  const result={day,total:calendar.slots.length,confirmed:0,published:0,unverified:0,
    preparing:0,pc:0,ready:0,waiting:0,paused:0,unknown:0,elapsed:0,next:null,
    studio:{empty:0,unavailable:0}}
  for(const s of [...calendar.slots].sort((a,b)=>a.time.localeCompare(b.time))) {
    const matches=rows.filter(r=>r && slotId(s)===slotId(r))
    const r=matches.length===1?matches[0]:null
    const advance=calendar.exempt.some(x=>x.day===day && slotId(x)===slotId(s) && x.verifiedStage==='filed')
    const stage=r && r.slot===s.slot && Object.hasOwn(STAGES,r.stage)?r.stage:null
    if(advance || ['confirmed','filed','published'].includes(stage)){
      result.confirmed++
      if(stage==='published')result.published++
      continue
    }
    result.unverified++
    const observation=stage && studioObservation(r,day,now)
    if(observation)result.studio[observation.result]++
    if(!stage)result.unknown++
    else if(r.claim || ['sending','sent'].includes(stage))result.waiting++
    else if(stage==='ready')result.ready++
    else if(s.account==='dachill_club' && stage==='pending' && !r.version)result.pc++
    else result.preparing++
    if(r?.pause && !r.pause.resolvedAt)result.paused++
    if(time(day,s.time)<=+new Date(now))result.elapsed++
    else if(!result.next)result.next={time:s.time,name:s.name||s.account}
  }
  return result
}

export function bookingAlerts(data,now=Date.now()){
  const {day,calendar,run}=data
  if(day!==jst(now) || day<'2026-12-29')return []
  const out=[]
  const report=(target,plan,failed,label)=>{
    if(failed || (plan && (plan.day!==target || !Array.isArray(plan.slots)))){
      out.push({day:target,title:label+'の予約記録を照合できません',detail:'未確認の枠は、空きと判断せずに再照合してください。'})
      return
    }
    const s=bookingStatus(calendar,target,plan,now)
    if(!s.unverified)return
    const parts=[]
    if(s.next)parts.push('次の未確認枠は'+s.next.time+'の'+s.next.name+'です。')
    if(s.elapsed)parts.push('時刻を過ぎた'+s.elapsed+'枠は照合のみです。')
    const counts=[['preparing','制作・検品段階'],['pc','PC開始待ち'],['ready','依頼前'],['waiting','送信・返信の照合待ち'],['unknown','記録未確認']]
      .filter(([key])=>s[key]).map(([key,name])=>name+' '+s[key]+'枠')
    parts.push(counts.join('、')+'。')
    if(s.studio.empty)parts.push('Studioで確認した時点では'+s.studio.empty+'枠が空きでした。')
    if(s.studio.unavailable)parts.push(s.studio.unavailable+'枠はStudioで確認できませんでした。')
    if(s.waiting)parts.push('送信・返信の照合待ちは再送しません。')
    out.push({day:target,title:label+'の予約確認 '+s.confirmed+'/'+s.total+'枠'+(s.paused?'　保留 '+s.paused+'枠':''),detail:parts.join('')})
  }
  report(day,data.todayPlan,data.todayPlanFailed,'今日')
  const a=run?.afternoon
  const next=offset(day,1)
  if(a?.finishedAt || a?.state==='paused' || data.plan?.slots?.some(r=>r?.pause && !r.pause.resolvedAt)
    || (+new Date(now)>=time(day,'15:30') && a?.startedAt && +new Date(now)-Date.parse(a.startedAt)>=120*MIN))
    report(next,data.plan,data.planFailed,'明日')
  return out
}
// The reminder is independent of today's reviews and never authorizes a booking.
export function pcNotice(day,calendar,plan) {
  if(day<'2026-12-29')return null
  const target=offset(day,1)
  const windows=calendar.slots.filter(s=>s.account==='dachill_club'&&!isExempt(calendar,target,s))
  if(!windows.length)return null
  const unknown={day:target,verify:true,reason:'ダチルの翌日枠を照合できません。予約や制作の重複を防ぐため、先に進捗を確認します。'}
  if(plan!==null && (plan?.day!==target || !Array.isArray(plan.slots)))return unknown
  const clocks=[]
  for(const s of windows){
    const matches=plan?.slots.filter(r=>r && slotId(r)===slotId(s))||[]
    const row=matches[0]
    if(plan && (matches.length!==1 || row.slot!==s.slot || !Object.hasOwn(STAGES,row.stage)
      || row.advance || row.environment!=='windows'))return unknown
    if(row && (!['pending','planned'].includes(row.stage) || row.pause || row.claim || row.version))continue
    clocks.push(s.time)
  }
  if(!clocks.length)return null
  const phrase='ダチルPC '+target
  return {day:target,times:clocks.sort(),verify:false,phrase,
    reason:'ダチル '+target+' '+clocks.join('・')+' の制作はWindowsで行います。',
    next:'今日15時以降、WindowsのCodexでTikTokのプロジェクトを開き「'+phrase+'」と送ってください。'}
}
export function freshness(row,day,now=Date.now()) {
  if(!row || row.pause || ['filed','published'].includes(row.stage))return null
  const age=(+new Date(now)-Date.parse(row.updatedAt))/MIN
  if(row.stage==='sending')return '送信結果を照合しています。再送は保留です。'
  if(row.stage==='sent' && age>=60)return '依頼から1時間以上経過しました。返信とStudioを再確認します。'
  if(row.stage==='confirmed' && age>=60)return '予約IDを照合済みです。Driveの保管先を再確認します。'
  if(+new Date(now)>=time(day,row.time) && !['confirmed','sent'].includes(row.stage))
    return '予定時刻を過ぎました。予約状況の照合が必要です。'
  if(age>=120)return '2時間以上、工程の更新がありません。'
  return null
}
export function health(data,now=Date.now()){
  const {day,run,plan,calendar}=data
  const records=[]
  if(day!==jst(now)||day<'2026-12-28')return records
  if(data.runFailed) return [['実行記録を取得できません','通信状況を確認して再読み込みしてください。']]
  if(day>='2026-12-29' && +new Date(now)>=time(day,'09:30') && run?.morning?.state!=='sent')
    records.push(['朝のメールは送信を未確認','送信履歴を照合するまで再送しません。'])
  const aft=run?.afternoon
  if(+new Date(now)>=time(day,'15:30')) {
    if(!aft?.startedAt)records.push(['15時の開始記録がありません','実行履歴を確認し、完了した工程はそのまま残します。'])
    else if(!data.planFailed && planRows(calendar,offset(day,1),plan).length!==calendar.slots.length)
      records.push(['翌日分の記録が揃っていません','確認できていない枠は予約可能と判断しません。'])
    if(aft?.startedAt && !aft.finishedAt && !run.summary && !data.planFailed &&
      +new Date(now)-Math.max(...[run.updatedAt,plan?.updatedAt,aft.startedAt].map(v=>Date.parse(v)||0))>=120*MIN)
      records.push(['15時の処理は2時間以上更新がありません','最後に確認した工程から再開します。送信状況は再送前に照合します。'])
  }
  return records
}

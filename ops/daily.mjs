// Daily operations are invoked by the existing jobs. No scheduler or credentials here.
import { FIRST_DAY, HOME, STAGES, driveLink, expected, filled, isDay, isExempt, jst, offset, publicText, slotId, workId } from '../docs/core.mjs'
import { instant, observations, validatePost } from '../docs/metrics.mjs'
import { pcNotice, bookingStatus } from '../docs/status.mjs'
import { evidence as reviewEvidence } from './evidence.mjs'

function check(test,reason) { if(!test)throw Error(reason) }
function plain(s,n=250) {
  check(typeof s==='string' && s.trim() && !/https?:\/\/|[A-Za-z]:\\|[A-Za-z0-9]{8}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{4}-[a-f\d]{12}|\d{13,}/i.test(s),'公開用の文言だけを指定してください')
  return publicText(s,n).trim()
}
const fields = ['account','time','version','rev','score','note','keep','change']
const select = (obj,keys)=>Object.fromEntries(keys.filter(k=>Object.hasOwn(obj,k)).map(k=>[k,obj[k]]))
const sameInput = (a,b)=>fields.every(k=>JSON.stringify(a[k])===JSON.stringify(b[k]))
const at = (d,t)=>Date.parse(d+'T'+t+':00+09:00')
const stages=Object.keys(STAGES)
export function validateCalendar(cal) {
  check(cal.slots.length===16 && new Set(cal.slots.map(slotId)).size===16,'16枠の重複か不足')
  const accounts=new Set(cal.slots.map(s=>s.account))
  check(accounts.size===8 && accounts.has('dachill_club'),'担当数')
  for (const a of accounts) {
    const slots=cal.slots.filter(s=>s.account===a).sort((a,b)=>a.time.localeCompare(b.time))
    check(slots.map(s=>s.slot).join(',')==='01,02' && slots.every(s=>s.series.length && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s.time)),'各担当の投稿時刻・シリーズを確認')
  }
  check(cal.exempt.map(e=>e.day+'/'+slotId(e)).sort().join(',')==='2026-12-29/dachill_club/11:00,2026-12-29/dachill_club/19:00,2026-12-30/dachill_club/11:00','先行予約を確認')
  return cal
}
function validEntry(row,cal,d) {
  check(expected(cal,d).some(e=>slotId(e)===slotId(row)),'レビュー対象外')
  check(typeof row.folder==='string' && /^[\w-]{8,}$/.test(row.folder) && driveLink(row.media),'Driveの対象を確認')
  check(typeof row.version==='string' && (/^[0-9a-f]{20}$/.test(row.version)||row.version==='drive:'+row.folder),'作品版が不正')
  check(Number.isInteger(row.rev)&&row.rev>=0 && (row.score===null||Number.isInteger(row.score)&&row.score>=1&&row.score<=5),'本人入力の確認')
  check(['コメント','保存'].includes(row.goal) && typeof row.note==='string' && Array.isArray(row.keep) && Array.isArray(row.change),'レビュー項目の確認')
  plain(row.title,300);plain(row.series)
  if (row.note.trim()) publicText(row.note)
  for (const v of [...row.keep,...row.change]) plain(v,100)
  if (filled(row)) check(row.rev>0 && instant(row.updatedAt),'版と入力日時が不明')
}
export function register(day,cal,doc,verified) {
  validateCalendar(cal)
  check(isDay(day) && day>=FIRST_DAY && (!doc||doc.day===day),'日付不一致')
  const entries=structuredClone(doc?.entries||[])
  const issues=[]
  for(const row of verified) {
    if(isExempt(cal,day,row))continue
    try{
      check(row.day===day && row.checked===true,'作品確認前')
      const item={...select(row,['account','time','folder','media','title','series','goal']),version:row.version||'drive:'+row.folder,
        score:null,note:'',keep:[],change:[],rev:0,updatedAt:null}
      validEntry(item,cal,day)
      const existing=entries.find(e=>slotId(e)===slotId(item)||e.folder===item.folder||e.version===item.version)
      if(existing) {
        check(slotId(existing)===slotId(item)&&existing.folder===item.folder&&existing.media===item.media&&existing.title===item.title&&(!row.version||existing.version===row.version),'既存作品と不一致')
        continue
      }
      entries.push(item)
    } catch(e) {issues.push({slot:slotId(row),reason:e.message})}
  }
  entries.sort((a,b)=>a.time.localeCompare(b.time))
  return {doc:{day,entries},issues}
}
export function compareReviews({day,calendar,reviews={},feedback={},unavailable=[],at15={}}) {
  validateCalendar(calendar)
  check(isDay(day),'対象日を指定')
  const changes=[],issues=[],today=new Map(),eligible=[]
  for(let i=6;i>=0;i--) {
    const d=offset(day,-i)
    if(d<FIRST_DAY)continue
    const doc=reviews[d],prev=feedback[d]
    const missing=unavailable.includes(d)||!doc||doc.day!==d||!Array.isArray(doc.entries)
    if(missing || (prev && (prev.day!==d || !Array.isArray(prev.records)))) {
      issues.push({day:d,reason:'評価か改善記録を未確認'})
      continue
    }
    for(const s of expected(calendar,d)) {
      const key=slotId(s)
      const rows=doc.entries.filter(row=>slotId(row)===key)
      try{
        check(rows.length===1,'作品登録を確認')
        let row=rows[0]
        validEntry(row,calendar,d)
        check(doc.entries.filter(r=>r.version===row.version||r.folder===row.folder).length===1,'作品重複')
        // A correction during the job should not erase the earlier eligible score.
        if(Date.parse(row.updatedAt)>at(day,'15:00') && row.rev>1 && at15[d]) {
          const cut=at15[d]
          check(cut.day===d&&Array.isArray(cut.entries),'締切時点の評価を確認')
          const same=cut.entries.filter(e=>slotId(e)===key||e.folder===row.folder||e.version===row.version)
          if(same.length){
            const old=same[0]
            check(same.length===1 && old.folder===row.folder && workId(old)===workId(row),'締切時点の作品版が不一致')
            validEntry(old,calendar,d)
            check(old.rev<row.rev || old.rev===row.rev&&sameInput(old,row),'締切時点の訂正番号が不一致')
            if(filled(old)&&Date.parse(old.updatedAt)<=at(day,'15:00')) row=old
          }
        }
        const records=(prev?.records||[]).filter(r=>slotId(r)===key)
        check(records.every(e=>e.version===row.version),'版違い')
        const last=records.at(-1)
        check(new Set(records.map(r=>r.rev)).size===records.length,'訂正の重複')
        if (last) {
          check(filled(row)&&last.rev<=row.rev,'過去の版・空消去')
          if(last.rev===row.rev) check(sameInput(last,row),'同じ版の内容差異')
        }
        if (!filled(row)) {if(i===0)today.set(key,'未入力');continue}
        if (Date.parse(row.updatedAt)>at(day,'15:00')) {
          if(i===0)today.set(key,'次回取込')
          continue
        }
        if(i===0)today.set(key,'評価あり')
        eligible.push({day:d,entry:row})
        if(last && last.rev===row.rev)continue
        changes.push({day:d,id:d+'/'+workId(row)+'/'+row.rev,entry:structuredClone(row)})
      } catch(e) { issues.push({day:d,slot:key,reason:e.message}) }
    }
  }
  const inputs=Object.fromEntries(calendar.slots.map(s=>[slotId(s),isExempt(calendar,day,s)?'先行分・対象外':today.get(slotId(s))||'未確認']))
  return {changes,issues,inputs,eligible}
}
export function goal(day,now) {
  check(isDay(day)&&instant(now)&&Date.parse(now)>=at(day,'15:00'),'15時までは本番反映を行いません')
  return offset(day,1)
}
export function applyReviews(input,ideas={},now=new Date().toISOString()) {
  goal(input.day,now)
  const {changes,issues,inputs}=compareReviews(input)
  const output={},waiting=[]
  for (const change of changes) {
    const {day,entry,id}=change
    if(!ideas[id]){waiting.push(id);continue}
    try{
      const idea=plain(ideas[id],500)
      const doc=output[day]??=structuredClone(input.feedback?.[day]||{day,records:[]})
      doc.records.push({...select(entry,fields),idea,appliedAt:now})
    }catch{waiting.push(id)}
  }
  return {output,waiting,issues,inputs,added:changes.length-waiting.length}
}
export function startPlan(input,now=new Date().toISOString()) {
  const t=goal(input.day,now)
  const scan=compareReviews(input)
  const {inputs}=scan
  const {current}=reviewEvidence(input,scan)
  const {calendar,plan}=input
  check(!plan || (plan.day===t && new Set(plan.slots.map(slotId)).size===plan.slots.length && plan.slots.every(p=>calendar.slots.some(c=>c.slot===p.slot&&slotId(c)===slotId(p)))),'再開対象が一致しません')
  const slots=calendar.slots.map(s=>{
    const key=slotId(s)
    const found=plan?.slots.find(v=>slotId(v)===key)
    const advance=calendar.exempt.find(x=>x.day===t && slotId(x)===key)
    if(found) {
      check(Object.hasOwn(STAGES,found.stage)&&Boolean(advance)===!!found.advance,'再開する工程を確認')
      return structuredClone(found)
    }
    const row={account:s.account,time:s.time,slot:s.slot,environment:s.account==='dachill_club'?'windows':'cloud',
      input:inputs[key],stage:'pending',updatedAt:now}
    if(!advance && current[key])row.reviewSource=current[key]
    if(advance) {
      row.advance=true;row.title=advance.title
      if(advance.verifiedStage==='filed'||input.verifiedAdvance?.includes(key))row.stage='filed'
      else row.pause={owner:false,reason:'先行予約を再照合中',next:'照合のみ。作り直し・再依頼は行わない'}
    }
    return row
  })
  return {day:t,scheduledFor:input.day,updatedAt:plan?.updatedAt||now,slots}
}
const evidence={
  planned:['history','examples','viewerReason','oneGoal'],
  creating:['productionClear','materials','gemini'],
  created:['rendered'],
  checked:['opening','whole','audio','settings','feedback','destination'],
  ready:['drive03'],
  sending:['future','free','unsent','sameConversation','freshSession','sameVersion','currentRevision'],
  sent:['recorded'],
  confirmed:['studioId','time','account','settings','sameVersion'],
  filed:['drive04'],
  published:['actualPost','actualTime','account']
}
// Apply the transition to a copy, persist via SHA compare-and-swap, re-read, then act.
// No "send" effect is returned from a repeated or uncertain transition.
export function advance(plan,calendar,event,now=new Date().toISOString()) {
  validateCalendar(calendar)
  check(goal(plan.scheduledFor,now)===plan.day && event.day===plan.day,'対象日違い')
  const key=slotId(event)
  const next=structuredClone(plan)
  const matches=next.slots.filter(r=>slotId(r)===key)
  check(matches.length===1,'投稿枠を照合')
  const row=matches[0]
  const slot=calendar.slots.find(s=>slotId(s)===key)
  check(slot && row.slot===slot.slot && event.slot===slot.slot && Object.hasOwn(STAGES,row.stage),'連番か工程に不一致')
  const target=event.stage
  if(event.pause) {
    row.pause={owner:event.pause.owner===true,reason:plain(event.pause.reason),next:plain(event.pause.next)}
    next.updatedAt=row.updatedAt=now
    return {doc:next,effect:null}
  }
  check(Object.hasOwn(STAGES,target),'工程不明')
  if(stages.indexOf(target)<=stages.indexOf(row.stage))return {doc:next,effect:null}
  const pre=isExempt(calendar,plan.day,row)
  check(!pre || ['confirmed','filed','published'].includes(target),'先行予約済み')
  const verifyPre=pre && row.stage==='pending' && target==='confirmed'
  const reconcile=row.stage==='sending' && target==='confirmed' && event.proof?.recorded===true
  check(verifyPre||reconcile||stages.indexOf(target)===stages.indexOf(row.stage)+1,'工程を飛ばせません')
  check(evidence[target].every(k=>event.proof?.[k]===true),'確認記録が不足')
  if(stages.indexOf(target)<=stages.indexOf('sending')) {
    check(Date.parse(now)<at(plan.day,row.time),'対象時刻を過ぎています')
    check(event.environment===(row.account==='dachill_club'?'windows':'cloud'),'担当の制作環境が違います')
  }
  if(target==='planned'){
    check(slot.series.includes(event.series) && ['コメント','保存'].includes(event.goal),'正式枠と反応を確認')
    Object.assign(row,{series:event.series,title:plain(event.title),opening:plain(event.opening,500),experiment:plain(event.experiment,500),goal:event.goal})
  }
  if(target==='created') {
    check(typeof event.version==='string' && /^(?:drive:[\w-]{8,}|[a-f\d]{20})$/.test(event.version),'作品版を確認')
    row.version=event.version
  }
  if(!pre && stages.indexOf(target)>stages.indexOf('created'))check(row.version&&row.version===event.version,'検品版を確認')
  if(target==='sending')row.claim=plan.day+'/'+key+'/'+row.version
  if(target==='published')check(instant(event.publishedAt)&&Date.parse(event.publishedAt)<=Date.parse(now),'実際の公開日時が必要です')
  if(target==='published')row.publishedAt=event.publishedAt
  row.stage=target
  delete row.pause
  row.updatedAt=next.updatedAt=now
  return {doc:next,effect:target==='sending'?'verify_claim_then_send_once':null}
}
export function appendBatch(day,previous,rows,calendar,now=new Date().toISOString()) {
  goal(day,now)
  check(jst(now)===day && (!previous || previous.day===day),'実績取得の基準日が違います')
  if(previous?.batch?.finishedAt)return {doc:previous,appended:0,issues:[]}
  const doc=structuredClone(previous||{day,posts:[]}),issues=[]
  const existingBatch=doc.posts.filter(p=>instant(p.measuredAt) && Date.parse(p.measuredAt)>=at(day,'15:00') && jst(p.measuredAt)===day)
  const seen=new Set(existingBatch.map(p=>p.account+'/'+p.postId))
  const resumed=seen.size
  let appended=0
  for(const p of rows) {
    try {
      check(calendar.slots.some(s=>s.account===p.account),'対象外')
      const safe=select(p,['account','postId','kind','source','title','publishedAt','measuredAt','views','likes','comments','saves','shares','completion','retention3','averageWatchSeconds','averagePhotos','newFollowers','insightDay','workDay','time','version','goal','series'])
      validatePost(safe,day)
      check(Date.parse(safe.measuredAt)<=Date.parse(now) && Date.parse(safe.measuredAt)>=at(day,'15:00'),'現在の計測値を確認できません')
      plain(safe.title,300)
      if(safe.series)plain(safe.series)
      if(safe.version)check(/^(?:drive:[\w-]{8,}|[a-f\d]{20})$/.test(safe.version)&&p.matched===true,'作品との一致を確認')
      if(safe.insightDay)check(isDay(safe.insightDay),'視聴指標の更新日不明')
      const k=safe.account+'/'+safe.postId
      check(!observations([{day,posts:[...doc.posts,safe]}]).issues,'投稿ID不一致')
      if (seen.has(k))continue
      doc.posts.push(safe);seen.add(k);appended++
    }catch(err){issues.push(err.message)}
  }
  doc.batch={...doc.batch,finishedAt:now,added:resumed+appended,excluded:issues.length}
  return {doc,appended,issues}
}
export function bookingLine(day,cal,plan,now=Date.now()) {
  check(isDay(day),'対象日を確認')
  const s=bookingStatus(validateCalendar(cal),day,plan,now)
  if(!Array.isArray(plan?.slots) || plan.day!==day || plan.slots.length!==s.total || s.unknown)
    return '予約状況は集計できませんでした。各枠の記録を確認してください。'
  const parts=['予約確認 '+s.confirmed+'/'+s.total+'枠。']
  if(s.studio.empty)parts.push('Studioで確認した時点では'+s.studio.empty+'枠が空きでした。')
  if(s.studio.unavailable)parts.push(s.studio.unavailable+'枠はStudioで確認できませんでした。')
  if(s.next)parts.push('次の未確認枠は'+s.next.time+'の'+String(s.next.name).replace(/[\r\n]/g,' ')+'です。')
  if(s.elapsed)parts.push('予定時刻を過ぎた'+s.elapsed+'枠は照合のみです。')
  if(s.waiting)parts.push('送信・返信の確認待ち'+s.waiting+'枠は再送しません。')
  if(s.pc)parts.push('当日分のPC開始待ちは'+s.pc+'枠です。')
  return parts.join('')
}
export function morning(day,cal,review,attention=[],status='unknown',nextPlan,todayPlan,now=Date.now()) {
  check(isDay(day),'対象日を確認')
  const total=expected(validateCalendar(cal),day).length
  const list=review?.day===day?review.entries.filter(r=>!isExempt(cal,day,r)):[]
  const owners=attention.filter(r=>r.owner===true&&!r.resolvedAt)
  const link=HOME+'?date='+day
  const subject='【mytask】'+day
  const pc=pcNotice(day,cal,nextPlan)
  const body=[link,bookingLine(day,cal,todayPlan,now),'',...new Set(owners.map(o=>'要対応　'+o.target+'　'+o.reason+'　'+o.next)),
    ...(pc?[pc.reason+(pc.next?' '+pc.next:'')]:[]),
    review?.day===day?'レビュー '+list.length+' / '+total+'本　入力済み '+list.filter(filled).length+'本':'当日のレビューは取得できませんでした。',
    '作品名から開き、本人ログイン後に1〜5点かメモを入力できます。採点は任意です。','15時に直近7日間の変更を反映します。'].join('\n')
  return {subject,link,body,maySend:status==='verified_absent'}
}

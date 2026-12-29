import { FIRST_DAY, jst, offset, slotId, reviewed } from './core.mjs'
import { ratings } from './ratings.mjs'
import { evaluate, currentPlan, metricDays, recent } from './decisions.mjs'
import { lookup, rate } from './metrics.mjs'
import { el, meta, fmtDate, when } from './ui.mjs'
import { read } from './client.mjs'
import { validate } from './status.mjs'

export async function measurements(day,calendar) {
  const end=[offset(day,6),jst()].sort()[0]
  const dates=metricDays(end)
  const res=await Promise.allSettled(dates.map(d=>read('metrics/'+d+'.json')))
  const docs=res.flatMap((r,i)=>r.status==='fulfilled'&&r.value?.day===dates[i]&&Array.isArray(r.value.posts)?[r.value]:[])
  const missed=res.some((r,i)=>r.status==='rejected'||(r.value && (r.value.day!==dates[i]||!Array.isArray(r.value.posts))))
  return {docs,missed,end,...recent(docs,calendar,end)}
}
const line=(label,value)=>el('p','',el('b','',label),value)
const num=v=>v==null?'未取得':v.toLocaleString('ja-JP',{maximumFractionDigits:2})
function result(row) {
  if(!row)return '公開実績は未取得'
  return (row.views==null?'再生数未取得':num(row.views)+'再生')+' ・ '+row.goal+'率 '+
    (rate(row)==null?'未取得':num(rate(row))+'%')+'（'+when(row.measuredAt)+' 計測）'
}
async function loadHistory(data) {
  const day=offset(data.day,-1)
  const [metrics,prev]=await Promise.all([
    measurements(data.day,data.calendar),
    day<FIRST_DAY?null:read('reviews/'+day+'.json').catch(()=>undefined)
  ])
  const previous=prev?.day===day?validate({calendar:data.calendar,day,review:prev}):null
  return {...metrics,day,previous,failed:prev===undefined||!!prev&&(!previous||previous.reviewFailed||previous.reviewIssues)}
}

// Open on demand. Do not block saving a score, rebuild the editor or replace unsaved text.
export function reviewHistory(data,entry) {
  const box=el('div','')
  const detail=el('details','review-history',el('summary','','前回のレビュー・実績と今回の変更'),box)
  async function render() {
    if(!detail.open)return
    box.replaceChildren(meta('実績を照合中…'))
    try {
      if(!data.history || Date.now()-data.historyAt>60000) {
        data.history=loadHistory(data)
        data.historyAt=Date.now()
      }
      const {day,groups,previous,missed,failed,issues}=await data.history
      const plan=currentPlan(data,entry)
      const old=previous?.entries.find(e=>slotId(e)===slotId(entry))
      const same=old && (!plan?.reviewSource || (plan.reviewSource.day===day &&
        old.version===plan.reviewSource.version && old.rev===plan.reviewSource.rev))
      box.replaceChildren()
      if(missed||failed||issues)box.append(meta('一部の記録を照合できませんでした。'))
      if(old) {
        box.append(line(fmtDate(day)+'の同じ枠',old.title),
          line(same?'前回のレビュー':'前回のレビュー（制作時と異なる版）',
            (old.score?old.score+'点・'+ratings[old.score][0]:old.note?'メモのみ':'未入力')+(old.note?'　'+old.note:'')),
          line('前回の実績',result(lookup(groups,old,day))))
      } else box.append(meta('前日の同じ枠に照合できるレビューはありません。'))
      if(plan?.experiment)box.append(line('今回の変更（制作記録）',plan.experiment))
      const {row,action}=evaluate(groups,entry,data.day)
      box.append(line('今回の実績',result(row)))
      if(entry.score || entry.note)box.append(line('次回の判断目安',action))
      const rec=reviewed(data.feedback,entry)
      if(rec?.idea)box.append(line('制作担当の改善案',rec.idea))
      const link=el('a','','実績と改善を詳しく見る')
      link.href='?date='+data.day+'&view=metrics'
      link.target='_blank'
      link.rel='noopener'
      box.append(link)
    } catch {data.history=null;box.replaceChildren(meta('実績を取得できませんでした。開き直すと再試行できます。'))}
  }
  detail.ontoggle=render
  detail.addEventListener('reviewchange',render)
  return detail
}

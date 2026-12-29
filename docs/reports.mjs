import { ratings } from './ratings.mjs'
import { STAGES, slotId, expected, reviewed, filled, offset, jst, workId } from './core.mjs'
import { SOURCES, observations, lookup, rate, compare, postURL } from './metrics.mjs'
import { $, el, button, tag, meta, external, empty, intro, meter, header, fmtDate, when, alertBox } from './ui.mjs'
import { health, freshness, planRows, pcNotice } from './status.mjs'
import { read } from './client.mjs'

const number = v=>v==null?'未取得':v.toLocaleString('ja-JP',{maximumFractionDigits:2})
const percent = v=>v==null?'未取得':number(v)+'%'
const paragraph = (label,s)=>el('p','idea',el('b','',label),s)
const num = (label,value)=>el('div','',el('small','',label),el('strong','',value))
function stats(groups,row) {
  const cmp=compare(groups,row)
  const metric=row.goal
  const notes=el('div','metricnums',num('再生数',number(row.views)),...(
    metric?[num(metric+'数',number(metric==='保存'?row.saves:row.comments)),num(metric+'率',percent(rate(row,metric)))]:
    [num('コメント',number(row.comments)),num('保存',number(row.saves))]))
  const summary=meta('公開 '+when(row.publishedAt)+'　計測 '+when(row.measuredAt)+'（'+number(cmp.hours)+'時間後）')
  const comparison=cmp.viewsN || cmp.rateN
    ? '同条件の中央値　再生 '+number(cmp.viewsMedian)+'（'+cmp.viewsN+'本） ・ '+metric+'率 '+percent(cmp.rateMedian)+'（'+cmp.rateN+'本）'+(cmp.provisional?'　暫定':'')
    : '比較できる同シリーズ・同形式・同程度の公開時間の投稿はまだありません。'
  const detail=el('details','',el('summary','','視聴指標と出典'),el('p','',
    SOURCES[row.source]+' ・ '+(row.kind==='photo'?'写真':'動画')+'\nいいね '+number(row.likes)+'　保存 '+number(row.saves)+'　コメント '+number(row.comments)+'\n平均視聴 '+(row.averageWatchSeconds==null?'未取得':number(row.averageWatchSeconds)+'秒')+'　完視聴 '+percent(row.completion)+'　3秒維持 '+percent(row.retention3)),
    row.insightDay?meta('視聴指標の更新日 '+row.insightDay):null,external(postURL(row),'公開投稿を開く ↗','small'))
  return [notes,summary,meta(comparison),detail]
}
export async function metrics(data,active) {
  const {day,calendar,entries,feedback,names}=data
  const panel=$('panel')
  const latest=day>jst()?day:[offset(day,6),jst()].sort()[0]
  const dates=Array.from({length:7},(_,i)=>offset(latest,-i)).filter(d=>d>='2026-12-26' && d<=jst())
  const res=await Promise.allSettled(dates.map(d=>read('metrics/'+d+'.json')))
  if(!active())return
  const docs=res.filter((r,i)=>r.status==='fulfilled'&&r.value?.day===dates[i]&&Array.isArray(r.value.posts)).map(r=>r.value)
  const {groups,issues}=observations(docs)
  const missed=res.some((r,i)=>r.status==='rejected' || r.value && (r.value.day!==dates[i] || !Array.isArray(r.value.posts)))
  const visible=expected(calendar,day).map(s=>entries.find(e=>slotId(e)===slotId(s))).filter(Boolean)
  const matched=visible.filter(e=>lookup(groups,e,day)).length
  const head=intro('実績と改善','評価した作品に公開後の実績を照合。比較対象が5本未満の指標は暫定です。',meter(matched,visible.length,'実績を照合'))
  panel.replaceChildren(head)
  if (data.feedbackFailed || missed || issues || data.reviewFailed || data.reviewIssues) panel.append(alertBox('一部を照合できませんでした','読み取れない箇所や投稿IDが一致しないものは、集計に含めていません。'))
  const report=docs.find(x=>x.day===day)
  if(report?.note)panel.append(el('p','fine',report.note))
  const grid=el('div','cards')
  for (const item of visible) {
    const rec=reviewed(feedback,item)
    const row=lookup(groups,item,day)
    const card=el('article','card',header(item,names[item.account],tag(item.score?item.score+'点・'+ratings[item.score][0]:filled(item)?'メモのみ':'未入力','blue')),el('h3','',item.title))
    if (item.note)card.append(el('p','memo',item.note))
    if(row)card.append(...stats(groups,row))
    else card.append(meta('公開実績は未取得'))
    if (rec?.idea)card.append(paragraph('次に試すこと',rec.idea))
    else card.append(meta(data.feedbackFailed?'改善記録を確認できません':filled(item)?'取込待ち':'入力なし'))
    const prev=feedback.filter(x=>workId(x)===workId(item) && x.rev!==item.rev)
    if(prev.length)card.append(el('details','',el('summary','','過去の改善案　'+prev.length+'件'),...prev.map(x=>el('p','',(x.score?x.score+'点　':'')+(x.note||'')+'\n'+x.idea))))
    grid.append(card)
  }
  if(!visible.length)grid.append(empty('対象日のレビューはまだありません','実績を照合できた作品から表示します。'))
  panel.append(grid)
  const other=groups.flatMap(rows=>{
    if(rows.some(p=>p.workDay===day && visible.some(e=>workId(e)===workId(p))))return []
    return rows.filter(p=>jst(p.measuredAt)===day).slice(0,1)
  })
  if (other.length) {
    panel.append(el('h2','','この日に取得した他の公開投稿'),meta('レビュー対象外の作品も実績に含みます。公開からの経過時間は作品ごとに異なります。'))
    const more=el('div','cards')
    for(const post of other.sort((a,b)=>(b.views??-1)-(a.views??-1))) {
      more.append(el('article','card',el('div','pair',el('strong','',names[post.account]||post.account),tag('公開確認済み','ok')),el('h3','',post.title),...stats(groups,post)))
    }
    panel.append(more)
  }
}
export function plan(data) {
  renderPlan(data)
}
function renderPlan(data) {
  const {day,calendar,names}=data
  const nextDay=offset(day,1)
  const t=data.showPlan || (data.todayPlan && !data.plan && day>=jst()?day:nextDay)
  const plan=t===day?data.todayPlan:data.plan
  const failed=t===day?data.todayPlanFailed:data.planFailed
  const panel=$('panel')
  const records=planRows(calendar,t,plan)
  const confirmed=records.filter(r=>['confirmed','filed','published'].includes(r.stage)).length
  const remaining=expected(calendar,t).length
  const count=calendar.slots.length
  const switcher=el('div','filters')
  for(const d of [day,nextDay]){
    const b=button((d===day?'当日':'翌日')+'　'+fmtDate(d),'',()=>{data.showPlan=d;renderPlan(data)})
    b.setAttribute('aria-pressed',String(t===d))
    switcher.append(b)
  }
  const advance=count-remaining
  panel.replaceChildren(intro(fmtDate(t)+'の制作と予約','全'+count+'枠。'+(advance?'通常制作 '+remaining+'本、先行予約済み '+advance+'本。':'')+'予約と公開は別に確認します。',meter(confirmed,count,'予約ID確認')),switcher)
  if (failed) panel.append(alertBox('制作状況を一部取得できません','空き枠の判定はしていません。'))
  else if (!plan)panel.append(meta((advance?'先行分以外の':'対象日の')+'制作記録は未登録です。時刻は通常の投稿枠を表示しています。'))
  if(plan){
    const summary=el('div','tags',tag('更新 '+when(plan.updatedAt)))
    for(const [key,label] of [['created','制作済み'],['checked','検品済み'],['sent','依頼済み'],['filed','04移動'],['published','公開確認']]) {
      const stages=Object.keys(STAGES)
      summary.append(tag(label+' '+records.filter(r=>stages.indexOf(r.stage)>=stages.indexOf(key)).length+'本'))
    }
    panel.append(summary)
  }
  const grid=el('div','cards')
  for (const slot of calendar.slots) {
    const row=records.find(r=>slotId(r)===slotId(slot))
    const pre=calendar.exempt.find(e=>e.day===t && slotId(e)===slotId(slot))
    const status=row?STAGES[row.stage]||'未確認':pre?'先行予約済み':'記録待ち'
    const card=el('article','card',header(slot,names[slot.account],tag(status,row?.stage==='published'||pre?'ok':row?.pause?'warn':'')))
    card.append(el('h3','',row?.title || pre?.title || row?.series || slot.series.join(' ／ ')))
    card.append(el('div','tags',tag(pre?'レビュー対象外':slot.account==='dachill_club'?'Windows':'クラウド'),!pre&&tag(row?.input || '評価未確認'),row?.goal&&tag(row.goal)))
    if(row?.opening)card.append(paragraph('冒頭と本編の答え',row.opening))
    if(row?.experiment)card.append(paragraph('今回の改善',row.experiment))
    if(row?.pause)card.append(alertBox((row.pause.owner?'要対応 ・ ':'保留 ・ ')+row.pause.reason,row.pause.next))
    const late=freshness(row,t)
    if(late)card.append(alertBox('確認中',late))
    if(row?.updatedAt)card.append(meta('最終確認 '+when(row.updatedAt)))
    grid.append(card)
  }
  panel.append(grid)
}
export function alerts(data) {
  const area=$('alerts')
  area.replaceChildren()
  const grouped=new Map()
  function add(issue){
    if(!issue?.owner || issue.resolvedAt || !issue.reason || !issue.next) return
    const key=issue.reason+' '+issue.next
    if(!grouped.has(key))grouped.set(key,new Set())
    grouped.get(key).add(issue.target||'運用')
  }
  for(const it of data.openIssues||[])add(it)
  for(const p of [data.todayPlan,data.plan])for(const row of p?.slots||[])if(row.pause)add({...row.pause,target:fmtDate(p.day)+' '+data.names[row.account]+' '+row.time})
  for(const [label,targets] of grouped) area.append(alertBox('要対応　'+[...targets].join('・'),label))
  if(data.day===jst() && Date.now()>=Date.parse(data.day+'T09:00:00+09:00')){
    const pc=pcNotice(data.day,data.calendar,data.planFailed?undefined:data.plan)
    if(pc)area.append(alertBox(pc.verify?'ダチルの進捗を確認中':pc.reason,pc.verify?pc.reason:pc.next))
  }
  if (data.alertFailed)area.append(alertBox('対応待ちの情報を取得できませんでした','再読み込みで確認してください。'))
  for(const [title,detail] of health(data))area.append(alertBox(title,detail))
  const {morning,afternoon,updatedAt,summary}=data.run || {}
  if(morning || afternoon){
    const times=[]
    if(morning?.state==='sent')times.push('朝の案内　送信済み '+when(morning.sentAt))
    if(morning?.state==='sending')times.push('朝の案内　送信結果を確認中')
    if(afternoon?.startedAt)times.push('午後の処理　'+when(afternoon.startedAt)+' 開始')
    if(afternoon?.finishedAt)times.push(when(afternoon.finishedAt)+' 終了')
    if(times.length)area.append(el('div','tags run-times',...times.map(t=>tag(t))))
  }
  if (typeof summary==='string')area.append(el('p','fine',when(updatedAt)+'　'+summary))
}

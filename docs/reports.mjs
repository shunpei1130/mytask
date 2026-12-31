import { ratings } from './ratings.mjs'
import { STAGES, slotId, expected, reviewed, filled, offset, jst, workId } from './core.mjs'
import { SOURCES, lookup, rate, compare, postURL } from './metrics.mjs'
import { evaluate, nextPlan, currentPlan } from './decisions.mjs'
import { measurements } from './review-history.mjs'
import { $, el, button, tag, meta, external, empty, intro, meter, header, fmtDate, when, alertBox, option } from './ui.mjs'
import { health, freshness, planRows, pcNotice, bookingAlerts, studioObservation } from './status.mjs'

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
  const comparison=!row.series?'シリーズ未照合のため、同条件の比較には使いません。':cmp.viewsN || cmp.rateN
    ? '同条件の中央値　再生 '+number(cmp.viewsMedian)+'（'+cmp.viewsN+'本） ・ '+metric+'率 '+percent(cmp.rateMedian)+'（'+cmp.rateN+'本）'+(cmp.provisional?'　暫定':'')
    : '比較できる同シリーズ・同形式・同程度の公開時間の投稿はまだありません。'
  const detail=el('details','',el('summary','','視聴指標と出典'),el('p','',
    SOURCES[row.source]+' ・ '+(row.kind==='photo'?'写真':'動画')+'\nいいね '+number(row.likes)+'　保存 '+number(row.saves)+'　コメント '+number(row.comments)+'\n平均視聴 '+(row.averageWatchSeconds==null?'未取得':number(row.averageWatchSeconds)+'秒')+'　完視聴 '+percent(row.completion)+'　3秒維持 '+percent(row.retention3)),
    meta('シェア '+number(row.shares)+'　新規フォロワー '+number(row.newFollowers)+(row.kind==='photo'?'　平均閲覧枚数 '+number(row.averagePhotos):'')),
    row.insightDay?meta('視聴指標の更新日 '+row.insightDay):null,external(postURL(row),'公開投稿を開く ↗','small'))
  return [notes,summary,meta(comparison),detail]
}
export async function metrics(data,active) {
  const {day,calendar,entries,feedback,names}=data
  const panel=$('panel')
  const {docs,groups,issues,missed,end}=await measurements(day,calendar)
  if(!active())return
  const visible=expected(calendar,day).map(s=>entries.find(e=>slotId(e)===slotId(s))).filter(Boolean)
  const matched=visible.filter(e=>lookup(groups,e,day)).length
  const head=intro('実績と改善','評価した作品に公開後の実績を照合。比較対象が5本未満の指標は暫定です。',meter(matched,visible.length,'実績を照合'))
  panel.replaceChildren(head)
  const held=visible.filter(item=>evaluate(groups,item,day).hold)
  const three=visible.filter(item=>item.score===3)
  const brief=el('details','period',el('summary','',fmtDate(offset(end,-13))+'〜'+fmtDate(end)+'の公開実績　'+groups.length+'本を確認'))
  brief.append(meta('公開投稿IDごとに1本。未取得分を除き、同じ投稿の複数回の計測はまとめています。'))
  for(const id of new Set(calendar.slots.map(s=>s.account))) {
    const count=groups.filter(([p])=>p.account===id).length
    brief.append(el('div','pair',names[id],el('b','',count?count+'本':'未取得')))
  }
  panel.append(brief)
  if(three.length)panel.append(meta('3点の'+three.length+'本のうち、判断保留 '+held.length+'本 ・ 同条件で比較可能 '+(three.length-held.length)+'本'))
  if (data.feedbackFailed || missed || issues || data.reviewFailed || data.reviewIssues) panel.append(alertBox('一部を照合できませんでした','読み取れない箇所や投稿IDが一致しないものは、集計に含めていません。'))
  const report=docs.find(x=>x.day===day)
  if(report?.note)panel.append(el('p','fine',report.note))
  const unresolved=docs.flatMap(d=>Array.isArray(d.backfill?.pending)?d.backfill.pending:[])
    .filter(r=>r&&names[r.account]&&r.day===day)
  if(unresolved.length) {
    const box=el('details','period',el('summary','','初回照合で保留した枠　'+unresolved.length+'件'))
    for(const r of unresolved)box.append(meta(r.time+' '+names[r.account]+' ・ '+r.reason))
    panel.append(box)
  }
  const filters=el('div','filters')
  const account=el('select')
  account.setAttribute('aria-label','実績の担当を選ぶ')
  option(account,'','すべての担当')
  for(const [id,name] of Object.entries(names))option(account,id,name)
  const choose=button('3点のみ','',()=>{threeOnly=!threeOnly;filter()})
  let threeOnly=false
  const count=meta('')
  const cards=[]
  filters.append(account,choose,count)
  panel.append(filters)
  const grid=el('div','cards')
  for (const item of visible) {
    const rec=reviewed(feedback,item)
    const {row,action,hold}=evaluate(groups,item,day)
    const card=el('article','card',header(item,names[item.account],tag(item.score?item.score+'点・'+ratings[item.score][0]:filled(item)?'メモのみ':'未入力','blue')),el('h3','',item.title))
    if (item.note)card.append(el('p','memo',item.note))
    const current=currentPlan(data,item)
    if(current?.experiment)card.append(paragraph('今回の変更',current.experiment))
    if(row)card.append(...stats(groups,row))
    else card.append(meta(unresolved.some(v=>slotId(v)===slotId(item))?'投稿との対応を確認中':'公開実績は未取得'))
    if(row?.views===0)card.append(meta('再生0回。露出と公開状況を確認するまで、内容の良否は判断できません。'))
    if(filled(item))card.append(paragraph(hold?'再生数の確認状況':'次回の判断目安',action))
    if (rec?.idea)card.append(paragraph('制作担当の改善案',rec.idea))
    else card.append(meta(data.feedbackFailed?'改善記録を確認できません':filled(item)?'取込待ち':'入力なし'))
    const next=nextPlan(data,item,rec)
    if(next) {
      card.append(paragraph('翌日の制作記録（'+STAGES[next.stage]+'）',next.title+'\n'+next.experiment))
      const after=lookup(groups,next,data.plan.day)
      if(after)card.append(meta('翌日の結果　再生数 '+number(after.views)+' ・ '+after.goal+'率 '+percent(rate(after))+'（'+when(after.measuredAt)+' 計測）'))
    }
    const prev=feedback.filter(x=>workId(x)===workId(item) && x.rev!==item.rev)
    if(prev.length)card.append(el('details','',el('summary','','過去の改善案　'+prev.length+'件'),...prev.map(x=>el('p','',(x.score?x.score+'点　':'')+(x.note||'')+'\n'+x.idea))))
    grid.append(card)
    cards.push({item,card})
  }
  if(!visible.length)grid.append(empty('対象日のレビューはまだありません','実績を照合できた作品から表示します。'))
  panel.append(grid)
  const other=groups.flatMap(rows=>{
    if(rows.some(p=>p.workDay===day && visible.some(e=>workId(e)===workId(p))))return []
    return rows.slice(0,1)
  })
  const more=el('div','cards')
  const title=el('summary','')
  const archive=el('details','period',title,meta('1投稿につき直近の計測値を表示します。公開からの経過時間は作品ごとに異なります。'),more)
  const renderArchive=()=>{
    const subset=other.filter(p=>!account.value||p.account===account.value)
    archive.hidden=threeOnly||!subset.length
    title.textContent='期間中のほかの公開投稿　'+subset.length+'本'
    more.replaceChildren()
    if(!archive.open||archive.hidden)return
    for(const post of subset.sort((a,b)=>Date.parse(b.publishedAt)-Date.parse(a.publishedAt)))
      more.append(el('article','card',el('div','pair',el('strong','',names[post.account]||post.account),tag(fmtDate(jst(post.publishedAt)),'blue')),el('h3','',post.title),...stats(groups,post)))
  }
  function filter() {
    choose.setAttribute('aria-pressed',String(threeOnly))
    let shown=0
    for(const {item,card} of cards) {
      card.hidden=!!account.value&&account.value!==item.account||threeOnly&&item.score!==3
      if(!card.hidden)shown++
    }
    count.textContent=shown+'本'
    renderArchive()
  }
  account.onchange=filter
  archive.ontoggle=renderArchive
  panel.append(archive)
  filter()
}
export function plan(data) {
  renderPlan(data)
}
function renderPlan(data) {
  const {day,calendar,names}=data
  const nextDay=offset(day,1)
  const t=data.showPlan || (day===jst() && bookingAlerts(data).some(a=>a.day===day) ? day :
    data.todayPlan && !data.plan && day>=jst()?day:nextDay)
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
    const observation=studioObservation(row,t)
    if(observation)card.append(meta('Studio　'+when(observation.reportedAt)+' の報告で'+
      (observation.result==='empty'?'空きでした。':'予約状況を確認できませんでした。')))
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
  for(const item of bookingAlerts(data)){
    const show=button('枠を確認','small',()=>{
      data.showPlan=item.day
      $('views').querySelector('[data-view="plan"]').click()
      $('views').scrollIntoView({block:'start'})
    })
    show.setAttribute('aria-label',fmtDate(item.day)+'の制作と予約を確認')
    area.append(alertBox(item.title,item.detail,el('div','tools',show)))
  }
  const grouped=new Map()
  function add(issue){
    if(!issue?.owner || issue.resolvedAt || !issue.reason || !issue.next) return
    const key=issue.reason+' '+issue.next
    if(!grouped.has(key))grouped.set(key,new Set())
    grouped.get(key).add(issue.target||'運用')
  }
  for(const it of data.openIssues||[])add(it)
  const hasSummary=grouped.size>0
  for(const [label,targets] of grouped) area.append(alertBox('要対応　'+[...targets].join('・'),label))
  grouped.clear()
  for(const p of [data.todayPlan,data.plan])for(const row of p?.slots||[])if(row.pause)add({...row.pause,target:fmtDate(p.day)+' '+data.names[row.account]+' '+row.time})
  if(grouped.size){
    const total=[...grouped.values()].reduce((n,g)=>n+g.size,0)
    const details=el('details','period',el('summary','','枠ごとの要対応　'+total+'枠'))
    details.open=!hasSummary || total<=3
    for(const [label,targets] of grouped)details.append(alertBox([...targets].join('・'),label))
    area.append(details)
  }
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
    if(afternoon?.finishedAt)times.push(when(afternoon.finishedAt)+(afternoon.state==='paused'||afternoon.paused>0?' 一部保留':' 処理終了'))
    if(times.length)area.append(el('div','tags run-times',...times.map(t=>tag(t))))
  }
  if (typeof summary==='string')area.append(el('p','fine',when(updatedAt)+'　'+summary))
}

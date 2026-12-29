import { ratings } from './ratings.mjs'
import { reviewHistory } from './review-history.mjs'
import { workId, slotId, driveLink, expected, filled, reviewed, jst, offset } from './core.mjs'
import { $, el, icon, button, external, empty, intro, meter, header, option, meta, tag, alertBox, errorText } from './ui.mjs'
import { session, save, draft, read } from './client.mjs'

const waiting=new Map()
export const hasDrafts=()=>waiting.size>0
export function flushDrafts() { for (const fn of waiting.values()) if(fn)fn() }
function track(key,fn) {
  if(fn===undefined) waiting.delete(key)
  else waiting.set(key,fn)
  $('pending').hidden=!waiting.size
  $('pending').textContent='保存を確認できていない入力が '+waiting.size+' 件あります。'
}
function makeCard(data,entry,refreshCount) {
  const {day,names}=data
  const key=day+'/'+workId(entry)
  const stamp=el('span','stamp')
  stamp.setAttribute('role','status')
  const card=el('article','card',header(entry,names[entry.account],stamp))
  const url=driveLink(entry.media)
  const title=el('span','title',entry.title)
  const block=url?external(url,el('span','media',icon(url.includes('/folders/')?'photo':'review')),'titlelink'):el('div','titlelink')
  block.append(title)
  if(url) {
    block.append(icon('up'))
    block.setAttribute('aria-label',entry.title+'をDriveで開く')
  }
  const sub=el('p','meta sub',entry.series+' ・ '+entry.goal+'狙い')
  const status=el('div','tags')
  const history=reviewHistory(data,entry)
  const display=el('div','',block,sub)
  const rating=el('div','rating')
  rating.setAttribute('role','group')
  rating.setAttribute('aria-label',entry.time+' '+names[entry.account]+' の点数')
  const note=el('textarea','note')
  note.rows=1
  note.maxLength=2000
  note.placeholder='メモを追加（任意・公開）'
  note.setAttribute('aria-label',entry.time+' '+names[entry.account]+' のメモ')
  const message=el('div','fine error')
  message.hidden=true
  let timer, busy=false, conflict=false, composing=false
  const editable=!!session() && !!url
  let restored=editable&&draft.get(key)
  if(restored?.score===entry.score && restored?.note===entry.note) { draft.del(key);restored=null }
  let score=restored?restored.score:entry.score
  note.value=restored?restored.note:entry.note
  const differs=()=>score!==entry.score || note.value!==entry.note
  function updateButtons() {
    for (const b of rating.children) b.setAttribute('aria-pressed',String(+b.value===score))
  }
  function savedLabel() {
    if(history.open)history.dispatchEvent(new Event('reviewchange'))
    const applied=reviewed(data.feedback,entry)
    stamp.className='stamp'+(filled(entry)?' ok':'')
    stamp.replaceChildren(...(filled(entry)?[icon('check'),'保存済み']:['未入力']))
    status.replaceChildren()
    for (const t of entry.keep || []) status.append(tag('残す ・ '+t,'ok'))
    for (const t of entry.change || []) status.append(tag('見直す ・ '+t,'warn'))
    if (filled(entry)) status.append(tag(applied?'取込済み':data.feedbackFailed?'取込状況を確認できません':day<offset(jst(),-6)?'受付期間外':'15時の取込待ち',applied?'ok':''))
    if (!url) status.append(tag('素材リンクを確認中','warn'))
    status.hidden=!status.childElementCount
  }
  function clean() {
    clearTimeout(timer)
    draft.del(key)
    track(key,undefined)
    message.hidden=true
    conflict=false
    card.classList.remove('dirty','issue')
    savedLabel()
    updateButtons()
    refreshCount()
  }
  function snapshot(){
    return {kind:'review',day,account:entry.account,time:entry.time,version:entry.version,rev:entry.rev,score,note:note.value}
  }
  function pending() {
    card.classList.add('dirty')
    status.hidden=true
    stamp.className='stamp warn'
    stamp.textContent=busy?'保存中…':'未保存'
    draft.put(key,snapshot())
    track(key,conflict?null:commit)
  }
  function restore() {
    score=entry.score;note.value=entry.note
    clean()
  }
  async function compareWithSaved(){
    try {
      const latest=await read('reviews/'+day+'.json')
      const row=latest?.entries.find(x=>workId(x)===workId(entry))
      if (!row) throw Error('version')
      if(row.score===score && row.note===note.value) {Object.assign(entry,row);clean();return}
      const copy=el('p','memo','GitHubに保存済み　'+(row.score||'点数なし')+'　'+(row.note||'メモなし'))
      message.replaceChildren(copy,el('div','tools',
        button('保存済みを採用','small',()=>{Object.assign(entry,row);restore()}),
        button('この入力で訂正','small',()=>{Object.assign(entry,row);conflict=false;dirty(true)})))
    } catch {message.replaceChildren('同じ作品版を取得できません。入力を控えてから確認してください。',button('再読込','small',compareWithSaved),button('入力を戻す','small',restore))}
  }
  function failed(err) {
    card.classList.add('issue')
    status.hidden=true
    conflict=err.status===409
    track(key,null)
    stamp.className='stamp error'
    stamp.textContent='未保存'
    message.hidden=false
    message.replaceChildren(el('p','',errorText(err)))
    const controls=el('div','tools')
    if(conflict)controls.append(button('保存済みと比較','small',compareWithSaved))
    else if(err.status===401)controls.append(button('再ログイン','small',data.login))
    else controls.append(button('再試行','small',commit))
    controls.append(button('入力を戻す','small',restore))
    message.append(controls)
  }
  async function commit() {
    clearTimeout(timer)
    if (busy||conflict||composing) return
    if (!differs()) {clean();return}
    busy=true
    const cmd=snapshot()
    pending()
    try {
      const row=await save(cmd)
      if (workId(row)!==workId(entry) || row.score!==cmd.score || row.note!==cmd.note) throw Error('保存結果不一致')
      Object.assign(entry,row)
      busy=false
      if (differs()) dirty()
      else clean()
    } catch(e) {busy=false;failed(e)}
  }
  function dirty(immediate=false) {
    clearTimeout(timer)
    updateButtons()
    if (conflict) {draft.put(key,{...snapshot(),rev:-1});return}
    if (!busy && !differs()) {clean();return}
    message.hidden=true
    card.classList.remove('issue')
    pending()
    if (!busy && !composing) timer=setTimeout(commit,immediate?0:800)
  }
  for(let n=1;n<=5;n++) {
    const b=button(String(n),'',()=>{score=n;dirty()})
    const [label,meaning]=ratings[n]
    b.value=String(n)
    b.append(el('small','',label))
    b.setAttribute('aria-label',n+'点 '+meaning)
    b.disabled=!editable
    rating.append(b)
  }
  updateButtons()
  note.addEventListener('input',()=>dirty())
  note.addEventListener('compositionstart',()=>{composing=true})
  note.addEventListener('compositionend',()=>{composing=false;dirty()})
  note.addEventListener('blur',()=>{if(differs()&&waiting.get(key))commit()})
  card.append(display,rating)
  if(editable)card.append(note)
  else if(entry.note)card.append(el('p','memo',entry.note))
  card.append(message,status,history)
  // Only refresh the label. Replacing a textarea here would drop focus or pending IME input.
  card.addEventListener('feedbackchange',()=>{
    if(!busy && !composing && !waiting.has(key) && !differs())savedLabel()
  })
  savedLabel()
  if(restored) {
    failed({status:restored.rev!==entry.rev?409:503,message:'このタブに保存前の入力が残っています。内容を確認してください。'})
  }
  return card
}

export function reviews(data) {
  const {day,calendar,entries,names,reviewFailed}=data
  const slots=expected(calendar,day)
  const panel=$('panel')
  const list=slots.map(s=>entries.find(e=>slotId(e)===slotId(s))).filter(Boolean)
  const count=()=>list.filter(filled).length
  const box=el('div','side')
  const measure=()=>box.replaceChildren(...meter(count(),slots.length,'入力済み').childNodes)
  const remaining=slots.length-list.length
  measure()
  const guide=session()?'作品名でDriveを開けます。点数・メモは片方だけでも自動保存されます。':'作品名でDriveを開けます。点数やメモは本人のGitHubログインで編集できます。'
  panel.replaceChildren(intro('TikTokのレビュー',guide,box))
  const scale=el('section','scale',el('h3','','点数の目安'))
  for(const [n,[,meaning]] of Object.entries(ratings)) {
    scale.append(el('p','',el('b','',n+'点'),meaning))
  }
  panel.append(scale)
  if(reviewFailed) {panel.append(alertBox('評価を読み込めませんでした','再読み込みしてください。'));return}
  if(data.reviewIssues)panel.append(alertBox('照合が必要な記録が '+data.reviewIssues+' 件あります','作品の版や素材を特定できない記録だけ、入力を保留しています。'))
  const skip=calendar.slots.length-slots.length
  if(skip || remaining || day<offset(jst(),-6)) {
    const notices=el('div','tags')
    if(remaining) notices.append(tag('作品確認待ち '+remaining+'本','warn'))
    if(skip) notices.append(tag('メロス先行分 '+skip+'本は対象外'))
    if(day<offset(jst(),-6)) notices.append(tag('過去の記録。直近7日間が自動取込の対象です。','warn'))
    panel.append(notices)
  }
  if (!list.length) {
    panel.append(empty('確認できる作品はまだありません',data.todayPlan?'「制作・予約」で各枠の状況を確認できます。':'作品と素材を照合できたものから、ここに表示されます。'))
    return
  }
  let blank=false
  const grid=el('div','cards')
  const filters=el('div','filters')
  const account=el('select')
  account.setAttribute('aria-label','担当を選ぶ')
  option(account,'','すべての担当')
  for(const id of new Set(list.map(x=>x.account)))option(account,id,names[id])
  const all=button('すべて','',()=>{if(!hasDrafts()){blank=false;render()}else flushDrafts()})
  const unfilled=button('未入力のみ','',()=>{if(!hasDrafts()){blank=true;render()}else flushDrafts()})
  const render=()=>{
    if(hasDrafts()){flushDrafts();return false}
    grid.replaceChildren()
    all.setAttribute('aria-pressed',String(!blank))
    unfilled.setAttribute('aria-pressed',String(blank))
    for (const entry of list.filter(v=>(!blank||!filled(v))&&(!account.value||account.value===v.account))) {
      grid.append(makeCard(data,entry,measure))
    }
    if(!grid.childElementCount) grid.append(empty('入力できる作品はすべて確認済みです','「すべて」で見直せます。'))
    return true
  }
  let last=''
  account.onchange=()=>{if(render()) last=account.value;else account.value=last}
  filters.append(all,unfilled,account)
  panel.append(filters,grid)
  render()
}

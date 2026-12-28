import { jst, STATES } from './core.mjs'
import { $, el, button, empty, intro, errorText, fmtDate, notice, option, tag, when } from './ui.mjs'
import { session, save, draft, read } from './client.mjs'

let editing=null, busy=false, current, mode='active'
const form=$('taskForm'), dialog=$('editor')
STATES.forEach(s=>option($('status'),s,s))
function edit(item,restored=false) {
  editing=item || {id:crypto.randomUUID(),rev:0,title:'',next:'',due:'',status:STATES[0]}
  $('editTitle').textContent=editing.rev?'タスクを編集':'タスクを追加'
  $('taskTitle').value=editing.title
  $('due').value=editing.due
  $('status').value=editing.status
  $('taskNext').value=editing.next
  $('taskError').replaceChildren(restored?'保存前の入力を復元しました。':'')
  dialog.showModal()
  $('taskTitle').focus()
}
function values(){
  return {kind:'task',id:editing.id,rev:editing.rev,title:$('taskTitle').value,due:$('due').value,
    status:$('status').value,next:$('taskNext').value}
}
function close(){
  if(busy)return
  draft.del('tasks')
  editing=null
  dialog.close()
}
$('cancel').onclick=close
dialog.oncancel=e=>{e.preventDefault();close()}
form.oninput=()=>draft.put('tasks',values())
async function put(cmd) {
  busy=true
  $('saveTask').disabled=true
  $('cancel').disabled=true
  try {
    const row=await save(cmd)
    if(row.id!==cmd.id) throw Error('id')
    current.tasks=[row,...current.tasks.filter(t=>t.id!==row.id)]
    mode=row.status==='完了'?'done':'active'
    if (dialog.open)dialog.close()
    draft.del('tasks')
    editing=null
    updateCount(current.tasks)
    tasks(current)
    notice('「'+row.title+'」を保存しました。',true)
  } finally {
    busy=false
    $('saveTask').disabled=false
    $('cancel').disabled=false
  }
}
form.onsubmit=async event=>{
  event.preventDefault()
  if(busy)return
  const cmd=values()
  draft.put('tasks',cmd)
  $('taskError').replaceChildren()
  try{await put(cmd)}
  catch(e) {
    const msg=$('taskError')
    msg.textContent=errorText(e)
    if(e.status===409) {
      try {
        const fresh=await read('tasks.json')
        const row=fresh?.items?.find(t=>t.id===cmd.id)
        if(!row)return
        msg.append(el('span','memo', [row.title,row.due,row.status,row.next].join('　')),
          button('保存済みを採用','small',()=>{editing=null;draft.del('tasks');dialog.close();current.tasks=fresh.items;tasks(current)}),
          button('この入力で訂正する','small',()=>{editing=row;draft.put('tasks',values());msg.textContent='入力を確認して「保存する」を押してください。'}))
      }catch{}
    }
    if(e.status===401)msg.append(button('再ログイン','small',()=>current.login()))
  }
}
export function updateCount(items) {
  const n=items?.filter(t=>t.status!=='完了').length
  $('taskCount').textContent=n?String(n):''
}
export function tasks(data) {
  current=data
  const panel=$('panel')
  const rows=data.tasks
  const editOK=!!session()
  panel.replaceChildren(intro('他のタスク','期限・状態・次にすることを、日付をまたいで管理します。',
    editOK&&!data.taskFailed?button('追加する','action',()=>edit(),'add'):null))
  if (data.taskFailed) {
    panel.append(empty('タスクを読み込めませんでした','再読み込みしてから操作してください。'))
    return
  }
  const open=rows.filter(t=>t.status!=='完了')
  const filters=el('div','filters')
  for(const [value,label,n] of [['active','進行中・未完了',open.length],['done','完了',rows.length-open.length]]) {
    const b=button(label+' '+n,'',()=>{mode=value;tasks(data)})
    b.setAttribute('aria-pressed',String(mode===value))
    filters.append(b)
  }
  const grid=el('div','cards')
  panel.append(filters,grid)
  const shown=rows.filter(item=>(item.status==='完了')===(mode==='done'))
  shown.sort((a,b)=>mode==='done'?Date.parse(b.completedAt)-Date.parse(a.completedAt):(a.due||'9999').localeCompare(b.due||'9999'))
  if(!shown.length)grid.append(empty(mode==='done'?'完了したタスクはありません':'未完了のタスクはありません',editOK?'「追加する」から登録できます。':'登録や編集には本人ログインが必要です。'))
  for (const row of shown) {
    const done=row.status==='完了'
    const tag1=tag(row.status,done?'ok':row.status==='対応待ち'?'warn':'blue')
    const late=!done&&row.due&&row.due<jst()
    const tag2=tag(row.due?(late?'期限超過　':'期限　')+fmtDate(row.due,true):'期限なし',late?'error':'')
    const card=el('article','card'+(done?' done':''),el('div','tags',tag1,tag2),el('h3','tasktitle',row.title))
    if(row.next)card.append(el('p','idea',el('b','','次にすること'),row.next))
    if (done)card.append(el('p','meta','完了　'+when(row.completedAt)))
    if (editOK) {
      const toggle=button(done?'未完了に戻す':'完了する','small',async()=>{
        if(busy)return
        toggle.disabled=true
        try {await put({kind:'task',id:row.id,title:row.title,due:row.due,next:row.next,rev:row.rev,status:done?'未着手':'完了'})}
        catch(e) {notice(errorText(e)+'　保存状況を再確認してください。');toggle.disabled=false}
      },'check')
      card.append(el('div','taskbottom',button('編集','small',()=>edit(row),'edit'),toggle))
    }
    grid.append(card)
  }
  const previous=editOK&&draft.get('tasks')
  if(previous&&!dialog.open&&!busy)edit(previous,true)
}

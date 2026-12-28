export const HOME = 'https://shunpei1130.github.io/mytask/'
export const SERVICE = 'https://mytask-github.s-hasegawa1130.workers.dev'
export const RAW = 'https://raw.githubusercontent.com/shunpei1130/mytask/data/'
export const STATES = ['未着手', '進行中', '対応待ち', '完了']
export const FIRST_DAY = '2026-12-26'
export const STAGES = {
  pending: '準備中', planned: '企画済み', creating: '制作中', created: '検品待ち',
  checked: '検品済み', ready: '依頼前', sending: '送信結果の確認中', sent: '予約の返答待ち',
  confirmed: '予約ID確認済み', filed: '04へ移動済み', published: '公開確認済み'
}

export function isDay(d) {
  if (typeof d !== 'string' || !/^20\d\d-\d\d-\d\d$/.test(d)) return false
  const dt = new Date(d)
  return Number.isFinite(dt.getTime()) && dt.toISOString().slice(0,10) === d
}
export const jst = (d = Date.now()) => new Date(+new Date(d) + 32400000).toISOString().slice(0,10)
export function offset(day, count) {
  if (!isDay(day) || !Number.isInteger(count)) throw new Error('日付を確認してください')
  return new Date(+new Date(day) + count * 86400000).toISOString().slice(0,10)
}
export const slotId = v => v.account + '/' + v.time
export const workId = v => slotId(v) + '/' + v.version
export const sameWork = (a,b) => workId(a) === workId(b)
export const filled = e => !!(e?.score || e?.note?.trim())
export const reviewed = (rows, item) => rows.findLast(r => sameWork(r,item) && r.rev === item.rev)
export const expected = (calendar, day) => calendar.slots.filter(s => !isExempt(calendar,day,s))
export const isExempt = (calendar,day,s) => calendar.exempt.some(e=>e.day === day && slotId(e) === slotId(s))
export function driveLink(s) {
  if (typeof s !== 'string' || !/^https:\/\/drive\.google\.com\/(?:file\/d\/[\w-]+\/view|drive\/(?:u\/\d+\/)?folders\/[\w-]+)(?:\?usp=[\w-]+)?$/.test(s)) return null
  return s
}
export function allowedPath(p) {
  if (p === 'tasks.json' || p === 'calendar.json' || p === 'attention.json') return true
  const m = /^(?:reviews|feedback|plans|metrics|runs)\/(\d{4}-\d\d-\d\d)\.json$/.exec(p)
  return !!m && isDay(m[1])
}
export function contentPath(command) {
  if (command?.kind === 'task') return 'tasks.json'
  if (command?.kind === 'review' && isDay(command.day)) return 'reviews/' + command.day + '.json'
  throw new Problem(400,'入力対象を確認してください')
}
export class Problem extends Error {
  constructor(status, message) { super(message); this.status = status }
}
export function publicText(value, limit = 2000) {
  if (typeof value !== 'string' || value.length > limit || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) {
    throw new Problem(400,'入力の長さや文字を確認してください')
  }
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|(?:gh[pousr]_|github_pat_|sk-[a-zA-Z0-9_-]{4,}|-----BEGIN .*PRIVATE KEY|bearer\s+\S{8,})|(?:^|\D)(?:0[789]0[- ]?\d{4}[- ]?\d{4})(?!\d)/iu.test(value)) {
    throw new Problem(400,'公開用です。連絡先や秘密情報を取り除いてください')
  }
  return value
}
function requireThat(ok,message = '入力内容を確認してください') {
  if (!ok) throw new Problem(400, message)
}
function sameRev(row,rev) {
  if (row.rev !== rev) throw new Problem(409,'別の端末で更新されました。保存済みの内容を確認してください')
}

// Always derive writes from a fresh server-side copy. Never accept an arbitrary document.
export function change(doc,cmd,now = new Date().toISOString()) {
  contentPath(cmd)
  requireThat(Number.isSafeInteger(cmd.rev) && cmd.rev >= 0)
  let row, patch
  if (cmd.kind === 'review') {
    requireThat(isDay(doc.day) && cmd.day === doc.day && typeof cmd.version === 'string' && cmd.version)
    requireThat(typeof cmd.account === 'string' && typeof cmd.time === 'string')
    const matches = doc.entries.filter(e=> e.account === cmd.account && e.time === cmd.time)
    if (matches.length !== 1 || matches[0].version !== cmd.version) throw new Problem(409,'作品の版が一致しません。再読み込みしてください')
    row = matches[0]
    const score = cmd.score
    requireThat(score === null || (Number.isInteger(score) && score >= 1 && score <= 5))
    const note = publicText(cmd.note)
    if (row.score !== score || row.note !== note) sameRev(row,cmd.rev)
    requireThat(score || note.trim(),'点数かメモを入力してください')
    requireThat(!row.score || score,'採点済みの点数は空にできません')
    requireThat(!row.note?.trim() || note.trim(),'保存済みのメモは空にできません')
    patch = {score,note}
  } else {
    requireThat(typeof cmd.id === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(cmd.id))
    requireThat(STATES.includes(cmd.status) && (cmd.due === '' || isDay(cmd.due)))
    const title = publicText(cmd.title,120).trim()
    requireThat(title,'タスク名を入力してください')
    const next = publicText(cmd.next,500).trim()
    const matches = doc.items.filter(t=>t.id === cmd.id)
    if (matches.length > 1 || (!matches.length && cmd.rev !== 0)) throw new Problem(409,'対象のタスクが見つかりません')
    row = matches[0]
    if (!row) {
      requireThat(doc.items.length < 1000,'登録上限です。完了済みのタスクを整理してください')
      row = {id:cmd.id,rev:0,createdAt:now}
      doc.items.push(row)
    }
    patch = {title,next,due:cmd.due,status:cmd.status}
  }
  if (Object.entries(patch).every(([k,v])=>v===row[k])) return {row,changed:false}
  sameRev(row,cmd.rev)
  if (cmd.kind === 'task') row.completedAt = patch.status === '完了' ? (row.completedAt || now) : null
  Object.assign(row, patch, {rev:cmd.rev+1, updatedAt:now})
  return {row,changed:true}
}

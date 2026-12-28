import { HOME, RAW, SERVICE, allowedPath, isDay, Problem } from './core.mjs'

const KEY = 'mytask.session.v1'
const LOGIN = 'mytask.auth.v1'
const storage = {
  read(k){ try { return JSON.parse(sessionStorage.getItem(k)) } catch { return null } },
  set(k,v){ sessionStorage.setItem(k, JSON.stringify(v)) },
  drop(k){ try { sessionStorage.removeItem(k) } catch {} }
}
export function session() {
  const value = storage.read(KEY)
  return value?.exp > Date.now() && value.session || null
}
export function logout() { storage.drop(KEY) }
async function api(path, body, auth=true) {
  const headers = {}
  if (auth) {
    const key = session()
    if (!key) throw new Problem(401,'もう一度ログインしてください')
    headers.Authorization = 'Bearer ' + key
  }
  if (body) headers['Content-Type']='application/json'
  const response = await fetch(SERVICE + path,{
    method:body?'POST':'GET', headers, credentials:'omit', redirect:'error',cache:'no-store',
    signal:AbortSignal.timeout(18000),body:body && JSON.stringify(body)
  })
  const data = await response.json()
  if (!response.ok) {
    if (response.status === 401) logout()
    throw new Problem(response.status, data.error || '接続できませんでした')
  }
  return data
}
const url64 = a=>btoa(String.fromCharCode(...a)).replaceAll('+','-').replaceAll('/','_').replace(/=+$/,'')
const nonce = ()=>url64(crypto.getRandomValues(new Uint8Array(32)))
export async function signIn(day,view) {
  const config = await api('/config',undefined,false)
  if (!config.clientId) throw new Problem(503,'本人認証を準備中です')
  const verifier = nonce(), state = nonce()
  const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))
  const params = new URLSearchParams({
    client_id:config.clientId, redirect_uri:HOME, state,
    code_challenge:url64(new Uint8Array(digest)),code_challenge_method:'S256',
    login:'shunpei1130',allow_signup:'false'
  })
  storage.set(LOGIN,{state,verifier,day,view,until:Date.now()+600000})
  location.assign('https://github.com/login/oauth/authorize?' + params)
}
export async function finishLogin() {
  const params = new URLSearchParams(location.search)
  if (!params.has('code') && !params.has('error')) return null
  const op = storage.read(LOGIN)
  storage.drop(LOGIN)
  history.replaceState(null,'',location.pathname)
  if (!op || !isDay(op.day) || op.state!==params.get('state') || op.until<Date.now() || !params.get('code')) {
    throw new Problem(403,'ログインを完了できませんでした。もう一度お試しください')
  }
  const result=await api('/login',{code:params.get('code'),verifier:op.verifier},false)
  if (!result.session || !result.exp) throw new Problem(403,'認証を確認できませんでした')
  storage.set(KEY,result)
  return {day:op.day,view:op.view}
}
export async function read(path) {
  if (!allowedPath(path)) throw new Problem(400,'ファイルの指定が無効です')
  if (session()) {
    try { return (await api('/read',{path})).doc }
    catch(e) {
      if (e.status===404) return null
      if (e.status!==401) throw e
    }
  }
  const res = await fetch(RAW + path + '?v=' + Date.now(),{cache:'no-store', credentials:'omit',signal:AbortSignal.timeout(14000)})
  if (res.status===404) return null
  if (!res.ok) throw new Problem(res.status,'GitHubからの取得に失敗しました')
  return res.json()
}
// One write per file at a time, including rapid mobile edits.
let queue=Promise.resolve()
export function save(command) {
  const request = queue.then(()=>api('/save',command)).then(r=>r.row)
  queue = request.catch(()=>{})
  return request
}
export const draft = {
  put(key,v){try{ storage.set('mytask.draft.' + key,v) }catch{}},
  get(key){return storage.read('mytask.draft.' + key)},
  del(key){storage.drop('mytask.draft.' + key)}
}

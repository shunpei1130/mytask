import { HOME, allowedPath, contentPath, change, Problem } from '../docs/core.mjs'

const ORIGIN = new URL(HOME).origin
const REPO = 'https://api.github.com/repos/shunpei1130/mytask'
const OWNER = 148405303
const PROJECT = 1514462563
const BRANCH = 'data'
const HEADERS = { 'Accept': 'application/vnd.github+json', 'User-Agent':'mytask-pages', 'X-GitHub-Api-Version':'2022-11-28' }
const encoder = new TextEncoder()
const decoder = new TextDecoder()
function base64(bytes) {
  let s = ''
  for (let i=0; i<bytes.length; i+=8192) s += String.fromCharCode(...bytes.subarray(i,i+8192))
  return btoa(s)
}
const bytes = s=>Uint8Array.from(atob(s), c=>c.charCodeAt(0))
const deny = ()=>new Problem(403,'本人のGitHubアカウントで認証してください')
const unauthorized = ()=>new Problem(401,'編集の有効期限が切れました。再ログインしてください')
const unavailable = (code='GH')=>new Problem(503,'GitHubに接続できません。時間をおいて再試行してください（'+code+'）')
const ready = env => !!(env.CLIENT_ID && env.CLIENT_SECRET && env.SESSION_KEY)
const key = env=>crypto.subtle.importKey('raw',bytes(env.SESSION_KEY),'AES-GCM',false,['encrypt','decrypt'])
const aad = encoder.encode(HOME + '|' + PROJECT + '|v1')
async function seal(env,value) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad},await key(env),encoder.encode(JSON.stringify(value)))
  return base64(iv) + '.' + base64(new Uint8Array(data))
}
async function session(req,env) {
  try {
    const header = req.headers.get('Authorization') || ''
    if (!header.startsWith('Bearer ') || header.length > 2300) throw unauthorized()
    const parts = header.slice(7).split('.')
    if (parts.length !== 2) throw unauthorized()
    const data = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(parts[0]),additionalData:aad},await key(env),bytes(parts[1]))
    const {id,exp,token} = JSON.parse(decoder.decode(data))
    if (id !== OWNER || !Number.isSafeInteger(exp) || exp <= Date.now() || !token) throw unauthorized()
    return token
  } catch { throw unauthorized() }
}
async function git(url, token, payload) {
  const res = await fetch(url,{
    redirect:'manual',
    headers:{...HEADERS,Authorization:'Bearer ' + token,'Content-Type':'application/json','Cache-Control':'no-cache'},
    method:payload?'PUT':'GET', body:payload && JSON.stringify(payload)
  })
  if (res.status === 401) throw unauthorized()
  if (res.status === 403 && res.headers.get('x-ratelimit-remaining') !== '0') throw deny()
  if (res.status === 409 || res.status === 422) throw new Problem(409,'同時更新です。保存状況を確認してください')
  if (res.status === 404) throw new Problem(404,'未登録です')
  if (!res.ok) throw unavailable((url===REPO?'R':url.endsWith('/user')?'U':'D')+res.status)
  return res.json()
}
async function login(env,input) {
  if (!/^[\w-]{10,128}$/.test(input.code || '') || !/^[A-Za-z0-9._~-]{43,128}$/.test(input.verifier || '')) throw deny()
  const res = await fetch('https://github.com/login/oauth/access_token',{
    method:'POST',redirect:'manual',headers:{'Accept':'application/json','User-Agent':'mytask-pages','Content-Type':'application/x-www-form-urlencoded'},
    body:new URLSearchParams({client_id:env.CLIENT_ID,client_secret:env.CLIENT_SECRET,redirect_uri:HOME,
      code:input.code,code_verifier:input.verifier}).toString()
  }).catch(()=>{throw unavailable('OAuth')})
  if (!res.ok) throw unavailable('O'+res.status)
  const credentials = await res.json().catch(()=>{throw unavailable('JSON')})
  const token = credentials.access_token
  if (!token) throw deny()
  const user = await git('https://api.github.com/user',token).catch(e=>{throw e instanceof Problem?e:unavailable('User')})
  if (user.id !== OWNER || user.login !== 'shunpei1130') throw deny()
  const repo = await git(REPO,token).catch(e=>{throw e instanceof Problem?e:unavailable('Repo')})
  if (repo.id !== PROJECT || repo.owner?.id !== OWNER || !repo.permissions?.push) throw deny()
  const exp = Date.now() + Math.min(21600,Number(credentials.expires_in) || 21600)*1000
  const session=await seal(env,{id:OWNER,exp,token}).catch(()=>{throw unavailable('Session')})
  return {session,exp}
}
async function read(path,token) {
  if (!allowedPath(path)) throw deny()
  const file = await git(REPO + '/contents/' + path + '?ref=' + BRANCH,token)
  if (file.type !== 'file' || file.encoding !== 'base64' || !file.sha || !file.content) throw unavailable()
  return {doc:JSON.parse(decoder.decode(bytes(file.content))),sha:file.sha}
}
async function save(input,token) {
  const path = contentPath(input)
  for (let i=0;i<3;i++) {
    const {doc,sha} = await read(path,token)
    const {row,changed} = change(doc,input)
    if (!changed) return {row}
    const encoded = encoder.encode(JSON.stringify(doc,null,2) + '\n')
    if (encoded.length>990000) throw new Problem(413,'保存上限に達しました。完了分を整理してください')
    try {
      const out = await git(REPO + '/contents/' + path,token,{
        branch:BRANCH,sha,content:base64(encoded),
        message:input.kind==='task' ? 'タスクを更新' : input.day + ' のレビューを更新'
      })
      if (!out.content?.sha) throw unavailable()
      return {row}
    } catch (err) {
      // Only retry GitHub's optimistic-lock failure. An unconfirmed PUT is reconciled by a fresh read.
      if (err.status !== 409 || i===2) throw err
    }
  }
}
function json(value,status=200) {
  return new Response(status===204 ? null : JSON.stringify(value),{
    status,headers:{
      'Content-Type':'application/json;charset=UTF-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff',
      'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers':'Content-Type,Authorization','Access-Control-Max-Age':'600',
      'Referrer-Policy':'no-referrer','Content-Security-Policy':"default-src 'none'; frame-ancestors 'none'",
      'Vary':'Origin'
    }
  })
}
async function body(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers.get('Content-Type') || '')) throw new Problem(415,'JSONのみ対応しています')
  if (Number(req.headers.get('Content-Length'))>16000 || !req.body) throw new Problem(413,'入力が長すぎます')
  const reader = req.body.getReader()
  let buf = '', size = 0
  const decode = new TextDecoder()
  for (;;) {
    const {done,value} = await reader.read()
    if (done) break
    size+=value.length
    if (size>16000) { await reader.cancel(); throw new Problem(413,'入力が長すぎます') }
    buf += decode.decode(value,{stream:true})
  }
  try {
    const data = JSON.parse(buf+decode.decode())
    if (data && typeof data === 'object' && !Array.isArray(data)) return data
  } catch {}
  throw new Problem(400,'入力形式を確認してください')
}
export default {
  async fetch(req,env) {
    try {
      const url = new URL(req.url)
      if (url.search) throw deny()
      if (req.method === 'GET' && url.pathname === '/config') return json({clientId:ready(env)?env.CLIENT_ID:null})
      if (req.headers.get('Origin') !== ORIGIN) throw deny()
      if (req.method === 'OPTIONS') return json(null,204)
      if (req.method !== 'POST') throw new Problem(405,'利用できない操作です')
      if (!ready(env)) throw unavailable()
      if (url.pathname === '/login') return json(await login(env,await body(req)))
      const token = await session(req,env)
      if (url.pathname === '/save') return json(await save(await body(req),token))
      if (url.pathname === '/read') return json({doc:(await read((await body(req)).path,token)).doc})
      throw deny()
    } catch (e) {
      const err = e instanceof Problem ? e : unavailable('処理')
      return json({error:err.message},err.status)
    }
  }
}

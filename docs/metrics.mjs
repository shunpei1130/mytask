import {isDay, jst, sameWork} from './core.mjs'

export const SOURCES=Object.freeze({studio:'TikTok Studio',muse:'Muse',tiktok:'TikTok 公開画面'})

export function instant(value) {
  return typeof value==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.test(value) && isDay(value.slice(0,10)) && Number.isFinite(Date.parse(value))
}
export const elapsed = row=>(Date.parse(row.measuredAt)-Date.parse(row.publishedAt))/3600000
export function rate(row,goal=row?.goal) {
  const n = goal==='コメント'?row?.comments:goal==='保存'?row?.saves:null
  if (n==null || !(row?.views>0)) return null
  return 100*n/row.views
}
export function median(numbers) {
  const x = numbers.filter(Number.isFinite).sort((a,b)=>a-b)
  const n = x.length
  if (!n) return null
  return n%2?x[(n-1)/2]:(x[n/2]+x[n/2-1])/2
}
export function validatePost(p,day) {
  const invalid = msg=>{ throw Error('実績データを確認してください。'+msg) }
  if (!/^[a-z0-9_]+$/.test(p.account) || typeof p.postId!=='string' || !/^\d{12,25}$/.test(p.postId)) invalid('アカウントか投稿IDが不明です')
  if (!instant(p.publishedAt) || !instant(p.measuredAt) || elapsed(p)<0 || jst(p.measuredAt)!==day) invalid('公開日時か計測日時が不正です')
  if (!['video','photo'].includes(p.kind) || typeof p.source!=='string' || !Object.hasOwn(SOURCES,p.source) || !p.title?.trim()) invalid('形式・出典・題名が必要です')
  if (p.source==='tiktok' && (['completion','averageWatchSeconds','retention3','insightDay','averagePhotos','newFollowers'].some(k=>p[k]!=null) ||
    !['views','comments','likes','saves','shares'].some(k=>p[k]!=null))) invalid('公開画面で確認した実数だけを記録してください')
  if (p.version || p.workDay || p.time) {
    if (!p.version || !isDay(p.workDay) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(p.time) || !p.series || !['コメント','保存'].includes(p.goal)) invalid('元の作品との対応が不明です')
  }
  for (const k of ['views','likes','comments','saves','shares','newFollowers']) if (p[k]!=null && (!Number.isSafeInteger(p[k]) || p[k]<0)) invalid(k)
  if(p.averagePhotos!=null && (p.kind!=='photo'||!Number.isFinite(p.averagePhotos)||p.averagePhotos<0))invalid('平均閲覧枚数')
  for (const k of ['completion','retention3','averageWatchSeconds']) if (p[k]!=null && (!Number.isFinite(p[k]) || p[k]<0 || (k!=='averageWatchSeconds' && p[k]>100))) invalid(k)
  return p
}
export function postURL(p) {
  if (!/^[a-z0-9_]+$/.test(p.account) || !/^\d{12,25}$/.test(p.postId) || !['video','photo'].includes(p.kind)) return null
  return 'https://www.tiktok.com/@'+p.account+'/'+p.kind+'/'+p.postId
}
// A verified public post may have many observations but counts only once.
export function observations(docs) {
  const posts=new Map(), conflicting=new Set(), works=new Map(), ids=new Map()
  let invalid=0
  for (const doc of docs) for (const raw of doc?.posts || []) {
    let p
    try { p=validatePost(raw,doc.day) }catch { invalid++;continue }
    const k=p.account+'/'+p.postId
    if(ids.has(p.postId)&&ids.get(p.postId)!==k){conflicting.add(k);conflicting.add(ids.get(p.postId))}
    ids.set(p.postId,k)
    const list=posts.get(k)||[]
    if (list.some(x=>Date.parse(x.publishedAt)!==Date.parse(p.publishedAt) || x.kind!==p.kind || (x.version && p.version && (!sameWork(x,p)||x.workDay!==p.workDay)))) conflicting.add(k)
    if (p.version) {
      const w = [p.account,p.workDay,p.time,p.version].join('/')
      if (works.has(w) && works.get(w)!==k) {
        conflicting.add(k);conflicting.add(works.get(w))
      }
      works.set(w,k)
    }
    list.push(p)
    posts.set(k,list)
  }
  for (const k of conflicting) posts.delete(k)
  for (const list of posts.values()) list.sort((a,b)=>Date.parse(b.measuredAt)-Date.parse(a.measuredAt))
  return {groups:[...posts.values()],issues:invalid+conflicting.size}
}
export function lookup(groups,item,day) {
  // An unlinked observation must not hide or inherit a previously verified work.
  for (const rows of groups) {
    const match=rows.find(row=>row.workDay===day && sameWork(row,item) &&
      (!item.series||item.series===row.series) && (!item.goal||item.goal===row.goal))
    if (match) return match
  }
  return null
}
export function compare(groups,post) {
  const h=elapsed(post)
  // Compare posts at similar ages. Use at most one observation per different published post.
  const tolerance=Math.min(12,Math.max(1,h*0.2))
  const peers=[]
  if(post.series) for (const rows of groups) {
    const row=rows.filter(x=>x.account===post.account && x.series===post.series && x.kind===post.kind &&
      x.postId!==post.postId && Math.abs(elapsed(x)-h)<=tolerance && Date.parse(x.measuredAt)<=Date.parse(post.measuredAt))
      .sort((a,b)=>Math.abs(elapsed(a)-h)-Math.abs(elapsed(b)-h))[0]
    if (row) peers.push(row)
  }
  const views=peers.map(x=>x.views).filter(Number.isFinite)
  const ratios=peers.map(x=>rate(x,post.goal)).filter(Number.isFinite)
  return {hours:h,tolerance,viewsMedian:median(views),viewsN:views.length,rateMedian:median(ratios),rateN:ratios.length,
    provisional:views.length<5 || ratios.length<5}
}

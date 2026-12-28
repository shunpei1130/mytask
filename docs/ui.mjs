export const $ = id=>document.getElementById(id)
export function el(tag,cls,...children) {
  const node=document.createElement(tag)
  if (cls) node.className=cls
  node.append(...children.filter(v=>v!=null && v!==false))
  return node
}
export function icon(name) {
  const ns='http://www.w3.org/2000/svg'
  const svg=document.createElementNS(ns,'svg')
  const use=document.createElementNS(ns,'use')
  svg.setAttribute('aria-hidden','true')
  svg.setAttribute('class','icon')
  use.setAttribute('href','#i-'+name)
  svg.append(use)
  return svg
}
export function button(label,cls,click,glyph) {
  const b=el('button',cls,glyph&&icon(glyph),label)
  b.type='button'
  b.addEventListener('click',click)
  return b
}
export const tag=(label,cls='')=>el('span','tag '+cls,label)
export const meta=(...s)=>el('p','meta',...s)
export function external(url,label,cls='') {
  const a=el('a',cls,label)
  a.href=url
  a.target='_blank'
  a.rel='noreferrer noopener'
  return a
}
export const empty=(label,info)=>el('div','empty',el('strong','',label),info)
export function intro(title,text,...side) {
  return el('div','intro',el('div','',el('h2','',title),el('p','',text)),...side)
}
export function meter(done,total,label) {
  const bar=el('progress')
  bar.max=Math.max(1,total)
  bar.value=done
  bar.setAttribute('aria-label',label)
  return el('div','side',el('div','countline',label,el('span','',el('b','',String(done)),' / '+total)),bar)
}
export function header(item,name,stamp) {
  return el('div','cardhead',el('time','',item.time),name||item.account,stamp)
}
export const alertBox=(title,detail,...children)=>el('div','callout',icon('alert'),el('div','',el('strong','',title),detail&&el('p','',detail)),...children)
export function option(parent,v,label) {
  const opt=el('option','',label)
  opt.value=v
  parent.append(opt)
}
export function notice(text='',success=false) {
  const box=$('notice')
  box.hidden=!text
  box.textContent=text
  box.className=success?'success':''
}
export const fmtDate = (day,full=false)=>new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',...(full?{year:'numeric'}:{})}).format(new Date(day))
export function when(value) {
  if (!value || !Number.isFinite(Date.parse(value))) return '未確認'
  return new Intl.DateTimeFormat('ja-JP',{timeZone:'Asia/Tokyo',month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(value))
}
export const errorText=(e)=>e.status? e.message:'通信に失敗しました。接続を確認してください'

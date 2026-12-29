import { compare, lookup, rate, observations } from './metrics.mjs'
import { jst, offset, slotId, sameWork, FIRST_DAY } from './core.mjs'

export const metricDays=(day)=>Array.from({length:14},(_,i)=>offset(day,-i)).filter(d=>d>=FIRST_DAY)

// One post contributes once. Keep raw records intact even when they cannot be compared.
export function recent(docs,calendar,day) {
  const begin=offset(day,-13)
  const allowed=new Set(calendar.slots.map(s=>s.account))
  const {groups,issues}=observations(docs.filter(d=>d && d.day>=begin && d.day<=day && Array.isArray(d.posts)))
  const valid=groups.filter(([p])=>allowed.has(p.account) && jst(p.publishedAt)>=begin && jst(p.publishedAt)<=day)
  return {groups:valid,issues}
}

const vs=(v,mid,n)=>v==null?'未取得':n<5?'暫定':v>mid?'上回る':v<mid?'下回る':'同じ'
export function evaluate(groups,item,day) {
  const row=lookup(groups,item,day)
  const cmp=row?compare(groups,row):null
  const view=vs(row?.views,cmp?.viewsMedian,cmp?.viewsN)
  const reaction=vs(rate(row,item.goal),cmp?.rateMedian,cmp?.rateN)
  const pending=view==='未取得'||view==='暫定'
  const high=view==='上回る',low=view==='下回る'
  const strong=reaction==='上回る',weak=reaction==='下回る'
  const fix=item.score===1?'ゼロから作り直す':'複数の修正点を整理し、優先順に直す'
  let action
  switch(item.score) {
    case 1: case 2:
      action=high||strong?'反応の良かった要素を調べ、'+fix:fix
      break
    case 3:
      action=pending?(row?.views==null?'再生数の取得待ち。良し悪しは判断保留':'同条件の比較が5本未満のため判断保留')
        :high?'再生数は中央値を上回った。冒頭の見せ方を次の題材で試す'
        :low?'再生数は中央値を下回った。露出を確認し、冒頭を見直す'
        :'再生数は中央値と同じ。狙った反応を引き続き確認する'
      break
    case 4: case 5:
      action=item.score===4?'良い部分を残して1か所だけ直す':'仕上がりを維持する'
      if(low)action+=item.score===4?'。冒頭の弱さは別の回で検証する':'。題材を残し、次の冒頭を検証する'
      else if(high&&!weak)action+='。同じ型を別の題材に広げる'
      break
    default: action=item.note?.trim()?'メモをもとに次の変更を決める':'本人の評価は未入力'
  }
  if(high&&weak)action+='。再生は良好でも'+item.goal+'率は低く、反応につながる場面を確認する'
  if(low&&strong)action+='。'+item.goal+'につながった場面は残す'
  return {row,cmp,view,reaction,action,hold:item.score===3&&pending}
}

// Only show edits from a plan verified against this exact work.
export function currentPlan(data,item) {
  if(data.todayPlan?.day!==data.day)return null
  const rows=data.todayPlan.slots.filter(p=>sameWork(p,item)&&p.title===item.title&&!p.advance)
  return rows.length===1?rows[0]:null
}
export function nextPlan(data,item,rec) {
  if(!rec || data.plan?.day!==offset(data.day,1))return null
  const rows=data.plan.slots.filter(p=>slotId(p)===slotId(item)&&!p.advance&&p.experiment&&
    (p.reviewSource ? p.reviewSource.day===data.day && p.reviewSource.version===item.version &&
      p.reviewSource.rev===item.rev : p.experiment===rec.idea))
  return rows.length===1?rows[0]:null
}

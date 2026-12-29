import { jst, slotId, workId } from '../docs/core.mjs'
import { evaluate, recent } from '../docs/decisions.mjs'
import { rate } from '../docs/metrics.mjs'

// A saved review is consumed once, observations may arrive after consumption.
// Return the matching revision and evidence, never the entire input history.
export function evidence(input,scan) {
  const {day,calendar,metricDocs=[]}=input
  const {groups,issues}=recent(metricDocs,calendar,day)
  const current={},later=[]
  const changed=new Set(scan.changes.map(x=>x.id))
  for (const {day:d,entry:e} of scan.eligible) {
    const {row,cmp,view,reaction,action,hold}=evaluate(groups,e,d)
    const base={day:d,version:e.version,rev:e.rev,score:e.score,hold,action}
    if(row)Object.assign(base,{
      postId:row.postId,measuredAt:row.measuredAt,hours:+cmp.hours.toFixed(2),
      views:row.views??null,median:cmp.viewsMedian,n:cmp.viewsN,view,
      goal:e.goal,rate:rate(row),rateMedian:cmp.rateMedian,rateN:cmp.rateN,reaction,
      retention3:row.retention3??null,completion:row.completion??null,
      averageWatchSeconds:row.averageWatchSeconds??null,averagePhotos:row.averagePhotos??null,
      shares:row.shares??null,newFollowers:row.newFollowers??null
    })
    if(d===day)current[slotId(e)]=base
    else if(row && (jst(row.measuredAt)===day || changed.has(d+'/'+workId(e)+'/'+e.rev)))
      later.push({slot:slotId(e),...base})
  }
  const coverage={}
  for(const [p] of groups)coverage[p.account]=(coverage[p.account]??0)+1
  return {postCount:groups.length,coverage,excluded:issues,current,later}
}

// Check one local plain-text body. No network access, e-mail creation or sends.
import {readFile} from 'node:fs/promises'
import {join,resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {HOME,isDay} from '../docs/core.mjs'
import {bookingLine} from './daily.mjs'

export function checkBooking(body,day,line) {
  const [url,actual,...rest]=body.replace(/^\uFEFF/,'').split(/\r?\n/)
  if(url!==HOME+'?date='+day || actual!==line)
    throw Error('先頭の当日リンクと予約の行を集計結果に合わせてください。')
  if(rest.some(text=>/予約確認\s*[0-9０-９]|次の未確認枠|(?:空き|照合できず|確認不能|確認できず)\D{0,9}[0-9０-９]+\s*枠|[0-9０-９]+\s*枠(?:が空き|はStudioで確認でき)/u.test(text)))
    throw Error('予約件数は先頭の集計行だけに記載してください。')
}

if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  const [dir,day,bodyFile]=process.argv.slice(2)
  if(!dir||!isDay(day))throw Error('集計先と日付を確認')
  const cal=JSON.parse(await readFile(join(dir,'calendar.json'),'utf8'))
  let plan
  try{plan=JSON.parse(await readFile(join(dir,'plans',day+'.json'),'utf8'))}
  catch(err){if(err.code!=='ENOENT')throw err}
  const line=bookingLine(day,cal,plan)
  if(bodyFile)checkBooking(await readFile(bodyFile,'utf8'),day,line)
  console.log(line)
}

"""Read a consistent public data snapshot for ops/brief.mjs, without a token.
Uses the standard library. No remote writes. One empty directory per invocation.
"""
import argparse, hashlib, json, os, re, subprocess, urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from pathlib import Path

project='shunpei1130/mytask'
api='https://api.github.com/repos/'+project
raw='https://raw.githubusercontent.com/'+project
here=Path(__file__).resolve().parent

def get(url,limit=2_000_000):
    request=urllib.request.Request(url,headers={'User-Agent':'mytask-read-only','Accept':'application/json'})
    with urllib.request.urlopen(request, timeout=20) as stream:
        data=stream.read(limit+1)
    if len(data)>limit:
        raise ValueError('size')
    return data

def earlier_reviews(day,dest,head,paths,fetch):
    """Only a post-cutoff edit can require a second, pinned review version."""
    cutoff=day+'T06:00:00Z'
    end=datetime.fromisoformat(cutoff[:-1]+'+00:00')
    names=[]
    for name in paths:
        if not name.startswith('reviews/'): continue
        rows=json.loads((dest/name).read_bytes()).get('entries',[])
        if any(r.get('rev',0)>1 and r.get('updatedAt') and
               datetime.fromisoformat(r['updatedAt'].replace('Z','+00:00'))>end for r in rows):
            names.append(name)
    if not names: return None
    history=json.loads(fetch(api+'/commits?sha='+head+'&until='+cutoff+'&per_page=1'))
    if not history: return None
    before=history[0]['sha']
    if not re.fullmatch('[0-9a-f]{40}',before): raise ValueError('cutoff revision')
    tree=json.loads(fetch(api+'/git/trees/'+before+'?recursive=1'))
    if tree.get('truncated') is not False: raise ValueError('cutoff tree')
    docs={}
    for item in tree['tree']:
        name=item['path']
        if name not in names: continue
        blob=read_blob(before,item,fetch)
        d=Path(name).stem
        docs[d]=json.loads(blob)
        if docs[d].get('day')!=d: raise ValueError('cutoff day')
    (dest/'cutoff.json').write_text(json.dumps(dict(day=day,head=before,reviews=docs),ensure_ascii=False),encoding='utf-8')
    return before

def read_blob(rev,item,fetch):
    if item.get('type')!='blob' or item.get('mode')!='100644':
        raise ValueError('file type')
    blob=fetch(raw+'/'+rev+'/'+item['path'])
    if hashlib.sha1(b'blob '+str(len(blob)).encode()+b'\0'+blob).hexdigest()!=item['sha']:
        raise ValueError('content changed')
    if not isinstance(json.loads(blob),dict): raise ValueError('record')
    return blob

def read_snapshot(mode,day,dest,fetch=get):
    paths=json.loads(subprocess.check_output(['node',str(here/'brief.mjs'),mode,'--paths',day]))
    rev=json.loads(fetch(api+'/git/ref/heads/data'))['object']['sha']
    if not re.fullmatch('[0-9a-f]{40}',rev):
        raise ValueError('revision')
    tree=json.loads(fetch(api+'/git/trees/'+rev+'?recursive=1'))
    if tree.get('truncated') is not False:
        raise ValueError('tree')
    index={item['path']:item for item in tree['tree'] if item['path'] in paths}
    if 'calendar.json' not in index or 'attention.json' not in index or (mode=='morning' and 'tasks.json' not in index):
        raise ValueError('missing root documents')
    dest.mkdir(mode=0o700,exist_ok=False)

    def save(item):
        blob=read_blob(rev,item,fetch)
        p=dest/item['path']
        p.parent.mkdir(parents=True,exist_ok=True)
        with p.open('xb') as f:f.write(blob)
        return len(blob)
    with ThreadPoolExecutor(max_workers=4) as pool:
        total=sum(pool.map(save,index.values()))
    data=dict(head=rev,bytes=total,files={name:index[name]['sha'] if name in index else None for name in paths})
    if mode=='afternoon':
        data['cutoffHead']=earlier_reviews(day,dest,rev,index,fetch)
    (dest/'source.json').write_text(json.dumps(data),encoding='utf-8')
    return data

def main():
    parser=argparse.ArgumentParser()
    parser.add_argument('mode',choices=['morning','afternoon'])
    parser.add_argument('day')
    parser.add_argument('out',type=Path)
    opts=parser.parse_args()
    os.umask(0o077)
    try:
        read_snapshot(opts.mode,opts.day,opts.out)
    except Exception as err:
        raise SystemExit('スナップショットは未確認。出力を使用せずGitHub連携で照合してください。 '+type(err).__name__) from None
    subprocess.run(['node',str(here/'brief.mjs'),opts.mode,str(opts.out),opts.day],check=True)
if __name__=='__main__':
    main()

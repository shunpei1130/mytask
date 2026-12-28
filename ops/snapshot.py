"""Read a consistent public data snapshot for ops/brief.mjs, without a token.
Uses the standard library. No remote writes. One empty directory per invocation.
"""
import argparse, hashlib, json, os, re, subprocess, urllib.request
from concurrent.futures import ThreadPoolExecutor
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
        name,h=item['path'],item['sha']
        if item.get('type')!='blob' or item.get('mode')!='100644':
            raise ValueError('file type')
        blob=fetch(raw+'/'+rev+'/'+name)
        if hashlib.sha1(b'blob '+str(len(blob)).encode()+b'\0'+blob).hexdigest()!=h:
            raise ValueError('content changed')
        if not isinstance(json.loads(blob),dict):
            raise ValueError('record')
        p=dest/name
        p.parent.mkdir(parents=True,exist_ok=True)
        with p.open('xb') as f:f.write(blob)
        return len(blob)
    with ThreadPoolExecutor(max_workers=4) as pool:
        total=sum(pool.map(save,index.values()))
    data=dict(head=rev,bytes=total,files={name:index[name]['sha'] if name in index else None for name in paths})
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

"""Deterministic test for the JST deadline with a GitHub-compatible fixture."""
import hashlib, json, sys, tempfile, unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'ops'))
from snapshot import earlier_reviews, api, raw

class CutoffTest(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.dest=Path(self.tmp.name)
        (self.dest/'reviews').mkdir()
        self.name='reviews/2026-12-28.json'
        self.day='2026-12-28'
        self.old='b'*40
        self.head='a'*40
        self.path=self.dest/self.name
        self.first={'day':self.day,'entries':[dict(rev=1,score=5,updatedAt='2026-12-28T14:55:00+09:00')]}
        self.latest={'day':self.day,'entries':[dict(rev=2,score=3,updatedAt='2026-12-28T06:00:10Z')]}
        self.path.write_text(json.dumps(self.latest))
        data=json.dumps(self.first).encode()
        entry={'path':self.name,'type':'blob','mode':'100644',
               'sha':hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()}
        self.fixture={
            api+'/commits?sha='+self.head+'&until=2026-12-28T06:00:00Z&per_page=1':json.dumps([{'sha':self.old}]).encode(),
            api+'/git/trees/'+self.old+'?recursive=1':json.dumps(dict(truncated=False,tree=[entry])).encode(),
            raw+'/'+self.old+'/'+self.name:data}
    def load(self):
        return earlier_reviews(self.day,self.dest,self.head,[self.name],self.fixture.__getitem__)
    def test_preserves_source(self):
        self.assertEqual(self.load(),self.old)
        self.assertEqual(json.loads(self.path.read_bytes()),self.latest)
        self.assertEqual(json.loads((self.dest/'cutoff.json').read_bytes())['reviews'][self.day],self.first)
    def test_no_extra_call_until_a_late_revision(self):
        self.fixture={}
        self.path.write_text(json.dumps(self.first))
        self.assertIsNone(self.load())
        self.latest['entries'][0]['updatedAt']='2026-12-28T15:00:00+09:00'
        self.path.write_text(json.dumps(self.latest))
        self.assertIsNone(self.load())
    def test_corrupt_history_cannot_replace_newer_data(self):
        self.fixture[raw+'/'+self.old+'/'+self.name]=b'{}'
        with self.assertRaises(ValueError): self.load()
        self.assertFalse((self.dest/'cutoff.json').exists())

if __name__=='__main__': unittest.main()

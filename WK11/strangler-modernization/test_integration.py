import os, sys, subprocess, unittest, time, json, socket
from urllib.request import urlopen, Request
from urllib.error import HTTPError
from pathlib import Path
ROOT=Path(__file__).parent

def port():
    with socket.socket() as s: s.bind(('127.0.0.1',0)); return s.getsockname()[1]
class Integration(unittest.TestCase):
    def setUp(self):
        self.processes=[]; self.addCleanup(self.cleanup)
        a,b,c=port(),port(),port(); self.base=f'http://127.0.0.1:{c}'
        self.legacy=self.start('service.py',a,ROLE='legacy'); self.modern=self.start('service.py',b,ROLE='modern'); self.start('gateway.py',c,LEGACY_URL=f'http://127.0.0.1:{a}',MODERN_URL=f'http://127.0.0.1:{b}')
    def start(self,file,p,**env):
        proc=subprocess.Popen([sys.executable,str(ROOT/file)],env={**os.environ,'PORT':str(p),**env},stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); self.processes.append(proc)
        for _ in range(100):
            try:
                with urlopen(f'http://127.0.0.1:{p}/health',timeout=.2): return proc
            except OSError: time.sleep(.03)
        self.fail('Service failed to start')
    def cleanup(self):
        for proc in reversed(self.processes):
            if proc.poll() is None: proc.terminate(); proc.wait(timeout=5)
    def request(self,path,data=None):
        req=Request(self.base+path,data=json.dumps(data).encode() if data is not None else None,headers={'Content-Type':'application/json'})
        try: response=urlopen(req,timeout=4)
        except HTTPError as e: response=e
        with response: return response.code,response.headers,json.loads(response.read())
    def test_transparent_routing(self):
        for path,source in [('/api/users','legacy'),('/api/orders','modern')]:
            code,h,body=self.request(path); self.assertEqual(code,200); self.assertEqual(h['X-Served-By'],source); self.assertEqual(body['source'],source)
    def test_cutover_rollback_preserve_contract(self):
        for target in ['legacy','modern','legacy','modern']:
            self.assertEqual(self.request('/demo/route',{'orders':target})[0],200)
            code,h,body=self.request('/api/orders'); self.assertEqual(code,200); self.assertEqual(h['X-Served-By'],target); self.assertEqual(body['orders'][0]['id'],101)
            self.assertEqual(self.request('/api/users')[0],200)
    def test_legacy_failure(self):
        self.legacy.terminate(); self.legacy.wait(timeout=5)
        self.assertEqual(self.request('/api/users')[0],502)
        for _ in range(10): self.assertEqual(self.request('/api/orders')[0],200)
    def test_modern_failure_manual_rollback(self):
        self.modern.terminate(); self.modern.wait(timeout=5)
        self.assertEqual(self.request('/api/orders')[0],502); self.assertEqual(self.request('/api/users')[0],200)
        self.request('/demo/route',{'orders':'legacy'}); self.assertEqual(self.request('/api/orders')[0],200)
    def test_invalid_routes(self):
        self.assertEqual(self.request('/api/nope')[0],404); self.assertEqual(self.request('/demo/route',{'orders':'invalid'})[0],400); self.assertEqual(self.request('/api/orders')[2]['source'],'modern')
    def test_dashboard(self):
        with urlopen(self.base) as r: self.assertEqual(r.status,200); self.assertIn(b'Strata',r.read())
if __name__=='__main__': unittest.main()

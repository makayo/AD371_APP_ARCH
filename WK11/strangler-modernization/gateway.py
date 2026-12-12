"""Read-only domain routing with a local-only demonstration cutover control."""
import os, json, threading, time
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import urlopen
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
UPSTREAM = {'legacy':os.getenv('LEGACY_URL','http://legacy:8000'), 'modern':os.getenv('MODERN_URL','http://modern:8000')}
route = 'modern'; lock = threading.Lock()
class Handler(BaseHTTPRequestHandler):
    def send_body(self,status,body,kind='application/json',source='gateway',elapsed=0):
        self.send_response(status); self.send_header('Content-Type',kind); self.send_header('Content-Length',str(len(body))); self.send_header('X-Served-By',source); self.send_header('X-Upstream-Ms',f'{elapsed:.2f}'); self.send_header('Cache-Control','no-store'); self.end_headers(); self.wfile.write(body)
    def reply(self,status,data): self.send_body(status,json.dumps(data).encode())
    def do_GET(self):
        path = urlsplit(self.path).path
        if path=='/': return self.send_body(200,(Path(__file__).parent/'static/index.html').read_bytes(),'text/html; charset=utf-8')
        if path=='/health': return self.reply(200,{'status':'ok'})
        if path=='/demo/route':
            with lock: target=route
            return self.reply(200,{'orders':target})
        if path not in ('/api/users','/api/orders'): return self.reply(404,{'error':'Not found'})
        with lock: target='legacy' if path=='/api/users' else route
        start=time.perf_counter()
        try:
            with urlopen(UPSTREAM[target]+self.path,timeout=2) as response:
                self.send_body(response.status,response.read(),source=target,elapsed=(time.perf_counter()-start)*1000)
        except HTTPError as exc:
            self.send_body(exc.code,exc.read(),source=target,elapsed=(time.perf_counter()-start)*1000)
        except (URLError, TimeoutError, OSError):
            self.reply(502,{'error':'Bad Gateway','unavailable':target})
    def do_POST(self):
        global route
        if self.path!='/demo/route': return self.reply(404,{'error':'Not found'})
        if self.headers.get('Content-Type')!='application/json': return self.reply(415,{'error':'JSON required'})
        try:
            size=int(self.headers.get('Content-Length','0'))
            if not 0<size<=256: raise ValueError()
            value=json.loads(self.rfile.read(size))['orders']
            if value not in ('legacy','modern'): raise ValueError()
        except (ValueError,KeyError,TypeError): return self.reply(400,{'error':'Use legacy or modern'})
        with lock: route=value
        self.reply(200,{'orders':value})
if __name__=='__main__': ThreadingHTTPServer(('0.0.0.0',int(os.getenv('PORT','8080'))),Handler).serve_forever()

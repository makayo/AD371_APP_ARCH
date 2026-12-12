"""Independent simulated domains; no shared runtime database."""
import os, json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit
ROLE = os.environ.get('ROLE', 'legacy')
USERS = [{'id': 1, 'name': 'Alex'}, {'id': 2, 'name': 'Sam'}]
ORDERS = [{'id': 101, 'total': 49.95, 'status': 'paid'}]
# Independent snapshots represent a reconciled read-only migration.
class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if path == '/health': status, data = 200, {'status':'ok'}
        elif path == '/api/users' and ROLE == 'legacy': status, data = 200, {'users': USERS}
        elif path == '/api/orders': status, data = 200, {'orders': ORDERS}
        else: status, data = 404, {'error':'Not found'}
        data.update(source=ROLE, schemaVersion=1 if ROLE=='legacy' else 2)
        body = json.dumps(data).encode()
        self.send_response(status); self.send_header('Content-Type','application/json'); self.send_header('X-Served-By',ROLE); self.send_header('Content-Length',str(len(body))); self.end_headers(); self.wfile.write(body)
if __name__ == '__main__': ThreadingHTTPServer(('0.0.0.0',int(os.getenv('PORT','8000'))),Handler).serve_forever()

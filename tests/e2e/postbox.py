"""A letter box for the tests: takes every mail and lays it into a folder. python3 postbox.py <dir> [port]"""
import re, socketserver, sys, time
D, PORT = sys.argv[1], int(sys.argv[2]) if len(sys.argv) > 2 else 8497
class H(socketserver.StreamRequestHandler):
    def handle(self):
        say = lambda s: self.wfile.write((s + '\r\n').encode()); to = []; say('220 box')
        while (l := self.rfile.readline()):
            c = l.decode('latin1').strip(); u = c.upper()
            if u.startswith('RCPT'): to.append(re.search(r'<([^>]*)>', c)[1])
            if u.startswith('DATA'):
                say('354 go'); b = b''
                while (l := self.rfile.readline()) not in (b'.\r\n', b''): b += l[1:] if l.startswith(b'..') else l
                for t in to: open(f'{D}/{time.time():.4f}-{t}.eml'.replace('/', '_').replace(D.replace('/', '_') + '_', D + '/'), 'wb').write(b)
                to = []; say('250 ok')
            elif u.startswith('QUIT'): return say('221 bye')
            else: say('250 ok')
class S(socketserver.ThreadingTCPServer): allow_reuse_address = daemon_threads = True
S(('0.0.0.0', PORT), H).serve_forever()

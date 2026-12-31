#!/usr/bin/env python3
"""Profile picture and own logo, against a running Nextcloud: ROUNDTABLE_URL, ROUNDTABLE_PASS (admin), ROUNDTABLE_MAIL_PORT."""
import base64, email, json, os, socket, struct, threading, urllib.request, zlib

URL = os.environ.get('ROUNDTABLE_URL', 'http://localhost:8497'); PW = os.environ['ROUNDTABLE_PASS']
BASE = URL + '/index.php/apps/roundtable'
good = bad = 0


def ok(name, cond, info=''):
    global good, bad
    good, bad = good + bool(cond), bad + (not cond)
    print(('ok   ' if cond else 'FAIL ') + name + ('' if cond else f'  {info}'))


def req(method, path, body=None, user=('admin', PW), headers=None):
    h = {'OCS-APIRequest': 'true', **(headers or {})}
    if user:
        h['Authorization'] = 'Basic ' + base64.b64encode(':'.join(user).encode()).decode()
    if isinstance(body, dict):
        body, h['Content-Type'] = json.dumps(body).encode(), 'application/json'
    try:
        with urllib.request.urlopen(urllib.request.Request(path if path.startswith('http') else BASE + path, body, h, method=method), timeout=30) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def data(r):
    return json.loads(r[1] or b'null')


def upload(path, content, name, user=('admin', PW)):
    b = 'x0x0x'
    body = f'--{b}\r\nContent-Disposition: form-data; name="file"; filename="{name}"\r\nContent-Type: image/png\r\n\r\n'.encode() + content + f'\r\n--{b}--\r\n'.encode()
    return req('POST', path, body, user, {'Content-Type': 'multipart/form-data; boundary=' + b})


def png(w, h, colour):
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 2, 0, 0, 0)) + chunk(b'IDAT', zlib.compress((b'\0' + bytes(colour) * w) * h)) + chunk(b'IEND', b'')


size = lambda p: struct.unpack('>II', p[16:24])
mails = []


def smtp(port):
    s = socket.socket(); s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1); s.bind(('0.0.0.0', port)); s.listen()

    def serve(c):
        f = c.makefile('rwb'); say = lambda t: (f.write(t.encode() + b'\r\n'), f.flush())
        say('220 test')
        for line in f:
            u = line.upper()
            if u.startswith(b'DATA'):
                say('354 go')
                got = []
                for l in f:
                    if l == b'.\r\n':
                        break
                    got.append(l[1:] if l.startswith(b'..') else l)
                mails.append(email.message_from_bytes(b''.join(got))); say('250 ok')
            elif u.startswith(b'QUIT'):
                say('221 bye'); break
            else:
                say('250 ok')
        c.close()

    def run():
        while True:
            threading.Thread(target=serve, args=(s.accept()[0],), daemon=True).start()
    threading.Thread(target=run, daemon=True).start()


def html(m):
    return next((p.get_payload(decode=True).decode() for p in m.walk() if p.get_content_type() == 'text/html'), '')


smtp(int(os.environ.get('ROUNDTABLE_MAIL_PORT', '2599')))
req('DELETE', '/api/look/logo'); req('DELETE', '/api/look/picture'); req('POST', '/api/look', {'sender': '', 'chair': 'logo'})

st, _ = req('GET', '/api/look', user=None)
ok('not signed in: no profile', st == 401, st)
v = data(req('GET', '/api/look'))
ok('nothing chosen at first', v['logo'] == '' and v['sender'] == '' and v['chair'] == 'logo' and not v['picture'] and v['mayPicture'], v)
ok('no chair plate without a logo', req('GET', '/look/chair/admin', user=None)[0] == 404)

st, b = upload('/api/look/logo', b'<svg onload=alert(1)>', 'x.png')
ok('something that is no picture is refused', st == 400 and json.loads(b)['error'] == 'no_picture', (st, b[:200]))
st, b = upload('/api/look/logo', png(900, 300, (200, 30, 30)), 'logo.png')
v = json.loads(b)
ok('a logo is taken', st == 200 and '/look/logo/' in v['logo'] and 'admin' not in v['logo'].split('/look/logo/')[1], (st, v))
first = v['logo']
st, p = req('GET', first, user=None)
ok('the logo is served to anybody with the address, made small', st == 200 and size(p)[0] <= 640 and size(p)[1] <= 240, (st, st == 200 and size(p)))
st, p = req('GET', '/look/chair/admin', user=None)
ok('the chair carries it on a square plate', st == 200 and size(p) == (320, 320), st)
ok('a key that is not one finds nothing', req('GET', '/look/logo/' + '0' * 32, user=None)[0] == 404 and req('GET', '/look/logo/..%2Fx', user=None)[0] == 404)
ok('another person has none', req('GET', '/look/chair/anna', user=None)[0] == 404)

st, b = upload('/api/look/logo', png(200, 200, (20, 90, 200)), 'two.png')
ok('a new logo has a new address and the old one is gone', json.loads(b)['logo'] != first and req('GET', first, user=None)[0] == 404)

v = data(req('POST', '/api/look', {'sender': 'Studio\r\nBcc: x@y.z   Daniele' + 'x' * 80, 'chair': 'avatar'}))
ok('the sender name has no line breaks and is short', '\n' not in v['sender'] and '\r' not in v['sender'] and len(v['sender']) <= 60, v)
ok('chosen the picture: no logo on the chair', v['chair'] == 'avatar' and req('GET', '/look/chair/admin', user=None)[0] == 404)
req('POST', '/api/look', {'sender': 'Studio Daniele', 'chair': 'logo'})

before = data(req('GET', '/api/look'))['mark']
st, b = upload('/api/look/picture', png(400, 200, (10, 140, 90)), 'me.png')
ok('the profile picture is taken', st == 200 and json.loads(b)['picture'], (st, b[:200]))
ok('a new picture has a new address for oneself', st == 200 and json.loads(b)['mark'] != before)
st, p = req('GET', URL + '/index.php/avatar/admin/512', user=('admin', PW))
ok('Nextcloud shows it, square', st in (200, 201) and p[:4] in (b'\x89PNG', b'\xff\xd8\xff\xe0'), st)

room = data(req('POST', '/api/rooms', {'name': 'Look test', 'kind': 'space', 'guests': True, 'lobby': False}))
token = room.get('token') or room['room']['token']
st, p = req('GET', f'/look/room/{token}', user=None)
ok('the room shows the logo of who runs it, also to guests', st == 200 and p[:4] == b'\x89PNG', st)
ok('an unknown room shows none', req('GET', '/look/room/AAAAAAAAAAAA', user=None)[0] == 404)

st, b = req('POST', f'/api/r/{token}/invite', {'emails': ['gast@example.org']})
ok('a guest is invited by mail', st == 200 and mails, (st, b[:300], len(mails)))
if mails:
    m = mails[-1]; h = html(m); logo = data(req('GET', '/api/look'))['logo']
    ok('the mail carries the logo', logo.split('/look/logo/')[1] in h, h[:200])
    ok('the mail comes from the chosen name', 'Studio Daniele' in str(email.header.make_header(email.header.decode_header(m['From']))), m['From'])

req('DELETE', '/api/look/logo'); req('DELETE', '/api/look/picture'); req('POST', '/api/look', {'sender': '', 'chair': 'logo'})
v = data(req('GET', '/api/look'))
ok('all of it can be taken back', v['logo'] == '' and not v['picture'], v)
n = len(mails)
req('POST', f'/api/r/{token}/invite', {'emails': ['zwei@example.org']})
ok('without a logo the mail is as before', len(mails) > n and '/look/logo/' not in html(mails[-1]))
req('DELETE', f'/api/r/{token}')
print(f'{good} ok, {bad} failed')
raise SystemExit(1 if bad else 0)

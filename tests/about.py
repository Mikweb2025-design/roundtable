"""A document and its round table, against a throwaway Nextcloud: who may lay it there, who is proposed, who reads what came out.
ROUNDTABLE_URL, ROUNDTABLE_PASS; users anna, marco, sofia, jonas, lena."""
import base64, json, os, re, sys, time, urllib.parse, urllib.request, urllib.error
URL = os.environ.get('ROUNDTABLE_URL', 'http://localhost:8495'); PW = os.environ['ROUNDTABLE_PASS']; bad = 0
def req(method, path, body=None, user=None, headers=None):
    h = {'Content-Type': 'application/json', 'OCS-APIRequest': 'true', 'Accept': 'application/json', **(headers or {})}
    if user: h['Authorization'] = 'Basic ' + base64.b64encode(f'{user}:{PW}'.encode()).decode()
    data = None if body is None else body if isinstance(body, bytes) else json.dumps(body).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(URL + path, data=data, method=method, headers=h), timeout=60) as x: s, t, hd = x.status, x.read(), x.headers
    except urllib.error.HTTPError as e: s, t, hd = e.code, e.read(), e.headers
    try: return s, json.loads(t), hd
    except Exception: return s, t.decode('utf-8', 'replace')[:300], hd
def api(m, p, b=None, u=None): s, j, _ = req(m, '/index.php/apps/roundtable/api' + p, b, u); return s, j
def ok(name, cond, info=''):
    global bad
    print(('ok   ' if cond else 'FAIL ') + name + ('' if cond else f'  -> {info}')); bad += 0 if cond else 1
def put(user, name, text=b'hello'): s, _, h = req('PUT', f'/remote.php/dav/files/{user}/' + urllib.parse.quote(name), text, user, {'Content-Type': 'text/plain'}); return int(re.match(r'\d+', h['OC-FileId'])[0])
def share(user, path, to, perms=17, kind=0, **more): s, j, _ = req('POST', '/ocs/v2.php/apps/files_sharing/api/v1/shares?format=json', {'path': path, 'shareType': kind, 'shareWith': to, 'permissions': perms, **more}, user); assert s == 200, j; return j['ocs']['data']['id']
def talks(u, f): s, j = api('GET', f'/about/{f}', None, u); return (s, j['talks']) if s == 200 else (s, j)
tag = str(int(time.time()))[-6:]

F = put('anna', f'Offer kitchen {tag}.txt'); share('anna', f'/Offer kitchen {tag}.txt', 'marco'); share('anna', f'/Offer kitchen {tag}.txt', 'sofia', 1); share('anna', f'/Offer kitchen {tag}.txt', 'lena')
s, p = api('GET', f'/about/{F}/people', None, 'anna'); ok('the owner is proposed everybody who has it', s == 200 and {x['id'] for x in p} == {'marco', 'sofia', 'lena'}, p)
s, p = api('GET', f'/about/{F}/people', None, 'marco'); ok('somebody it was given to is only proposed the owner', s == 200 and [x['id'] for x in p] == ['anna'], p)
s, p = api('GET', f'/about/{F}/people', None, 'jonas'); ok('a stranger learns nothing', s == 404, p)
s, p = api('GET', f'/about/{F}/people', None, 'sofia'); ok('nor who may not pass it on', s == 404, p)
req('MKCOL', f'/remote.php/dav/files/anna/Dir{tag}', None, 'anna'); D = put('anna', f'Dir{tag}/deep.txt'); share('anna', f'/Dir{tag}', 'jonas', 31)
s, p = api('GET', f'/about/{D}/people', None, 'anna'); ok('a share of the folder above counts', [x['id'] for x in p] == ['jonas'], p)

s, r = api('POST', f'/about/{F}', {'members': ['marco', 'mail:x@outside.test']}, 'anna'); ok('a table is opened', s == 200, r); T = r['token']
s, st = api('GET', f'/r/{T}/state', None, 'marco'); m = next((x for x in st['messages'] if x['id'] == st.get('paper')), None)
ok('it is called like the document', st['room']['name'] == f'Offer kitchen {tag}', st['room']['name']); ok('the document lies on it, pinned', bool(m) and m['kind'] == 'file' and m['pinned'], st.get('paper'))
ok('nobody from outside got in this way', st['room']['guests'] is False); ok('no file id leaks into the room', 'fileId' not in json.dumps(st))
ok('those at the table can read it', req('GET', f'/index.php/apps/roundtable/api/r/{T}/files/{m["id"]}', None, 'marco')[0] == 200)
ok('sofia may read it but not lay it there', api('POST', f'/about/{F}', {}, 'sofia')[0] == 404); ok('a stranger can not', api('POST', f'/about/{F}', {}, 'jonas')[0] == 404)
ok('nor for a time that is over', api('POST', f'/about/{F}', {'start': 1000}, 'anna') == (400, {'error': 'bad_time'}))
ok('nobody without an account', req('GET', f'/index.php/apps/roundtable/api/about/{F}')[0] in (401, 302, 303))
E = put('anna', f'secret {tag}.txt'); share('anna', f'/secret {tag}.txt', 'marco', 17, attributes=json.dumps([{'scope': 'permissions', 'key': 'download', 'value': False}]))
ok('a share without download can not be laid out', api('POST', f'/about/{E}', {}, 'marco')[0] == 404)

api('POST', f'/r/{T}/moments', {'kind': 'decision', 'body': 'We take the oak front'}, 'marco'); api('POST', f'/r/{T}/moments', {'kind': 'task', 'body': 'Ask for a lower price', 'assignee': 'marco', 'due': '2027-01-15'}, 'anna'); api('POST', f'/r/{T}/moments', {'kind': 'note', 'body': 'PRIVATE NOTE'}, 'anna')
s, l = talks('anna', F); a = l[0] if s == 200 and l else {}
ok('decision with name and day', [(d['text'], d['by']) for d in a.get('decisions', [])] == [('We take the oak front', 'Marco')] and a['decisions'][0]['at'] > 0, a); ok('task with name and day', [(d['text'], d['who'], d['due']) for d in a.get('tasks', [])] == [('Ask for a lower price', 'Marco', '2027-01-15')], a)
ok('notes stay in the room', 'PRIVATE' not in json.dumps(l)); ok('who runs it may show it', a.get('may') is True and a.get('shown') is False)
s, l = talks('marco', F); ok('a member sees it and may not show it', s == 200 and l[0]['member'] and not l[0]['may'], l)
ok('who only has the file does not even learn of it', talks('sofia', F) == (200, [])); ok('who does not have the file gets nothing', talks('jonas', F)[0] == 404)
ok('a member can not open it up', api('PUT', f'/about/{F}/{T}', {'on': True}, 'marco')[0] == 403); ok('somebody else is told nothing', api('PUT', f'/about/{F}/{T}', {'on': True}, 'sofia')[0] == 404)
ok('not through another file either', api('PUT', f'/about/{D}/{T}', {'on': True}, 'anna')[0] == 404)
ok('who runs it can', api('PUT', f'/about/{F}/{T}', {'on': True}, 'anna')[0] == 200); s, l = talks('sofia', F)
ok('now whoever has the file reads it', s == 200 and len(l) == 1 and l[0]['decisions'][0]['text'] == 'We take the oak front', l); ok('without a way into the room', T not in json.dumps(l) and not l[0]['member'] and api('GET', f'/r/{T}/state', None, 'sofia')[0] in (401, 404))
ok('still nothing without the file', talks('jonas', F)[0] == 404); api('PUT', f'/about/{F}/{T}', {'on': False}, 'anna'); ok('and it can be taken back', talks('sofia', F) == (200, []))
start = (int(time.time()) // 3600 + 30) * 3600; s, r = api('POST', f'/about/{F}', {'members': ['marco'], 'start': start, 'minutes': 45}, 'anna'); _, st = api('GET', f'/r/{r["token"]}/state', None, 'anna')
ok('planned for later, with an event', st['room']['startsAt'] == start and st['room']['endsAt'] - start == 2700 and st['room']['hasCalendar'], st['room']); ok('both tables stand next to the file', len(talks('anna', F)[1]) == 2)
req('DELETE', '/index.php/apps/roundtable/api/r/' + T, None, 'anna'); ok('a deleted room is gone there too', len(talks('anna', F)[1]) == 1)
print('FAILED' if bad else 'all fine', bad); sys.exit(bool(bad))

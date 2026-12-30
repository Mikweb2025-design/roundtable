<?php /* Appointments taken together: shifts, turns, everybody at once, what each one may see, the numbers. Run inside a throwaway Nextcloud as www-data; users team-* are made if missing (prefix: first argument). No mail leaves a container without a mail server. */
require '/var/www/html/lib/base.php'; \OC_App::loadApps();
use OCA\RoundTable\Service\{BookingService, CalendarService, Db, PageService, Shifts, SlotService, TeamService};
use OCA\RoundTable\Exception\Refused;
$get = fn (string $c) => \OCP\Server::get($c);
$pre = $argv[1] ?? 'team';
[$A, $M, $S] = ["$pre-anna", "$pre-marco", "$pre-sofia"];
$um = $get(\OCP\IUserManager::class);
foreach ([$A, $M, $S] as $u) {
	$x = $um->get($u) ?? $um->createUser($u, bin2hex(random_bytes(16)) . 'aA1!');
	if (!$x->getEMailAddress()) $x->setSystemEMailAddress("$u@example.test");
	$dav = $get(\OCA\DAV\CalDAV\CalDavBackend::class);
	if (!$dav->getCalendarByUri("principals/users/$u", 'personal')) $dav->createCalendar("principals/users/$u", 'personal', []);
}
$get(\OCP\IUserSession::class)->setUser($um->get($A));
$db = $get(Db::class); $slots = $get(SlotService::class); $pages = $get(PageService::class); $book = $get(BookingService::class); $team = $get(TeamService::class); $cal = $get(CalendarService::class);
$bad = 0; $ok = function (string $n, $x, $more = '') use (&$bad) { echo $x ? 'ok   ' : 'FAIL ', $n, $x ? '' : ' ' . (is_string($more) ? $more : json_encode($more)), "\n"; if (!$x) $bad++; };
$key = function (callable $f): string { try { $f(); return ''; } catch (Refused $e) { return $e->getMessage(); } };

/* the plain arithmetic */
$ok('ranges are joined', Shifts::merged([['11:00', '12:00'], ['09:00', '10:00'], ['09:30', '11:00'], ['13:00', '13:00']]) === [[540, 720]]);
$ok('common part', Shifts::both([[540, 720], [780, 1020]], [[660, 840]]) === [[660, 720], [780, 840]]);
$ok('what is left over', Shifts::less([[540, 1020]], [[600, 660], [900, 1100]]) === [[540, 600], [660, 900]] && Shifts::less([[540, 600]], []) === [[540, 600]] && Shifts::less([], [[1, 2]]) === []);
$ok('no shift of one\'s own takes everything', Shifts::day([1 => [['09:00', '12:00']]], null, 1) === [[540, 720]] && Shifts::day([1 => [['09:00', '12:00']]], [1 => [['11:00', '18:00']]], 1) === [[660, 720]] && Shifts::day([1 => [['09:00', '12:00']]], [], 1) === []);
$at = fn (string $s) => (new DateTimeImmutable($s, new DateTimeZone('Europe/Berlin')))->getTimestamp();
$sh = [1 => [['09:00', '11:00']], 7 => [['01:00', '04:00']]];
$ok('a shift covers whole appointments only', Shifts::covers($sh, 'Europe/Berlin', $at('2027-01-04 10:30'), 30) && !Shifts::covers($sh, 'Europe/Berlin', $at('2027-01-04 10:45'), 30) && !Shifts::covers($sh, 'Europe/Berlin', $at('2027-01-05 09:00'), 30) && Shifts::covers(null, 'Europe/Berlin', 0, 30));
$ok('a shift is local time, also after the clocks changed', Shifts::covers($sh, 'Europe/Berlin', $at('2027-03-28 03:00'), 30) && Shifts::covers($sh, 'Europe/Berlin', $at('2027-10-31 01:30'), 30) && Shifts::covers($sh, 'Europe/Berlin', $at('2027-04-05 09:00'), 30));
$ok('year end: the first Monday of the new year', Shifts::covers($sh, 'Europe/Berlin', $at('2027-01-04 09:00'), 30) && !Shifts::covers($sh, 'Europe/Berlin', $at('2026-12-31 09:00'), 30));
$ok('turn: fewest first', Shifts::order(['a', 'b'], ['a' => 3, 'b' => 1], [], []) === ['b', 'a']);
$ok('turn: a tie goes to whoever waited longest, then by name', Shifts::order(['b', 'a'], ['a' => 1, 'b' => 1], [], ['a' => 200, 'b' => 100]) === ['b', 'a'] && Shifts::order(['b', 'a'], [], [], []) === ['a', 'b']);
$ok('turn: a double share takes twice as many', Shifts::order(['a', 'b'], ['a' => 1, 'b' => 3], ['b' => 4], []) === ['b', 'a'] && Shifts::order(['a'], [], [], []) === ['a'] && Shifts::order([], [], [], []) === []);
$n = Shifts::numbers([], 'Europe/Berlin');
$ok('numbers of nothing', $n['booked'] === 0 && $n['cancelled'] === 0 && array_sum($n['days']) === 0 && $n['people'] === []);
$n = Shifts::numbers([['starts_at' => $at('2027-01-04 09:00'), 'state' => 'booked', 'seq' => 1, 'uid' => 'a'], ['starts_at' => $at('2026-12-31 23:30'), 'state' => 'off', 'seq' => 0, 'uid' => 'a'], ['starts_at' => $at('2027-01-05 09:00'), 'state' => 'lapsed', 'seq' => 0, 'uid' => 'b'], ['starts_at' => $at('2027-01-05 09:00'), 'state' => 'hold', 'seq' => 0, 'uid' => 'b']], 'Europe/Berlin');
$ok('numbers: kept, cancelled, moved, never counted', $n['booked'] === 2 && $n['cancelled'] === 1 && $n['moved'] === 1 && $n['unanswered'] === 1 && $n['days'][0] === 1 && $n['days'][3] === 1 && $n['hours'][23] === 1 && $n['people'] === ['a' => 1], $n);

/* the life of a team */
foreach (['rtv_pages', 'rtv_bookings', 'rtv_cells', 'rtv_page_hosts'] as $x) $db->delete($x, ['uid' => [$A, $M, $S]]);
$all = fn (string $a, string $b) => array_fill_keys(range(1, 7), [[$a, $b]]);
$v = $pages->create($A, ['title' => 'First conversation', 'hours' => $all('09:00', '12:00'), 'notice' => 0, 'zone' => 'Europe/Berlin']);
$id = $v['id']; $slug = $v['slug']; $page = fn () => $db->one('rtv_pages', ['id' => $id]);
$day = (new DateTimeImmutable('+3 days', new DateTimeZone('Europe/Berlin')))->format('Y-m-d');
$t = fn (string $hm, int $plus = 0) => (new DateTimeImmutable("$day $hm", new DateTimeZone('Europe/Berlin')))->modify("+$plus days")->getTimestamp();
$free = fn () => $book->free($page(), $t('00:00'), $t('00:00', 1));
$in = fn (int $start, string $mail) => ['start' => $start, 'name' => 'Client ' . $mail, 'mail' => "$mail@example.test", 'lang' => 'en', 'zone' => 'Europe/Berlin'];
$row = fn (string $mail) => $db->one('rtv_bookings', ['client_mail' => "$mail@example.test"]);

$ok('somebody else can not set the team', $key(fn () => $pages->mine($M, $id)) === 'not_found');
$ok('an unknown account can not be asked', $key(fn () => $team->set($page(), 'turn', [['uid' => 'nobody-at-all']])) === 'not_found');
$ok('a bad mode is refused', $key(fn () => $team->set($page(), 'sometimes', [])) === 'bad_input');
$team->set($page(), 'turn', [['uid' => $M], ['uid' => $S]]);
$ok('asked, not yet counted', array_keys($team->seats($page())) === [$A] && array_column($team->members($page()), 'state', 'uid')[$M] === 'asked');
$ok('the invitation is shown to the one asked', $team->mine($M)['invites'][0]['title'] === 'First conversation' && $team->mine($M)['shared'] === []);
$ok('before saying yes: no look at the week', $key(fn () => $team->week($M, $id, time())) === 'not_found');
$ok('nobody answers for another', $key(fn () => $team->answer("$pre-nobody", $id, 'yes')) === 'not_found');
$ok('the owner can not leave their own type', $key(fn () => $team->answer($A, $id, 'leave')) === 'not_now');
$ok('a shift only once accepted', $key(fn () => $team->shift($M, $id, null)) === 'not_now');
$team->answer($M, $id, 'yes'); $team->answer($S, $id, 'yes');
$ok('three at the table', count($team->seats($page())) === 3);
$ok('a member can not read the numbers', $key(fn () => $team->numbers($M, $id, 90, time())) === 'not_found');
$ok('a member can not change the type', $key(fn () => $pages->update($M, $id, ['title' => 'mine now'])) === 'not_found');
$ok('a bad shift is refused', $key(fn () => $team->shift($M, $id, [1 => [['12:00', '09:00']]])) === 'bad_input');

/* turns */
$team->shift($A, $id, $all('09:00', '10:00')); $team->shift($M, $id, $all('09:00', '12:00')); $team->shift($S, $id, $all('11:00', '12:00'));
$o = $slots->options($page(), time(), $t('00:00'), $t('00:00', 1));
$ok('shifts decide who can', $o[$t('09:00')] === [$A, $M] && $o[$t('10:00')] === [$M] && $o[$t('11:00')] === [$M, $S], $o);
$book->book($slug, $in($t('09:00'), 'one'));
$ok('the first goes to one who can', in_array($row('one')['uid'], [$A, $M], true), $row('one'));
$first = $row('one')['uid']; $other = $first === $A ? $M : $A;
$ok('same time again: the other one', $book->book($slug, $in($t('09:00'), 'two'))['state'] === 'booked' && $row('two')['uid'] === $other);
$ok('then the time is gone', !in_array($t('09:00'), $free(), true) && $key(fn () => $book->book($slug, $in($t('09:00'), 'three'))) === 'slot_taken');
$book->book($slug, $in($t('11:30'), 'four'));
$ok('the one with nothing yet is next', $row('four')['uid'] === $S, $row('four'));
$r = $db->one('rtv_rooms', ['id' => $row('four')['room_id']]);
$ok('room and calendar entry belong to the one it went to', $r['owner'] === $S && $r['cal_object'] !== '');
$ok('their calendar has it', count($cal->busy($S, $t('11:30'), $t('12:00'))) === 1 && $cal->busy($A, $t('11:30'), $t('12:00')) === []);
$ok('the owner can not act on what went to a colleague', $key(fn () => $book->own($A, $row('four')['id'])) === 'not_found');
$mine = fn (string $u) => array_column($book->listing($u, false), null, 'clientName');
$l = $mine($A)['Client four'] ?? null;
$ok('the owner sees who and when, nothing the client wrote', $l && !$l['mine'] && $l['clientMail'] === '' && $l['note'] === '' && $l['join'] === null && $l['with'] === ['Sofia Lang' === $team->name($S) ? 'Sofia Lang' : $team->name($S)], $l);
$ok('the colleague sees it as theirs', ($mine($S)['Client four']['mine'] ?? false) && $mine($S)['Client four']['clientMail'] === 'four@example.test');
$ok('a colleague does not see appointments of the others', !isset($mine($S)['Client one']));
$w = $team->week($S, $id, time());
$d = array_column($w['dots'], 'client', 'start');
$ok('the week: a member sees names of their own clients only', ($d[$t('11:30')] ?? null) === 'Client four' && ($d[$t('09:00')] ?? null) === '', $d);
$ok('the week: seven days, three seats, one next in line', count($w['days']) === 7 && count($w['seats']) === 3 && count(array_filter($w['seats'], fn ($s) => $s['next'])) === 1);
$ok('the week: nobody gap while all hours are covered', array_merge(...array_column($w['days'], 'gaps')) === [], $w['days'][1]);
$team->shift($M, $id, $all('09:00', '10:30'));
$w = $team->week($A, $id, time());
$ok('the week: the gap between the shifts is shown', $w['days'][1]['gaps'] === [[630, 660]], $w['days'][1]);
$team->shift($M, $id, null);
[$p4, $b4] = $book->own($S, $row('four')['id']);
$ok('moving stays with the same person and inside their shift', $key(fn () => $book->move($p4, $b4, $t('09:30'), 'host')) === 'slot_taken' && $book->freeFor($p4, $b4, $t('00:00'), $t('00:00', 1)) === [$t('11:00'), $t('11:30')], $book->freeFor($p4, $b4, $t('00:00'), $t('00:00', 1)));
$book->move($p4, $b4, $t('11:00'), 'host');
$ok('moved: still theirs, calendar follows', $row('four')['uid'] === $S && $row('four')['starts_at'] === $t('11:00') && $cal->busy($S, $t('11:00'), $t('11:30')) !== [], [$row('four'), date('c', $t('11:00')), $cal->busy($S, $t('00:00'), $t('00:00', 1))]);

/* everybody at once */
$team->set($page(), 'all', [['uid' => $M], ['uid' => $S]]);
foreach ([$A, $M, $S] as $u) $team->shift($u, $id, null);
$team->shift($S, $id, $all('10:00', '12:00'));
$f = $free();
$ok('only when all three are free and on duty', $f === [$t('10:00'), $t('10:30')] || $f === [$t('10:00'), $t('10:30'), $t('11:30')], array_map(fn ($x) => date('H:i', $x), $f));
$ok('public page names everybody', substr_count($book->publicPage($page())['host']['name'], ',') === 2);
$book->book($slug, $in($t('10:00'), 'five'));
$b = $row('five'); $with = TeamService::who($b); sort($with);
$ok('all three sit in', $with === [$A, $M, $S] && $b['uid'] === $A, $b);
$ok('all three are taken', $db->count('rtv_cells', ['booking_id' => $b['id']]) === 18);
$ok('each calendar has the entry', $cal->busy($M, $t('10:00'), $t('10:30')) !== [] && $cal->busy($S, $t('10:00'), $t('10:30')) !== [] && $cal->busy($A, $t('10:00'), $t('10:30')) !== []);
$ok('colleagues are in the room', $db->count('rtv_members', ['room_id' => $b['room_id']]) === 3);
$l = $mine($M)['Client five'] ?? null;
$ok('a colleague sees it, can join, can not change it', $l && !$l['mine'] && $l['join'] !== null && $key(fn () => $book->own($M, $b['id'])) === 'not_found', $l);
[$p5, $b5] = $book->own($A, $b['id']);
$ok('the ticket names everybody', substr_count($book->clientView($p5, $b5)['host']['name'], ',') === 2 && $book->clientView($p5, $b5)['host']['photo'] === false);
$book->move($p5, $b5, $t('10:30'), 'client');
$ok('moved for everybody', $cal->busy($M, $t('10:00'), $t('10:30')) === [] && $cal->busy($M, $t('10:30'), $t('11:00')) !== [] && $db->count('rtv_cells', ['booking_id' => $b['id'], 'uid' => $S]) === 6);
[$p5, $b5] = $book->own($A, $b['id']);
$book->off($p5, $b5, 'host', 'ill');
$ok('called off: gone from every calendar and free again', $cal->busy($M, $t('10:30'), $t('11:00')) === [] && $cal->busy($S, $t('10:30'), $t('11:00')) === [] && in_array($t('10:30'), $free(), true));

/* numbers, leaving, deleted accounts */
$x = $team->numbers($A, $id, 90, time());
$ok('numbers: from the appointments only', $x['booked'] === 4 && $x['cancelled'] === 1 && $x['moved'] === 2 && array_sum($x['days']) === 4 && array_sum(array_column($x['people'], 'count')) === 3, $x);
$team->answer($S, $id, 'leave');
$ok('who left takes no more', count($team->seats($page())) === 2 && $key(fn () => $team->week($S, $id, time())) === 'not_found');
$ok('what was theirs stays theirs', $row('four')['uid'] === $S && $row('four')['state'] === 'booked');
$team->set($page(), 'turn', []);
$ok('left out: removed', count($team->members($page())) === 1);
$team->set($page(), 'turn', [['uid' => $M]]); $team->answer($M, $id, 'yes');
$book->book($slug, $in($t('09:00', 1), 'six')); $book->book($slug, $in($t('09:00', 1), 'seven'));
$theirs = $row('six')['uid'] === $M ? 'six' : 'seven';
$book->forget($M);
$ok('a deleted account: their appointment is called off, their seat gone', $row($theirs) === null || $row($theirs)['state'] === 'off', $row($theirs));
$ok('and only theirs', count($team->members($page())) === 1 && $row($theirs === 'six' ? 'seven' : 'six')['state'] === 'booked');
$team->set($page(), '', []);
$ok('back to one person', array_keys($team->seats($page())) === [$A]);
$pages->remove($A, $id);
$ok('deleting the type leaves nothing behind', $db->count('rtv_page_hosts', ['page_id' => $id]) === 0 && $db->count('rtv_bookings', ['page_id' => $id]) === 0);
foreach ($db->all('rtv_rooms', ['owner' => [$A, $M, $S]]) as $room) $get(\OCA\RoundTable\Service\RoomService::class)->delete($room);
foreach (['rtv_pages', 'rtv_bookings', 'rtv_cells', 'rtv_page_hosts'] as $x) $db->delete($x, ['uid' => [$A, $M, $S]]);
echo $bad ? "$bad failed\n" : "all passed\n"; exit($bad ? 1 : 0);

<?php /* Appointments: free times, double bookings, the calendar, and the life of a booking. Run inside a throwaway Nextcloud (user anna), mail on a test server. */
require '/var/www/html/lib/base.php'; \OC_App::loadApps();
use OCA\RoundTable\Service\{BookingService, CalendarService, Db, PageService, SlotService};
use OCA\RoundTable\Exception\Refused;
$get = fn (string $c) => \OCP\Server::get($c);
$um = $get(\OCP\IUserManager::class); $anna = $um->get('anna'); $anna->setSystemEMailAddress('anna@example.test'); $get(\OCP\IUserSession::class)->setUser($anna);
$db = $get(Db::class); $slots = $get(SlotService::class); $pages = $get(PageService::class); $book = $get(BookingService::class); $cal = $get(CalendarService::class);
$bad = 0; $ok = function (string $n, $x, $more = '') use (&$bad) { echo $x ? 'ok   ' : 'FAIL ', $n, $x ? '' : ' ' . (is_string($more) ? $more : json_encode($more)), "\n"; if (!$x) $bad++; };
$key = fn (callable $f) => (function () use ($f) { try { $f(); return ''; } catch (Refused $e) { return $e->getMessage(); } })();
foreach (['rtv_pages', 'rtv_bookings', 'rtv_cells'] as $t) $db->delete($t, ['id' => ['>', 0]]);
$z = new DateTimeZone('Europe/Berlin');
$at = fn (string $s, string $zone = 'Europe/Berlin') => (new DateTimeImmutable($s, new DateTimeZone($zone)))->getTimestamp();
$rules = fn (array $o = []) => $o + ['zone' => 'Europe/Berlin', 'hours' => json_encode([1 => [['09:00', '12:00']], 2 => [['09:00', '12:00']], 3 => [['09:00', '12:00']], 4 => [['09:00', '12:00']], 5 => [['09:00', '12:00']], 6 => [], 7 => [['00:00', '04:00']]]),
	'closed' => '[]', 'mins' => 30, 'step' => 30, 'notice' => 0, 'horizon' => 400, 'pad_before' => 0, 'pad_after' => 0];
$hm = fn (array $l) => array_map(fn ($t) => (new DateTimeImmutable("@$t"))->setTimezone($z)->format('H:i P'), $l);
$now = $at('2027-01-04 08:00');
$ok('opening hours give starts', $hm(SlotService::starts($rules(), $now, $at('2027-01-04 00:00'), $at('2027-01-05 00:00'))) === array_map(fn ($h) => "$h +01:00", ['09:00', '09:30', '10:00', '10:30', '11:00', '11:30']));
$ok('the notice holds back', count(SlotService::starts($rules(['notice' => 150]), $now, $at('2027-01-04 00:00'), $at('2027-01-05 00:00'))) === 3);
$ok('the horizon ends it', SlotService::starts($rules(['horizon' => 1]), $now, $at('2027-01-06 00:00'), $at('2027-01-07 00:00')) === []);
$ok('closed days are closed', SlotService::starts($rules(['closed' => '[["2027-01-04","2027-01-05"]]']), $now, $at('2027-01-04 00:00'), $at('2027-01-06 00:00')) === []);
$spring = SlotService::starts($rules(), $at('2027-03-27 00:00'), $at('2027-03-28 00:00'), $at('2027-03-29 00:00'));
$ok('the night the clocks go forward: no time that does not exist, none twice', $hm($spring) === ['00:00 +01:00', '00:30 +01:00', '01:00 +01:00', '01:30 +01:00', '03:00 +02:00', '03:30 +02:00'], $hm($spring));
$fall = SlotService::starts($rules(), $at('2027-10-30 00:00'), $at('2027-10-31 00:00'), $at('2027-11-01 00:00'));
$ok('the night they go back: no time twice', count($fall) === count(array_unique(array_map(fn ($t) => (new DateTimeImmutable("@$t"))->setTimezone($z)->format('H:i'), $fall))) && count($fall) === 8, $hm($fall));
$ok('breaks widen the cells', count(SlotService::cells($rules(['pad_before' => 15, 'pad_after' => 15]), $at('2027-01-04 10:00'))) === 12);

// the calendar
$b = $get(\OCA\DAV\CalDAV\CalDavBackend::class); $p = 'principals/users/anna';
foreach ($b->getCalendarsForUser($p) as $x) if ($x['uri'] === 'booktest') $b->deleteCalendar($x['id'], true);
$cid = $b->createCalendar($p, 'booktest', ['{DAV:}displayname' => 'Book']);
$ev = function (string $uid, string $extra) use ($b, $cid) { $b->createCalendarObject($cid, "$uid.ics", "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//t//EN\r\nBEGIN:VEVENT\r\nUID:$uid\r\nDTSTAMP:20261228T000000Z\r\n$extra\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n"); };
$monday = (new DateTimeImmutable('next monday +1 week', $z));
$d = fn (int $n) => $monday->modify("+$n day")->format('Ymd');
$ev('weekly', "DTSTART;TZID=Europe/Berlin:{$d(0)}T100000\r\nDTEND;TZID=Europe/Berlin:{$d(0)}T110000\r\nRRULE:FREQ=WEEKLY;COUNT=3");
$ev('allday', "DTSTART;VALUE=DATE:{$d(1)}\r\nDTEND;VALUE=DATE:{$d(2)}");
$ev('free', "DTSTART;TZID=Europe/Berlin:{$d(2)}T090000\r\nDTEND;TZID=Europe/Berlin:{$d(2)}T120000\r\nTRANSP:TRANSPARENT");
$ev('gone', "DTSTART;TZID=Europe/Berlin:{$d(3)}T090000\r\nDTEND;TZID=Europe/Berlin:{$d(3)}T120000\r\nSTATUS:CANCELLED");
$busy = $cal->busy('anna', $monday->getTimestamp(), $monday->modify('+22 days')->getTimestamp(), ['booktest']);
$found = array_map(fn ($x) => (new DateTimeImmutable("@{$x[0]}"))->setTimezone($z)->format('Ymd H:i') . '/' . intdiv($x[1] - $x[0], 60), $busy);
sort($found);
$want = ["{$d(0)} 10:00/60", "{$d(1)} 00:00/1440", "{$d(7)} 10:00/60", "{$d(14)} 10:00/60"];
$ok('every occurrence of a series counts, whole days too; free and cancelled do not', $found === $want, [$found, $want]);
for ($i = 0; $i < 120; $i++) { $h = sprintf('%02d', 8 + $i % 10); $ev("many$i", "DTSTART;TZID=Europe/Berlin:{$d(4)}T{$h}0000\r\nDTEND;TZID=Europe/Berlin:{$d(4)}T{$h}3000"); }
$ok('more than a hundred events are all read', count($cal->busy('anna', $monday->modify('+4 days')->getTimestamp(), $monday->modify('+5 days')->getTimestamp(), ['booktest'])) === 120);

// a page, and bookings
$pg = $pages->create('anna', ['title' => 'First talk', 'notice' => 0, 'cals' => ['booktest'], 'zone' => 'Europe/Berlin']);
$row = $db->one('rtv_pages', ['id' => $pg['id']]);
$free = function (int $n) use (&$row, $slots, $monday) { return $slots->free($row, time(), $monday->modify("+$n day")->setTime(0, 0)->getTimestamp(), $monday->modify('+' . ($n + 1) . ' day')->setTime(0, 0)->getTimestamp()); };
$clock = fn (array $l) => array_map(fn ($t) => (new DateTimeImmutable("@$t"))->setTimezone($z)->format('H:i'), $l);
$mon = $clock($free(0));
$ok('a busy hour is not offered', !in_array('10:00', $mon, true) && !in_array('10:30', $mon, true) && in_array('09:30', $mon, true) && in_array('11:00', $mon, true), $mon);
$ok('a whole day that is busy offers nothing', $free(1) === []);
$start = $free(2)[0];
$in = fn (int $s, string $mail, array $o = []) => $o + ['start' => $s, 'name' => "Lena\r\nhttp://evil.example", 'mail' => $mail, 'note' => '<script>x</script>', 'zone' => 'America/New_York', 'lang' => 'de-DE', 'site' => ''];
$got = $book->book($pg['slug'], $in($start, 'lena@example.test'));
$b1 = $db->one('rtv_bookings', ['token' => $got['token']]);
$ok('booked at once', $got['state'] === 'booked' && $b1['room_id'] > 0 && $b1['lang'] === 'de', $got);
$ok('a name carries no line break and no address', $b1['client_name'] === 'Lena', $b1['client_name']);
$room = $db->one('rtv_rooms', ['id' => $b1['room_id']]);
$ok('its room has the time and knocking', $room['starts_at'] === $start && $room['ends_at'] === $start + 1800 && $room['lobby'] === 1 && $room['auto_shrink'] === 0 && $room['cal_object'] !== '', $room);
$ok('the same time again is refused', $key(fn () => $book->book($pg['slug'], $in($start, 'tom@example.test'))) === 'slot_taken');
$ok('the busy check excludes nothing by itself: the time is not offered', !in_array($start, $free(2), true));
$ok('a time the rules do not give', $key(fn () => $book->book($pg['slug'], $in($start + 60, 'tom@example.test'))) === 'slot_taken');
$ok('a bad address', $key(fn () => $book->book($pg['slug'], $in($free(2)[0], 'nothing'))) === 'mail_bad');
$ok('a filled hidden field does nothing', $book->book($pg['slug'], $in($free(2)[0], 'bot@example.test', ['site' => 'x']))['token'] === '' && $db->one('rtv_bookings', ['client_mail' => 'bot@example.test']) === null);
$ok('a wrong code finds nothing', $key(fn () => $book->find($got['token'], str_repeat('x', 32))) === 'not_found');
[$page, $mine] = $book->find($got['token'], $got['code']);
$view = $book->clientView($page, $mine);
$ok('the client gets the way in and nothing about the host account', str_contains((string)$view['join'], '#i=') && !str_contains(json_encode($view), 'anna@example'), $view);
$ok('public data has no address and no calendar', !str_contains(json_encode($book->publicPage($row)), 'anna@') && !str_contains(json_encode($book->publicPage($row)), 'booktest'));
// move
$new = $free(2)[2];
$book->move($row, $mine, $new, 'client');
$b2 = $db->one('rtv_bookings', ['id' => $b1['id']]); $room = $db->one('rtv_rooms', ['id' => $b1['room_id']]);
$ok('moved: room, number and link', $b2['starts_at'] === $new && $b2['seq'] === 1 && $room['starts_at'] === $new && $b2['token'] === $got['token']);
$ok('the old time is free again', in_array($start, $free(2), true));
$other = $book->book($pg['slug'], $in($start, 'tom@example.test'));
$b3 = $db->one('rtv_bookings', ['token' => $other['token']]);
$ok('moving onto a taken time keeps the old one', $key(fn () => $book->move($row, $b3, $new, 'client')) === 'slot_taken' && $db->one('rtv_bookings', ['id' => $b3['id']])['starts_at'] === $start && $db->count('rtv_cells', ['booking_id' => $b3['id']]) === 6);
// cancel
$book->off($page, $b2, 'client', 'ill');
$ok('cancelled: time free, room off, event cancelled', in_array($new, $free(2), true) && $db->one('rtv_rooms', ['id' => $b1['room_id']])['state'] === 'cancelled' && $db->count('rtv_cells', ['booking_id' => $b1['id']]) === 0);
$ok('cancelling twice is refused', $key(fn () => $book->off($page, $db->one('rtv_bookings', ['id' => $b1['id']]), 'client')) === 'not_now');
// three open per address
$book->book($pg['slug'], $in($free(2)[3], 'many@example.test')); $book->book($pg['slug'], $in($free(2)[3], 'many@example.test')); $book->book($pg['slug'], $in($free(2)[3], 'many@example.test'));
$ok('a fourth open appointment for one address is refused', $key(fn () => $book->book($pg['slug'], $in($free(2)[3], 'many@example.test'))) === 'many');
// approval and confirmation by mail
$pages->update('anna', $pg['id'], ['approve' => true]); $row = $db->one('rtv_pages', ['id' => $pg['id']]);
$r = $book->book($pg['slug'], $in($free(3)[0], 'ask@example.test'));
$a = $db->one('rtv_bookings', ['token' => $r['token']]);
$ok('asked: held, no room', $r['state'] === 'asked' && $a['room_id'] === 0 && !in_array($a['starts_at'], $free(3), true));
$a = $book->accept($row, $a);
$ok('accepted: room and event', $a['state'] === 'booked' && $a['room_id'] > 0);
$r = $book->book($pg['slug'], $in($free(3)[1], 'no@example.test')); $n = $db->one('rtv_bookings', ['token' => $r['token']]);
$book->deny($row, $n);
$ok('declined: time free again', in_array($n['starts_at'], $free(3), true));
$pages->update('anna', $pg['id'], ['approve' => false, 'checkMail' => true]); $row = $db->one('rtv_pages', ['id' => $pg['id']]);
$r = $book->book($pg['slug'], $in($free(3)[1], 'check@example.test')); $h = $db->one('rtv_bookings', ['client_mail' => 'check@example.test']);
$ok('whoever typed the address gets no secret', $r['token'] === '' && $r['code'] === '', $r);
$ok('to be confirmed: held, no room', $r['state'] === 'hold' && $h['room_id'] === 0);
$db->update('rtv_bookings', ['hold_until' => time() - 1], ['id' => $h['id']]);
$book->sweep();
$ok('an unconfirmed hold runs out', $db->one('rtv_bookings', ['id' => $h['id']])['state'] === 'lapsed' && $db->count('rtv_cells', ['booking_id' => $h['id']]) === 0);
$book->book($pg['slug'], $in($free(3)[1], 'check2@example.test')); $h = $db->one('rtv_bookings', ['client_mail' => 'check2@example.test']);
[$pp, $h] = $book->find($h['token'], $h['code']); $h = $book->confirm($pp, $h);
$ok('confirmed: booked', $h['state'] === 'booked');
$pages->update('anna', $pg['id'], ['checkMail' => false, 'dayMax' => 1]); $row = $db->one('rtv_pages', ['id' => $pg['id']]);
$book->book($pg['slug'], $in($free(7)[0], 'day1@example.test'));
$ok('at most one a day', $free(7) === [] && $free(8) !== [], [$free(7), $free(8), $db->all('rtv_cells', ['uid' => 'anna'])]);
// a calendar that can not be read is never empty
$pages->update('anna', $pg['id'], ['dayMax' => 0]);
$dead = new class($um, $um, $get(\OCP\L10N\IFactory::class), $get(\OCP\IConfig::class), $get(\Psr\Log\LoggerInterface::class), $get(\OCP\ICacheFactory::class)) extends CalendarService {
	public function __construct(...$x) {}
	public function busy(string $uid, int $from, int $to, ?array $cals = null, string $except = ''): array { throw new Refused('calendar_down', 503); }
};
$swap = function (object $o, string $prop, $v) { $r = new ReflectionProperty($o, $prop); $was = $r->getValue($o); $r->setValue($o, $v); return $was; };
$real = $swap($slots, 'calendar', $dead);
$n0 = $db->count('rtv_bookings', ['page_id' => $pg['id']]); $c0 = $db->count('rtv_cells', ['uid' => 'anna']);
$ok('a calendar that can not be read offers nothing', $key(fn () => $free(9)) === 'calendar_down');
$ok('and books nothing', $key(fn () => $book->book($pg['slug'], $in($monday->modify('+9 days')->setTime(9, 0)->getTimestamp(), 'br@example.test'))) === 'calendar_down' && $db->count('rtv_bookings', ['page_id' => $pg['id']]) === $n0 && $db->count('rtv_cells', ['uid' => 'anna']) === $c0);
$swap($slots, 'calendar', $real);
// called off from the room itself
$pages->update('anna', $pg['id'], ['dayMax' => 2]); $row = $db->one('rtv_pages', ['id' => $pg['id']]);
$r = $book->book($pg['slug'], $in($free(14)[1], 'room@example.test')); $x = $db->one('rtv_bookings', ['token' => $r['token']]); $xr = $db->one('rtv_rooms', ['id' => $x['room_id']]);
$get(\OCA\RoundTable\Service\MeetingService::class)->cancel($xr, new \OCA\RoundTable\Service\Actor('anna', 'Anna', 'anna', 'owner'));
$ok('calling off the meeting calls off the appointment', $db->one('rtv_bookings', ['id' => $x['id']])['state'] === 'off' && $db->count('rtv_cells', ['booking_id' => $x['id']]) === 0);
// a day stays full after its appointments are over
$r = $book->book($pg['slug'], $in($free(14)[1], 'f1@example.test')); $book->book($pg['slug'], $in($free(14)[2], 'f2@example.test'));
$f1 = $db->one('rtv_bookings', ['token' => $r['token']]); $db->update('rtv_bookings', ['state' => 'done'], ['id' => $f1['id']]); $db->delete('rtv_cells', ['booking_id' => $f1['id']]);
$ok('an appointment that is over still counts for the day', $free(14) === [] && $key(fn () => $book->book($pg['slug'], $in($f1['starts_at'], 'f3@example.test'))) === 'slot_taken');
// accepting what was moved meanwhile does nothing
$pages->update('anna', $pg['id'], ['approve' => true, 'dayMax' => 0]); $row = $db->one('rtv_pages', ['id' => $pg['id']]);
$r = $book->book($pg['slug'], $in($free(15)[0], 'seq@example.test')); $old = $db->one('rtv_bookings', ['token' => $r['token']]);
$book->move($row, $old, $free(15)[3], 'client');
$ok('an answer to an old state is refused', $key(fn () => $book->accept($row, $old)) === 'not_now' && $db->one('rtv_bookings', ['id' => $old['id']])['state'] === 'asked' && $db->one('rtv_rooms', ['name' => 'First talk · Lena', 'starts_at' => $old['starts_at']]) === null);
// five moves, then no more; a page that is off takes nothing new
$y = $db->one('rtv_bookings', ['id' => $old['id']]);
for ($i = 0; $i < 4; $i++) $y = $book->move($row, $y, $free(15)[$i % 2], 'client');
$ok('the sixth move is refused', $key(fn () => $book->move($row, $y, $free(15)[5], 'client')) === 'many');
$pages->update('anna', $pg['id'], ['on' => false]); $row = $db->one('rtv_pages', ['id' => $pg['id']]);
$ok('a page that is off takes no move', $key(fn () => $book->move($row, ['seq' => 0] + $y, $y['starts_at'] + 86400, 'client')) === 'not_now');
$pages->update('anna', $pg['id'], ['on' => true, 'approve' => false]);
// reminders and old data
$r = $db->one('rtv_bookings', ['client_mail' => 'day1@example.test']);
$db->update('rtv_bookings', ['starts_at' => time() + 3000, 'day_mail' => 0, 'hour_mail' => 0], ['id' => $r['id']]);
$book->sweep(); $book->sweep();
$r = $db->one('rtv_bookings', ['id' => $r['id']]);
$ok('reminders once', $r['day_mail'] > 0 && $r['hour_mail'] > 0);
$db->update('rtv_bookings', ['ends_at' => time() - 100 * 86400, 'starts_at' => time() - 100 * 86400], ['id' => $r['id']]);
$book->sweep(); $book->sweep();
$r = $db->one('rtv_bookings', ['id' => $r['id']]);
$ok('after the time: done, later without personal data', $r['state'] === 'done' && $r['wiped'] === 1 && $r['client_mail'] === '' && $r['code'] === '', $r);
$pages->remove('anna', $pg['id']);
$ok('removing a kind removes everything', $db->count('rtv_bookings', ['page_id' => $pg['id']]) === 0 && $db->count('rtv_cells', ['uid' => 'anna']) === 0);
$b->deleteCalendar($cid, true);
echo $bad ? "FAILED $bad\n" : "FAILED 0\n";

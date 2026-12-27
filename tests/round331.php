<?php
// The server side of 0.33.1. Inside the throwaway Nextcloud: php round331.php
require '/var/www/html/lib/base.php';
use OCA\RoundTable\Service\{Actor, CalendarService, ChatService, Db, HeraldService, RoomService};
use OCP\Server;
\OC_App::loadApps(); $db = Server::get(Db::class); $rooms = Server::get(RoomService::class); $chat = Server::get(ChatService::class); $bad = 0;
$ok = function (bool $c, string $n, $x = '') use (&$bad) { if (!$c) { $bad++; } echo $c ? 'ok   ' : 'FAIL ', $n, $c ? '' : ' ' . json_encode($x), "\n"; };
$conn = Server::get(\OCP\IDBConnection::class);
$notes = function () use ($conn) { $q = $conn->getQueryBuilder(); return $q->select('timestamp', 'subject_parameters')->from('notifications')->where($q->expr()->eq('user', $q->createNamedParameter('marco')))->andWhere($q->expr()->eq('app', $q->createNamedParameter('roundtable')))->andWhere($q->expr()->eq('object_type', $q->createNamedParameter('chat')))->executeQuery()->fetchAll(); };
$r = $rooms->create('anna', ['name' => 'Bench', 'kind' => 'space', 'members' => ['marco']]); $me = new Actor('anna', 'Anna', 'anna', 'owner');
$db->update('rtv_members', ['notify' => 'all'], ['room_id' => $r['id'], 'uid' => 'marco']);
$say = fn (string $b, array $m = []) => $chat->say($r, $me, 'text', $b, $m);
$a = $say('first'); $db->update('rtv_messages', ['created_at' => time() - 7200], ['id' => $a]); $b = $say('second');
$m = $db->one('rtv_messages', ['id' => $b]); $db->update('rtv_messages', ['deleted' => 1], ['id' => $b]); $chat->revive($r, $m);
$n = array_values(array_filter($notes(), fn ($x) => str_contains($x['subject_parameters'], $r['token']))); $ok(count($n) === 1 && abs($n[0]['timestamp'] - (time() - 7200)) < 60 && str_contains($n[0]['subject_parameters'], 'first'), 'the note before comes back with its own time', $n);
// Somebody looked in again after the meeting.
$c1 = $db->insert('rtv_calls', ['room_id' => $r['id'], 'started_at' => time() - 7200, 'ended_at' => time() - 3600, 'people' => '[]', 'summary_state' => 2]); $db->insert('rtv_calls', ['room_id' => $r['id'], 'started_at' => time() - 600, 'ended_at' => time() - 540, 'people' => '[]']);
$ok((Server::get(HeraldService::class)->call($r)['id'] ?? 0) === $c1, 'the notes of the meeting, not of the minute afterwards');
$rooms->parted($r['id'], ['x']); $ok($rooms->parted($r['id'], ['y'], []) === ['x', 'y'] && $rooms->parted($r['id'], [], ['x']) === ['y'] && $rooms->parted($r['id'], []) === ['y'], 'who has left');
// An event that says how long it takes.
$dav = Server::get(\OCA\DAV\CalDAV\CalDavBackend::class); $cal = $dav->getCalendarsForUser('principals/users/anna')[0]['id'] ?? $dav->createCalendar('principals/users/anna', 'personal', []); $at = strtotime('tomorrow 10:00 UTC');
$uri = 'rtv-dur-' . bin2hex(random_bytes(4)); $dav->createCalendarObject($cal, $uri . '.ics', "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//t//t//EN\r\nBEGIN:VEVENT\r\nUID:$uri\r\nDTSTAMP:20261227T100000Z\r\nDTSTART:" . gmdate('Ymd\THis\Z', $at) . "\r\nDURATION:PT2H\r\nSUMMARY:Long talk $uri\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n");
$e = array_values(array_filter(Server::get(CalendarService::class)->agenda('anna', $at - 3600, $at + 86400), fn ($x) => str_contains($x['title'], $uri))); $ok(($e[0]['end'] ?? 0) - ($e[0]['start'] ?? 0) === 7200, 'two hours are two hours', $e); $dav->deleteCalendarObject($cal, $uri . '.ics');
$rooms->delete($r); echo "FAILED $bad\n";

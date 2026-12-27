<?php
// Whoever knows the link of a room must not get hold of it with an event of their own. docker exec -i -u www-data <box> php < tests/stranger.php
require '/var/www/html/lib/base.php'; \OC_App::loadApps();
use OCA\RoundTable\Service\{Db, RoomService, CalendarService};
$db = \OCP\Server::get(Db::class); $dav = \OCP\Server::get(\OCA\DAV\CalDAV\CalDavBackend::class); $bad = 0;
$say = function (string $n, bool $ok) use (&$bad) { $bad += $ok ? 0 : 1; echo $ok ? 'ok   ' : 'FAIL ', $n, "\n"; };
$cal = $dav->getCalendarsForUser('principals/users/lena')[0] ?? null; if (!$cal) { $dav->createCalendar('principals/users/lena', 'personal', []); $cal = $dav->getCalendarsForUser('principals/users/lena')[0]; }
$mail = \OCP\Server::get(\OCP\IUserManager::class)->get('lena')->getEMailAddress();
$ics = fn ($uid, $org, $name, $tk) => "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:x\r\nBEGIN:VEVENT\r\nUID:$uid\r\nDTSTAMP:20261227T100000Z\r\nDTSTART:20270301T100000Z\r\nDTEND:20270301T110000Z\r\nSUMMARY:$name\r\n" . ($org ? "ORGANIZER:mailto:$org\r\nATTENDEE:mailto:lena@example.test\r\nATTENDEE:mailto:marco@example.test\r\n" : '') . "LOCATION:http://localhost/apps/roundtable/r/$tk\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";
foreach ([['stranger', 'marco@example.test', false], ['owner', strtoupper((string)$mail), true], ['no organizer', '', true]] as [$n, $org, $may]) {
	$tk = bin2hex(random_bytes(6)); $id = $db->insert('rtv_rooms', ['token' => $tk, 'name' => 'Mine', 'kind' => 'meeting', 'owner' => 'lena', 'state' => 'open', 'cal_uri' => CalendarService::KEPT, 'created_at' => time(), 'active_at' => time()]);
	$db->insert('rtv_members', ['room_id' => $id, 'uid' => 'lena', 'role' => 'owner', 'added_at' => time()]);
	$dav->createCalendarObject($cal['id'], "$tk.ics", $ics($tk, $org, 'Taken', $tk));
	$r = $db->one('rtv_rooms', ['id' => $id]); $in = $db->one('rtv_members', ['room_id' => $id, 'uid' => 'marco']) !== null;
	$say("$n: " . ($may ? 'the room follows' : 'the room stays as it is'), $may ? $r['name'] === 'Taken' && $in === ($org !== '') : $r['name'] === 'Mine' && !$in);
	$dav->deleteCalendarObject($cal['id'], "$tk.ics", 0, true); if ($r = $db->one('rtv_rooms', ['id' => $id])) { \OCP\Server::get(RoomService::class)->delete($r); }
}
echo 'FAILED ', $bad, "\n";

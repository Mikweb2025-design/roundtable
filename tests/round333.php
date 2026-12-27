<?php
// The server side of 0.33.3. Inside the throwaway Nextcloud: php round333.php
require '/var/www/html/lib/base.php';
use OCA\RoundTable\Service\{Access, Actor, BannerService, CastService, Db, MeetingService, MinutesService, RoomService, SpeechService};
use OCP\Server;
\OC_App::loadApps(); $db = Server::get(Db::class); $rooms = Server::get(RoomService::class); $cast = Server::get(CastService::class); $meet = Server::get(MeetingService::class); $bad = 0;
$ok = function (bool $c, string $n, $x = '') use (&$bad) { if (!$c) { $bad++; } echo $c ? 'ok   ' : 'FAIL ', $n, $c ? '' : ' ' . json_encode($x), "\n"; };
$r = $rooms->create('anna', ['name' => 'Bench 333', 'kind' => 'space', 'members' => ['marco', 'sofia'], 'guests' => true]); $id = $r['id']; $row = fn () => $db->one('rtv_rooms', ['id' => $id]);
$sit = function (string $who, array $live = [], int $in = 1) use ($db, $id) { $n = $db->insert('rtv_sessions', ['room_id' => $id, 'sid' => 'b333' . bin2hex(random_bytes(6)), 'key_hash' => '', 'actor' => $who, 'actor_name' => $who, 'invite_id' => 0, 'speaks' => 0, 'in_call' => $in, 'admitted' => 1, 'live' => json_encode($live), 'joined_at' => time(), 'seen_at' => time()]); return $db->one('rtv_sessions', ['id' => $n]); };
$ring = fn (int $ago, int $end = 0) => $db->insert('rtv_calls', ['room_id' => $id, 'started_at' => time() - $ago, 'ended_at' => $end, 'starter' => 'anna', 'starter_name' => 'Anna', 'people' => '["Anna"]', 'minutes_file' => $end ? 1 : 0]);
// Somebody else goes while the speaker reloads.
$cid = $ring(100); $call = fn () => $db->one('rtv_calls', ['id' => $cid]); $anna = $sit('anna', ['mic' => true]); $marco = $sit('marco', ['mic' => true]); $sofia = $sit('sofia');
$cast->turn($row(), true, $rooms->sessions($row())); $cast->air($row(), true); $db->delete('rtv_sessions', ['id' => [$anna['id'], $marco['id']]]); $meet->leftCall($row(), 'anna', 0, true);
$x = $sit('guest:x'); $meet->expel($row(), ['actor' => 'guest:x']); $ok($call()['ended_at'] === 0, 'the stream still waits when a watcher is taken out', $call());
$ok($db->one('rtv_members', ['room_id' => $id, 'uid' => 'marco'])['speaks'] > 0, 'who talked has the word in this stream'); $meet->endCall($row(), $call());
$ok($db->one('rtv_members', ['room_id' => $id, 'uid' => 'marco'])['speaks'] === 0, 'and not in the next one'); $cast->turn($row(), false, []); $db->delete('rtv_calls', ['room_id' => $id]);
// Settled for one meeting.
$p = $db->insert('rtv_points', ['room_id' => $id, 'ord' => 0, 'title' => 'Old agreement', 'minutes' => 5, 'owner' => '', 'state' => 'settled', 'started_at' => time() - 5000]); $m = Server::get(MinutesService::class);
$a = $ring(4000, time() - 3000); $b = $ring(1000, time() - 500); $has = fn (int $c) => str_contains(json_encode($m->build($row(), $db->one('rtv_calls', ['id' => $c]), 'anna')), 'Old agreement');
$ok($has($a), 'the notes of the next meeting name what was agreed'); $ok(!$has($b), 'those after it do not');
// Between two people.
$d = ['kind' => 'direct'] + $row(); $line = ['id' => 0, 'actor' => 'anna', 'call_id' => $b];
try { Server::get(SpeechService::class)->correct($d, new Actor('marco', 'Marco', 'marco', 'moderator'), $line, 'x'); $ok(false, 'nobody rewrites the other'); } catch (\Throwable $e) { $ok($e->getMessage() === 'not_yours', 'nobody rewrites the other', $e->getMessage()); }
// Which language somebody spoke. The numbers come from real German sentences that were taken for other languages.
$h = fn (string $l, float $s, string $t) => ['lang' => $l, 'sure' => $s, 'text' => $t]; $o = SpeechService::other(...);
foreach ([['ar', -1.34, 'وراء المنطقة.', -1.6, 'Anora Atmen.'], ['ru', -0.9, 'Власти Атмы.', -0.42, 'Wo ist die Atme?'], ['cs', -0.63, 'Admin, pobejstvu.', -0.34, 'Admin, wo bist du?'], ['en', -0.35, 'Wir brauchen den Admin weiterzumachen.', -0.29, 'Wir brauchen den Admin weiterzumachen.'], ['en', -0.87, 'This is my new favorite movie.', -0.54, 'Das ist mein Lieblingslied.']] as [$l, $s, $t, $s2, $t2]) {
	$ok(!$o($h($l, $s, $t), $h('de', $s2, $t2)), "German is not taken for $l");
}
foreach ([['uk', 'Дякую.'], ['ru', 'Продолжение следует...'], ['uk', 'Дякую за перегляд!']] as [$l, $t]) { $ok(!$o($h($l, -0.3, $t), $h('de', -0.9, '')), "a cough is not $l"); }
$ok($o($h('it', -0.2, 'Dobbiamo decidere la data della festa.'), $h('de', -0.25, 'Dobbiamo decidere la data della festa.')), 'Italian is Italian, also after German'); $ok($o($h('it', -0.2, 'Dobbiamo decidere la data.'), $h('de', -0.8, 'Wir müssen das Datum.')), 'and when it reads differently');
$rooms->delete($row()); echo "FAILED $bad\n";

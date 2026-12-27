<?php
// The server side of 0.33.2. Inside the throwaway Nextcloud: php round332.php
require '/var/www/html/lib/base.php';
use OCA\RoundTable\Service\{Access, Actor, CastService, ChatService, Db, MeetingService, RecordingService, RoomService};
use OCP\Server;
\OC_App::loadApps(); $db = Server::get(Db::class); $rooms = Server::get(RoomService::class); $cast = Server::get(CastService::class); $meet = Server::get(MeetingService::class); $tapes = Server::get(RecordingService::class); $bad = 0;
$ok = function (bool $c, string $n, $x = '') use (&$bad) { if (!$c) { $bad++; } echo $c ? 'ok   ' : 'FAIL ', $n, $c ? '' : ' ' . json_encode($x), "\n"; };
$r = $rooms->create('anna', ['name' => 'Bench 332', 'kind' => 'space', 'members' => ['marco', 'sofia'], 'guests' => true]); $id = $r['id']; $row = fn () => $db->one('rtv_rooms', ['id' => $id]);
$sit = function (string $who, array $live = [], int $in = 1) use ($db, $id) { $n = $db->insert('rtv_sessions', ['room_id' => $id, 'sid' => 'b332' . bin2hex(random_bytes(6)), 'key_hash' => '', 'actor' => $who, 'actor_name' => $who, 'invite_id' => 0, 'speaks' => 0, 'in_call' => $in, 'admitted' => 1, 'live' => json_encode($live), 'joined_at' => time(), 'seen_at' => time()]); return $db->one('rtv_sessions', ['id' => $n]); };
$anna = $sit('anna', ['mic' => true]); $marco = $sit('marco', ['mic' => true]); $sofia = $sit('sofia');
$cid = $db->insert('rtv_calls', ['room_id' => $id, 'started_at' => time() - 100, 'ended_at' => 0, 'starter' => 'anna', 'starter_name' => 'Anna', 'people' => '["Anna"]', 'minutes_file' => 0]); $call = fn () => $db->one('rtv_calls', ['id' => $cid]);
// Livestream: who talked keeps the word, also with a new session.
$cast->turn($row(), true, $rooms->sessions($row())); usleep(400000); $new = $sit('marco');
$ok($cast->onStage($row(), 'marco', $new) && !$cast->onStage($row(), 'sofia', $sofia), 'whoever talked keeps the word after a reload');
$cast->air($row(), true); $db->delete('rtv_sessions', ['room_id' => $id, 'actor' => ['anna', 'marco']]);
$meet->leftCall($row(), 'anna', 0, true); $ok($call()['ended_at'] === 0 && $call()['empty_at'] > 0, 'the stream waits for its speaker', $call());
$anna = $sit('anna'); usleep(400000); $meet->sweep($row()); $ok($call()['ended_at'] === 0 && $call()['empty_at'] === 0, 'and goes on when they are back');
$db->delete('rtv_sessions', ['id' => $anna['id']]); $meet->sweep($row()); $db->update('rtv_calls', ['empty_at' => time() - 95], ['id' => $cid]); usleep(400000); $meet->sweep($row()); $ok($call()['ended_at'] > 0, 'but not for ever', $call());
$cast->turn($row(), false, []); $ok(($db->one('rtv_members', ['room_id' => $id, 'uid' => 'marco'])['speaks'] ?? 9) === 0, 'an ordinary meeting forgets who was on stage');
// Two questions chosen one after the other: one is on the screen.
$q = fn () => $db->one('rtv_asks', ['id' => $db->insert('rtv_asks', ['room_id' => $id, 'call_id' => $cid, 'actor' => 'sofia', 'actor_name' => 'Sofia', 'anon' => 0, 'state' => 'open', 'body' => 'x', 'created_at' => time(), 'updated_at' => time()])]);
[$a, $b] = [$q(), $q()]; $cast->judge($a, 'live'); $cast->judge($b, 'live'); $ok($db->count('rtv_asks', ['room_id' => $id, 'state' => 'live']) === 1, 'one question on the screen');
// The end of a film is still taken.
$t = $db->insert('rtv_tapes', ['room_id' => $id, 'call_id' => $cid, 'uid' => 'anna', 'sid' => 'gone332', 'key_hash' => hash('sha256', 'k'), 'kind' => 'webm', 'state' => 'on', 'auto' => 0, 'started_at' => time(), 'seen_at' => time()]);
$tapes->parted('gone332'); $tapes->due($row()); $ok(($db->one('rtv_tapes', ['id' => $t])['state'] ?? '') === 'due', 'a film whose window closed waits for its end');
try { $tapes->append($row(), new Actor('anna', 'Anna', 'anna', 'owner'), $t, 'k', 0, []); } catch (\Throwable $e) { $ok($e->getMessage() === 'upload_failed', 'and takes parts', $e->getMessage()); }
$db->update('rtv_tapes', ['seen_at' => time() - 95], ['id' => $t]); $tapes->due($row()); $ok($db->one('rtv_tapes', ['id' => $t]) === null, 'later it is closed');
$rooms->delete($row()); echo "FAILED $bad\n";

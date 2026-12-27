<?php
// A status with an end, and what a call does to it. docker exec -i -u www-data <box> php < tests/banner.php
require '/var/www/html/lib/base.php'; \OC_App::loadApps();
use OCA\RoundTable\Service\{Actor, BannerService, Db, MeetingService, RoomService, WellService, ChatService};
use OCA\UserStatus\Service\StatusService;
$get = fn ($c) => \OCP\Server::get($c); $bad = 0;
$say = function (string $n, bool $ok) use (&$bad) { $bad += $ok ? 0 : 1; echo $ok ? 'ok   ' : 'FAIL ', $n, "\n"; };
[$b, $db, $m, $st] = [$get(BannerService::class), $get(Db::class), $get(MeetingService::class), $get(StatusService::class)];
$u = 'lena'; $ncs = $get(\OCP\UserStatus\IManager::class);
$call = fn () => $ncs->setUserStatus($u, 'call', 'busy', true);
$b->fly($u, 'dnd', '🎻', 'Rehearsal', time() + 3600, 3);
$say('do not disturb', $b->quiet($u)); $call();
$x = $b->mine($u); $say('in a call the panel shows the own one', $x['s'] === 'dnd' && $x['text'] === 'Rehearsal' && $x['till'] > time());
$say('and nobody rings through', $b->quiet($u)); $say('the others see the call', ($b->of([$u])[$u]['text'] ?? '') !== 'Rehearsal');
$m->freeStatus($u); $x = $b->of([$u])[$u]; $say('back with text and end', $x['s'] === 'dnd' && $x['text'] === 'Rehearsal' && $x['till'] > time() && $x['hue'] === 3);
$db->update('rtv_banners', ['till' => time() - 1], ['uid' => $u]); $b->sweep(); $say('its time is over', $st->findByUserId($u)->getStatus() !== 'dnd');
// changed elsewhere, with the same state
$b->fly($u, 'dnd', '', '', time() + 3600, 0); sleep(1); $st->setStatus($u, 'dnd', null, true); $say('one set elsewhere has no end of ours', ($b->of([$u])[$u]['till'] ?? 0) === 0);
$db->update('rtv_banners', ['till' => time() - 1], ['uid' => $u]); $b->sweep(); $say('and is left alone', $st->findByUserId($u)->getStatus() === 'dnd');
$b->fly($u, 'online', '', '', 0, 4); $say('no banner, no ring', ($b->of([$u])[$u]['hue'] ?? 0) === 0); $say('the colour is kept for the next', $b->mine($u)['hue'] === 4);
$call(); $m->freeStatus($u); $say('nothing is left of the call', !str_contains($b->mine($u)['text'], 'call')); $b->fly($u, 'online', '', '', 0, 0);
// a well in a thread of a room whose messages disappear
$rooms = $get(RoomService::class); $chat = $get(ChatService::class); $well = $get(WellService::class); $me = new Actor($u, 'Lena', $u, 'owner');
$room = $db->one('rtv_rooms', ['id' => $db->insert('rtv_rooms', ['token' => bin2hex(random_bytes(6)), 'name' => 'Wells', 'kind' => 'space', 'owner' => $u, 'created_at' => time(), 'active_at' => time()])]);
$root = fn ($id) => $db->one('rtv_messages', ['id' => $id])['expires_at'];
$old = $chat->say($room, $me, 'text', 'Before', [], 0, 0); $room['expire'] = 3600; $db->update('rtv_rooms', ['expire' => 3600], ['id' => $room['id']]);
$new = $chat->say($room, $me, 'text', 'After', [], 0, 0); $w1 = $well->dig($room, $me, 'Rain?', time() + 9e4 | 0, 0, $old); $w2 = $well->dig($room, $me, 'Snow?', time() + 9e4 | 0, 0, $new);
$say('what a well hangs on stays', $root($old) === 0 && $root($new) === WellService::HELD);
$view = $rooms->views([$db->one('rtv_messages', ['id' => $new])]); $say('and shows no end', array_values($view)[0]['ends'] === 0);
$chat->loose($room, $new); $say('as long as the well is open', $root($new) === WellService::HELD);
$db->update('rtv_messages', ['wants' => 0], ['id' => [$w1, $w2]]); $chat->loose($room, $old); $chat->loose($room, $new);
$say('an old message never gets an end', $root($old) === 0); $say('the new one has one again', $root($new) > time() && $root($new) < time() + 4000);
$rooms->delete($room); echo 'FAILED ', $bad, "\n";

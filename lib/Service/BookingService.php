<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Service;

use OCA\RoundTable\Exception\Refused;
use OCP\IUserManager;
use OCP\Security\ISecureRandom;
use Psr\Log\LoggerInterface;

/**
 * Appointments from outside. A booking holds its cells from the first moment until it ends one way or another;
 * every change of state is a conditional update, so two people at once never both win.
 */
class BookingService {
	public const OPEN = ['hold', 'asked', 'booked'];
	private const HOLD = 900;
	private const ANSWER = 2 * 86400;
	private const PER_MAIL = 3;
	private const PER_DAY = 30;
	private const MOVES = 5;

	public function __construct(
		private Db $db,
		private SlotService $slots,
		private RoomService $rooms,
		private GuestService $outside,
		private CalendarService $calendar,
		private BookMail $mail,
		private Notifier $notifier,
		private IUserManager $users,
		private TeamService $team,
		private ISecureRandom $random,
		private LoggerInterface $logger,
	) {
	}

	public function allowed(string $uid): bool {
		return $this->team->allowed($uid);
	}

	/** A page that can be booked. Unknown and switched off look the same. */
	public function openPage(string $slug): array {
		$page = $this->db->one('rtv_pages', ['slug' => $slug]);
		if ($page === null || $page['state'] !== 'on' || !$this->allowed($page['uid'])) {
			throw new Refused('not_found', 404);
		}
		return $page;
	}

	/** All that somebody without an account learns. */
	public function publicPage(array $page): array {
		return ['title' => $page['title'], 'about' => $page['about'], 'place' => $page['place'], 'placeText' => $page['place_text'], 'mins' => $page['mins'],
			// All together: the client meets all of them, so all are named. With turns it is open who it will be.
			'accent' => $page['accent'], 'brand' => $page['brand'] === 1, 'host' => $this->hostView($page, $page['team'] === 'all' ? array_map('strval', array_keys($this->team->seats($page))) : [$page['uid']]), 'zone' => $page['zone'],
			'asks' => json_decode($page['asks'] ?: '[]', true) ?: [], 'words' => (object)(json_decode($page['words'] ?: '{}', true) ?: []), 'waits' => $page['waits'] === 1,
			'from' => time() + $page['notice'] * 60, 'to' => time() + $page['horizon'] * 86400, 'checkMail' => $page['check_mail'] === 1, 'approve' => $page['approve'] === 1];
	}

	/** @param list<string> $uids who the client meets; only the owner of the page has a photo there */
	private function hostView(array $page, array $uids): array {
		return ['name' => implode(', ', array_map(fn ($u) => $this->users->get($u)?->getDisplayName() ?? '', $uids)),
			'photo' => $uids === [$page['uid']] && $this->users->get($page['uid'])?->getAvatarImage(64) !== null,
			'logo' => \OCP\Server::get(LookService::class)->address($page['uid'])];
	}

	/** @return list<int> */
	public function free(array $page, int $from, int $to): array {
		$from = max($from, time());
		return $this->slots->free($page, time(), $from, min($to, $from + 45 * 86400));
	}

	/** @return list<int> the times a booking could move to */
	public function freeFor(array $page, array $b, int $from, int $to): array {
		if (!in_array($b['state'], ['asked', 'booked'], true) || $page['state'] !== 'on' || !$this->allowed($page['uid'])) {
			return [];
		}
		$from = max($from, time());
		return $this->slots->free($page, time(), $from, min($to, $from + 45 * 86400), $b);
	}

	public function book(string $slug, array $in): array {
		if (trim((string)($in['site'] ?? '')) !== '') {
			return ['token' => '', 'code' => '', 'state' => 'booked']; // a field nobody sees was filled in
		}
		$page = $this->openPage($slug);
		$now = time();
		$name = self::plain((string)($in['name'] ?? ''));
		if ($name === '') {
			throw new Refused('name_missing', 400);
		}
		$mail = RoomService::emails([(string)($in['mail'] ?? '')])[0] ?? throw new Refused('mail_bad', 400);
		$start = (int)($in['start'] ?? 0);
		$this->wanted($page, $start, $now, true);
		// Counted over all types of the owner, whoever in the team they went to.
		$types = array_column($this->db->all('rtv_pages', ['uid' => $page['uid']]), 'id');
		$open = $this->db->all('rtv_bookings', ['page_id' => $types, 'client_mail' => $mail, 'state' => self::OPEN, 'starts_at' => ['>', $now]]);
		if (count($open) >= self::PER_MAIL || $this->db->count('rtv_bookings', ['page_id' => $types, 'created_at' => ['>', $now - 86400]]) >= self::PER_DAY) {
			throw new Refused('many', 429);
		}
		$lang = substr((string)($in['lang'] ?? ''), 0, 2);
		$b = ['page_id' => $page['id'], 'uid' => $page['uid'], 'room_id' => 0,
			'token' => $this->random->generate(12, RoomService::ALPHABET), 'code' => $this->random->generate(32, ISecureRandom::CHAR_ALPHANUMERIC),
			'client_name' => $name, 'client_mail' => $mail, 'client_zone' => self::zone((string)($in['zone'] ?? ''), $page['zone']),
			'lang' => in_array($lang, ['de', 'it'], true) ? $lang : 'en', 'note' => RoomService::clean((string)($in['note'] ?? ''), 2000), 'answers' => json_encode(self::answers($page, (array)($in['answers'] ?? []))),
			'starts_at' => $start, 'ends_at' => $start + $page['mins'] * 60, 'files' => '[]', 'state' => 'hold', 'hold_until' => $now + self::HOLD, 'created_at' => $now];
		$b = $this->place($page, $b, $start, $now);
		$b += ['seq' => 0, 'day_mail' => 0, 'hour_mail' => 0, 'post' => '', 'reason' => '', 'wiped' => 0, 'late' => 0, 'offer' => 0, 'deal' => '', 'wait' => 0, 'earlier' => 0, 'earlier_until' => 0, 'video' => 0];
		try {
			if ($page['check_mail'] === 1) {
				if (!$this->mail->client($b, $page, 'confirm')) {
					throw new Refused('mail_bad', 400);
				}
			} elseif ($page['approve'] === 1) {
				$b = $this->ask($page, $b);
			} else {
				$b = $this->finish($page, $b, 'hold');
			}
		} catch (\Throwable $e) {
			$this->drop($b['id']);
			throw $e;
		}
		// Before the address is confirmed the secret goes only into the mail, never back to whoever typed the address.
		return $b['state'] === 'hold' ? ['token' => '', 'code' => '', 'state' => 'hold'] : ['token' => $b['token'], 'code' => $b['code'], 'state' => $b['state']];
	}

	/**
	 * Holds the time for those who take it. With turns they are asked in order until one of them is really free.
	 * The cells keep two bookings apart; the calendar is asked for real only now, never from memory.
	 */
	private function place(array $page, array $b, int $start, int $now): array {
		$seats = $this->team->seats($page);
		$able = $this->slots->options($page, $now, $start, $start + 1)[$start] ?? throw new Refused('slot_taken', 409);
		if ($page['team'] === 'turn') {
			[$load, $last] = $this->team->load($able, $now);
			$tries = array_map(fn ($u) => [$u, []], Shifts::order($able, $load, array_map(fn ($s) => $s['weight'], $seats), $last));
		} else {
			// Everybody sits in; the appointment itself belongs to the owner of the page.
			$tries = [[$page['uid'], array_values(array_filter($able, fn ($u) => $u !== $page['uid']))]];
		}
		foreach ($tries as [$uid, $with]) {
			$row = ['uid' => $uid, 'team' => $with ? json_encode(array_map(fn ($u) => ['u' => $u], $with)) : ''] + $b;
			try {
				$row['id'] = $this->db->transaction(function () use ($page, $row, $start): int {
					$id = $this->db->insert('rtv_bookings', $row);
					$this->take($page, $id, $start, TeamService::who($row));
					return $id;
				});
			} catch (Refused $e) {
				if ($e->getMessage() !== 'slot_taken') {
					throw $e;
				}
				continue;
			}
			try {
				if ($this->slots->clearFor($page, TeamService::who($row), $start)) {
					return $row;
				}
			} catch (\Throwable $e) {
				$this->drop($row['id']);
				throw $e;
			}
			$this->drop($row['id']);
		}
		throw new Refused('slot_taken', 409);
	}

	/** What was answered, together with the question as it stood then. */
	private static function answers(array $page, array $given): array {
		$out = [];
		foreach (json_decode($page['asks'] ?: '[]', true) ?: [] as $i => $ask) {
			$a = is_string($given[$i] ?? null) ? RoomService::clean($given[$i], 600) : '';
			if ($ask['type'] === 'yesno') {
				$a = in_array($a, ['yes', 'no'], true) ? $a : '';
			} elseif ($ask['type'] === 'choice' && !in_array($a, $ask['opts'], true)) {
				$a = '';
			}
			if ($a === '' && !empty($ask['required'])) {
				throw new Refused('answer_missing', 400);
			}
			if ($a !== '') {
				$out[] = ['q' => $ask['q'], 'type' => $ask['type'], 'a' => $a];
			}
		}
		return $out;
	}

	/** Whether this start is one the rules give, never taken from the browser on trust. */
	private function wanted(array $page, int $start, int $now, bool $rules): void {
		if (!in_array($start, SlotService::starts($page, $now, $start, $start + 1, $rules), true)) {
			throw $start < $now + ($rules ? $page['notice'] * 60 : 0) ? new Refused('too_late', 409) : new Refused('slot_taken', 409);
		}
	}

	/** Inside a transaction: all cells of everybody or none. In a fixed order, so that two requests never wait for each other. @param list<string> $uids */
	private function take(array $page, int $id, int $start, array $uids): void {
		sort($uids);
		foreach ($uids as $uid) {
			foreach (SlotService::cells($page, $start) as $cell) {
				if (!$this->db->insertNew('rtv_cells', ['uid' => $uid, 'cell' => $cell, 'booking_id' => $id])) {
					throw new Refused('slot_taken', 409);
				}
			}
		}
		if ($page['day_max'] < 1) {
			return;
		}
		// A day has that many seats, each a cell below zero.
		$date = (new \DateTimeImmutable('@' . $start))->setTimezone(new \DateTimeZone($page['zone']))->format('Y-m-d');
		$day = intdiv((new \DateTimeImmutable($date . ' 00:00 UTC'))->getTimestamp(), 86400);
		// Seats are lost when an appointment is over or the host moves it, and there are none for what was booked before there was a limit.
		$taken = 0;
		foreach ($this->db->all('rtv_bookings', ['page_id' => $page['id'], 'state' => ['hold', 'asked', 'booked', 'done']]) as $o) {
			$taken += (int)($o['id'] !== $id && (new \DateTimeImmutable('@' . $o['starts_at']))->setTimezone(new \DateTimeZone($page['zone']))->format('Y-m-d') === $date);
		}
		if ($taken >= $page['day_max']) {
			throw new Refused('slot_taken', 409);
		}
		for ($seat = 1; $seat <= $page['day_max']; $seat++) {
			if ($this->db->insertNew('rtv_cells', ['uid' => $page['uid'], 'cell' => -($page['id'] * 100000000 + $day * 1000 + $seat), 'booking_id' => $id])) {
				return;
			}
		}
		throw new Refused('slot_taken', 409);
	}

	private function release(int $id): void {
		$this->db->delete('rtv_cells', ['booking_id' => $id]);
		if ($id > 0) { // and what was held for them while they made up their mind
			$this->db->delete('rtv_cells', ['booking_id' => -$id]);
		}
	}

	private function drop(int $id): void {
		$this->release($id);
		$this->db->delete('rtv_bookings', ['id' => $id]);
	}

	/** @return bool false when somebody else was faster */
	private function change(array &$b, string $from, array $set, bool $free = false): bool {
		$done = $this->db->transaction(function () use ($b, $from, $set, $free): bool {
			if ($this->db->update('rtv_bookings', $set, ['id' => $b['id'], 'state' => $from, 'seq' => $b['seq']]) !== 1) {
				return false;
			}
			if ($free) {
				$this->release($b['id']);
			}
			return true;
		});
		if ($done) {
			$b = $set + $b;
		}
		return $done;
	}

	private function ask(array $page, array $b): array {
		$until = min($b['starts_at'], time() + self::ANSWER, max(time() + 3600, $b['starts_at'] - $page['notice'] * 60));
		if (!$this->change($b, 'hold', ['state' => 'asked', 'hold_until' => $until])) {
			throw new Refused('not_now', 409);
		}
		$this->mail->client($b, $page, 'asked');
		$this->tell($page, $b, 'bookAsk', 'asked');
		return $b;
	}

	/** Room, guest and event, then the booking counts. If one of them fails nothing of it stays. */
	private function finish(array $page, array $b, string $from): array {
		$room = null;
		$with = array_values(array_slice(TeamService::who($b), 1));
		$seated = [];
		try {
			$room = $this->rooms->create($b['uid'], ['name' => RoomService::clean($page['title'] . ' · ' . $b['client_name'], 200), 'kind' => 'meeting', 'about' => $b['note'],
				'start' => $b['starts_at'], 'minutes' => $page['mins'], 'guests' => true, 'lobby' => true, 'quiet' => true, 'members' => $with]);
			$this->outside->add($room, $b['uid'], [$b['client_mail'] => $b['client_name']]);
			$ref = $this->calendar->create($b['uid'], $room, $this->rooms->link($room), [], $page['place'] === 'video' ? null : $page['place_text']);
			if ($ref === null) {
				throw new Refused('calendar_down', 503);
			}
			[$room['cal_uri'], $room['cal_object']] = $ref;
			$this->db->update('rtv_rooms', ['cal_uri' => $ref[0], 'cal_object' => $ref[1]], ['id' => $room['id']]);
			// Colleagues who sit in get an entry of their own, without anybody being invited.
			foreach ($with as $uid) {
				$own = $this->calendar->create($uid, $room, $this->rooms->link($room), [], $page['place'] === 'video' ? null : $page['place_text']);
				if ($own === null) {
					throw new Refused('calendar_down', 503);
				}
				$seated[] = ['u' => $uid, 'uri' => $own[0], 'obj' => $own[1]];
			}
			$near = $b['starts_at'] - time();
			// Nobody is reminded right after booking: a reminder that would be due already counts as sent.
			if (!$this->change($b, $from, ['state' => 'booked', 'room_id' => $room['id'], 'hold_until' => 0, 'team' => $seated ? json_encode($seated) : '',
				'day_mail' => $near < 26 * 3600 ? time() : 0, 'hour_mail' => $near < 2 * 3600 ? time() : 0])) {
				throw new Refused('not_now', 409);
			}
		} catch (\Throwable $e) {
			if ($room !== null) {
				$this->copies(['team' => json_encode($seated)], $room, fn ($r) => $this->calendar->change($r, null, true));
				$this->calendar->change($room, null, true);
				$this->rooms->delete($room);
			}
			throw $e;
		}
		$this->mail->client($b, $page, 'booked');
		$this->tell($page, $b, 'bookNew', 'booked');
		return $b;
	}

	/** The entries colleagues have in their own calendars. */
	private function copies(array $b, array $room, callable $do): void {
		foreach (json_decode($b['team'] ?: '[]', true) ?: [] as $m) {
			if (!empty($m['obj'])) {
				$do(['owner' => $m['u'], 'cal_uri' => $m['uri'], 'cal_object' => $m['obj']] + $room);
			}
		}
	}

	public function tell(array $page, array $b, string $subject, ?string $mail): void {
		try {
			$this->notifier->send(TeamService::who($b), $subject, ['token' => '', 'name' => $page['title']],
				['client' => $b['client_name'], 'when' => $b['starts_at']], 'booking', (string)$b['id']);
			if ($mail !== null) {
				$this->mail->host($b, $page, $mail);
			}
		} catch (\Throwable $e) {
			$this->logger->warning('Round Table could not tell the host about an appointment', ['app' => 'roundtable', 'exception' => $e]);
		}
	}

	private function settled(array $b): void {
		$this->notifier->withdraw(['token' => ''], 'booking', (string)$b['id']);
	}

	/** The booking behind a client's link. */
	public function find(string $token, #[\SensitiveParameter] string $code): array {
		$b = $this->db->one('rtv_bookings', ['token' => $token]);
		if ($b === null || $b['code'] === '' || !hash_equals($b['code'], $code)) {
			throw new Refused('not_found', 404);
		}
		$page = $this->db->one('rtv_pages', ['id' => $b['page_id']]) ?? throw new Refused('not_found', 404);
		return [$page, $b];
	}

	/** One of the host's own. */
	public function own(string $uid, int $id): array {
		$b = $this->db->one('rtv_bookings', ['id' => $id, 'uid' => $uid]) ?? throw new Refused('not_found', 404);
		$page = $this->db->one('rtv_pages', ['id' => $b['page_id']]) ?? throw new Refused('not_found', 404);
		return [$page, $b];
	}

	private function join(array $page, array $b): ?string {
		if ($b['state'] !== 'booked' || $page['place'] !== 'video') {
			return null;
		}
		$room = $this->db->one('rtv_rooms', ['id' => $b['room_id']]);
		$guest = $room === null ? null : $this->db->one('rtv_guests', ['room_id' => $room['id'], 'email' => $b['client_mail']]);
		return $guest === null ? null : $this->outside->link($room, $guest);
	}

	public function clientView(array $page, array $b): array {
		$open = in_array($b['state'], self::OPEN, true) && $b['ends_at'] > time();
		return ['state' => $b['state'], 'start' => $b['starts_at'], 'end' => $b['ends_at'], 'mins' => intdiv($b['ends_at'] - $b['starts_at'], 60), 'title' => $page['title'],
			'place' => $page['place'], 'placeText' => $page['place_text'], 'accent' => $page['accent'], 'brand' => $page['brand'] === 1, 'host' => $this->hostView($page, TeamService::who($b)),
			'slug' => $page['slug'], 'clientName' => $b['client_name'], 'zone' => $b['client_zone'], 'hostZone' => $page['zone'], 'join' => $this->join($page, $b),
			'canMove' => $open && $b['state'] !== 'hold' && $b['starts_at'] > time() && $b['seq'] < self::MOVES && $page['state'] === 'on' && $this->allowed($page['uid']),
			'canCancel' => $open && $b['starts_at'] > time(), 'holdUntil' => $b['hold_until'], 'reason' => $b['reason'],
			'uploads' => $page['uploads'] === 1 && $open, 'files' => array_map(fn ($f) => ['id' => $f['id'], 'name' => $f['name'], 'size' => $f['size']], self::kept($b)),
			'late' => $b['late'], 'offer' => $b['state'] === 'booked' && $b['offer'] > time() ? $b['offer'] : 0, 'deal' => json_decode($b['deal'] ?: 'null', true),
			'waits' => $page['waits'] === 1 && $b['state'] === 'booked' && $b['starts_at'] > time() + 86400, 'wait' => $b['wait'] === 1,
			'earlier' => $b['earlier_until'] > time() ? $b['earlier'] : 0, 'earlierUntil' => $b['earlier_until'], 'video' => $b['video'] > 0 && $open];
	}

	private static function kept(array $b): array {
		return array_values(array_filter(json_decode($b['files'] ?: '[]', true) ?: [], fn ($f) => empty($f['gone'])));
	}

	public function row(array $page, array $b): array {
		return ['id' => $b['id'], 'pageId' => $b['page_id'], 'title' => $page['title'], 'state' => $b['state'], 'start' => $b['starts_at'], 'end' => $b['ends_at'],
			'clientName' => $b['client_name'], 'clientMail' => $b['client_mail'], 'note' => $b['note'], 'place' => $page['place'],
			// the host comes in by the room itself, as its owner
			'join' => $b['state'] === 'booked' && $page['place'] === 'video' ? $this->hostLink($b) : null, 'post' => $b['post'] ?: 'wait',
			'answers' => json_decode($b['answers'] ?: '[]', true) ?: [], 'files' => array_map(fn ($f) => $f + ['link' => $this->rooms->fileLink($f['id'])], self::kept($b)),
			'late' => $b['late'], 'deal' => json_decode($b['deal'] ?: 'null', true), 'room' => $b['room_id'] > 0, 'video' => $b['video'] > 0];
	}

	private function hostLink(array $b): ?string {
		$room = $this->db->one('rtv_rooms', ['id' => $b['room_id']]);
		return $room === null ? null : $this->rooms->link($room);
	}

	/**
	 * What somebody has to do with: what is theirs, what they sit in, and what was booked on types of theirs.
	 * Of an appointment with a colleague the owner sees who and when, not what the client wrote.
	 * @return list<array>
	 */
	public function listing(string $uid, bool $past): array {
		$time = $past ? ['starts_at' => ['<', time()]] : ['state' => self::OPEN];
		$own = array_column($this->db->all('rtv_pages', ['uid' => $uid]), null, 'id');
		$seats = array_column($this->db->all('rtv_page_hosts', ['uid' => $uid, 'state' => 'yes']), 'page_id');
		$found = [];
		foreach ([['uid' => $uid], ['page_id' => array_keys($own)], ['page_id' => $seats]] as $k => $where) {
			foreach ($this->db->all('rtv_bookings', $where + $time, 'starts_at', $past, 200) as $b) {
				if ($k < 2 || in_array($uid, TeamService::who($b), true)) {
					$found[$b['id']] = $b;
				}
			}
		}
		usort($found, fn ($a, $b) => ($past ? -1 : 1) * ($a['starts_at'] <=> $b['starts_at']));
		$pages = $own;
		$out = [];
		foreach (array_slice($found, 0, 200) as $b) {
			$pages[$b['page_id']] ??= $this->db->one('rtv_pages', ['id' => $b['page_id']]);
			$page = $pages[$b['page_id']];
			if ($page !== null && ($past ? $b['state'] !== 'hold' : $b['ends_at'] > time())) {
				$out[] = $this->shown($uid, $page, $b);
			}
		}
		return $out;
	}

	private function shown(string $uid, array $page, array $b): array {
		$who = TeamService::who($b);
		$row = $this->row($page, $b) + ['mine' => $b['uid'] === $uid, 'with' => count($who) > 1 || $b['uid'] !== $uid ? array_map(fn ($u) => $this->team->name($u), $who) : []];
		if ($row['mine']) {
			return $row;
		}
		$sits = in_array($uid, $who, true);
		return ['post' => 'sent', 'files' => [], 'deal' => null, 'room' => false, 'video' => false, 'clientMail' => '',
			'join' => $sits ? $row['join'] : null] + ($sits ? [] : ['note' => '', 'answers' => []]) + $row;
	}

	/** The client confirms their address. */
	public function confirm(array $page, array $b): array {
		if ($b['state'] !== 'hold' || $b['hold_until'] < time() || $b['starts_at'] <= time() || $page['state'] !== 'on' || !$this->allowed($page['uid'])) {
			throw new Refused('not_now', 409);
		}
		// The host may have taken the time for something else while the mail was waiting.
		if (!$this->slots->clearFor($page, TeamService::who($b), $b['starts_at'])) {
			throw new Refused('slot_taken', 409);
		}
		return $page['approve'] === 1 ? $this->ask($page, $b) : $this->finish($page, $b, 'hold');
	}

	public function accept(array $page, array $b): array {
		if ($b['state'] !== 'asked' || $b['starts_at'] <= time()) {
			throw new Refused('not_now', 409);
		}
		$b = $this->finish($page, $b, 'asked');
		$this->settled($b);
		return $b;
	}

	public function deny(array $page, array $b): array {
		if (!$this->change($b, 'asked', ['state' => 'denied'], true)) {
			throw new Refused('not_now', 409);
		}
		$this->settled($b);
		$this->mail->client($b, $page, 'denied');
		return $b;
	}

	/** @param string $by client, host or calendar (the host did it there, so the event is as they want it) */
	public function off(array $page, array $b, string $by, string $reason = ''): array {
		$was = $b['state'];
		if (!in_array($was, self::OPEN, true) || ($by === 'client' && $b['starts_at'] <= time())
			|| !$this->change($b, $was, ['state' => 'off', 'reason' => RoomService::clean($reason, 500)], true)) {
			throw new Refused('not_now', 409);
		}
		$this->settled($b);
		$room = $b['room_id'] > 0 ? $this->db->one('rtv_rooms', ['id' => $b['room_id']]) : null;
		if ($room !== null) {
			$host = new Actor($b['uid'], $this->rooms->name($b['uid']), $b['uid'], 'owner');
			$this->copies($b, $room, fn ($r) => $this->calendar->change($r, null, true));
			// The client is named as told: the mail about it is written here, once.
			\OCP\Server::get(MeetingService::class)->cancel($room, $host, [$b['client_mail']]);
			if ($by !== 'calendar') {
				$this->calendar->change($room, null, true);
			}
		}
		if ($was !== 'hold') {
			$this->mail->client($b, $page, 'off');
			if ($by === 'client') {
				$this->tell($page, $b, 'bookOff', 'off');
			}
		}
		$this->offerFreed($b['uid'], $b['starts_at']);
		return $b;
	}

	/** Another time for the same appointment: the client's link stays, the old time is free the moment the new one is held. */
	public function move(array $page, array $b, int $start, string $by): array {
		if (!in_array($b['state'], ['asked', 'booked'], true) || $b['starts_at'] <= time()) {
			throw new Refused('not_now', 409);
		}
		if ($by === 'client') {
			if ($page['state'] !== 'on' || !$this->allowed($page['uid'])) {
				throw new Refused('not_now', 409);
			}
			if ($b['seq'] >= self::MOVES) { // every move writes a mail to an address anybody may have typed
				throw new Refused('many', 429);
			}
		}
		if ($start === $b['starts_at']) {
			return $b;
		}
		$this->wanted($page, $start, time(), $by === 'client');
		if (!$this->inShift($page, $b, $start) || !$this->slots->clearFor($page, TeamService::who($b), $start, $this->slots->eventUid($b))) {
			throw new Refused('slot_taken', 409);
		}
		return $this->shiftTo($page, $b, $start, $by);
	}

	/** A new time has to lie in the shift of everybody who keeps the appointment. */
	private function inShift(array $page, array $b, int $start): bool {
		$seats = $this->team->seats($page);
		foreach (TeamService::who($b) as $uid) {
			if (!Shifts::covers($seats[$uid]['hours'] ?? null, $page['zone'], $start, $page['mins'])) {
				return false;
			}
		}
		return true;
	}

	/** An offered time may have been filled in the calendar meanwhile, or bookings switched off. */
	public function stillFree(array $page, array $b, int $start): void {
		if ($page['state'] !== 'on' || !$this->allowed($page['uid'])) {
			throw new Refused('not_now', 409);
		}
		if (!$this->inShift($page, $b, $start) || !$this->slots->clearFor($page, TeamService::who($b), $start, $this->slots->eventUid($b))) {
			throw new Refused('slot_taken', 409);
		}
	}

	/** Whether nobody else holds any of the time a start would take. */
	public function open(array $page, array $b, int $start): bool {
		$cells = SlotService::cells($page, $start);
		foreach ($this->db->all('rtv_cells', ['uid' => TeamService::who($b), 'cell' => $cells]) as $c) {
			if ($c['booking_id'] !== $b['id'] && $c['booking_id'] !== -$b['id']) {
				return false;
			}
		}
		return $this->inShift($page, $b, $start) && $this->slots->clearFor($page, TeamService::who($b), $start, $this->slots->eventUid($b));
	}

	/** Takes the new time, whole or not at all, and tells everybody. */
	public function shiftTo(array $page, array $b, int $start, string $by): array {
		$set = $this->times($page, $b, $start, $start + $page['mins'] * 60);
		$this->db->transaction(function () use ($page, $b, $start, $set): void {
			$this->release($b['id']);
			$this->release(-$b['id']); // a time that was held for them
			$this->take($page, $b['id'], $start, TeamService::who($b));
			if ($this->db->update('rtv_bookings', $set, ['id' => $b['id'], 'state' => $b['state'], 'seq' => $b['seq']]) !== 1) {
				throw new Refused('not_now', 409);
			}
		});
		$old = $b['starts_at'];
		$b = $set + $b;
		$this->offerFreed($b['uid'], $old);
		$room = $b['room_id'] > 0 ? $this->db->one('rtv_rooms', ['id' => $b['room_id']]) : null;
		if ($room !== null) {
			$this->db->update('rtv_rooms', ['starts_at' => $b['starts_at'], 'ends_at' => $b['ends_at'], 'planned_end' => $b['ends_at']], ['id' => $room['id']]);
			if (!$this->calendar->move($room, $b['starts_at'], $b['ends_at'])) {
				$this->logger->error('Round Table moved an appointment, but its calendar entry still has the old time', ['app' => 'roundtable', 'booking' => $b['id']]);
			}
			$this->copies($b, $room, fn ($r) => $this->calendar->move($r, $b['starts_at'], $b['ends_at']));
			$this->db->bump($room['id']);
		}
		$this->mail->client($b, $page, 'moved');
		if ($by === 'client') {
			$this->tell($page, $b, 'bookMove', 'moved');
		}
		return $b;
	}

	private function times(array $page, array $b, int $start, int $end): array {
		$near = $start - time();
		return ['starts_at' => $start, 'ends_at' => $end, 'seq' => $b['seq'] + 1, 'offer' => 0, 'earlier' => 0, 'earlier_until' => 0, 'late' => 0,
			'day_mail' => $near < 26 * 3600 ? time() : 0, 'hour_mail' => $near < 2 * 3600 ? time() : 0]
			+ ($b['state'] === 'asked' ? ['hold_until' => min($start, time() + self::ANSWER, max(time() + 3600, $start - $page['notice'] * 60))] : []);
	}

	/** The meeting of an appointment is being called off, from the room or by closing it. */
	public function meetingOff(array $room): bool {
		$b = $this->db->one('rtv_bookings', ['room_id' => $room['id'], 'state' => 'booked']);
		$page = $b === null ? null : $this->db->one('rtv_pages', ['id' => $b['page_id']]);
		if ($page === null || $b['starts_at'] <= time()) {
			return false;
		}
		$this->off($page, $b, 'host');
		return true;
	}

	/** The host moved the event in the calendar. The calendar is right, whatever else stands there. */
	public function eventMoved(array $room, int $start, int $end): void {
		$b = $this->db->one('rtv_bookings', ['room_id' => $room['id'], 'state' => 'booked']);
		if ($b === null || ($b['starts_at'] === $start && $b['ends_at'] === $end)) {
			return;
		}
		$page = $this->db->one('rtv_pages', ['id' => $b['page_id']]);
		if ($page === null) {
			return;
		}
		$set = $this->times($page, $b, $start, $end);
		$this->db->transaction(function () use ($page, $b, $start, $end, $set): void {
			$this->release($b['id']);
			$from = $start - $page['pad_before'] * 60;
			$to = $end + $page['pad_after'] * 60;
			foreach (TeamService::who($b) as $uid) {
				foreach (range(intdiv($from, SlotService::CELL), intdiv($to - 1, SlotService::CELL)) as $cell) {
					$this->db->insertNew('rtv_cells', ['uid' => $uid, 'cell' => $cell, 'booking_id' => $b['id']]);
				}
			}
			$this->db->update('rtv_bookings', $set, ['id' => $b['id']]);
		});
		$this->copies($b, $room, fn ($r) => $this->calendar->move($r, $start, $end));
		$this->mail->client($set + $b, $page, 'moved');
	}

	/** The host took the event out of the calendar. @return bool whether it was an appointment */
	public function eventGone(array $room): bool {
		$b = $this->db->one('rtv_bookings', ['room_id' => $room['id'], 'state' => 'booked']);
		$page = $b === null ? null : $this->db->one('rtv_pages', ['id' => $b['page_id']]);
		if ($page === null || $b['starts_at'] <= time()) {
			return false;
		}
		$this->off($page, $b, 'calendar');
		return true;
	}

	/** The room of an appointment is deleted: who booked it must not stand in front of a closed door. */
	public function roomGone(array $room): void {
		foreach ($this->db->all('rtv_bookings', ['room_id' => $room['id']]) as $b) {
			$this->db->update('rtv_bookings', ['room_id' => 0], ['id' => $b['id']]);
			$page = $this->db->one('rtv_pages', ['id' => $b['page_id']]);
			if ($page !== null && $b['state'] === 'booked' && $b['starts_at'] > time()) {
				$this->off($page, ['room_id' => 0] + $b, 'host');
			}
		}
	}

	/** Deleting a kind of appointment calls off what is still to come. */
	public function removePage(array $page): void {
		// Closed first: nothing new arrives, and the mails offer no page that is gone a moment later.
		$this->db->update('rtv_pages', ['state' => 'off'], ['id' => $page['id']]);
		$page['state'] = 'off';
		foreach ($this->db->all('rtv_bookings', ['page_id' => $page['id'], 'state' => self::OPEN, 'starts_at' => ['>', time()]]) as $b) {
			$this->off($page, $b, 'host');
		}
		foreach ($this->db->all('rtv_bookings', ['page_id' => $page['id']]) as $b) {
			$this->release($b['id']);
		}
		$this->db->delete('rtv_bookings', ['page_id' => $page['id']]);
		$this->db->delete('rtv_page_hosts', ['page_id' => $page['id']]);
		$this->db->delete('rtv_pages', ['id' => $page['id']]);
	}

	/** An account is deleted. */
	public function forget(string $uid): void {
		// Appointments on types of colleagues that were with this person: the client is told.
		foreach ($this->db->all('rtv_bookings', ['uid' => $uid, 'state' => self::OPEN, 'starts_at' => ['>', time()]]) as $b) {
			$page = $this->db->one('rtv_pages', ['id' => $b['page_id']]);
			if ($page !== null && $page['uid'] !== $uid) {
				try {
					$this->off($page, $b, 'host');
				} catch (\Throwable $e) {
					$this->logger->warning('Round Table could not call off an appointment of a deleted account', ['app' => 'roundtable', 'exception' => $e]);
				}
			}
		}
		// Where they only sat in, the appointment goes on without them.
		foreach ($this->db->all('rtv_bookings', ['page_id' => array_column($this->db->all('rtv_page_hosts', ['uid' => $uid]), 'page_id'), 'state' => self::OPEN]) as $b) {
			$with = json_decode($b['team'] ?: '[]', true) ?: [];
			$left = array_values(array_filter($with, fn ($m) => $m['u'] !== $uid));
			if (count($left) !== count($with)) {
				$this->db->update('rtv_bookings', ['team' => $left ? json_encode($left) : ''], ['id' => $b['id']]);
			}
		}
		$this->db->delete('rtv_page_hosts', ['uid' => $uid]);
		foreach ($this->db->all('rtv_pages', ['uid' => $uid]) as $page) {
			try {
				$this->removePage($page);
			} catch (\Throwable $e) {
				$this->logger->warning('Round Table could not remove the appointments of a deleted account', ['app' => 'roundtable', 'exception' => $e]);
			}
		}
		$this->db->delete('rtv_cells', ['uid' => $uid]);
		$this->db->delete('rtv_bookings', ['uid' => $uid]);
		$this->db->delete('rtv_pages', ['uid' => $uid]);
	}

	/**
	 * A time has become free: whoever waits for an earlier one is asked, one at a time, and the time is kept for
	 * that one for half an hour. Never at night where they are, and nobody is asked twice about the same time.
	 */
	public function offerFreed(string $uid, int $start): void {
		$now = time();
		if ($start < $now + 4 * 3600) {
			return;
		}
		try {
			foreach ($this->db->all('rtv_bookings', ['uid' => $uid, 'state' => 'booked', 'wait' => 1, 'earlier_until' => 0, 'starts_at' => ['>', $start + 3600]], 'created_at', false, 20) as $b) {
				$page = $this->db->one('rtv_pages', ['id' => $b['page_id']]);
				$hour = (int)(new \DateTimeImmutable('@' . $now))->setTimezone(new \DateTimeZone(self::zone($b['client_zone'], 'UTC')))->format('G');
				if ($page === null || $page['waits'] !== 1 || $page['state'] !== 'on' || $b['earlier'] === $start || $hour >= 21 || $hour < 8
					|| !in_array($start, $this->slots->free($page, $now, $start, $start + 1, $b), true)) {
					continue;
				}
				try {
					$this->db->transaction(function () use ($page, $b, $start, $now): void {
						foreach (TeamService::who($b) as $who) {
							foreach (SlotService::cells($page, $start) as $cell) {
								// Their own appointment may reach into that time; that part is theirs already.
								if (!$this->db->insertNew('rtv_cells', ['uid' => $who, 'cell' => $cell, 'booking_id' => -$b['id']])) {
									throw new Refused('slot_taken', 409);
								}
							}
						}
						// Asked in the same step: cancelled or moved meanwhile, nothing is held for them.
						if ($this->db->update('rtv_bookings', ['earlier' => $start, 'earlier_until' => $now + 1800], ['id' => $b['id'], 'state' => 'booked', 'seq' => $b['seq'], 'earlier_until' => 0]) !== 1) {
							throw new Refused('not_now', 409);
						}
					});
				} catch (Refused) {
					continue;
				}
				$this->mail->note(['earlier' => $start] + $b, $page, 'earlier', 30);
				return;
			}
		} catch (\Throwable $e) {
			$this->logger->warning('Round Table could not offer an earlier time', ['app' => 'roundtable', 'exception' => $e]);
		}
	}

	/** The offer of an earlier time is over: the time is free again and the next one may be asked. */
	public function letGo(array $b): void {
		$this->db->delete('rtv_cells', ['booking_id' => -$b['id']]);
		if ($this->db->update('rtv_bookings', ['earlier_until' => 0], ['id' => $b['id'], 'earlier_until' => $b['earlier_until']]) === 1) {
			$this->offerFreed($b['uid'], $b['earlier']);
		}
	}

	/** Every five minutes: what ran out is freed, reminders go out, old personal data goes. */
	public function sweep(): void {
		$now = time();
		$each = function (array $where, callable $do): void {
			foreach ($this->db->all('rtv_bookings', $where, 'id', false, 200) as $b) {
				$page = $this->db->one('rtv_pages', ['id' => $b['page_id']]);
				try {
					$page !== null && $do($page, $b);
				} catch (\Throwable $e) {
					$this->logger->warning('Round Table: an appointment could not be looked after', ['app' => 'roundtable', 'exception' => $e]);
				}
			}
		};
		$each(['earlier_until' => ['>', 0], 'state' => 'booked'], function ($page, $b) use ($now): void {
			if ($b['earlier_until'] < $now) {
				$this->letGo($b);
			}
		});
		$each(['state' => 'hold', 'hold_until' => ['<', $now]], fn ($page, $b) => $this->change($b, 'hold', ['state' => 'lapsed'], true));
		$each(['state' => 'asked', 'hold_until' => ['<', $now]], function ($page, $b): void {
			if ($this->change($b, 'asked', ['state' => 'lapsed'], true)) {
				$this->settled($b);
				$this->mail->client($b, $page, 'lapsed');
			}
		});
		$each(['state' => 'booked', 'ends_at' => ['<', $now]], fn ($page, $b) => $this->change($b, 'booked', ['state' => 'done'], true));
		foreach (['day_mail' => 86400, 'hour_mail' => 3600] as $col => $ahead) {
			$each(['state' => 'booked', $col => 0, 'starts_at' => ['<', $now + $ahead]], function ($page, $b) use ($col, $now): void {
				// Marked first: two runs at once send one mail.
				if ($b['starts_at'] > $now && $this->db->update('rtv_bookings', [$col => $now], ['id' => $b['id'], $col => 0]) === 1) {
					$this->mail->client($b, $page, 'remind');
				}
			});
		}
		foreach ($this->db->all('rtv_pages', ['id' => ['>', 0]]) as $page) {
			$old = $this->db->all('rtv_bookings', ['page_id' => $page['id'], 'wiped' => 0, 'state' => ['done', 'off', 'lapsed', 'denied'],
				'ends_at' => ['<', $now - $page['keep_days'] * 86400]], 'id', false, 200);
			foreach ($old as $b) {
				$this->dropFiles($b);
				$this->db->update('rtv_bookings', ['client_name' => '', 'client_mail' => '', 'note' => '', 'reason' => '', 'code' => '', 'answers' => '', 'files' => '', 'deal' => '', 'wiped' => 1], ['id' => $b['id']]);
			}
		}
	}

	/** Only files still where the app put them; what the host has moved elsewhere is theirs. */
	public function dropFiles(array $b, ?array $ids = null): void {
		$ids ??= array_merge(array_column(json_decode($b['files'] ?: '[]', true) ?: [], 'id'), $b['video'] > 0 ? [$b['video']] : []);
		if (!$ids) {
			return;
		}
		try {
			$home = \OCP\Server::get(\OCP\Files\IRootFolder::class)->getUserFolder($b['uid']);
			foreach ($ids as $id) {
				foreach ($home->getById($id) as $node) {
					if (str_starts_with((string)$home->getRelativePath($node->getPath()), '/Round Table/Appointments/')) {
						$node->delete();
					}
				}
			}
		} catch (\Throwable $e) {
			$this->logger->warning('Round Table could not remove a file of an appointment', ['app' => 'roundtable', 'exception' => $e]);
		}
	}

	/** A name as it may stand in a mail: no line breaks, no addresses of pages. */
	private static function plain(string $s): string {
		$s = preg_replace(['/[\r\n\t<>]+/', '#(https?://|www\.)\S*#i', '/\s{2,}/'], [' ', '', ' '], $s) ?? '';
		return RoomService::clean($s, 60);
	}

	private static function zone(string $name, string $else): string {
		try {
			return $name !== '' ? (new \DateTimeZone($name))->getName() : $else;
		} catch (\Throwable) {
			return $else;
		}
	}
}

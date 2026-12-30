<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Service;

use DateTimeImmutable;
use DateTimeZone;
use OCA\RoundTable\Exception\Refused;
use OCP\IAppConfig;
use OCP\IGroupManager;
use OCP\IUserManager;
use OCP\Share\IShare;

/**
 * Colleagues who take the appointments of one type together. Nobody is part of it without having said yes,
 * and everybody changes only their own shift.
 */
class TeamService {
	public const MOST = 8;
	public const MODES = ['', 'turn', 'all'];

	public function __construct(
		private Db $db,
		private IUserManager $users,
		private IGroupManager $groups,
		private IAppConfig $config,
		private CalendarService $calendar,
		private Notifier $notifier,
	) {
	}

	/** The administrator may switch appointments off, or keep them to some groups. */
	public function allowed(string $uid): bool {
		if ($this->config->getValueString('roundtable', 'booking', 'on') === 'off') {
			return false;
		}
		$only = $this->config->getValueArray('roundtable', 'booking_groups');
		$user = $this->users->get($uid);
		return $user !== null && $user->isEnabled() && (!$only || array_intersect($only, $this->groups->getUserGroupIds($user)));
	}

	public function name(string $uid): string {
		return $this->users->get($uid)?->getDisplayName() ?? $uid;
	}

	/** Everybody an appointment occupies: who it is with first, then those who sit in as well. @return list<string> */
	public static function who(array $booking): array {
		return array_values(array_unique([$booking['uid'], ...array_column(json_decode($booking['team'] ?: '[]', true) ?: [], 'u')]));
	}

	/**
	 * Those who take appointments of this type now, the owner among them.
	 * @return array<string,array{hours:?array,weight:int}>
	 */
	public function seats(array $page): array {
		if ($page['team'] === '') {
			return [$page['uid'] => ['hours' => null, 'weight' => 1]];
		}
		$out = [];
		foreach ($this->db->all('rtv_page_hosts', ['page_id' => $page['id'], 'state' => 'yes']) as $h) {
			if ($h['uid'] === $page['uid'] || $this->allowed($h['uid'])) {
				$out[$h['uid']] = ['hours' => $h['hours'] === '' ? null : json_decode($h['hours'], true), 'weight' => max(1, $h['weight'])];
			}
		}
		return $out ?: [$page['uid'] => ['hours' => null, 'weight' => 1]];
	}

	/** @param list<string> $uids @return array{0:array<string,int>,1:array<string,int>} appointments in the next 30 days, and when the last one was given to them */
	public function load(array $uids, int $now): array {
		$load = $last = array_fill_keys($uids, 0);
		foreach ($this->db->all('rtv_bookings', ['uid' => $uids, 'state' => BookingService::OPEN, 'starts_at' => ['>', $now]], 'starts_at', false, 2000) as $b) {
			if ($b['starts_at'] < $now + 30 * 86400) {
				$load[$b['uid']]++;
			}
		}
		foreach ($uids as $uid) {
			$last[$uid] = $this->db->one('rtv_bookings', ['uid' => $uid], 'created_at', true)['created_at'] ?? 0;
		}
		return [$load, $last];
	}

	/* ---------- who belongs to it ---------- */

	/** @return list<array{uid:string,name:string,state:string,weight:int}> */
	public function members(array $page): array {
		return array_map(fn ($h) => ['uid' => $h['uid'], 'name' => $this->name($h['uid']), 'state' => $h['state'], 'weight' => max(1, $h['weight'])],
			$this->db->all('rtv_page_hosts', ['page_id' => $page['id']]));
	}

	/** The owner's own shift; null takes all hours of the type. */
	public function ownShift(array $page): ?object {
		$h = $this->db->one('rtv_page_hosts', ['page_id' => $page['id'], 'uid' => $page['uid']]);
		return $h === null || $h['hours'] === '' ? null : (object)json_decode($h['hours'], true);
	}

	/**
	 * The owner says how appointments are shared and whom they ask. Who is new is asked, who is left out is gone.
	 * @param list<array{uid?:string,weight?:int}> $members
	 */
	public function set(array $page, string $mode, array $members): void {
		if (!in_array($mode, self::MODES, true)) {
			throw new Refused('bad_input', 400);
		}
		$owner = $page['uid'];
		$wanted = [$owner => 1];
		foreach (array_slice($members, 0, self::MOST * 2) as $m) {
			$uid = is_array($m) && is_string($m['uid'] ?? null) ? $m['uid'] : '';
			if ($uid !== '') {
				$wanted[$uid] = max(1, min(3, (int)($m['weight'] ?? 1)));
			}
		}
		if (count($wanted) > self::MOST) {
			throw new Refused('many', 429);
		}
		$known = array_column($this->db->all('rtv_page_hosts', ['page_id' => $page['id']]), null, 'uid');
		foreach (array_keys($wanted) as $uid) {
			$uid = (string)$uid;
			if (!isset($known[$uid]) && $uid !== $owner && !$this->mayAsk($owner, $uid)) {
				throw new Refused('not_found', 404);
			}
		}
		$this->db->update('rtv_pages', ['team' => $mode], ['id' => $page['id']]);
		if ($mode === '') {
			return; // the list stays for the day the team takes over again
		}
		foreach ($wanted as $uid => $weight) {
			$uid = (string)$uid;
			if (isset($known[$uid])) {
				$this->db->update('rtv_page_hosts', ['weight' => $weight], ['id' => $known[$uid]['id']]);
				continue;
			}
			$this->db->insert('rtv_page_hosts', ['page_id' => $page['id'], 'uid' => $uid, 'weight' => $weight, 'state' => $uid === $owner ? 'yes' : 'asked', 'hours' => '', 'created_at' => time()]);
			if ($uid !== $owner) {
				$this->tell($uid, 'teamAsk', $page, $owner);
			}
		}
		foreach ($known as $uid => $h) {
			if (!isset($wanted[$uid])) {
				$this->db->delete('rtv_page_hosts', ['id' => $h['id']]);
				$this->notifier->withdraw(['token' => ''], 'team', (string)$page['id'], (string)$uid);
			}
		}
	}

	/** Only colleagues the server would let one share with, and who may take appointments at all. */
	private function mayAsk(string $by, string $uid): bool {
		if (!$this->allowed($uid)) {
			return false;
		}
		[$res] = \OCP\Server::get(\OCP\Collaboration\Collaborators\ISearch::class)->search($uid, [IShare::TYPE_USER], false, 25, 0);
		foreach ([...($res['exact']['users'] ?? []), ...($res['users'] ?? [])] as $u) {
			if ($u['value']['shareWith'] === $uid) {
				return true;
			}
		}
		return false;
	}

	private function seat(int $pageId, string $uid): array {
		return $this->db->one('rtv_page_hosts', ['page_id' => $pageId, 'uid' => $uid]) ?? throw new Refused('not_found', 404);
	}

	/** yes and no answer an invitation, leave ends what was accepted. */
	public function answer(string $uid, int $pageId, string $answer): void {
		$seat = $this->seat($pageId, $uid);
		$page = $this->db->one('rtv_pages', ['id' => $pageId]) ?? throw new Refused('not_found', 404);
		if ($page['uid'] === $uid) {
			throw new Refused('not_now', 409);
		}
		if ($answer === 'yes') {
			if ($seat['state'] !== 'asked' || !$this->allowed($uid)) {
				throw new Refused('not_now', 409);
			}
			if (!$this->calendar->writable($uid)) {
				throw new Refused('no_calendar', 409);
			}
			$this->db->update('rtv_page_hosts', ['state' => 'yes'], ['id' => $seat['id']]);
		} elseif ($answer === 'no' || $answer === 'leave') {
			$this->db->delete('rtv_page_hosts', ['id' => $seat['id']]);
		} else {
			throw new Refused('bad_input', 400);
		}
		$this->notifier->withdraw(['token' => ''], 'team', (string)$pageId, $uid);
		$this->tell($page['uid'], $answer === 'yes' ? 'teamYes' : 'teamNo', $page, $uid);
	}

	/** One's own shift; null takes all hours of the type. @param ?array<int|string,mixed> $hours */
	public function shift(string $uid, int $pageId, ?array $hours): void {
		$seat = $this->seat($pageId, $uid);
		if ($seat['state'] !== 'yes') {
			throw new Refused('not_now', 409);
		}
		$out = '';
		if ($hours !== null) {
			$list = [];
			for ($d = 1; $d <= 7; $d++) {
				$list[$d] = [];
				foreach (array_slice((array)($hours[$d] ?? []), 0, 6) as $r) {
					$time = '/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/';
					if (!is_array($r) || !preg_match($time, (string)($r[0] ?? '')) || !preg_match($time, (string)($r[1] ?? '')) || $r[0] >= $r[1]) {
						throw new Refused('bad_input', 400);
					}
					$list[$d][] = [$r[0], $r[1]];
				}
			}
			$out = json_encode((object)$list);
		}
		$this->db->update('rtv_page_hosts', ['hours' => $out], ['id' => $seat['id']]);
	}

	private function tell(string $to, string $subject, array $page, string $by): void {
		try {
			$this->notifier->send([$to], $subject, ['token' => '', 'name' => $page['title']], ['by' => $by], 'team', (string)$page['id']);
		} catch (\Throwable) {
			// the list in the app says the same
		}
	}

	/** What is asked of somebody, and the types of others they take part in. */
	public function mine(string $uid): array {
		$out = ['invites' => [], 'shared' => []];
		foreach ($this->db->all('rtv_page_hosts', ['uid' => $uid], 'id', false, 100) as $h) {
			$p = $this->db->one('rtv_pages', ['id' => $h['page_id']]);
			if ($p === null || $p['uid'] === $uid || $p['team'] === '') {
				continue;
			}
			$row = ['id' => $p['id'], 'title' => $p['title'], 'owner' => $this->name($p['uid']), 'mode' => $p['team'], 'mins' => $p['mins'], 'zone' => $p['zone'],
				'hours' => (object)(json_decode($p['hours'], true) ?: []), 'shift' => $h['hours'] === '' ? null : json_decode($h['hours']), 'accent' => $p['accent']];
			$out[$h['state'] === 'yes' ? 'shared' : 'invites'][] = $row;
		}
		return $out;
	}

	/* ---------- the table of the week, and the numbers ---------- */

	/** The type as the owner or one who takes part may see it. */
	public function visible(string $uid, int $pageId): array {
		$page = $this->db->one('rtv_pages', ['id' => $pageId]) ?? throw new Refused('not_found', 404);
		if ($page['uid'] !== $uid && ($page['team'] === '' || $this->db->one('rtv_page_hosts', ['page_id' => $pageId, 'uid' => $uid, 'state' => 'yes']) === null)) {
			throw new Refused('not_found', 404);
		}
		return $page;
	}

	/**
	 * The next seven days: who takes which hours, what is booked, and where nobody sits.
	 * Names of clients only for the owner and for those the appointment is with.
	 */
	public function week(string $uid, int $pageId, int $now): array {
		$page = $this->visible($uid, $pageId);
		$zone = new DateTimeZone($page['zone']);
		$hours = json_decode($page['hours'], true) ?: [];
		$closed = json_decode($page['closed'] ?: '[]', true) ?: [];
		$seats = $this->seats($page);
		$uids = array_map('strval', array_keys($seats));
		[$load, $last] = $this->load($uids, $now);
		$weight = array_map(fn ($s) => $s['weight'], $seats);
		$next = $page['team'] === 'turn' ? Shifts::order($uids, $load, $weight, $last)[0] : '';
		$first = (new DateTimeImmutable('@' . $now))->setTimezone($zone)->setTime(0, 0);
		$days = [];
		for ($i = 0; $i < 7; $i++) {
			$d = $first->modify("+$i days");
			$date = $d->format('Y-m-d');
			$n = (int)$d->format('N');
			$shut = (bool)array_filter($closed, fn ($c) => $date >= $c[0] && $date <= $c[1]);
			$open = $shut ? [] : Shifts::merged($hours[$n] ?? []);
			$per = [];
			foreach ($seats as $who => $s) {
				$per[] = $shut ? [] : Shifts::day($hours, $s['hours'], $n);
			}
			$covered = $per[0] ?? [];
			foreach (array_slice($per, 1) as $p) {
				$covered = $page['team'] === 'all' ? Shifts::both($covered, $p) : Shifts::merged(array_map(fn ($r) => [sprintf('%d:%02d', intdiv($r[0], 60), $r[0] % 60), sprintf('%d:%02d', intdiv($r[1], 60), $r[1] % 60)], [...$covered, ...$p]));
			}
			$days[] = ['date' => $date, 'weekday' => $n, 'closed' => $shut, 'open' => $open, 'shifts' => $per, 'gaps' => Shifts::less($open, $covered)];
		}
		$dates = array_flip(array_column($days, 'date'));
		$dots = [];
		foreach ($this->db->all('rtv_bookings', ['page_id' => $page['id'], 'state' => ['hold', 'asked', 'booked', 'done'], 'starts_at' => ['>', $first->getTimestamp() - 1]], 'starts_at', false, 400) as $b) {
			$t = (new DateTimeImmutable('@' . $b['starts_at']))->setTimezone($zone);
			$date = $t->format('Y-m-d');
			if (!isset($dates[$date])) {
				continue;
			}
			$with = self::who($b);
			$known = $page['uid'] === $uid || in_array($uid, $with, true);
			$dots[] = ['id' => $b['id'], 'day' => $dates[$date], 'at' => (int)$t->format('G') * 60 + (int)$t->format('i'), 'mins' => intdiv($b['ends_at'] - $b['starts_at'], 60),
				'start' => $b['starts_at'], 'end' => $b['ends_at'], 'who' => $with, 'names' => array_map(fn ($u) => $this->name($u), $with),
				'client' => $known ? $b['client_name'] : '', 'waiting' => in_array($b['state'], ['hold', 'asked'], true)];
		}
		return ['id' => $page['id'], 'title' => $page['title'], 'mode' => $page['team'], 'zone' => $page['zone'], 'mine' => $page['uid'] === $uid, 'days' => $days, 'dots' => $dots,
			'seats' => array_map(fn ($u) => ['uid' => $u, 'name' => $this->name($u), 'me' => $u === $uid, 'owner' => $u === $page['uid'], 'weight' => $weight[$u], 'load' => $load[$u], 'next' => $u === $next], $uids),
			'asked' => $page['team'] === '' ? 0 : $this->db->count('rtv_page_hosts', ['page_id' => $page['id'], 'state' => 'asked'])];
	}

	/** For the owner only: what became of the appointments that were asked for in the last days. */
	public function numbers(string $uid, int $pageId, int $days, int $now): array {
		$page = $this->db->one('rtv_pages', ['id' => $pageId, 'uid' => $uid]) ?? throw new Refused('not_found', 404);
		$days = max(7, min(365, $days));
		$rows = $this->db->all('rtv_bookings', ['page_id' => $page['id'], 'created_at' => ['>', $now - $days * 86400]], 'created_at', true, 5000);
		$n = Shifts::numbers($rows, $page['zone']);
		$people = [];
		foreach ($n['people'] as $who => $count) {
			$people[] = ['uid' => (string)$who, 'name' => $this->name((string)$who), 'count' => $count];
		}
		usort($people, fn ($a, $b) => $b['count'] <=> $a['count']);
		return ['people' => $people, 'span' => $days] + $n;
	}
}

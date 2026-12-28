<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Service;

use OCA\RoundTable\Exception\Refused;
use OCP\IConfig;
use OCP\IURLGenerator;
use OCP\IUserManager;
use OCP\Security\ISecureRandom;

/** The kinds of appointment somebody offers. Every value is checked here, whatever the page sent. */
class PageService {
	private const MOST = 30;
	private const WORKDAYS = [1 => [['09:00', '17:00']], 2 => [['09:00', '17:00']], 3 => [['09:00', '17:00']], 4 => [['09:00', '17:00']], 5 => [['09:00', '17:00']], 6 => [], 7 => []];

	public function __construct(
		private Db $db,
		private BookingService $bookings,
		private CalendarService $calendar,
		private IUserManager $users,
		private IConfig $config,
		private IURLGenerator $urls,
		private ISecureRandom $random,
	) {
	}

	public function overview(string $uid): array {
		return ['pages' => array_map(fn ($p) => $this->view($p), $this->db->all('rtv_pages', ['uid' => $uid])), 'allowed' => $this->bookings->allowed($uid),
			'warn' => ['mail' => !$this->users->get($uid)?->getEMailAddress(), 'calendar' => !$this->calendar->writable($uid)]];
	}

	public function view(array $p): array {
		return ['id' => $p['id'], 'slug' => $p['slug'], 'link' => $this->urls->linkToRouteAbsolute('roundtable.page.book', ['slug' => $p['slug']]),
			'title' => $p['title'], 'about' => $p['about'], 'place' => $p['place'], 'placeText' => $p['place_text'], 'mins' => $p['mins'], 'step' => $p['step'],
			'padBefore' => $p['pad_before'], 'padAfter' => $p['pad_after'], 'notice' => $p['notice'], 'horizon' => $p['horizon'], 'dayMax' => $p['day_max'],
			'zone' => $p['zone'], 'hours' => (object)(json_decode($p['hours'], true) ?: []), 'closed' => json_decode($p['closed'] ?: '[]', true) ?: [],
			'cals' => json_decode($p['cals'] ?: 'null', true), 'accent' => $p['accent'], 'approve' => $p['approve'] === 1, 'checkMail' => $p['check_mail'] === 1,
			'brand' => $p['brand'] === 1, 'on' => $p['state'] === 'on', 'keepDays' => $p['keep_days']];
	}

	public function mine(string $uid, int $id): array {
		return $this->db->one('rtv_pages', ['id' => $id, 'uid' => $uid]) ?? throw new Refused('not_found', 404);
	}

	public function create(string $uid, array $in): array {
		if (!$this->bookings->allowed($uid)) {
			throw new Refused('not_allowed');
		}
		if ($this->db->count('rtv_pages', ['uid' => $uid]) >= self::MOST) {
			throw new Refused('many', 429);
		}
		$zone = $this->config->getUserValue($uid, 'core', 'timezone', '') ?: $this->config->getSystemValueString('default_timezone', 'UTC');
		$row = ['uid' => $uid, 'slug' => $this->random->generate(12, RoomService::ALPHABET), 'title' => '', 'about' => '', 'place' => 'video', 'place_text' => '',
			'mins' => 30, 'step' => 30, 'pad_before' => 0, 'pad_after' => 0, 'notice' => 240, 'horizon' => 60, 'day_max' => 0, 'zone' => $zone,
			'hours' => json_encode(self::WORKDAYS), 'closed' => '[]', 'cals' => '', 'accent' => '#2f5bd7', 'approve' => 0, 'check_mail' => 0, 'brand' => 1,
			'state' => 'off', 'keep_days' => 90, 'created_at' => time()];
		$row = $this->filled($row, $in + ['on' => true]);
		if ($row['title'] === '') {
			throw new Refused('name_missing', 400);
		}
		$this->ready($uid, $row);
		$row['id'] = $this->db->insert('rtv_pages', $row);
		return $this->view($this->db->one('rtv_pages', ['id' => $row['id']]));
	}

	public function update(string $uid, int $id, array $in): array {
		$old = $this->mine($uid, $id);
		$row = $this->filled($old, $in);
		if ($row['title'] === '') {
			throw new Refused('name_missing', 400);
		}
		if ($row['state'] === 'on' && $old['state'] !== 'on') {
			$this->ready($uid, $row);
		}
		unset($row['id']);
		$this->db->update('rtv_pages', $row, ['id' => $id]);
		return $this->view($this->db->one('rtv_pages', ['id' => $id]));
	}

	public function remove(string $uid, int $id): void {
		$this->bookings->removePage($this->mine($uid, $id));
	}

	/** A page that is open needs somebody who can be written to and a calendar to write into. */
	private function ready(string $uid, array $row): void {
		if ($row['state'] !== 'on') {
			return;
		}
		if (!$this->users->get($uid)?->getEMailAddress()) {
			throw new Refused('no_mail_address', 409);
		}
		if (!$this->calendar->writable($uid)) {
			throw new Refused('no_calendar', 409);
		}
	}

	private function filled(array $row, array $in): array {
		$bad = fn () => new Refused('bad_input', 400);
		$has = fn (string $k): bool => array_key_exists($k, $in);
		if ($has('title')) {
			$row['title'] = RoomService::clean((string)$in['title'], 200);
		}
		if ($has('about')) {
			$row['about'] = RoomService::clean((string)$in['about'], 2000);
		}
		if ($has('place')) {
			$row['place'] = in_array($in['place'], ['video', 'phone', 'onsite'], true) ? $in['place'] : throw $bad();
		}
		if ($has('placeText')) {
			$row['place_text'] = RoomService::clean((string)$in['placeText'], 500);
		}
		foreach (['mins' => ['mins', 10, 480, 5], 'step' => ['step', 5, 240, 5], 'padBefore' => ['pad_before', 0, 120, 5], 'padAfter' => ['pad_after', 0, 120, 5],
			'notice' => ['notice', 0, 43200, 1], 'horizon' => ['horizon', 1, 365, 1], 'dayMax' => ['day_max', 0, 100, 1], 'keepDays' => ['keep_days', 1, 3650, 1]] as $k => [$col, $min, $max, $grid]) {
			if ($has($k)) {
				$row[$col] = max($min, min($max, intdiv((int)$in[$k], $grid) * $grid));
			}
		}
		if ($has('zone')) {
			try {
				$row['zone'] = (new \DateTimeZone((string)$in['zone']))->getName();
			} catch (\Throwable) {
				throw $bad();
			}
		}
		if ($has('hours')) {
			$out = [];
			for ($d = 1; $d <= 7; $d++) {
				$out[$d] = [];
				foreach (array_slice((array)($in['hours'][$d] ?? []), 0, 6) as $r) {
					$time = '/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/';
					if (!is_array($r) || !preg_match($time, (string)($r[0] ?? '')) || !preg_match($time, (string)($r[1] ?? '')) || $r[0] >= $r[1]) {
						throw $bad();
					}
					$out[$d][] = [$r[0], $r[1]];
				}
			}
			$row['hours'] = json_encode($out);
		}
		if ($has('closed')) {
			$out = [];
			foreach (array_slice((array)$in['closed'], 0, 200) as $r) {
				$a = (string)($r[0] ?? '');
				$b = (string)($r[1] ?? $a);
				if (!preg_match('/^\d{4}-\d\d-\d\d$/', $a) || !preg_match('/^\d{4}-\d\d-\d\d$/', $b) || $a > $b) {
					throw $bad();
				}
				$out[] = [$a, $b];
			}
			$row['closed'] = json_encode($out);
		}
		if ($has('cals')) {
			$row['cals'] = is_array($in['cals']) && $in['cals'] ? json_encode(array_values(array_slice(array_filter($in['cals'], 'is_string'), 0, 50))) : '';
		}
		if ($has('accent')) {
			$row['accent'] = preg_match('/^#[0-9a-f]{6}$/i', (string)$in['accent']) ? strtolower($in['accent']) : throw $bad();
		}
		foreach (['approve' => 'approve', 'checkMail' => 'check_mail', 'brand' => 'brand'] as $k => $col) {
			if ($has($k)) {
				$row[$col] = empty($in[$k]) ? 0 : 1;
			}
		}
		if ($has('on')) {
			$row['state'] = empty($in['on']) ? 'off' : 'on';
		}
		return $row;
	}
}

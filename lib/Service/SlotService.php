<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Service;

use DateTimeImmutable;
use DateTimeZone;
use OCA\RoundTable\Exception\Refused;

/**
 * Which times can be booked: what the rules of a kind of appointment give, less what is taken already
 * and what stands in the calendar. The rules are local times of the host and are only here turned into moments.
 */
class SlotService {
	public const CELL = 300;

	public function __construct(
		private Db $db,
		private CalendarService $calendar,
		private TeamService $team,
	) {
	}

	/** @return list<int> every start the rules allow between $from and $to, not before the notice */
	public static function starts(array $page, int $now, int $from, int $to, bool $rules = true): array {
		$zone = new DateTimeZone($page['zone']);
		$hours = json_decode($page['hours'], true) ?: [];
		$closed = json_decode($page['closed'] ?: '[]', true) ?: [];
		$min = max($from, $now + ($rules ? $page['notice'] * 60 : 0));
		$last = (new DateTimeImmutable('@' . $now))->setTimezone($zone)->modify('+' . $page['horizon'] . ' days')->format('Y-m-d');
		$day = (new DateTimeImmutable('@' . max($from, $now)))->setTimezone($zone)->setTime(0, 0);
		$out = [];
		for (; $day->getTimestamp() < $to; $day = $day->modify('+1 day')->setTime(0, 0)) {
			$date = $day->format('Y-m-d');
			if ($date > $last) {
				break;
			}
			foreach ($closed as [$a, $b]) {
				if ($date >= $a && $date <= $b) {
					continue 2;
				}
			}
			foreach ($hours[(int)$day->format('N')] ?? [] as [$a, $b]) {
				for ($m = self::minute($a); $m + $page['mins'] <= self::minute($b); $m += max(5, $page['step'])) {
					$h = intdiv($m, 60);
					$i = $m % 60;
					$t = $day->setTime($h, $i);
					if ($t->format('H:i') !== sprintf('%02d:%02d', $h, $i)) {
						continue; // this time does not exist on the day the clocks go forward
					}
					$ts = $t->getTimestamp();
					if ($ts >= $min && $ts < $to) {
						$out[$ts] = $ts;
					}
				}
			}
		}
		ksort($out);
		return array_values($out);
	}

	public static function minute(string $hm): int {
		[$h, $m] = explode(':', $hm) + [1 => 0];
		return (int)$h * 60 + (int)$m;
	}

	/** The five-minute cells a booking holds, its breaks included. @return list<int> */
	public static function cells(array $page, int $start): array {
		$from = $start - $page['pad_before'] * 60;
		$to = $start + ($page['mins'] + $page['pad_after']) * 60;
		return range(intdiv($from, self::CELL), intdiv($to - 1, self::CELL));
	}

	/** @param list<array{0:int,1:int}> $busy */
	public static function clear(array $page, int $start, array $busy): bool {
		$from = $start - $page['pad_before'] * 60;
		$to = $start + ($page['mins'] + $page['pad_after']) * 60;
		foreach ($busy as [$a, $b]) {
			if ($a < $to && $b > $from) {
				return false;
			}
		}
		return true;
	}

	/**
	 * What stands in the calendar of one who takes it, never more than start and end. The chosen calendars are the owner's choice;
	 * of colleagues all their own count.
	 * @return list<array{0:int,1:int}>
	 */
	public function busy(array $page, int $from, int $to, string $except = '', ?string $uid = null): array {
		$uid ??= $page['uid'];
		$cals = $uid === $page['uid'] ? json_decode($page['cals'] ?: 'null', true) : null;
		return $this->calendar->busy($uid, $from - $page['pad_before'] * 60, $to + ($page['mins'] + $page['pad_after']) * 60,
			is_array($cals) ? $cals : null, $except);
	}

	/** Whether nothing stands in the calendars of all these people at that start. @param list<string> $uids */
	public function clearFor(array $page, array $uids, int $start, string $except = ''): bool {
		foreach ($uids as $uid) {
			if (!self::clear($page, $start, $this->busy($page, $start, $start + 1, $except, $uid))) {
				return false;
			}
		}
		return true;
	}

	/**
	 * The starts that can be booked now, each with those who could take it.
	 * With turns one free person is enough; all together means every one of them.
	 * @param ?array $moving the booking that wants another time: it stays with its people, and its own cells and event do not stand in its way
	 * @return array<int,list<string>>
	 */
	public function options(array $page, int $now, int $from, int $to, ?array $moving = null, bool $rules = true): array {
		$starts = self::starts($page, $now, $from, $to, $rules);
		if (!$starts) {
			return [];
		}
		$seats = $this->team->seats($page);
		$every = $moving !== null || $page['team'] !== 'turn';
		if ($moving !== null) {
			$seats = array_combine($with = TeamService::who($moving), array_map(fn ($u) => $seats[$u] ?? ['hours' => null], $with));
		}
		$full = $this->fullDays($page, $moving);
		$zone = new DateTimeZone($page['zone']);
		$starts = array_values(array_filter($starts, fn ($s) => !isset($full[(new DateTimeImmutable('@' . $s))->setTimezone($zone)->format('Y-m-d')])));
		if (!$starts) {
			return [];
		}
		$except = $moving === null ? '' : $this->eventUid($moving);
		$lo = intdiv($starts[0] - $page['pad_before'] * 60, self::CELL);
		$out = [];
		$broken = null;
		foreach ($seats as $uid => $seat) {
			$uid = (string)$uid;
			$mine = array_values(array_filter($starts, fn ($s) => Shifts::covers($seat['hours'], $page['zone'], $s, $page['mins'])));
			if (!$mine) {
				continue;
			}
			try {
				$busy = $this->busy($page, $mine[0], end($mine) + 1, $except, $uid);
			} catch (Refused $e) {
				if ($every) {
					throw $e;
				}
				$broken = $e; // their times are not offered; the others can still be asked
				continue;
			}
			$taken = [];
			foreach ($this->db->all('rtv_cells', ['uid' => $uid, 'cell' => ['>', $lo - 1]]) as $c) {
				if ($moving === null || $c['booking_id'] !== $moving['id']) {
					$taken[$c['cell']] = true;
				}
			}
			foreach ($mine as $s) {
				if (!self::clear($page, $s, $busy)) {
					continue;
				}
				foreach (self::cells($page, $s) as $c) {
					if (isset($taken[$c])) {
						continue 2;
					}
				}
				$out[$s][] = $uid;
			}
		}
		if (!$out && $broken !== null) {
			throw $broken;
		}
		if ($every) {
			$out = array_filter($out, fn ($who) => count($who) === count($seats));
		}
		ksort($out);
		return $out;
	}

	/** @return list<int> the times that can be booked now */
	public function free(array $page, int $now, int $from, int $to, ?array $moving = null, bool $rules = true): array {
		return array_keys($this->options($page, $now, $from, $to, $moving, $rules));
	}

	public function eventUid(array $booking): string {
		$room = $booking['room_id'] > 0 ? $this->db->one('rtv_rooms', ['id' => $booking['room_id']]) : null;
		return $room === null ? '' : 'roundtable-' . $room['token'];
	}

	/** @return array<string,true> local days of the host on which no more fits */
	private function fullDays(array $page, ?array $moving): array {
		if ($page['day_max'] < 1) {
			return [];
		}
		$zone = new DateTimeZone($page['zone']);
		$count = [];
		foreach ($this->db->all('rtv_bookings', ['page_id' => $page['id'], 'state' => ['hold', 'asked', 'booked', 'done']]) as $b) {
			if ($moving !== null && $b['id'] === $moving['id']) {
				continue;
			}
			$d = (new DateTimeImmutable('@' . $b['starts_at']))->setTimezone($zone)->format('Y-m-d');
			$count[$d] = ($count[$d] ?? 0) + 1;
		}
		return array_fill_keys(array_keys(array_filter($count, fn ($n) => $n >= $page['day_max'])), true);
	}
}

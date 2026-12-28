<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Service;

use DateTimeImmutable;
use DateTimeZone;

/**
 * Which times can be booked: what the rules of a kind of appointment give, less what is taken already
 * and what stands in the calendar. The rules are local times of the host and are only here turned into moments.
 */
class SlotService {
	public const CELL = 300;

	public function __construct(
		private Db $db,
		private CalendarService $calendar,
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

	/** @return list<array{0:int,1:int}> what stands in the chosen calendars, never more than start and end */
	public function busy(array $page, int $from, int $to, string $except = ''): array {
		$cals = json_decode($page['cals'] ?: 'null', true);
		return $this->calendar->busy($page['uid'], $from - $page['pad_before'] * 60, $to + ($page['mins'] + $page['pad_after']) * 60,
			is_array($cals) ? $cals : null, $except);
	}

	/**
	 * The times that can be booked now.
	 * @param ?array $moving the booking that wants another time: its own cells and event do not stand in its way
	 * @return list<int>
	 */
	public function free(array $page, int $now, int $from, int $to, ?array $moving = null, bool $rules = true): array {
		$starts = self::starts($page, $now, $from, $to, $rules);
		if (!$starts) {
			return [];
		}
		$taken = [];
		$lo = intdiv($starts[0] - $page['pad_before'] * 60, self::CELL);
		foreach ($this->db->all('rtv_cells', ['uid' => $page['uid'], 'cell' => ['>', $lo - 1]]) as $c) {
			if ($moving === null || $c['booking_id'] !== $moving['id']) {
				$taken[$c['cell']] = true;
			}
		}
		$busy = $this->busy($page, $starts[0], end($starts) + 1, $moving === null ? '' : $this->eventUid($moving));
		$full = $this->fullDays($page, $moving);
		$zone = new DateTimeZone($page['zone']);
		$out = [];
		foreach ($starts as $s) {
			if (isset($full[(new DateTimeImmutable('@' . $s))->setTimezone($zone)->format('Y-m-d')]) || !self::clear($page, $s, $busy)) {
				continue;
			}
			foreach (self::cells($page, $s) as $c) {
				if (isset($taken[$c])) {
					continue 2;
				}
			}
			$out[] = $s;
		}
		return $out;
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

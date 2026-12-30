<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Service;

use DateTimeImmutable;
use DateTimeZone;

/**
 * The plain arithmetic of a team: shifts, gaps, whose turn it is and the numbers. Nothing here reads or writes anything.
 * Hours are local times in the zone of the appointment type, as [weekday 1..7 => [["09:00","12:00"], …]].
 */
class Shifts {
	/** @return list<array{0:int,1:int}> the ranges in minutes, sorted and without overlaps */
	public static function merged(array $ranges): array {
		$list = array_map(fn ($r) => [SlotService::minute($r[0]), SlotService::minute($r[1])], $ranges);
		sort($list);
		$out = [];
		foreach ($list as [$a, $b]) {
			if ($b <= $a) {
				continue;
			}
			$n = count($out) - 1;
			if ($n >= 0 && $a <= $out[$n][1]) {
				$out[$n][1] = max($out[$n][1], $b);
			} else {
				$out[] = [$a, $b];
			}
		}
		return $out;
	}

	/** @param list<array{0:int,1:int}> $x @param list<array{0:int,1:int}> $y @return list<array{0:int,1:int}> what lies in both */
	public static function both(array $x, array $y): array {
		$out = [];
		foreach ($x as [$a, $b]) {
			foreach ($y as [$c, $d]) {
				if (max($a, $c) < min($b, $d)) {
					$out[] = [max($a, $c), min($b, $d)];
				}
			}
		}
		sort($out);
		return $out;
	}

	/** @param list<array{0:int,1:int}> $x @param list<array{0:int,1:int}> $y both merged @return list<array{0:int,1:int}> what of $x is not in $y */
	public static function less(array $x, array $y): array {
		$out = [];
		foreach ($x as [$a, $b]) {
			foreach ($y as [$c, $d]) {
				if ($d <= $a || $c >= $b) {
					continue;
				}
				if ($c > $a) {
					$out[] = [$a, $c];
				}
				$a = $d;
			}
			if ($a < $b) {
				$out[] = [$a, $b];
			}
		}
		return $out;
	}

	/** What somebody takes on one weekday: their shift inside the hours of the type; no shift of their own means all of them. */
	public static function day(array $hours, ?array $shift, int $weekday): array {
		$open = self::merged($hours[$weekday] ?? []);
		return $shift === null ? $open : self::both($open, self::merged($shift[$weekday] ?? []));
	}

	/** Whether an appointment starting then lies wholly inside the shift. */
	public static function covers(?array $shift, string $zone, int $start, int $mins): bool {
		if ($shift === null) {
			return true;
		}
		$t = (new DateTimeImmutable('@' . $start))->setTimezone(new DateTimeZone($zone));
		$from = (int)$t->format('G') * 60 + (int)$t->format('i');
		foreach (self::merged($shift[(int)$t->format('N')] ?? []) as [$a, $b]) {
			if ($from >= $a && $from + $mins <= $b) {
				return true;
			}
		}
		return false;
	}

	/**
	 * Whose turn it is, the first one first: fewest appointments for their share, then the one who has waited longest.
	 * @param list<string> $uids
	 * @param array<string,int> $load appointments in the next 30 days
	 * @param array<string,int> $weight share: 2 takes twice as many as 1
	 * @param array<string,int> $last when they were last given one
	 * @return list<string>
	 */
	public static function order(array $uids, array $load, array $weight, array $last): array {
		usort($uids, fn ($a, $b) => [($load[$a] ?? 0) / max(1, $weight[$a] ?? 1), $last[$a] ?? 0, $a] <=> [($load[$b] ?? 0) / max(1, $weight[$b] ?? 1), $last[$b] ?? 0, $b]);
		return $uids;
	}

	/**
	 * What happened with the appointments of one type. Requests that never counted (declined, not confirmed) stand apart.
	 * @param list<array{starts_at:int,state:string,seq:int,uid:string}> $rows
	 */
	public static function numbers(array $rows, string $zone): array {
		$z = new DateTimeZone($zone);
		$out = ['booked' => 0, 'cancelled' => 0, 'moved' => 0, 'unanswered' => 0, 'days' => array_fill(0, 7, 0), 'hours' => array_fill(0, 24, 0), 'people' => []];
		foreach ($rows as $r) {
			if (in_array($r['state'], ['denied', 'lapsed'], true)) {
				$out['unanswered']++;
				continue;
			}
			if (!in_array($r['state'], ['asked', 'booked', 'done', 'off'], true)) {
				continue;
			}
			$out['booked']++;
			$out['cancelled'] += (int)($r['state'] === 'off');
			$out['moved'] += (int)($r['seq'] > 0);
			$t = (new DateTimeImmutable('@' . $r['starts_at']))->setTimezone($z);
			$out['days'][(int)$t->format('N') - 1]++;
			$out['hours'][(int)$t->format('G')]++;
			if ($r['state'] !== 'off') {
				$out['people'][$r['uid']] = ($out['people'][$r['uid']] ?? 0) + 1;
			}
		}
		return $out;
	}
}

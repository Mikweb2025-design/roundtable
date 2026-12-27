<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Controller;

use OCA\RoundTable\AppInfo\Application;
use OCA\RoundTable\Exception\Refused;
use OCA\RoundTable\Service\Access;
use OCA\RoundTable\Service\Actor;
use OCA\RoundTable\Service\CastService;
use OCA\RoundTable\Service\Db;
use OCA\RoundTable\Service\MediaService;
use OCA\RoundTable\Service\MeetingService;
use OCA\RoundTable\Service\RoomService;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;
use Psr\Log\LoggerInterface;

/** The livestream: switching it on, the stage and the questions. */
class CastController extends Base {
	public function __construct(
		IRequest $request,
		private Access $access,
		private CastService $cast,
		private RoomService $rooms,
		private MeetingService $meetings,
		private MediaService $media,
		private Db $db,
		private LoggerInterface $logger,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	#[NoAdminRequired]
	public function turn(string $token, bool $on = true): JSONResponse {
		return $this->answer(function () use ($token, $on): void {
			[$room] = $this->access->moderator($token);
			if ($on && !empty($this->meetings->call($room)['grps'])) {
				throw new Refused('groups_running', 409);
			}
			$all = $this->rooms->sessions($room);
			$stage = array_column($this->cast->stage($room, $all), 'sid');
			$new = $on && !$this->cast->on($room);
			$this->cast->turn($room, $on, $all);
			if ($new) {
				$this->clear($room['id']);
			}
			// Those who only watched sit at the table now, and are part of the meeting.
			foreach ($on ? [] : $all as $s) {
				if ($s['in_call'] === 1 && !in_array($s['sid'], $stage, true)) {
					$this->meetings->enterCall($room, $this->actor($room, $s));
				}
			}
		});
	}

	/** Whoever has no place on the stage of a new livestream is not in a call any more, and the media server hears of it at once. */
	private function clear(int $id): void {
		$room = $this->db->one('rtv_rooms', ['id' => $id]);
		$all = array_filter($this->rooms->sessions($room), fn ($s) => $s['in_call'] === 1);
		$stage = array_column($this->cast->stage($room, $all), 'sid');
		$off = array_filter($all, fn ($s) => !in_array($s['sid'], $stage, true));
		$busy = array_column(array_filter($all, fn ($s) => in_array($s['sid'], $stage, true)), 'actor');
		foreach (array_unique(array_column($off, 'actor')) as $who) {
			if (!in_array($who, $busy, true)) {
				$this->meetings->freeStatus($who);
			}
		}
		try {
			$place = $this->media->place($room['token'], 0);
			foreach ($off as $s) {
				$this->media->permit($place, $s['sid'], false);
			}
			if ($off && !$this->cast->live($room)) {
				$this->media->parted($place, ...array_values(array_column($off, 'sid')));
			}
		} catch (\Exception $e) {
			$this->logger->warning('Round Table: the media server did not change the rights of the audience', ['app' => 'roundtable', 'exception' => $e]);
		}
	}

	#[NoAdminRequired]
	public function live(string $token): JSONResponse {
		return $this->answer(function () use ($token): void {
			$this->meetings->goLive(...$this->access->moderator($token));
		});
	}

	#[PublicPage]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[UserRateLimit(limit: 60, period: 60)]
	public function stage(string $token, string $sid = '', bool $on = true): JSONResponse {
		return $this->answer(function () use ($token, $sid, $on): void {
			[$room, $me] = $this->access->enter($token, false, true);
			[$s, $may, $was, $sids] = $this->cast->move($room, $me, $sid, $on);
			if ($s['in_call'] === 1 && $may) {
				$this->meetings->enterCall($room, $this->actor($room, $s));
			} elseif ($s['in_call'] === 1 && $was) {
				$this->meetings->freeStatus($s['actor']);
			}
			try {
				$place = $this->media->place($room['token'], $s['grp']);
				foreach ($sids as $one) {
					$this->media->permit($place, $one, $may);
				}
				if (!$may && !$this->cast->live($room)) {
					$this->media->parted($place, ...$sids); // behind the curtain there is no audience
				}
			} catch (\Exception $e) {
				// The browser asks for its rights again when it changes places; this only takes them away sooner.
				$this->logger->warning('Round Table: the media server did not change the rights of a participant', ['app' => 'roundtable', 'exception' => $e]);
			}
		});
	}

	private function actor(array $room, array $s): Actor {
		$role = $this->access->memberRole($room, $s['actor']);
		return new Actor($s['actor'], $s['actor_name'], $role !== null ? $s['actor'] : null, $role ?? 'guest', $s);
	}

	#[PublicPage]
	#[UserRateLimit(limit: 20, period: 60)]
	#[AnonRateLimit(limit: 60, period: 60)]
	public function ask(string $token, string $body = '', bool $anon = false): JSONResponse {
		return $this->answer(function () use ($token, $body, $anon): array {
			[$room, $me] = $this->access->enter($token, false, true);
			return ['id' => $this->cast->ask($room, $me, $this->meetings->call($room)['id'] ?? 0, $body, $anon)];
		});
	}

	#[PublicPage]
	#[AnonRateLimit(limit: 240, period: 60)]
	#[UserRateLimit(limit: 240, period: 60)]
	public function vote(string $token, int $id): JSONResponse {
		return $this->answer(function () use ($token, $id): void {
			[$room, $me] = $this->access->enter($token, false, true);
			$this->cast->vote($me, $this->access->owned('rtv_asks', $id, $room));
		});
	}

	#[NoAdminRequired]
	public function judge(string $token, int $id, string $state = ''): JSONResponse {
		return $this->answer(function () use ($token, $id, $state): void {
			[$room] = $this->access->moderator($token);
			$this->cast->judge($this->access->owned('rtv_asks', $id, $room), $state);
		});
	}
}

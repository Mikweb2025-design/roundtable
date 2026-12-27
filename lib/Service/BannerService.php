<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Service;

use OCA\RoundTable\Exception\Refused;
use OCA\UserStatus\Service\PredefinedStatusService;
use OCA\UserStatus\Service\StatusService;
use OCP\App\IAppManager;
use OCP\Server;
use OCP\UserStatus\IManager;
use OCP\UserStatus\IUserStatus;

/**
 * The banner somebody flies over their chair. It is Nextcloud's own status, so it is seen everywhere;
 * the table adds a colour, an end for "do not disturb", and keeps the ones somebody uses again and again.
 */
class BannerService {
	private const STATES = [IUserStatus::ONLINE, IUserStatus::AWAY, IUserStatus::BUSY, IUserStatus::DND, IUserStatus::INVISIBLE];
	private const KEPT = 12;
	private const HUES = 6;

	public function __construct(
		private Db $db,
		private IManager $status,
		private IAppManager $apps,
	) {
	}

	private function there(): bool {
		return $this->apps->isEnabledForAnyone('user_status') && class_exists(StatusService::class);
	}

	/** @param string[] $uids @return array<string,array{s:string,icon:string,text:string,till:int,hue:int}> */
	public function of(array $uids): array {
		$uids = array_values(array_unique(array_map('strval', array_slice($uids, 0, 300))));
		if (!$uids) {
			return [];
		}
		$own = array_column($this->db->all('rtv_banners', ['uid' => $uids]), null, 'uid');
		foreach ($own as $b) {
			$this->lower($b);
		}
		$ours = $this->raw(array_keys(array_filter($own, fn ($b) => $b['till'] > time())));
		$out = [];
		foreach ($this->status->getUserStatuses($uids) as $id => $s) {
			$b = $own[$id] ?? null;
			$till = $s->getClearAt()?->getTimestamp() ?? 0;
			if (isset($ours[$id]) && $this->same($b, $ours[$id])) {
				$till = $b['till'];
			}
			$flies = (string)$s->getIcon() . (string)$s->getMessage() !== '' || !in_array($s->getStatus(), [IUserStatus::ONLINE, IUserStatus::OFFLINE], true);
			$out[(string)$id] = ['s' => $s->getStatus(), 'icon' => (string)$s->getIcon(), 'text' => (string)$s->getMessage(), 'till' => $till, 'hue' => $flies ? $b['hue'] ?? 0 : 0];
		}
		return $out;
	}

	/** As Nextcloud keeps them. The one from before a call has an underscore in front. @return array<string,\OCA\UserStatus\Db\UserStatus> */
	private function raw(array $ids): array {
		$out = [];
		if ($ids && $this->there()) {
			foreach (Server::get(StatusService::class)->findByUserIds(array_map('strval', $ids)) as $s) {
				$out[$s->getUserId()] = $s;
			}
		}
		return $out;
	}

	/** Whether it is still the one chosen here, and not another that says the same. */
	private function same(array $b, \OCA\UserStatus\Db\UserStatus $s): bool {
		return $b['state'] === $s->getStatus() && $b['since'] === $s->getStatusTimestamp();
	}

	/** Coming back from a call Nextcloud may give the old status a new date: it is still the same one. */
	public function back(string $uid, callable $revert): void {
		$b = $this->db->one('rtv_banners', ['uid' => $uid]);
		$old = $b !== null && $b['till'] > 0 ? $this->raw(['_' . $uid])['_' . $uid] ?? null : null;
		$ours = $old !== null && $this->same($b, $old);
		$revert();
		$now = $ours ? $this->raw([$uid])[$uid] ?? null : null;
		if ($now !== null && $now->getStatus() === $b['state'] && $now->getStatusTimestamp() !== $b['since']) {
			$this->db->update('rtv_banners', ['since' => $now->getStatusTimestamp()], ['id' => $b['id']]);
		}
	}

	/** To themselves nobody is invisible, and whoever asks is there. */
	public function me(string $uid, ?array $seen): ?array {
		if (!$this->there()) {
			return null;
		}
		if ($seen !== null && $seen['s'] !== IUserStatus::OFFLINE) {
			return $seen;
		}
		$b = $this->db->one('rtv_banners', ['uid' => $uid]);
		$out = $seen ?? ['icon' => '', 'text' => '', 'till' => 0, 'hue' => $b['hue'] ?? 0];
		try {
			$hid = Server::get(StatusService::class)->findByUserId($uid)->getStatus() === IUserStatus::INVISIBLE;
		} catch (\OCP\AppFramework\Db\DoesNotExistException) {
			$hid = false;
		}
		return ($hid ? ['s' => IUserStatus::INVISIBLE] + ($b !== null && $b['till'] > time() ? ['till' => $b['till']] : []) : ['s' => IUserStatus::ONLINE]) + $out;
	}

	/** Whoever does not want to be disturbed is not called. */
	public function quiet(string $uid): bool {
		if (($this->of([$uid])[$uid]['s'] ?? '') === IUserStatus::DND) {
			return true;
		}
		// In a call "In a call" stands in front of it, and one still does not want to be disturbed by the others.
		$old = $this->raw(['_' . $uid])['_' . $uid] ?? null;
		if ($old?->getStatus() !== IUserStatus::DND) {
			return false;
		}
		$b = $this->db->one('rtv_banners', ['uid' => $uid]);
		return $b === null || $b['till'] === 0 || $b['till'] > time() || !$this->same($b, $old);
	}

	public function mine(string $uid): array {
		$b = $this->db->one('rtv_banners', ['uid' => $uid]);
		if ($b !== null) {
			$this->lower($b);
		}
		$out = ['can' => $this->there(), 's' => IUserStatus::ONLINE, 'icon' => '', 'text' => '', 'till' => 0, 'hue' => $b['hue'] ?? 0, 'kept' => json_decode($b['kept'] ?? '', true) ?: [], 'offers' => []];
		if (!$out['can']) {
			return $out;
		}
		$known = Server::get(PredefinedStatusService::class);
		foreach ($known->getDefaultStatuses() as $o) {
			if ($o['visible'] ?? true) {
				$out['offers'][] = ['icon' => $o['icon'], 'text' => $o['message'], 'for' => $this->span($o['clearAt'])];
			}
		}
		$all = $this->raw([$uid, '_' . $uid]);
		$s = $all[$uid] ?? null;
		if ($s?->getMessageId() === IUserStatus::MESSAGE_CALL) {
			$s = $all['_' . $uid] ?? null; // "In a call" is nobody's own; what one chose comes back afterwards
		}
		if ($s === null) {
			return $out;
		}
		$till = $b !== null && $b['till'] > time() && $this->same($b, $s) ? $b['till'] : (int)$s->getClearAt();
		$state = $s->getStatus(); // only this one says that somebody is there unseen
		return ['s' => in_array($state, self::STATES, true) ? $state : IUserStatus::ONLINE, 'icon' => (string)$s->getCustomIcon(), 'text' => (string)$s->getCustomMessage(), 'till' => $till] + $out;
	}

	/** How long one of Nextcloud's own usually lasts, in the words the panel uses. */
	private function span(?array $at): string {
		return match (true) {
			$at === null => '',
			$at['type'] === 'end-of' => $at['time'] === 'week' ? 'week' : 'day',
			default => (string)(int)$at['time'],
		};
	}

	public function fly(string $uid, string $state, string $icon, string $text, int $till, int $hue): void {
		if (!$this->there()) {
			throw new Refused('no_status', 409);
		}
		if (!in_array($state, self::STATES, true) || ($till !== 0 && ($till <= time() || $till > time() + 366 * 86400))) {
			throw new Refused('bad_time', 400);
		}
		$text = trim((string)preg_replace('/\s+/u', ' ', RoomService::clean($text, 200)));
		if (mb_strlen($text) > StatusService::MAXIMUM_MESSAGE_LENGTH) {
			throw new Refused('long_message', 413);
		}
		$service = Server::get(StatusService::class);
		$set = ['hue' => max(0, min(self::HUES, $hue)), 'state' => $state === IUserStatus::ONLINE ? '' : $state, 'till' => $state === IUserStatus::ONLINE ? 0 : $till];
		$this->save($uid, ['till' => 0, 'state' => '']); // the end of the old one must not take the new one along
		$set['since'] = $service->setStatus($uid, $state, null, true)->getStatusTimestamp();
		if ($icon === '' && $text === '') {
			$service->clearMessage($uid);
		} else {
			try {
				$service->setCustomMessage($uid, $icon === '' ? null : $icon, $text, $till ?: null);
			} catch (\OCA\UserStatus\Exception\InvalidStatusIconException) {
				throw new Refused('bad_icon', 400);
			}
		}
		$service->removeBackupUserStatus($uid); // chosen during a call: it stays when the call is over
		$this->save($uid, $set);
	}

	/** One more to choose from another day, or one less. @return list<array{icon:string,text:string,for:string}> */
	public function keep(string $uid, array $add, array $drop): array {
		$one = fn (array $x): array => ['icon' => mb_substr(is_string($x['icon'] ?? null) ? $x['icon'] : '', 0, 8), 'text' => mb_substr(RoomService::clean(is_string($x['text'] ?? null) ? $x['text'] : '', 200), 0, 80),
			'for' => preg_match('/^(\d{1,7}|day|week)?$/', (string)($x['for'] ?? '')) ? (string)($x['for'] ?? '') : ''];
		$add = $add ? $one($add) : null;
		$drop = $drop ? $one($drop) : null;
		$was = json_decode($this->db->one('rtv_banners', ['uid' => $uid])['kept'] ?? '', true) ?: [];
		$same = fn (?array $a, array $b): bool => $a !== null && $a['icon'] === $b['icon'] && $a['text'] === $b['text'];
		$l = array_values(array_filter($was, fn ($x) => !$same($add, $x) && !$same($drop, $x)));
		if ($add !== null && $add['icon'] . $add['text'] !== '') {
			array_unshift($l, $add);
		}
		$l = array_slice($l, 0, self::KEPT);
		$this->save($uid, ['kept' => json_encode($l, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)]);
		return $l;
	}

	private function save(string $uid, array $set): void {
		if ($this->db->one('rtv_banners', ['uid' => $uid]) === null && $this->db->insertNew('rtv_banners', ['uid' => $uid] + $set)) {
			return;
		}
		$this->db->update('rtv_banners', $set, ['uid' => $uid]);
	}

	/** Its time is over. What somebody has changed elsewhere since then is left alone. */
	private function lower(array $b): void {
		if ($b['till'] === 0 || $b['till'] > time() || !$this->there()) {
			return;
		}
		$taken = false;
		try {
			$service = Server::get(StatusService::class);
			$now = $service->findByUserId($b['uid']);
			if ($now->getMessageId() === IUserStatus::MESSAGE_CALL) {
				return; // the one from before comes back when the call is over; then it is its turn
			}
			$old = $this->raw(['_' . $b['uid']])['_' . $b['uid']] ?? null;
			if ($old !== null && $this->same($b, $old)) {
				return; // the same while an event of the calendar or the working hours stand in front of it
			}
			$taken = $this->db->update('rtv_banners', ['till' => 0, 'state' => ''], ['id' => $b['id'], 'till' => $b['till']]) === 1;
			if ($taken && $this->same($b, $now)) {
				$service->setStatus($b['uid'], IUserStatus::OFFLINE, null, false); // whoever is there is online again with the next sign of life
			}
		} catch (\OCP\AppFramework\Db\DoesNotExistException) {
			$this->db->update('rtv_banners', ['till' => 0, 'state' => ''], ['id' => $b['id'], 'till' => $b['till']]); // there is no status any more
		} catch (\Throwable) {
			// a short failure: the next look tries it again, or “do not disturb” would stay for ever
			if ($taken) {
				$this->db->update('rtv_banners', ['till' => $b['till'], 'state' => $b['state']], ['id' => $b['id'], 'till' => 0]);
			}
		}
	}

	/** Also when nobody looks. */
	public function sweep(): void {
		foreach ($this->db->all('rtv_banners', ['till' => ['>', 0]]) as $b) {
			$this->lower($b);
		}
	}
}

<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Service;

use OCA\RoundTable\Exception\Refused;
use OCP\Files\File;
use OCP\Files\IRootFolder;
use OCP\Files\Node;
use OCP\IGroupManager;
use OCP\IUserManager;
use OCP\Share\IManager;
use OCP\Share\IShare;

/**
 * A table about one document. What was decided there stands next to the document.
 * Who can open the file does not see it for that reason alone: it is for those at the table, unless who runs the room shows it.
 */
class AboutService {
	/** So many tables of one document are looked at. */
	private const MOST = 50;
	private const PEOPLE = 40;

	public function __construct(
		private Db $db,
		private IRootFolder $root,
		private FileService $files,
		private RoomService $rooms,
		private Access $access,
		private IManager $shares,
		private IUserManager $users,
		private IGroupManager $groups,
	) {
	}

	/** The document as this person sees it. Reading is enough here; laying it on a table takes the right to share it. */
	private function file(string $uid, int $id): File {
		try {
			foreach ($this->root->getUserFolder($uid)->getById($id) as $n) {
				if ($n instanceof File && $n->isReadable()) {
					return $n;
				}
			}
		} catch (\OCP\Files\NotFoundException|\OCP\Files\NotPermittedException) {
		}
		throw new Refused('file_gone', 404);
	}

	/** @return array{talks:list<array>} */
	public function view(string $uid, int $fileId): array {
		$this->file($uid, $fileId);
		$links = array_column($this->db->all('rtv_about', ['file_id' => $fileId], 'id', true, self::MOST), null, 'room_id');
		$rooms = array_column($this->db->all('rtv_rooms', ['id' => array_keys($links)]), null, 'id');
		$roles = array_column($this->db->all('rtv_members', ['room_id' => array_keys($links), 'uid' => $uid]), 'role', 'room_id');
		$out = [];
		foreach ($links as $id => $link) {
			$room = $rooms[$id] ?? null;
			$role = $roles[$id] ?? null;
			if ($room === null || ($role === null && $link['shown'] !== 1)) {
				continue; // not even that there is one
			}
			$out[] = $this->talk($room, $link, $role);
		}
		return ['talks' => $out];
	}

	private function talk(array $room, array $link, ?string $role): array {
		$all = $this->db->all('rtv_moments', ['room_id' => $room['id'], 'kind' => ['decision', 'task'], 'replaced_by' => 0], 'id', false, 200);
		$all = array_values(array_filter($all, fn ($m) => (string)$m['fate'] !== 'dropped'));
		$seals = RiteService::seals($this->db, $all);
		$decisions = $tasks = [];
		$done = 0;
		foreach ($all as $m) {
			if ($m['kind'] === 'decision') {
				$decisions[] = ['id' => $m['id'], 'text' => $m['body'], 'by' => $m['actor_name'], 'at' => $m['created_at'], 'seal' => $seals[$m['id']] ?? []];
			} elseif ((string)$m['fate'] === '') {
				$tasks[] = ['id' => $m['id'], 'text' => $m['body'], 'who' => $m['assignee'] !== '' ? $this->rooms->name($m['assignee']) : '', 'due' => $m['due']];
			} else {
				$done++;
			}
		}
		return ['id' => $link['id'], 'name' => $room['name'], 'at' => $room['starts_at'] ?: $room['created_at'], 'off' => $room['state'] === 'cancelled',
			'decisions' => $decisions, 'tasks' => $tasks, 'done' => $done, 'member' => $role !== null, 'may' => self::runs($role), 'shown' => $link['shown'] === 1]
			// The way into the room is only for those who belong there.
			+ ($role !== null ? ['token' => $room['token'], 'live' => $this->db->running($room['id']) !== null] : []);
	}

	private static function runs(?string $role): bool {
		return $role === 'owner' || $role === 'moderator';
	}

	/** Who has the document already. The owner knows all of them; anybody else knows the owner and those they gave it to themselves. @return list<array{id:string,name:string,group:bool}> */
	public function people(string $uid, int $fileId): array {
		$file = $this->files->find($uid, $fileId);
		$owner = $file->getOwner()?->getUID();
		$out = [];
		$user = function (?string $id) use (&$out, $uid): void {
			$u = $id !== null && $id !== $uid ? $this->users->get($id) : null;
			if ($u !== null && $u->isEnabled()) {
				$out[$u->getUID()] ??= ['id' => $u->getUID(), 'name' => $u->getDisplayName(), 'group' => false];
			}
		};
		$user($owner);
		$me = $this->users->get($uid);
		$home = $this->root->getUserFolder($uid)->getPath();
		for ($n = $file; $n instanceof Node && str_starts_with($n->getPath(), $home . '/') && count($out) < self::PEOPLE; $n = $n->getParent()) {
			foreach ([IShare::TYPE_USER, IShare::TYPE_GROUP] as $type) {
				foreach ($this->shares->getSharesBy($uid, $type, $n, $owner === $uid, self::PEOPLE) as $s) {
					if ($type === IShare::TYPE_USER) {
						$user($s->getSharedWith());
						continue;
					}
					$g = $this->groups->get($s->getSharedWith());
					if ($g !== null && $me !== null && $g->inGroup($me)) { // only from there can people be invited
						$out['group:' . $g->getGID()] ??= ['id' => 'group:' . $g->getGID(), 'name' => $g->getDisplayName(), 'group' => true];
					}
				}
			}
		}
		return array_slice(array_values($out), 0, self::PEOPLE);
	}

	/** Opens a table with the document already on it. */
	public function open(string $uid, int $fileId, array $members, int $start, int $minutes): array {
		$file = $this->files->find($uid, $fileId); // everybody at the table reads it through this person
		$name = RoomService::clean(pathinfo($file->getName(), PATHINFO_FILENAME), 200) ?: $file->getName();
		if ($start > 0 && $start < time() - 300) {
			throw new Refused('bad_time', 400);
		}
		// People and groups with an account; who comes from outside is invited in the room, where one sees what that means.
		$members = array_values(array_filter($members, fn ($m) => is_string($m) && !str_starts_with($m, 'mail:')));
		$room = $this->rooms->create($uid, ['name' => $name, 'kind' => 'meeting', 'members' => $members, 'start' => $start, 'minutes' => $minutes, 'calendar' => $start > 0, 'autoShrink' => true]);
		$me = new Actor($uid, $this->rooms->name($uid), $uid, 'owner');
		$message = $this->rooms->post($room, $me, 'file', $file->getName(), $this->files->meta($uid, $file));
		$this->db->update('rtv_messages', ['pinned' => 1], ['id' => $message]);
		$this->db->insert('rtv_about', ['file_id' => $file->getId(), 'room_id' => $room['id'], 'message_id' => $message, 'shown' => 0, 'created_at' => time()]);
		$this->db->bump($room['id']);
		return ['token' => $room['token']];
	}

	/** Whoever runs the room decides whether everybody who can open the document may read what came out. */
	public function show(string $uid, int $fileId, string $token, bool $on): void {
		$this->file($uid, $fileId);
		$room = $this->access->room($token);
		$role = $this->access->memberRole($room, $uid);
		if ($role === null) {
			throw new Refused('not_found', 404);
		}
		if (!self::runs($role)) {
			throw new Refused('moderators_only');
		}
		if ($this->db->one('rtv_about', ['room_id' => $room['id'], 'file_id' => $fileId]) === null) {
			throw new Refused('not_found', 404);
		}
		$this->db->update('rtv_about', ['shown' => $on ? 1 : 0], ['room_id' => $room['id']]);
	}

	/** The message with the document this room is about. */
	public function paper(array $room): int {
		return $this->db->one('rtv_about', ['room_id' => $room['id']])['message_id'] ?? 0;
	}
}

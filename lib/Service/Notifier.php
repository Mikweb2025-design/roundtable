<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Service;

use OCA\RoundTable\AppInfo\Application;
use OCP\Notification\IManager;

/** Sends and withdraws Nextcloud notifications. The text is built in Notification\Notifier. */
class Notifier {
	public function __construct(
		private IManager $manager,
		private Db $db,
		private PushService $pusher,
		private \OCP\L10N\IFactory $l10n,
		private \OCP\IUserManager $users,
	) {
	}

	/** @param string[] $uids @param int $before the time of something they were told already: it comes back without a sound */
	public function send(array $uids, string $subject, array $room, array $params = [], string $object = 'room', string $objectId = '', int $before = 0): void {
		$uids = array_values(array_unique(array_map('strval', $uids)));
		$phones = $before > 0 || !$uids ? [] : array_column($this->db->all('rtv_push', ['uid' => $uids]), 'uid', 'uid');
		$defer = $this->manager->defer();
		foreach ($uids as $uid) {
			$n = $this->manager->createNotification();
			$n->setApp(Application::APP_ID)->setUser($uid)->setDateTime($before > 0 ? (new \DateTime())->setTimestamp($before) : new \DateTime())
				->setObject($object, $objectId !== '' ? $objectId : $room['token'])
				->setSubject($subject, ['token' => $room['token'], 'room' => $room['name']] + $params);
			if (method_exists($n, 'setPriorityNotification') && in_array($subject, ['call', 'topic', 'horn', 'raven'], true)) {
				try {
					$n->setPriorityNotification(true);
				} catch (\Throwable) {
					// only selected apps may set it on some servers; a normal notification is fine
				}
			}
			$this->manager->notify($n);
			if (isset($phones[$uid])) {
				$this->push($n, $uid, $subject, $room);
			}
		}
		if ($defer) {
			$this->manager->flush();
		}
	}

	/** The same words for the installed app, in the language of whoever gets them. */
	private function push(\OCP\Notification\INotification $n, string $uid, string $subject, array $room): void {
		try {
			$p = $this->manager->prepare($n, $this->l10n->getUserLanguage($this->users->get($uid)));
			$call = in_array($subject, ['call', 'horn', 'topic', 'raven'], true);
			$this->pusher->later($uid, ['title' => $p->getParsedSubject(), 'body' => $p->getParsedMessage(), 'url' => $p->getLink(), 'tag' => ($call ? 'call-' : 'chat-') . $room['token'], 'call' => $call]);
		} catch (\Throwable) {
			// the notification itself is there
		}
	}

	/** Whether this still stands among somebody's notifications. */
	public function told(string $uid, string $subject, array $room, string $object): bool {
		$n = $this->manager->createNotification();
		$n->setApp(Application::APP_ID)->setUser($uid)->setObject($object, $room['token'])->setSubject($subject);
		return $this->manager->getCount($n) > 0;
	}

	public function withdraw(array $room, string $object = 'room', string $objectId = '', ?string $uid = null): void {
		$n = $this->manager->createNotification();
		$n->setApp(Application::APP_ID)->setObject($object, $objectId !== '' ? $objectId : $room['token']);
		if ($uid !== null) {
			$n->setUser($uid);
		}
		$this->manager->markProcessed($n);
	}
}

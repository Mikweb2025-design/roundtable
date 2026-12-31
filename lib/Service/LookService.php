<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Service;

use OCA\RoundTable\AppInfo\Application;
use OCA\RoundTable\Exception\Refused;
use OCP\Files\IAppData;
use OCP\Files\NotFoundException;
use OCP\Files\SimpleFS\ISimpleFolder;
use OCP\IAvatarManager;
use OCP\IConfig;
use OCP\IURLGenerator;
use OCP\IUserManager;
use OCP\Mail\IEMailTemplate;
use OCP\Mail\IMessage;

/**
 * Each person's own logo and the name their mails come from, both optional, and their profile picture,
 * which is the one of Nextcloud.
 */
class LookService {
	private const MAX = 8 * 1024 * 1024;

	public function __construct(
		private IAppData $data,
		private IConfig $config,
		private IAvatarManager $avatars,
		private IUserManager $users,
		private IURLGenerator $urls,
	) {
	}

	private function get(string $uid, string $key): string {
		return $this->config->getUserValue($uid, Application::APP_ID, $key, '');
	}

	private function put(string $uid, string $key, string $value): void {
		$this->config->setUserValue($uid, Application::APP_ID, $key, $value);
	}

	private function folder(): ISimpleFolder {
		try {
			return $this->data->getFolder('looks');
		} catch (NotFoundException) {
			return $this->data->newFolder('looks');
		}
	}

	/** @return array{key:string,width:int,height:int,light:bool}|null */
	public function logo(string $uid): ?array {
		$l = json_decode($this->get($uid, 'look_logo'), true);
		return is_array($l) && isset($l['key']) ? $l : null;
	}

	/** The address of the logo. Its key can not be guessed and says nothing about whose it is. */
	public function address(string $uid): string {
		$l = $this->logo($uid);
		return $l === null ? '' : $this->urls->linkToRouteAbsolute('roundtable.look.logo', ['key' => $l['key']]);
	}

	/** The picture behind such a key. */
	public function file(string $key): string {
		if (!preg_match('/^[a-f0-9]{32}$/', $key)) {
			throw new NotFoundException();
		}
		return $this->folder()->getFile($key . '.png')->getContent();
	}

	/**
	 * Changes with every change of picture, logo or chair. Browsers keep those pictures for a long while:
	 * with this mark in their address the own new one is seen at once.
	 */
	public function mark(string $uid): string {
		return substr(md5($this->config->getUserValue($uid, 'avatar', 'version', '0') . '|' . ($this->logo($uid)['key'] ?? '') . '|' . $this->get($uid, 'look_chair')), 0, 10);
	}

	/** @return array<string,mixed> what the person sees about themselves */
	public function view(string $uid): array {
		$user = $this->users->get($uid);
		return [
			'mark' => $this->mark($uid),
			'sender' => $this->get($uid, 'look_sender'),
			'chair' => $this->get($uid, 'look_chair') === 'avatar' ? 'avatar' : 'logo',
			'logo' => $this->address($uid),
			'light' => (bool)($this->logo($uid)['light'] ?? false),
			'picture' => $this->avatars->getAvatar($uid)->isCustomAvatar(),
			'mayPicture' => (bool)$user?->canChangeAvatar(),
		];
	}

	public function choose(string $uid, string $sender, string $chair): void {
		// Never a line break or another hidden sign in what stands at the head of a mail.
		$this->put($uid, 'look_sender', mb_substr(trim((string)preg_replace('/[\p{C}\s]+/u', ' ', $sender)), 0, 60));
		$this->put($uid, 'look_chair', $chair === 'avatar' ? 'avatar' : 'logo');
	}

	/** @param array<string,mixed> $up what PHP knows about the upload */
	private function read(array $up): \GdImage {
		if (($up['error'] ?? 1) !== 0 || !is_uploaded_file((string)($up['tmp_name'] ?? ''))) {
			throw new Refused('upload_failed', 400);
		}
		if ((int)$up['size'] > self::MAX) {
			throw new Refused('too_big', 413);
		}
		$is = @getimagesize($up['tmp_name']);
		if ($is === false || !in_array($is[2], [IMAGETYPE_JPEG, IMAGETYPE_PNG, IMAGETYPE_WEBP, IMAGETYPE_GIF], true) || $is[0] * $is[1] > 40_000_000) {
			throw new Refused('no_picture', 400);
		}
		return @imagecreatefromstring((string)file_get_contents($up['tmp_name'])) ?: throw new Refused('no_picture', 400);
	}

	private static function png(\GdImage $i): string {
		ob_start();
		imagepng($i, null, 9);
		return (string)ob_get_clean();
	}

	/** Empty edges off, made small, painted anew, so that nothing but the picture itself is kept. */
	public function setLogo(string $uid, array $up): void {
		$from = $this->read($up);
		imagepalettetotruecolor($from);
		$cut = @imagecropauto($from, IMG_CROP_SIDES);
		$from = $cut !== false && imagesx($cut) > 1 && imagesy($cut) > 1 ? $cut : $from;
		[$w, $h] = [imagesx($from), imagesy($from)];
		$by = min(1, 640 / $w, 240 / $h);
		[$tw, $th] = [max(1, (int)round($w * $by)), max(1, (int)round($h * $by))];
		$to = imagecreatetruecolor($tw, $th);
		imagealphablending($to, false);
		imagesavealpha($to, true);
		imagefill($to, 0, 0, (int)imagecolorallocatealpha($to, 0, 0, 0, 127));
		imagecopyresampled($to, $from, 0, 0, 0, 0, $tw, $th, $w, $h);
		// A light logo without a ground of its own needs a dark one behind it.
		$seen = $sum = $clear = $all = 0;
		for ($x = 0; $x < $tw; $x += max(1, intdiv($tw, 60))) {
			for ($y = 0; $y < $th; $y += max(1, intdiv($th, 40))) {
				$c = imagecolorsforindex($to, (int)imagecolorat($to, $x, $y));
				$all++;
				if ($c['alpha'] > 90) {
					$clear++;
					continue;
				}
				$seen++;
				$sum += .2126 * $c['red'] + .7152 * $c['green'] + .0722 * $c['blue'];
			}
		}
		$key = bin2hex(random_bytes(16));
		$this->folder()->newFile($key . '.png', self::png($to));
		$this->dropLogo($uid);
		$this->put($uid, 'look_logo', (string)json_encode(['key' => $key, 'width' => $tw, 'height' => $th, 'light' => $seen > 0 && $clear > $all * .05 && $sum / $seen > 170]));
	}

	public function dropLogo(string $uid): void {
		$l = $this->logo($uid);
		if ($l !== null) {
			try {
				$this->folder()->getFile($l['key'] . '.png')->delete();
			} catch (NotFoundException) {
				// it is gone already
			}
			$this->config->deleteUserValue($uid, Application::APP_ID, 'look_logo');
		}
	}

	/** The profile picture of Nextcloud: the middle of what was chosen, square. Null takes it away. */
	public function setPicture(string $uid, ?array $up): void {
		if (!$this->users->get($uid)?->canChangeAvatar()) {
			throw new Refused('picture_locked', 403);
		}
		if ($up === null) {
			$this->avatars->getAvatar($uid)->remove();
			return;
		}
		$from = $this->read($up);
		$side = min(imagesx($from), imagesy($from));
		$to = imagecreatetruecolor(512, 512);
		imagefill($to, 0, 0, (int)imagecolorallocate($to, 255, 255, 255));
		imagecopyresampled($to, $from, 0, 0, intdiv(imagesx($from) - $side, 2), intdiv(imagesy($from) - $side, 2), 512, 512, $side, $side);
		$this->avatars->getAvatar($uid)->set(self::png($to));
	}

	/** What stands on this person's chair when the camera is off: their own logo on a square plate. Null where the picture stays. */
	public function chair(string $uid): ?string {
		$l = $this->logo($uid);
		if ($l === null || $this->get($uid, 'look_chair') === 'avatar') {
			return null;
		}
		try {
			$from = @imagecreatefromstring($this->file($l['key']));
		} catch (NotFoundException) {
			return null;
		}
		if ($from === false) {
			return null;
		}
		// Small enough to stay whole inside the round frame.
		[$w, $h, $side] = [imagesx($from), imagesy($from), 320];
		$by = $side * .9 / hypot($w, $h);
		[$tw, $th] = [max(1, (int)round($w * $by)), max(1, (int)round($h * $by))];
		$to = imagecreatetruecolor($side, $side);
		imagefill($to, 0, 0, (int)($l['light'] ? imagecolorallocate($to, 21, 26, 48) : imagecolorallocate($to, 255, 255, 255)));
		imagecopyresampled($to, $from, intdiv($side - $tw, 2), intdiv($side - $th, 2), 0, 0, $tw, $th, $w, $h);
		return self::png($to);
	}

	/** Their logo at the head of a mail that goes out in their name. Without one the mail stays as it is. */
	public function head(IEMailTemplate $t, string $uid): void {
		$l = $this->logo($uid);
		if ($l === null) {
			return;
		}
		$h = min(64, $l['height']);
		$w = max(1, (int)round($l['width'] * $h / $l['height']));
		$name = htmlspecialchars($this->get($uid, 'look_sender') ?: (string)$this->users->get($uid)?->getDisplayName(), ENT_QUOTES);
		$t->addBodyText('<img src="' . htmlspecialchars($this->address($uid), ENT_QUOTES) . '" alt="' . $name . '" width="' . $w . '" height="' . $h . '" style="display:block;margin:0 auto;'
			. ($l['light'] ? 'background:#151a30;padding:8px;border-radius:8px;' : '') . '">', $name);
	}

	/** The name their mails come from, where they chose one. The address stays the one of this Nextcloud. */
	public function from(IMessage $m, string $uid): void {
		$name = $this->get($uid, 'look_sender');
		if ($name !== '') {
			$m->setFrom([\OCP\Util::getDefaultEmailAddress('no-reply') => $name]);
		}
	}

	public function forget(string $uid): void {
		$this->dropLogo($uid);
	}
}

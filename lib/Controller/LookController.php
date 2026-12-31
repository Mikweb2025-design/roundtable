<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Controller;

use OCA\RoundTable\AppInfo\Application;
use OCA\RoundTable\Service\Db;
use OCA\RoundTable\Service\LookService;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\DataDisplayResponse;
use OCP\AppFramework\Http\DataResponse;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\Response;
use OCP\IRequest;
use OCP\IUserSession;

class LookController extends Base {
	public function __construct(
		IRequest $request,
		private IUserSession $session,
		private LookService $looks,
		private Db $db,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	private function uid(): string {
		return $this->session->getUser()->getUID();
	}

	#[NoAdminRequired]
	public function get(): JSONResponse {
		return $this->answer(fn () => $this->looks->view($this->uid()));
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 600)]
	public function save(string $sender = '', string $chair = 'logo'): JSONResponse {
		return $this->answer(function () use ($sender, $chair): array {
			$this->looks->choose($this->uid(), $sender, $chair);
			return $this->looks->view($this->uid());
		});
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 600)]
	public function setLogo(): JSONResponse {
		return $this->answer(function (): array {
			$this->looks->setLogo($this->uid(), $this->request->getUploadedFile('file') ?? []);
			return $this->looks->view($this->uid());
		});
	}

	#[NoAdminRequired]
	public function dropLogo(): JSONResponse {
		return $this->answer(function (): array {
			$this->looks->dropLogo($this->uid());
			return $this->looks->view($this->uid());
		});
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 600)]
	public function setPicture(): JSONResponse {
		return $this->answer(function (): array {
			$this->looks->setPicture($this->uid(), $this->request->getUploadedFile('file') ?? []);
			return $this->looks->view($this->uid());
		});
	}

	#[NoAdminRequired]
	public function dropPicture(): JSONResponse {
		return $this->answer(function (): array {
			$this->looks->setPicture($this->uid(), null);
			return $this->looks->view($this->uid());
		});
	}

	private function png(?string $bytes, int $keep): Response {
		if ($bytes === null) {
			return new DataResponse([], Http::STATUS_NOT_FOUND);
		}
		$r = new DataDisplayResponse($bytes, Http::STATUS_OK, ['Content-Type' => 'image/png', 'X-Content-Type-Options' => 'nosniff']);
		$r->cacheFor($keep);
		return $r;
	}

	/** Open to anybody who has the key: it stands in mails and on the pages for guests. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 60)]
	public function logo(string $key): Response {
		try {
			return $this->png($this->looks->file($key), 86400);
		} catch (\Throwable) {
			return $this->png(null, 0);
		}
	}

	/** As open as the profile pictures of Nextcloud: guests in a call see the chairs too. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 300, period: 60)]
	public function chair(string $uid): Response {
		return $this->png($this->looks->chair($uid), 300);
	}

	/** The logo of who runs the room, for whoever has the link to it. */
	#[PublicPage]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 120, period: 60)]
	public function room(string $token): Response {
		$room = preg_match('/^[A-Za-z0-9]{8,24}$/', $token) ? $this->db->one('rtv_rooms', ['token' => $token]) : null;
		$l = $room !== null && $room['kind'] !== 'direct' ? $this->looks->logo((string)$room['owner']) : null;
		try {
			return $this->png($l === null ? null : $this->looks->file($l['key']), 300);
		} catch (\Throwable) {
			return $this->png(null, 0);
		}
	}
}

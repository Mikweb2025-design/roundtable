<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Controller;

use OCA\RoundTable\AppInfo\Application;
use OCA\RoundTable\Service\AboutService;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;

/** What the Files app asks about a document. */
class AboutController extends Base {
	public function __construct(
		IRequest $request,
		private AboutService $about,
		private ?string $userId,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 240, period: 60)]
	public function view(int $fileId): JSONResponse {
		return $this->answer(fn () => $this->about->view($this->userId, $fileId));
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	public function people(int $fileId): JSONResponse {
		return $this->answer(fn () => $this->about->people($this->userId, $fileId));
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 3600)]
	public function open(int $fileId, array $members = [], int $start = 0, int $minutes = 30): JSONResponse {
		return $this->answer(fn () => $this->about->open($this->userId, $fileId, $members, $start, $minutes));
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function show(int $fileId, string $token, bool $on = false): JSONResponse {
		return $this->answer(fn () => $this->about->show($this->userId, $fileId, $token, $on));
	}
}

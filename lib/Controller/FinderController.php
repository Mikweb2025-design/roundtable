<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Controller;

use OCA\RoundTable\AppInfo\Application;
use OCA\RoundTable\Exception\Refused;
use OCA\RoundTable\Service\Access;
use OCA\RoundTable\Service\FinderService;
use OCA\RoundTable\Service\MeetingService;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\DataResponse;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\Response;
use OCP\AppFramework\Http\StreamResponse;
use OCP\IRequest;

/** Everybody only ever finds and reads their own files here. The others see one once it is shared in the room, like any other file. */
class FinderController extends Base {
	public function __construct(
		IRequest $request,
		private Access $access,
		private MeetingService $meetings,
		private FinderService $finder,
		private ?string $userId,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	/** Is it on, and which papers has nobody read yet? */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 20, period: 60)]
	public function todo(): JSONResponse {
		return $this->answer(fn (): array => ($on = $this->finder->on((string)$this->userId)) ? ['on' => $on, 'todo' => $this->finder->todo((string)$this->userId)] : ['on' => false, 'todo' => $this->finder->tidy((string)$this->userId)[0]]);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 60)]
	public function turn(bool $on = true): JSONResponse {
		return $this->answer(function () use ($on): array {
			$this->finder->switch((string)$this->userId, $on);
			return ['on' => $on];
		});
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	public function own(int $id): Response {
		try {
			return $this->hand($this->finder->own((string)$this->userId, $id));
		} catch (Refused $e) {
			return new DataResponse(['error' => $e->getMessage()], $e->getCode());
		}
	}

	/** What stands in a paper. Only its words are kept, not the text. */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 120, period: 60)]
	public function learn(int $id, string $text = '', int $at = 0): JSONResponse {
		return $this->answer(function () use ($id, $text, $at): array {
			$this->finder->learn((string)$this->userId, $id, mb_strcut($text, 0, 400000), max(0, $at));
			return [];
		});
	}

	/** @param list<int> $not */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function hear(string $token, array $not = []): JSONResponse {
		return $this->answer(function () use ($token, $not): array {
			[$room, $me] = $this->access->member($token);
			$call = $this->meetings->call($room);
			// Groups are not written down, and what is switched off does not listen.
			if ($call === null || $call['transcript'] !== 1 || ($me->session['in_call'] ?? 0) !== 1 || ($me->session['grp'] ?? 0) !== 0) {
				throw new Refused('not_now', 409);
			}
			if (!$this->finder->on($me->uid)) {
				return ['hit' => null, 'on' => false];
			}
			return ['hit' => $this->finder->hear($me, $call, array_map(fn ($i) => (int)(is_scalar($i) ? $i : 0), array_slice($not, 0, 300)))];
		});
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 90, period: 60)]
	public function search(string $token, string $q = ''): JSONResponse {
		return $this->answer(function () use ($token, $q): array {
			[, $me] = $this->access->member($token);
			return ['found' => $this->finder->search($me, mb_substr($q, 0, 200))];
		});
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 90, period: 60)]
	public function read(string $token, int $id): Response {
		try {
			[, $me] = $this->access->member($token);
			$f = $this->finder->file($me, $id);
		} catch (Refused $e) {
			return new DataResponse(['error' => $e->getMessage()], $e->getCode());
		}
		return $this->hand($f);
	}

	private function hand(\OCP\Files\File $f): Response {
		$r = new StreamResponse($f->fopen('rb'));
		// Always a download: an HTML file must never run inside Nextcloud.
		$r->addHeader('Content-Type', 'application/octet-stream');
		$r->addHeader('Content-Length', (string)$f->getSize());
		$r->addHeader('Content-Disposition', "attachment; filename*=UTF-8''" . rawurlencode($f->getName()));
		$r->addHeader('X-Content-Type-Options', 'nosniff');
		$r->setContentSecurityPolicy(new ContentSecurityPolicy());
		return $r;
	}
}

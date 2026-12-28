<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Controller;

use OCA\RoundTable\AppInfo\Application;
use OCA\RoundTable\Exception\Refused;
use OCA\RoundTable\Service\BookingService;
use OCA\RoundTable\Service\BookMail;
use OCP\AppFramework\Http\Attribute\AnonRateLimit;
use OCP\AppFramework\Http\Attribute\BruteForceProtection;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\DataDownloadResponse;
use OCP\AppFramework\Http\FileDisplayResponse;
use OCP\AppFramework\Http\JSONResponse;
use OCP\AppFramework\Http\Response;
use OCP\IAvatarManager;
use OCP\IRequest;

/** What somebody without an account may do: look at the free times, book, and look after their own appointment. */
class BookController extends Base {
	public function __construct(
		IRequest $request,
		private BookingService $bookings,
		private BookMail $mail,
		private IAvatarManager $avatars,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	#[PublicPage]
	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[UserRateLimit(limit: 120, period: 60)]
	#[BruteForceProtection(action: 'roundtable')]
	public function page(string $slug): JSONResponse {
		return $this->answer(fn () => $this->bookings->publicPage($this->bookings->openPage($slug)));
	}

	#[PublicPage]
	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[UserRateLimit(limit: 120, period: 60)]
	public function photo(string $slug): Response {
		try {
			$page = $this->bookings->openPage($slug);
			$file = $this->avatars->getAvatar($page['uid'])->getFile(128);
			$r = new FileDisplayResponse($file, 200, ['Content-Type' => $file->getMimeType()]);
			$r->cacheFor(3600);
			return $r;
		} catch (\Throwable) {
			return new JSONResponse(['error' => 'not_found'], 404);
		}
	}

	#[PublicPage]
	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[UserRateLimit(limit: 120, period: 60)]
	#[BruteForceProtection(action: 'roundtable')]
	public function free(string $slug, int $from = 0, int $to = 0): JSONResponse {
		return $this->answer(fn () => ['slots' => $this->bookings->free($this->bookings->openPage($slug), $from, $to)]);
	}

	#[PublicPage]
	#[NoAdminRequired]
	#[AnonRateLimit(limit: 6, period: 600)]
	#[UserRateLimit(limit: 20, period: 600)]
	#[BruteForceProtection(action: 'roundtable')]
	public function book(string $slug, int $start = 0, string $name = '', string $mail = '', string $note = '', string $zone = '', string $lang = '', string $site = ''): JSONResponse {
		$in = ['start' => $start, 'name' => $name, 'mail' => $mail, 'note' => $note, 'zone' => $zone, 'lang' => $lang, 'site' => $site];
		return $this->answer(fn () => $this->bookings->book($slug, $in));
	}

	/** @param callable(array,array):array $do */
	private function mine(string $token, string $code, callable $do): JSONResponse {
		return $this->answer(function () use ($token, $code, $do): array {
			[$page, $b] = $this->bookings->find($token, $code);
			return $this->bookings->clientView($page, $do($page, $b));
		});
	}

	#[PublicPage]
	#[NoAdminRequired]
	#[AnonRateLimit(limit: 40, period: 60)]
	#[UserRateLimit(limit: 60, period: 60)]
	#[BruteForceProtection(action: 'roundtable')]
	public function booking(string $token, #[\SensitiveParameter] string $code = ''): JSONResponse {
		return $this->mine($token, $code, fn ($page, $b) => $b);
	}

	#[PublicPage]
	#[NoAdminRequired]
	#[AnonRateLimit(limit: 60, period: 60)]
	#[UserRateLimit(limit: 90, period: 60)]
	#[BruteForceProtection(action: 'roundtable')]
	public function times(string $token, #[\SensitiveParameter] string $code = '', int $from = 0, int $to = 0): JSONResponse {
		return $this->answer(function () use ($token, $code, $from, $to): array {
			[$page, $b] = $this->bookings->find($token, $code);
			return ['slots' => $this->bookings->freeFor($page, $b, $from, $to)];
		});
	}

	#[PublicPage]
	#[NoAdminRequired]
	#[AnonRateLimit(limit: 20, period: 60)]
	#[UserRateLimit(limit: 30, period: 60)]
	#[BruteForceProtection(action: 'roundtable')]
	public function confirm(string $token, #[\SensitiveParameter] string $code = ''): JSONResponse {
		return $this->mine($token, $code, fn ($page, $b) => $this->bookings->confirm($page, $b));
	}

	#[PublicPage]
	#[NoAdminRequired]
	#[AnonRateLimit(limit: 10, period: 600)]
	#[UserRateLimit(limit: 30, period: 600)]
	#[BruteForceProtection(action: 'roundtable')]
	public function move(string $token, #[\SensitiveParameter] string $code = '', int $start = 0): JSONResponse {
		return $this->mine($token, $code, fn ($page, $b) => $this->bookings->move($page, $b, $start, 'client'));
	}

	#[PublicPage]
	#[NoAdminRequired]
	#[AnonRateLimit(limit: 10, period: 600)]
	#[UserRateLimit(limit: 30, period: 600)]
	#[BruteForceProtection(action: 'roundtable')]
	public function off(string $token, #[\SensitiveParameter] string $code = '', string $reason = ''): JSONResponse {
		return $this->mine($token, $code, fn ($page, $b) => $this->bookings->off($page, $b, 'client', $reason));
	}

	#[PublicPage]
	#[NoAdminRequired]
	#[AnonRateLimit(limit: 20, period: 60)]
	#[UserRateLimit(limit: 30, period: 60)]
	#[BruteForceProtection(action: 'roundtable')]
	public function ics(string $token, #[\SensitiveParameter] string $code = ''): Response {
		try {
			[$page, $b] = $this->bookings->find($token, $code);
		} catch (Refused $e) {
			return new JSONResponse(['error' => $e->getMessage()], $e->getCode());
		}
		if (!in_array($b['state'], ['booked', 'off', 'done'], true)) {
			return new JSONResponse(['error' => 'not_now'], 409);
		}
		return new DataDownloadResponse($this->mail->ics($b, $page, $b['state'] === 'off'), 'termin.ics', 'text/calendar');
	}
}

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
use OCA\RoundTable\Service\CalendarService;
use OCA\RoundTable\Service\PageService;
use OCA\RoundTable\Service\SlotService;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;
use OCP\IUserSession;

/** The host's own appointments. Everything here is looked up together with the account asking. */
class BookingsController extends Base {
	public function __construct(
		IRequest $request,
		private IUserSession $session,
		private PageService $pages,
		private BookingService $bookings,
		private SlotService $slots,
		private CalendarService $calendar,
		private \OCA\RoundTable\Service\TeamService $team,
		private BookMail $mail,
		private \OCA\RoundTable\Service\BookExtraService $extra,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	private function uid(): string {
		return $this->session->getUser()->getUID();
	}

	/** Only what a page is made of is taken from the request. */
	private function input(): array {
		return array_intersect_key($this->request->getParams(), array_flip(['title', 'about', 'place', 'placeText', 'mins', 'step', 'padBefore', 'padAfter',
			'notice', 'horizon', 'dayMax', 'zone', 'hours', 'closed', 'cals', 'accent', 'approve', 'checkMail', 'brand', 'on', 'keepDays', 'asks', 'uploads', 'embed', 'waits', 'words']));
	}

	#[NoAdminRequired]
	public function pages(): JSONResponse {
		return $this->answer(fn () => $this->pages->overview($this->uid()));
	}

	#[NoAdminRequired]
	public function calendars(): JSONResponse {
		return $this->answer(fn () => ['calendars' => $this->calendar->calendars($this->uid())]);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 600)]
	public function createPage(): JSONResponse {
		return $this->answer(fn () => $this->pages->create($this->uid(), $this->input()));
	}

	#[NoAdminRequired]
	public function updatePage(int $id): JSONResponse {
		return $this->answer(fn () => $this->pages->update($this->uid(), $id, $this->input()));
	}

	#[NoAdminRequired]
	public function destroyPage(int $id): JSONResponse {
		return $this->answer(function () use ($id): void {
			$this->pages->remove($this->uid(), $id);
		});
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 600)]
	public function setTeam(int $id, string $mode = '', array $members = []): JSONResponse {
		return $this->answer(function () use ($id, $mode, $members): array {
			$this->team->set($this->pages->mine($this->uid(), $id), $mode, $members);
			return $this->pages->view($this->pages->mine($this->uid(), $id));
		});
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 30, period: 600)]
	public function seat(int $id, string $answer = ''): JSONResponse {
		return $this->answer(function () use ($id, $answer): void {
			$this->team->answer($this->uid(), $id, $answer);
		});
	}

	#[NoAdminRequired]
	public function shift(int $id, ?array $hours = null): JSONResponse {
		return $this->answer(function () use ($id, $hours): void {
			$this->team->shift($this->uid(), $id, $hours);
		});
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function week(int $id): JSONResponse {
		return $this->answer(fn () => $this->team->week($this->uid(), $id, time()));
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function numbers(int $id, int $days = 90): JSONResponse {
		return $this->answer(fn () => $this->team->numbers($this->uid(), $id, $days, time()));
	}

	#[NoAdminRequired]
	public function listing(bool $past = false): JSONResponse {
		return $this->answer(fn () => ['bookings' => $this->bookings->listing($this->uid(), $past)]);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function act(int $id, string $what, int $start = 0, string $reason = '', int $minutes = 0, array $items = []): JSONResponse {
		return $this->answer(function () use ($id, $what, $start, $reason, $minutes, $items): array {
			[$page, $b] = $this->bookings->own($this->uid(), $id);
			// Proposals for the host only: nothing changes by asking.
			if ($what === 'propose') {
				return ['topics' => $this->extra->topics($page, $b), 'deal' => $this->extra->draft($b)];
			}
			if ($what === 'topics') {
				return ['set' => $this->extra->setTopics($b, $items)];
			}
			$asked = 0;
			$b = match ($what) {
				'late' => [$asked = $this->extra->lateHost($page, $b, $minutes), $b][1],
				'deal' => $this->extra->share($page, $b, $items),
				'accept' => $this->bookings->accept($page, $b),
				'deny' => $this->bookings->deny($page, $b),
				'off' => $this->bookings->off($page, $b, 'host', $reason),
				'move' => $this->bookings->move($page, $b, $start, 'host'),
				'resend' => $this->resend($page, $b),
				default => throw new Refused('not_found', 404),
			};
			return ['booking' => $this->bookings->row($page, $this->bookings->own($this->uid(), $id)[1]), 'asked' => $asked];
		});
	}

	private function resend(array $page, array $b): array {
		if ($b['state'] !== 'booked' || !$this->mail->client($b, $page, 'booked')) {
			throw new Refused($b['state'] !== 'booked' ? 'not_now' : 'mail_bad', 409);
		}
		return $b;
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 10, period: 600)]
	public function record(int $id): JSONResponse {
		return $this->answer(function () use ($id): void {
			[$page, $b] = $this->bookings->own($this->uid(), $id);
			$f = $this->request->getUploadedFile('file');
			if (!is_array($f) || ($f['error'] ?? 1) !== 0 || !is_uploaded_file($f['tmp_name'])) {
				throw new Refused('bad_file', 400);
			}
			$this->extra->record($page, $b, $f['tmp_name'], (int)$f['size']);
		});
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 10, period: 600)]
	public function words(int $id, array $langs = []): JSONResponse {
		return $this->answer(fn () => ['words' => (object)$this->extra->words($this->pages->mine($this->uid(), $id), $langs)]);
	}

	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	public function free(int $id, int $from = 0, int $to = 0): JSONResponse {
		return $this->answer(function () use ($id, $from, $to): array {
			[$page, $b] = $this->bookings->own($this->uid(), $id);
			$from = max($from, time());
			return ['slots' => $this->slots->free($page, time(), $from, min($to, $from + 45 * 86400), $b, false)];
		});
	}
}

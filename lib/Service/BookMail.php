<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Service;

use OCP\IDateTimeFormatter;
use OCP\IURLGenerator;
use OCP\IUserManager;
use OCP\L10N\IFactory;
use OCP\Mail\IMailer;
use Psr\Log\LoggerInterface;
use Sabre\VObject\Component\VCalendar;

/** The mails about appointments, and the file that puts one into a calendar. Every mail is written in the reader's language and time. */
class BookMail {
	public function __construct(
		private IMailer $mailer,
		private IFactory $l10n,
		private IUserManager $users,
		private IURLGenerator $urls,
		private IDateTimeFormatter $dates,
		private Db $db,
		private \OCP\IConfig $config,
		private LoggerInterface $logger,
	) {
	}

	/** The client's own page. The secret stands behind the #, which no server log sees. */
	public function link(#[\SensitiveParameter] array $b): string {
		return $this->urls->linkToRouteAbsolute('roundtable.page.booking', ['token' => $b['token']]) . '#c=' . $b['code'];
	}

	private function zone(string $name): \DateTimeZone {
		try {
			return new \DateTimeZone($name);
		} catch (\Throwable) {
			return new \DateTimeZone('UTC');
		}
	}

	private function when(array $b, \DateTimeZone $tz, \OCP\IL10N $l): string {
		return $this->dates->formatDateTime($b['starts_at'], 'full', 'short', $tz, $l) . ' – ' . $this->dates->formatTime($b['ends_at'], 'short', $tz, $l) . ' (' . $tz->getName() . ')';
	}

	/** @param string $what confirm, asked, booked, moved, off, denied, lapsed, remind */
	public function client(#[\SensitiveParameter] array $b, array $page, string $what): bool {
		$l = $this->l10n->get('roundtable', $b['lang']);
		$host = $this->users->get($b['uid']);
		// All together: the mail names everybody the client is going to meet.
		$name = implode(', ', array_map(fn ($u) => $this->users->get($u)?->getDisplayName() ?? $u, TeamService::who($b + ['team' => ''])));
		$tz = $this->zone($b['client_zone'] ?: $page['zone']);
		$day = $this->dates->formatDateTime($b['starts_at'], 'long', 'short', $tz, $l);
		[$subject, $line] = match ($what) {
			'confirm' => [$l->t('Please confirm your appointment with %1$s', [$name]), $l->t('Confirm within 15 minutes, otherwise the time is offered to others again.')],
			'asked' => [$l->t('Your request to %1$s has arrived', [$name]), $l->t('%s will confirm it and you will hear from us.', [$name])],
			'booked' => [$l->t('Your appointment with %1$s: %2$s', [$name, $day]), $l->t('Your appointment is set.')],
			'moved' => [$l->t('New time for your appointment with %1$s: %2$s', [$name, $day]), $l->t('The appointment has a new time. Please replace the old entry in your calendar.')],
			'off' => [$l->t('Cancelled: your appointment with %1$s', [$name]), $l->t('This appointment has been cancelled.')],
			'denied', 'lapsed' => [$l->t('Your request to %1$s was not accepted', [$name]), $l->t('This time does not work. You are welcome to choose another one.')],
			'remind' => [$l->t('Reminder: your appointment with %1$s, %2$s', [$name, $day]), $l->t('See you soon.')],
		};
		$t = $this->mailer->createEMailTemplate('roundtable.booking');
		$t->setSubject($subject);
		$t->addHeader();
		\OCP\Server::get(LookService::class)->head($t, $b['uid']);
		$t->addHeading($page['title']);
		$t->addBodyText($l->t('Hello %s,', [$b['client_name']]));
		$t->addBodyText($line);
		$t->addBodyListItem($this->when($b, $tz, $l), $l->t('When'));
		if ($page['place'] === 'video') {
			$t->addBodyListItem($l->t('Video call in your browser, without an account or a program'), $l->t('Where'));
		} elseif ($page['place_text'] !== '') {
			$t->addBodyListItem($page['place_text'], $l->t('Where'));
		}
		if ($what === 'off' && $b['reason'] !== '') {
			$t->addBodyListItem($b['reason'], $l->t('Reason'));
		}
		if (in_array($what, ['denied', 'lapsed', 'off'], true)) {
			if ($page['state'] === 'on') {
				$t->addBodyButton($l->t('Choose another time'), $this->urls->linkToRouteAbsolute('roundtable.page.book', ['slug' => $page['slug']]));
			}
		} else {
			$t->addBodyButton($what === 'confirm' ? $l->t('Confirm appointment') : $l->t('Open your appointment'), $this->link($b));
			if ($what !== 'confirm') {
				$t->addBodyText($l->t('There you can also move or cancel it.'));
			}
		}
		$t->addFooter('', $l->getLanguageCode());
		$file = in_array($what, ['booked', 'moved', 'off'], true) ? $this->ics($b, $page, $what === 'off') : null;
		$ok = $this->post($b['client_mail'], $b['client_name'], $t, $host, $file, $what === 'off');
		$this->db->update('rtv_bookings', ['post' => $ok ? 'sent' : 'failed'], ['id' => $b['id']]);
		return $ok;
	}

	/** A short word to the client: somebody is late, a later time is offered, or what was agreed is ready. */
	public function note(#[\SensitiveParameter] array $b, array $page, string $what, int $minutes): bool {
		$host = $this->users->get($b['uid']);
		$name = $host?->getDisplayName() ?? $b['uid'];
		if ($what === 'clientLate') {
			$mail = $host?->getEMailAddress();
			if (!$mail) {
				return false;
			}
			$l = $this->l10n->get('roundtable', $this->l10n->getUserLanguage($host));
			$t = $this->mailer->createEMailTemplate('roundtable.booking');
			$subject = $l->t('%1$s will be %2$s minutes late', [$b['client_name'], (string)$minutes]);
			$t->setSubject($subject);
			$t->addHeader();
			$t->addHeading($subject);
			$t->addFooter('', $l->getLanguageCode());
			return $this->post($mail, $host->getDisplayName(), $t, null, null, false);
		}
		$l = $this->l10n->get('roundtable', $b['lang']);
		$tz = $this->zone($b['client_zone'] ?: $page['zone']);
		[$subject, $line] = match ($what) {
			'hostLate' => [$l->t('%1$s will be %2$s minutes late', [$name, (string)$minutes]), $l->t('Thank you for your patience. The appointment stays.')],
			'offer' => [$l->t('%s is running late: a later time for you?', [$name]), $l->t('%1$s can start at %2$s instead. Nothing changes unless you accept on your page.', [$name, $this->dates->formatTime($b['offer'], 'short', $tz, $l)])],
			'deal' => [$l->t('What was agreed with %s', [$name]), $l->t('Please read it and confirm it on your page.')],
			'earlier' => [$l->t('An earlier time with %s is free', [$name]), $l->t('%1$s is yours if you take it within 30 minutes. Otherwise your appointment stays as it is.', [$this->dates->formatDateTime($b['earlier'], 'long', 'short', $tz, $l)])],
			'video' => [$l->t('%s has recorded a short video for you', [$name]), $l->t('Perhaps it answers your question. Watch it on your page and decide whether you still want to talk.')],
		};
		$t = $this->mailer->createEMailTemplate('roundtable.booking');
		$t->setSubject($subject);
		$t->addHeader();
		\OCP\Server::get(LookService::class)->head($t, $b['uid']);
		$t->addHeading($page['title']);
		$t->addBodyText($l->t('Hello %s,', [$b['client_name']]));
		$t->addBodyText($line);
		$t->addBodyButton($l->t('Open your appointment'), $this->link($b));
		$t->addFooter('', $l->getLanguageCode());
		return $this->post($b['client_mail'], $b['client_name'], $t, $host, null, false);
	}

	/** @param string $what booked, asked, moved, off */
	public function host(array $b, array $page, string $what): bool {
		$host = $this->users->get($b['uid']);
		$mail = $host?->getEMailAddress();
		if (!$mail) {
			return false;
		}
		$l = $this->l10n->get('roundtable', $this->l10n->getUserLanguage($host));
		$tz = $this->zone($this->config->getUserValue($b['uid'], 'core', 'timezone', '') ?: $page['zone']);
		$subject = match ($what) {
			'booked' => $l->t('New appointment: %1$s, %2$s', [$b['client_name'], $page['title']]),
			'asked' => $l->t('New request: %1$s, %2$s', [$b['client_name'], $page['title']]),
			'moved' => $l->t('Appointment moved: %s', [$b['client_name']]),
			'off' => $l->t('Appointment cancelled: %s', [$b['client_name']]),
		};
		$t = $this->mailer->createEMailTemplate('roundtable.booking');
		$t->setSubject($subject);
		$t->addHeader();
		$t->addHeading($subject);
		$t->addBodyListItem($this->when($b, $tz, $l), $l->t('When'));
		$t->addBodyListItem($b['client_name'] . ' <' . $b['client_mail'] . '>', $l->t('Who'));
		if ($what !== 'off' && $b['note'] !== '') {
			$t->addBodyListItem($b['note'], $l->t('Message'));
		}
		if ($what === 'off' && $b['reason'] !== '') {
			$t->addBodyListItem($b['reason'], $l->t('Reason'));
		}
		$t->addBodyButton($l->t('Open your appointments'), $this->urls->linkToRouteAbsolute('roundtable.page.index') . '#bookings');
		$t->addFooter('', $l->getLanguageCode());
		return $this->post($mail, $host->getDisplayName(), $t, null, null, false);
	}

	/** What a calendar program reads. Sent with every change under the same id, so the old entry is replaced where that works. */
	public function ics(#[\SensitiveParameter] array $b, array $page, bool $cancel): string {
		$host = $this->users->get($b['uid']);
		$v = new VCalendar(['PRODID' => '-//Round Table//Nextcloud//EN']);
		$v->add('METHOD', $cancel ? 'CANCEL' : 'PUBLISH');
		$utc = new \DateTimeZone('UTC');
		$link = $this->link($b);
		$where = $page['place'] === 'video' ? $link : $page['place_text'];
		$v->add('VEVENT', [
			'UID' => 'roundtable-booking-' . $b['token'],
			'SEQUENCE' => $b['seq'] + ($cancel ? 1 : 0),
			'DTSTART' => (new \DateTimeImmutable('@' . $b['starts_at']))->setTimezone($utc),
			'DTEND' => (new \DateTimeImmutable('@' . $b['ends_at']))->setTimezone($utc),
			'SUMMARY' => $page['title'] . ' – ' . ($host?->getDisplayName() ?? $b['uid']),
			'LOCATION' => $where,
			'DESCRIPTION' => $link,
			'STATUS' => $cancel ? 'CANCELLED' : 'CONFIRMED',
		]);
		return $v->serialize();
	}

	private function post(string $to, string $name, \OCP\Mail\IEMailTemplate $t, ?\OCP\IUser $reply, ?string $ics, bool $cancel): bool {
		try {
			if (!$this->mailer->validateMailAddress($to)) {
				return false;
			}
			$m = $this->mailer->createMessage();
			$m->setTo([$to => $name]);
			if ($reply?->getEMailAddress()) {
				$m->setReplyTo([$reply->getEMailAddress() => $reply->getDisplayName()]);
			}
			if ($reply !== null) { // a mail to their client: under the name they chose
				\OCP\Server::get(LookService::class)->from($m, $reply->getUID());
			}
			$m->useTemplate($t);
			if ($ics !== null) {
				$m->attach($this->mailer->createAttachment($ics, 'termin.ics', 'text/calendar; charset=utf-8; method=' . ($cancel ? 'CANCEL' : 'PUBLISH')));
			}
			return $this->mailer->send($m) === [];
		} catch (\Throwable $e) {
			$this->logger->warning('Round Table could not send a mail about an appointment', ['app' => 'roundtable', 'exception' => $e]);
			return false;
		}
	}
}

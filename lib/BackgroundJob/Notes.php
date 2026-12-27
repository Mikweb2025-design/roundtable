<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\BackgroundJob;

use OCA\RoundTable\Service\ProtocolService;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\BackgroundJob\TimedJob;

/** Writes the notes of calls whose people have all closed the page. An AI may take minutes for it, so nothing else waits behind it. */
class Notes extends TimedJob {
	public function __construct(
		ITimeFactory $time,
		private ProtocolService $protocol,
	) {
		parent::__construct($time);
		$this->setInterval(300);
	}

	protected function run($argument): void {
		$this->protocol->sweep();
	}
}

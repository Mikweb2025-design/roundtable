<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** A message for later remembers what it answers. */
class Version003100Date20261227170000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		$l = $schema->getTable('rtv_later');
		if (!$l->hasColumn('reply_to')) {
			$l->addColumn('reply_to', Types::BIGINT, ['notnull' => false, 'default' => 0]);
		}
		return $schema;
	}
}

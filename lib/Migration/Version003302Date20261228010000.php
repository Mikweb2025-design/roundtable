<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** Since when nobody is on the stage of a livestream. */
class Version003302Date20261228010000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		$t = $schema->getTable('rtv_calls');
		if ($t->hasColumn('empty_at')) {
			return null;
		}
		$t->addColumn('empty_at', 'bigint', ['notnull' => true, 'default' => 0]);
		return $schema;
	}
}

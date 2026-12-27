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

/** The last words of a long call are found without sorting all of them. */
class Version003301Date20261227230000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		$t = $schema->getTable('rtv_lines');
		if ($t->hasIndex('rtv_lin_ca')) {
			return null;
		}
		$t->addIndex(['call_id', 'at'], 'rtv_lin_ca');
		if ($t->hasIndex('rtv_lin_c')) {
			$t->dropIndex('rtv_lin_c');
		}
		return $schema;
	}
}

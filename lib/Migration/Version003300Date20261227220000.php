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

/** Which words stand in the papers of somebody, so that a badly named file is found as well. Only for the one whose files they are. */
class Version003300Date20261227220000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		if ($schema->hasTable('rtv_papers')) {
			return null;
		}
		$t = $schema->createTable('rtv_papers');
		$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
		$t->addColumn('uid', Types::STRING, ['notnull' => true, 'length' => 64]);
		$t->addColumn('file_id', Types::BIGINT, ['notnull' => true, 'default' => 0]);
		$t->addColumn('at', Types::BIGINT, ['notnull' => true, 'default' => 0]);
		$t->addColumn('words', Types::TEXT, ['notnull' => false]);
		$t->setPrimaryKey(['id'], 'rtv_papers_pk');
		$t->addUniqueIndex(['uid', 'file_id'], 'rtv_pap_u');
		return $schema;
	}
}

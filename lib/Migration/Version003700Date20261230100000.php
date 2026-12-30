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

/** Appointments taken by several people: who belongs to a kind of appointment, their shifts, and who sits in one booking. */
class Version003700Date20261230100000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		$changed = false;
		if (!$schema->hasTable('rtv_page_hosts')) {
			$changed = true;
			$t = $schema->createTable('rtv_page_hosts');
			$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
			$t->addColumn('page_id', Types::BIGINT, ['notnull' => true]);
			$t->addColumn('uid', Types::STRING, ['notnull' => true, 'length' => 64]);
			$t->addColumn('weight', Types::INTEGER, ['notnull' => true, 'default' => 1]);
			$t->addColumn('state', Types::STRING, ['notnull' => true, 'length' => 8]);
			$t->addColumn('hours', Types::TEXT, ['notnull' => false]);
			$t->addColumn('created_at', Types::BIGINT, ['notnull' => true, 'default' => 0]);
			$t->setPrimaryKey(['id']);
			$t->addUniqueIndex(['page_id', 'uid'], 'rtv_ph_page');
			$t->addIndex(['uid'], 'rtv_ph_uid');
		}
		foreach (['rtv_pages' => [Types::STRING, ['notnull' => false, 'length' => 8]], 'rtv_bookings' => [Types::TEXT, ['notnull' => false]]] as $table => [$type, $options]) {
			$t = $schema->getTable($table);
			if (!$t->hasColumn('team')) {
				$changed = true;
				$t->addColumn('team', $type, $options);
			}
		}
		return $changed ? $schema : null;
	}
}

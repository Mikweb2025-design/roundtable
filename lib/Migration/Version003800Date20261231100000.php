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

/** Tables that were opened to talk about one document, so that the document knows what was decided about it. */
class Version003800Date20261231100000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		if ($schema->hasTable('rtv_about')) {
			return null;
		}
		$t = $schema->createTable('rtv_about');
		$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
		$t->addColumn('file_id', Types::BIGINT, ['notnull' => true]);
		$t->addColumn('room_id', Types::BIGINT, ['notnull' => true]);
		$t->addColumn('message_id', Types::BIGINT, ['notnull' => true, 'default' => 0]);
		$t->addColumn('shown', Types::SMALLINT, ['notnull' => true, 'default' => 0]);
		$t->addColumn('created_at', Types::BIGINT, ['notnull' => true, 'default' => 0]);
		$t->setPrimaryKey(['id'], 'rtv_about_pk');
		$t->addUniqueIndex(['room_id'], 'rtv_ab_room');
		$t->addIndex(['file_id'], 'rtv_ab_file');
		return $schema;
	}
}

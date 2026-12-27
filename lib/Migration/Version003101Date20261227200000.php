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

/** The banner somebody flies: what Nextcloud's own status does not know, its colour, its end, and the ones kept for another day. */
class Version003101Date20261227200000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		if ($schema->hasTable('rtv_banners')) {
			return null;
		}
		$t = $schema->createTable('rtv_banners');
		$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
		$t->addColumn('uid', Types::STRING, ['notnull' => true, 'length' => 64]);
		$t->addColumn('hue', Types::BIGINT, ['notnull' => true, 'default' => 0]);
		$t->addColumn('state', Types::STRING, ['notnull' => false, 'length' => 16, 'default' => '']);
		$t->addColumn('till', Types::BIGINT, ['notnull' => true, 'default' => 0]);
		$t->addColumn('since', Types::BIGINT, ['notnull' => true, 'default' => 0]);
		$t->addColumn('kept', Types::TEXT, ['notnull' => false]);
		$t->setPrimaryKey(['id'], 'rtv_banners_pk');
		$t->addUniqueIndex(['uid'], 'rtv_ban_u');
		$t->addIndex(['till'], 'rtv_ban_t');
		return $schema;
	}
}

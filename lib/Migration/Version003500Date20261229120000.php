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

/** Appointments that are prepared and closed: questions, files, running late, what was agreed; waiting for an earlier time, a video instead, other languages. */
class Version003500Date20261229120000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		$add = [
			'rtv_pages' => ['asks' => 't', 'uploads' => 'b', 'embed' => 't', 'waits' => 'b', 'words' => 't'],
			'rtv_bookings' => ['answers' => 't', 'files' => 't', 'late' => 'i', 'offer' => 'i', 'deal' => 't', 'wait' => 'b', 'earlier' => 'i', 'earlier_until' => 'i', 'video' => 'i'],
		];
		$changed = false;
		foreach ($add as $table => $columns) {
			$t = $schema->getTable($table);
			foreach ($columns as $column => $type) {
				if ($t->hasColumn($column)) {
					continue;
				}
				$changed = true;
				if ($type === 't') {
					$t->addColumn($column, Types::TEXT, ['notnull' => false]);
				} else {
					$t->addColumn($column, $type === 'i' ? Types::BIGINT : Types::SMALLINT, ['notnull' => true, 'default' => 0]);
				}
			}
		}
		return $changed ? $schema : null;
	}
}

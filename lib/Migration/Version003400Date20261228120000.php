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

/**
 * Appointments: the kinds somebody offers, what was booked, and the five-minute cells a booking holds.
 * The unique index on the cells is what makes it impossible to give one time to two people.
 */
class Version003400Date20261228120000 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		// 'i' big integer, 'b' small integer, 's64' string, 't' text. Strings may be empty, which Oracle keeps as NULL.
		$tables = [
			'rtv_pages' => [
				['uid' => 's64', 'slug' => 's32', 'title' => 's200', 'about' => 't', 'place' => 's16', 'place_text' => 's500',
					'mins' => 'i', 'step' => 'i', 'pad_before' => 'i', 'pad_after' => 'i', 'notice' => 'i', 'horizon' => 'i', 'day_max' => 'i',
					'zone' => 's64', 'hours' => 't', 'closed' => 't', 'cals' => 't', 'accent' => 's7', 'approve' => 'b', 'check_mail' => 'b',
					'brand' => 'b', 'state' => 's8', 'keep_days' => 'i', 'created_at' => 'i'],
				['rtv_pg_slug' => [['slug'], true], 'rtv_pg_uid' => [['uid'], false]],
			],
			'rtv_bookings' => [
				['page_id' => 'i', 'uid' => 's64', 'room_id' => 'i', 'token' => 's16', 'code' => 's32', 'client_name' => 's120', 'client_mail' => 's190',
					'client_zone' => 's64', 'lang' => 's8', 'note' => 't', 'starts_at' => 'i', 'ends_at' => 'i', 'state' => 's10', 'seq' => 'i',
					'hold_until' => 'i', 'day_mail' => 'i', 'hour_mail' => 'i', 'post' => 's8', 'reason' => 's500', 'wiped' => 'b', 'created_at' => 'i'],
				['rtv_bk_tok' => [['token'], true], 'rtv_bk_page' => [['page_id'], false], 'rtv_bk_us' => [['uid', 'starts_at'], false],
					'rtv_bk_room' => [['room_id'], false], 'rtv_bk_state' => [['state', 'starts_at'], false]],
			],
			'rtv_cells' => [
				['uid' => 's64', 'cell' => 'i', 'booking_id' => 'i'],
				['rtv_cell_uc' => [['uid', 'cell'], true], 'rtv_cell_bk' => [['booking_id'], false]],
			],
		];
		$changed = false;
		foreach ($tables as $name => [$columns, $indexes]) {
			if ($schema->hasTable($name)) {
				continue;
			}
			$changed = true;
			$t = $schema->createTable($name);
			$t->addColumn('id', Types::BIGINT, ['autoincrement' => true, 'notnull' => true]);
			foreach ($columns as $column => $type) {
				if ($type === 'i' || $type === 'b') {
					$t->addColumn($column, $type === 'i' ? Types::BIGINT : Types::SMALLINT, ['notnull' => true, 'default' => 0]);
				} elseif ($type === 't') {
					$t->addColumn($column, Types::TEXT, ['notnull' => false]);
				} else {
					$t->addColumn($column, Types::STRING, ['notnull' => false, 'length' => (int)substr($type, 1)]);
				}
			}
			$t->setPrimaryKey(['id'], $name . '_pk');
			foreach ($indexes as $index => [$on, $unique]) {
				$unique ? $t->addUniqueIndex($on, $index) : $t->addIndex($on, $index);
			}
		}
		return $changed ? $schema : null;
	}
}

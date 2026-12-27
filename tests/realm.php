<?php
// The map when little was said, or when the AI answers strangely. docker cp, then: occ user www-data, php /tmp/realm.php
require '/var/www/html/lib/base.php';
\OC_App::loadApps();
use OCA\RoundTable\Service\{Ai, Db, RealmService};
class FakeDb extends Db {
	public array $lines = [], $saved = [];
	public function __construct() {}
	public function all(string $table, array $where, string $order = 'id', bool $desc = false, ?int $limit = null): array { return $table === 'rtv_lines' ? array_reverse($this->lines) : []; }
	public function update(string $table, array $values, array $where): int { if (isset($values['realm'])) { $this->saved = json_decode($values['realm'], true); } return 1; }
	public function bump(int $roomId, bool $quiet = false): void {}
}
class FakeAi extends Ai {
	public int $asked = 0;
	public function __construct(private array $says) {}
	public function forText(): ?array { return ['id' => 'x']; }
	public function write(array $a, string $task, string $text, int $timeout = 60, int $room = 0): string { return $this->says[$this->asked++] ?? ''; }
}
$bad = 0;
$ok = function (bool $c, string $n) use (&$bad): void { echo $c ? 'ok   ' : 'FAIL ', $n, "\n"; $bad += $c ? 0 : 1; };
$try = function (array $lines, array $says): array {
	$db = new FakeDb(); foreach ($lines as $i => $b) { $db->lines[] = ['id' => $i + 1, 'actor_name' => 'Anna', 'lang' => 'it', 'body' => $b]; }
	$ai = new FakeAi($says); (new RealmService($db, $ai, \OCP\Server::get(\Psr\Log\LoggerInterface::class)))->look(['id' => 0], ['id' => 0, 'transcript' => 1, 'realm' => '', 'realm_line' => 0]);
	return [$db->saved, $ai->asked];
};
$one = '{"places":[{"id":"a","name":"Stanchezza","kind":"idea","size":1,"note":"","line":1,"roads":[]}]}';
[$m, $n] = $try(['Sono molto stanco.'], [$one]); $ok(count($m) === 1 && $n === 1, 'a good answer needs no second question');
[$m, $n] = $try(['Sono molto stanco.'], ['{"places":[]}"', $one . '.']); $ok(($m[0]['name'] ?? '') === 'Stanchezza' && $n === 2, 'an empty map is asked about once more');
[$m] = $try(['Sono molto stanco.'], ['There is no subject here.', 'Sorry.']); $ok(($m[0]['name'] ?? '') === 'Sono molto stanco.' && $m[0]['line'] === 1, 'without any map the sentence is the place');
[$m] = $try(['Sono molto stanco.'], ['{"places":[{"id":"","name":"x"},"junk"]}', '{"places":[{"id":"a"}]}']); $ok(count($m) === 1, 'places without a name are none');
[$m, $n] = $try(['Ciao.'], ['{"places":[]}']); $ok($m === [] && $n === 1, 'a single word is no land');
$ok(RealmService::read('Here: ' . $one . ' and {"more":1}') !== null, 'words and a second object around it do not matter'); $ok(RealmService::read('[]') === null && RealmService::read('') === null, 'no map is no map');
echo 'FAILED ', $bad, "\n";

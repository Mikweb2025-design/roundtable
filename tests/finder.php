<?php
/** Which document is meant, without a server around it: php tests/finder.php */
foreach (['MemoryService', 'FinderService'] as $c) {
	require __DIR__ . "/../lib/Service/$c.php";
}
use OCA\RoundTable\Service\FinderService as F;
$bad = 0; $now = time(); $day = 86400; $y = (int)gmdate('Y');
$is = function (bool $ok, string $what, string $more = '') use (&$bad): void { echo $ok ? 'ok   ' : 'FAIL ', $what, $ok ? '' : ' | ' . $more, "\n"; $bad += $ok ? 0 : 1; };
$names = [['Angebot Bühnenbau 2026-03.pdf', 'Hafenfest', 40], ['Angebot Bühnenbau 2026-09.pdf', 'Hafenfest', 20], ['Rechnung Müller.pdf', 'Buchhaltung', 90], ['Mietvertrag Halle.docx', 'Verträge', 300], ['Budget.xlsx', 'Hafenfest', 3], ['SummerCampProgram.docx', 'Camp', 60], ['Notes.md', '', 1], ['Contest rules.pdf', 'Camp', 70], ['Preventivo luci.pdf', 'Hafenfest', 15], ['IMG_2231 scan.pdf', '', 5], ['Liste.csv', '', 9]];
for ($i = 0; $i < 60; $i++) { $names[] = ["Letter $i to the town.docx", 'Letters', 100 + $i]; }
$x = F::index(array_map(fn ($n, $i) => ['id' => $i + 1, 'name' => $n[0], 'dir' => $n[1], 'at' => $now - $n[2] * $day, 'size' => 9, 'mime' => ''], $names, array_keys($names)));
$t = function (string $said) use ($x, $now, $names): string { $m = F::match(F::words($said), $x, $now); return $m ? $names[$m[0][0]][0] : ''; };
foreach ([
	['Come nell\'offerta di marzo, il palco costa troppo', 'Angebot Bühnenbau 2026-03.pdf'], ['Im Angebot für den Bühnenbau vom September stand etwas anderes', 'Angebot Bühnenbau 2026-09.pdf'],
	['Did Müller send the invoice?', 'Rechnung Müller.pdf'], ['Was steht denn im Mietvertrag für die Halle?', 'Mietvertrag Halle.docx'], ['Let us look at the budget', 'Budget.xlsx'],
	['Is that in the program of the summer camp?', 'SummerCampProgram.docx'], ['Il preventivo per le luci era più basso', 'Preventivo luci.pdf'],
	['Good morning everybody, how are you today?', ''], ['I like the content of this very much', ''], ['We should go to the town', ''], ['Ich schreibe dir einen Letter', ''], ['Das war ein schöner Sommer', ''], ['', ''], ['Müller kommt heute später', ''], ['We need a list of everything', ''],
] as [$said, $want]) { $got = $t($said); $is($got === $want, $said === '' ? '(silence)' : $said, "got “{$got}”"); }
$is(F::alike('vertrag', 'vertrage') && F::alike('offerta', 'angebot') && F::alike('buhnenbau', 'buhne') && !F::alike('content', 'contest') && !F::alike('2026', '2025'), 'the same word or another one');
// Sentences of every day must not bring up anything, and the day in a name beats the day of the last change.
$fill = array_map(fn ($i) => ["Letter $i.docx", 'Letters', 100 + $i], range(1, 60));
$one = function (string $said, array $files) use ($fill, $now, $day): string { $all = array_merge($files, $fill); $m = F::match(F::words($said), F::index(array_map(fn ($n, $i) => ['id' => $i + 1, 'name' => $n[0], 'dir' => $n[1], 'at' => $n[3] ?? $now - $n[2] * $day, 'size' => 9, 'mime' => ''], $all, array_keys($all))), $now); return $m ? $all[$m[0][0]][0] : ''; };
$ym = fn (string $s) => strtotime($s . ' UTC'); $last = (int)gmdate('n') > 4 ? $y : $y - 1;
foreach ([
	['Was steht hier im Vertrag eigentlich', [['Vertrag Meier Lager Nord.pdf', '', 1]], ''], ['Non ho mai visto il contratto', [['Contratto Rossi Milano Nord.pdf', '', 0, $ym("$last-05-09")]], ''], ['Das steht im Vertrag vom Mai', [['Vertrag Meier Lager Nord.pdf', '', 0, $ym("$last-05-09")]], 'Vertrag Meier Lager Nord.pdf'],
	['We only have five minutes left', [['Protokoll.pdf', '', 5]], ''], ['In order to finish we have to hurry', [['Bestellung.pdf', '', 5]], ''], ['Let us resume after lunch', [['Lebenslauf.pdf', '', 5]], ''], ['I can offer you some help', [['Angebot.pdf', '', 5]], ''], ['Look at the minutes once more', [['Protokoll.pdf', '', 5]], 'Protokoll.pdf'],
	['Wir machen ihnen ein Angebot', [['Angebot Schmidt Dach.pdf', 'Angebote', 5], ['Angebot Huber Tor.pdf', 'Angebote', 3]], ''], ["Das Team wächst $y weiter", [['Team Ausflug Fotos.pdf', '', 2]], ''],
	['Das Angebot vom März', [["Angebot Tor $last-02.pdf", '', 0, $ym("$last-03-20")], ["Angebot Tor $last-03.pdf", '', 0, $ym("$last-03-02")]], "Angebot Tor $last-03.pdf"], ['The offer from March ' . ($last - 1), [['Angebot Meier Tor.pdf', '', 0, $ym(($last - 1) . '-03-10')]], 'Angebot Meier Tor.pdf'],
	['Können wir morgen kommen', [['Wer kann morgen kommen.md', '', 2]], ''], ['Das Projekt braucht ein neues Team', [['Projekt Team Kontakte.xlsx', '', 2]], ''], ['Meine Bedingungen sind klar', [['Allgemeine Geschäftsbedingungen.pdf', '', 2]], ''],
] as [$said, $files, $want]) { $got = $one($said, $files); $is($got === $want, $said, "got “{$got}”"); }
$is(count(F::match(F::words('Laternen Hafen'), F::index([['id' => 1, 'name' => 'Laternen Hafen Mole.pdf', 'dir' => '', 'at' => $now, 'size' => 1, 'mime' => '']]), $now, false, true)) === 0, 'two words of different sentences are not enough');
// A badly named file is found by what stands in it, when a paper is spoken of.
$in = [['scan0012.pdf', 'Rechnung Nr. 4471 Dachdeckerei Hollmann. Reparatur der Dachrinne am Vereinsheim, zahlbar bis Freitag.'], ['IMG_2231.pdf', 'Angebot. Getränkehandel Sievers bietet Limonade und Wasser für das Sommerfest an.'], ['Angebot Tor A.pdf', 'Angebot über ein Tor aus Stahl, verzinkt.'], ['Angebot Tor B.pdf', 'Angebot über ein Tor aus Holz, Eiche geölt.']];
$z = F::index(array_map(fn ($n, $i) => ['id' => $i + 1, 'name' => $n[0], 'dir' => $n[1], 'at' => $now - 9 * $day, 'size' => 9, 'mime' => ''], $zf = array_merge(array_map(fn ($x) => [$x[0], ''], $in), $fill), array_keys($zf)), array_combine([1, 2, 3, 4], array_map(fn ($x) => F::gist($x[1]), $in)));
foreach ([['Was stand in der Rechnung von Hollmann?', 'scan0012.pdf'], ['The invoice for the Dachrinne, please', 'scan0012.pdf'], ['Quanto costava la Limonade nel preventivo?', 'IMG_2231.pdf'], ['Im Angebot mit der Eiche war es billiger', 'Angebot Tor B.pdf'], ['Hollmann kommt am Freitag zur Reparatur', ''], ['Limonade und Wasser wären schön', ''], ['Wir müssen noch eine Rechnung schreiben', ''], ['Listen, Limonade und Wasser sind da', ''], ['Auf der anderen Seite steht ein Tor aus Stahl, verzinkt', ''], ['Excellent, Hollmann kommt zur Reparatur ans Vereinsheim', ''], ['Das Dokument mit der Dachrinne am Vereinsheim', 'scan0012.pdf'], ['Die Rechnung vom Februar von Hollmann', ''], ['Then the place is the Vereinsheim, the Dachrinne is fixed and the budget is three thousand', ''], ['Unser Programm: Limonade und Wasser für alle', '']] as [$said, $want]) { $m = F::match(F::words($said), $z, $now); $got = $m ? $zf[$m[0][0]][0] : ''; $is($got === $want, $said, "got “{$got}”"); }
$o = F::index([['id' => 1, 'name' => "Angebot Tor $last-09.pdf", 'dir' => '', 'at' => $now, 'size' => 1, 'mime' => ''], ['id' => 2, 'name' => "Angebot Tor $last-03.pdf", 'dir' => '', 'at' => $now, 'size' => 1, 'mime' => ''], ...array_map(fn ($i) => ['id' => 9 + $i, 'name' => "Letter $i.docx", 'dir' => '', 'at' => $now, 'size' => 1, 'mime' => ''], range(1, 60))], [1 => F::gist('Angebot. Lichttechnik und Bühne')]);
$is((F::match(F::words('Was kostet die Lichttechnik im Angebot vom März?'), $o, $now)[0][0] ?? -1) === 1, 'the month that was said beats what stands inside');
$is(!str_contains(F::gist('A trip to Lisbon. In order to rest we sat by the sea'), '#') && str_starts_with(F::gist('Read the order for the garden'), '#11'), '“in order to” is no order');
$is(!str_contains(F::gist('Geheim 12345 IBAN DE12 und noch ein Satz'), '12345') && str_starts_with(F::gist('Rechnung Nr. 5'), '#1'), 'numbers are not kept');
$big = []; for ($i = 0; $i < 1500; $i++) { $big[] = ['id' => $i, 'name' => 'Paper ' . substr(md5((string)$i), 0, 9) . ' ' . substr(md5("b$i"), 0, 7) . '.pdf', 'dir' => 'Some folder', 'at' => $now, 'size' => 1, 'mime' => '']; }
$b = F::index($big); $s = microtime(true); F::match(F::words(str_repeat('somebody talks about many different things while the machine compares ', 3)), $b, $now); $ms = (microtime(true) - $s) * 1000; $is($ms < 250, 'quick with 1500 files', round($ms) . ' ms'); echo round($ms), " ms\n";
echo "FAILED $bad\n"; exit($bad ? 1 : 0);

<?php

declare(strict_types=1);
/**
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

namespace OCA\RoundTable\Service;

use OC\Files\Search\SearchBinaryOperator;
use OC\Files\Search\SearchComparison;
use OC\Files\Search\SearchOrder;
use OC\Files\Search\SearchQuery;
use OCA\RoundTable\Exception\Refused;
use OCP\Files\File;
use OCP\Files\Folder;
use OCP\Files\IRootFolder;
use OCP\ICacheFactory;
use OCP\IConfig;
use OCP\IUserManager;
use Psr\Log\LoggerInterface;

/**
 * "As in the offer from March …": finds the document somebody is talking about, among the files of the one who asks. It compares what was said
 * with the names, folders and days of the files. No AI is asked, and nothing of it leaves this server.
 */
class FinderService {
	/** How far back it listens, in seconds, and how many sentences. */
	private const EAR = 45;
	private const LINES = 3;
	/** Where words are only written down some minutes later. */
	private const EAR_SLOW = 900;
	private const MOST = 1500;
	/** Without a memory cache the files are looked up each time, so only the latest. */
	private const FEW = 200;
	private const FRESH = 90;
	/** So many papers are known by what stands in them, up to this size. */
	private const DEEP = 300;
	private const HEAVY = 10_000_000;
	private const KINDS = ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
		'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'application/vnd.oasis.opendocument.text', 'application/vnd.oasis.opendocument.spreadsheet',
		'application/vnd.oasis.opendocument.presentation', 'text/csv', 'text/markdown', 'text/plain'];

	/** Words for the same kind of paper, in the languages people mix. */
	private const SAME = [
		['angebot', 'offerte', 'offerta', 'offer', 'quote', 'quotation', 'preventivo', 'preventivi', 'devis', 'oferta', 'kostenvoranschlag'],
		['rechnung', 'invoice', 'fattura', 'fatture', 'facture', 'factura', 'factuur'],
		['vertrag', 'vertraege', 'vertrage', 'contract', 'contratto', 'contratti', 'contrat', 'contrato', 'agreement', 'vereinbarung', 'accordo'],
		['budget', 'haushalt', 'bilancio', 'kostenplan', 'presupuesto', 'begroting'],
		['zeitplan', 'schedule', 'timetable', 'calendario', 'planning', 'cronoprogramma', 'terminplan'],
		['protokoll', 'verbale', 'minutes', 'proces', 'acta', 'notulen'],
		['praesentation', 'prasentation', 'presentation', 'presentazione', 'folien', 'slides', 'presentacion'],
		['bericht', 'report', 'relazione', 'rapport', 'rapporto', 'informe'],
		['programm', 'program', 'programme', 'programma', 'programa'],
		['preisliste', 'pricelist', 'listino', 'preise', 'prices', 'prezzi', 'tarif', 'tarife'],
		['lebenslauf', 'resume', 'curriculum'],
		['bestellung', 'order', 'ordine', 'commande', 'pedido', 'bestelling'],
	];
	/** Said about papers, not a name for one of them. */
	private const CUE = '/^(datei|dokument|unterlage|anhang|tabelle|pdf|excel|word|file|document|sheet|spreadsheet|attachment|allegat|document|foglio|tabell|fichier|archivo|bestand|liste|lista|list$|paper$|seite|pagina|page$)/';
	/** With one of these a paper is certainly meant: not “listen”, “excellent” or “on the other side”. */
	private const PAPER = '/^(datei(en)?|dokument(e|en|s)?|unterlagen?|anhang|pdfs?|files?|documents?|attachments?|spreadsheets?|allegat[oi]|document[oi]|foglio|fichiers?|archivos?|tabellen?|excel)$/';
	/** In a name they say nothing. */
	private const DULL = ['final' => 1, 'finale' => 1, 'version' => 1, 'versione' => 1, 'copy' => 1, 'kopie' => 1, 'copia' => 1, 'scan' => 1, 'document' => 1, 'dokument' => 1, 'documento' => 1, 'file' => 1, 'datei' => 1, 'draft' => 1, 'entwurf' => 1, 'bozza' => 1, 'neue' => 1, 'nuovo' => 1, 'round' => 1, 'table' => 1, 'documents' => 1, 'dokumente' => 1, 'documenti' => 1, 'readme' => 1];
	/** Words of every day, as words() writes them. */
	private const EMPTY = ['abend' => 1, 'actually' => 1, 'after' => 1, 'again' => 1, 'aller' => 1, 'alles' => 1, 'altra' => 1, 'altre' => 1, 'altri' => 1, 'altro' => 1, 'always' => 1, 'andare' => 1, 'andere' => 1, 'anderen' => 1, 'annee' => 1, 'anni' => 1, 'anno' => 1, 'another' => 1, 'antes' => 1, 'apres' => 1, 'aujourd' => 1, 'autre' => 1, 'autres' => 1, 'avant' => 1, 'back' => 1, 'beaucoup' => 1, 'because' => 1, 'before' => 1, 'beim' => 1, 'bene' => 1, 'bien' => 1, 'bitte' => 1, 'bueno' => 1, 'buongiorno' => 1, 'come' => 1, 'comes' => 1, 'cosi' => 1, 'danke' => 1, 'dein' => 1, 'deine' => 1, 'deinen' => 1, 'deiner' => 1, 'demain' => 1, 'denn' => 1, 'despues' => 1, 'detto' => 1, 'deve' => 1, 'devo' => 1, 'devono' => 1, 'dice' => 1, 'dire' => 1, 'doch' => 1, 'domani' => 1, 'dopo' => 1, 'eigentlich' => 1, 'esatto' => 1, 'etre' => 1, 'etwas' => 1, 'euch' => 1, 'euer' => 1, 'eure' => 1, 'even' => 1, 'every' => 1, 'everybody' => 1, 'everything' => 1, 'exactly' => 1, 'faire' => 1, 'fait' => 1, 'fatto' => 1, 'forse' => 1, 'fur' => 1, 'ganze' => 1, 'ganzen' => 1, 'gehen' => 1, 'gehort' => 1, 'geht' => 1, 'genau' => 1, 'gerade' => 1, 'gestern' => 1, 'gia' => 1, 'gibt' => 1, 'going' => 1, 'good' => 1, 'gracias' => 1, 'grazie' => 1, 'great' => 1, 'gut' => 1, 'guten' => 1, 'habe' => 1, 'hacer' => 1, 'hast' => 1, 'hatte' => 1, 'hatten' => 1, 'here' => 1, 'heute' => 1, 'hier' => 1, 'hoy' => 1, 'ieri' => 1, 'ihre' => 1, 'ihren' => 1, 'immer' => 1, 'into' => 1, 'jahr' => 1, 'jahre' => 1, 'kann' => 1, 'know' => 1, 'kommen' => 1, 'kommt' => 1, 'konnen' => 1, 'konnte' => 1, 'konnten' => 1, 'leur' => 1, 'like' => 1, 'look' => 1, 'looks' => 1, 'loro' => 1, 'macht' => 1, 'made' => 1, 'mai' => 1, 'make' => 1, 'makes' => 1, 'manana' => 1, 'many' => 1, 'maybe' => 1, 'mein' => 1, 'meine' => 1, 'meinen' => 1, 'meiner' => 1, 'merci' => 1, 'mese' => 1, 'mochte' => 1, 'mochten' => 1, 'mois' => 1, 'molti' => 1, 'molto' => 1, 'monat' => 1, 'month' => 1, 'morgen' => 1, 'morning' => 1, 'much' => 1, 'mucho' => 1, 'muss' => 1, 'mussen' => 1, 'musst' => 1, 'musste' => 1, 'nach' => 1, 'nada' => 1, 'natuerlich' => 1, 'naturlich' => 1, 'need' => 1, 'needs' => 1, 'neue' => 1, 'neuen' => 1, 'neuer' => 1, 'neues' => 1, 'nichts' => 1, 'niente' => 1, 'nostra' => 1, 'nostro' => 1, 'nothing' => 1, 'notre' => 1, 'nouveau' => 1, 'nouvelle' => 1, 'nuevo' => 1, 'nuova' => 1, 'nuove' => 1, 'nuovi' => 1, 'nuovo' => 1, 'oggi' => 1, 'only' => 1, 'other' => 1, 'otro' => 1, 'over' => 1, 'perche' => 1, 'pero' => 1, 'peut' => 1, 'piu' => 1, 'please' => 1, 'posso' => 1, 'prima' => 1, 'puoi' => 1, 'qualcosa' => 1, 'qui' => 1, 'rien' => 1, 'right' => 1, 'sagen' => 1, 'sagt' => 1, 'said' => 1, 'sapere' => 1, 'says' => 1, 'sehr' => 1, 'sein' => 1, 'seine' => 1, 'seinen' => 1, 'seiner' => 1, 'semaine' => 1, 'semana' => 1, 'sempre' => 1, 'settimana' => 1, 'siempre' => 1, 'soll' => 1, 'something' => 1, 'still' => 1, 'take' => 1, 'takes' => 1, 'tell' => 1, 'tempo' => 1, 'temps' => 1, 'thank' => 1, 'thanks' => 1, 'time' => 1, 'today' => 1, 'tomorrow' => 1, 'toujours' => 1, 'tous' => 1, 'tout' => 1, 'toute' => 1, 'tutte' => 1, 'tutti' => 1, 'tutto' => 1, 'uber' => 1, 'unserem' => 1, 'unseren' => 1, 'unserer' => 1, 'venire' => 1, 'very' => 1, 'viel' => 1, 'viele' => 1, 'vielleicht' => 1, 'viene' => 1, 'voglio' => 1, 'vorrei' => 1, 'vostro' => 1, 'votre' => 1, 'vuole' => 1, 'want' => 1, 'ware' => 1, 'waren' => 1, 'week' => 1, 'weeks' => 1, 'weiss' => 1, 'well' => 1, 'where' => 1, 'whole' => 1, 'wieder' => 1, 'will' => 1, 'wissen' => 1, 'woche' => 1, 'wochen' => 1, 'wollen' => 1, 'wurde' => 1, 'wurden' => 1, 'year' => 1, 'years' => 1, 'yesterday' => 1, 'zeit' => 1];
	/** Said in every meeting: two of these together do not name a paper yet. */
	private const COMMON = ['anruf' => 1, 'appunti' => 1, 'arbeit' => 1, 'azienda' => 1, 'besprechung' => 1, 'bilder' => 1, 'call' => 1, 'casa' => 1, 'client' => 1, 'clienti' => 1, 'company' => 1, 'contacts' => 1, 'contatti' => 1, 'customer' => 1, 'domanda' => 1, 'firma' => 1, 'foto' => 1, 'fotos' => 1, 'frage' => 1, 'fragen' => 1, 'group' => 1, 'groupe' => 1, 'grupo' => 1, 'gruppe' => 1, 'gruppo' => 1, 'haus' => 1, 'house' => 1, 'idea' => 1, 'ideas' => 1, 'idee' => 1, 'ideen' => 1, 'info' => 1, 'infos' => 1, 'kontakte' => 1, 'kunde' => 1, 'kunden' => 1, 'lavoro' => 1, 'list' => 1, 'lista' => 1, 'liste' => 1, 'meeting' => 1, 'note' => 1, 'notes' => 1, 'notizen' => 1, 'part' => 1, 'parte' => 1, 'photo' => 1, 'photos' => 1, 'piano' => 1, 'plan' => 1, 'plane' => 1, 'plans' => 1, 'point' => 1, 'points' => 1, 'problem' => 1, 'problema' => 1, 'probleme' => 1, 'progetti' => 1, 'progetto' => 1, 'project' => 1, 'projects' => 1, 'projekt' => 1, 'projekte' => 1, 'projet' => 1, 'proyecto' => 1, 'punkt' => 1, 'punkte' => 1, 'question' => 1, 'questions' => 1, 'reunion' => 1, 'riunione' => 1, 'team' => 1, 'teams' => 1, 'teil' => 1, 'termin' => 1, 'termine' => 1, 'test' => 1, 'thema' => 1, 'themen' => 1, 'topic' => 1, 'topics' => 1, 'travail' => 1, 'treffen' => 1, 'work' => 1];
	/** These are papers only with an article: “the order”, but not “in order to”. */
	private const MAYBE = '/^(orders?|resumes?|minutes|offers?|planning|reports?|quotes?|programs?|programmes?|schedules?|ordine|rapporto?|proces|accordo|haushalt|acta|commande|prices)$/';
	private const ARTICLE = '/^(the|a|an|our|your|their|his|her|my|which|il|l|un|una|lo|nell|dell|sull|all|dall|le|la|du|der|den|dem|das|ein|einen|im|el|tu|su)$/';
	private const MONTHS = [1 => 'january|januar|gennaio|janvier|enero', 2 => 'february|februar|febbraio|fevrier|febrero', 3 => 'march|maerz|marz|marzo|mars|maart', 4 => 'april|aprile|avril|abril', 5 => 'may|mai|maggio|mayo', 6 => 'june|juni|giugno|juin|junio',
		7 => 'july|juli|luglio|juillet|julio', 8 => 'august|agosto|aout|augustus', 9 => 'september|settembre|septembre|septiembre', 10 => 'october|oktober|ottobre|octobre|octubre', 11 => 'november|novembre|noviembre', 12 => 'december|dezember|dicembre|decembre|diciembre'];

	public function __construct(
		private Db $db,
		private IRootFolder $root,
		private FileService $files,
		private IUserManager $users,
		private ICacheFactory $caches,
		private IConfig $config,
		private SpeechService $speech,
		private MinutesService $minutes,
		private LoggerInterface $logger,
	) {
	}

	/** Small letters without accents, word by word. @return list<string> */
	public static function words(string $text): array {
		$text = preg_replace('/(?<=\p{Ll})(?=\p{Lu})/u', ' ', $text) ?? '';
		$text = strtr(mb_strtolower($text), ['ä' => 'a', 'ö' => 'o', 'ü' => 'u', 'ß' => 'ss', 'à' => 'a', 'á' => 'a', 'â' => 'a', 'ã' => 'a', 'å' => 'a', 'è' => 'e', 'é' => 'e', 'ê' => 'e', 'ë' => 'e', 'ì' => 'i', 'í' => 'i', 'î' => 'i', 'ï' => 'i', 'ò' => 'o', 'ó' => 'o', 'ô' => 'o', 'õ' => 'o', 'ù' => 'u', 'ú' => 'u', 'û' => 'u', 'ç' => 'c', 'ñ' => 'n']);
		return preg_split('/[^\p{L}\p{N}]+/u', $text, -1, PREG_SPLIT_NO_EMPTY) ?: [];
	}

	private static function kind(string $w): int {
		static $of = null;
		if ($of === null) {
			$of = [];
			foreach (self::SAME as $i => $all) {
				foreach ($all as $x) {
					$of[$x] = $i;
				}
			}
		}
		foreach ([$w, preg_replace('/(en|es|e|s|n|i)$/', '', $w)] as $x) {
			if (isset($of[$x])) {
				return $of[$x];
			}
		}
		return -1;
	}

	/** Is this the same word, perhaps with another ending, inside a longer one, or in another language? */
	public static function alike(string $a, string $b): bool {
		if ($a === $b) {
			return true;
		}
		if (ctype_digit($a) || ctype_digit($b)) {
			return false;
		}
		$short = min(strlen($a), strlen($b));
		if ($short >= 4) {
			$same = strspn($a ^ $b, "\0");
			if ($same >= max(4, $short - 1) && abs(strlen($a) - strlen($b)) <= ($same === $short ? 3 : 2)) {
				return true;
			}
			// A word of its own at the beginning or the end of a long one, not any letters in the middle.
			[$l, $s] = strlen($a) > strlen($b) ? [$a, $b] : [$b, $a];
			if (($short >= 5 && str_starts_with($l, $s)) || ($short >= 6 && str_ends_with($l, $s))) {
				return true;
			}
		}
		$k = self::kind($a);
		return $k >= 0 && $k === self::kind($b);
	}

	/** The part of a word that stays the same, for looking it up at once. @return list<string> */
	private static function stem(string $w): array {
		$cut = fn (string $x) => mb_strlen($x) >= 7 ? mb_substr($x, 0, 6) : (preg_replace('/(?<=...)(en|e|n|i|o|a)$/', '', $x) ?? $x);
		return array_values(array_unique([$cut($w), $cut(preg_replace('/(?<=...)s$/', '', $w) ?? $w)]));
	}

	/** The words worth keeping of what stands in a paper, and first of all what kind of paper it says it is. */
	public static function gist(string $text): string {
		$words = self::words(mb_substr($text, 0, 60000));
		$all = array_values(array_filter($words, fn ($w) => mb_strlen($w) >= 4 && mb_strlen($w) <= 30 && !preg_match('/\d/', $w)));
		$kinds = [];
		foreach (array_slice($words, 0, 60) as $i => $w) {
			if (($k = self::kind($w)) >= 0 && ($i === 0 || !preg_match(self::MAYBE, $w) || preg_match(self::ARTICLE, $words[$i - 1]))) {
				$kinds['#' . $k] = true;
			}
		}
		$count = array_count_values(array_filter($all, fn ($w) => self::telling($w)));
		$first = array_slice($count, 0, 130, true);
		$rest = array_diff_key($count, $first);
		arsort($rest);
		return implode(' ', array_map('strval', array_merge(array_keys($kinds), array_keys($first), array_slice(array_keys($rest), 0, 130))));
	}

	/** What the files of somebody are called, ready to be compared. @param list<array{id:int,name:string,dir:string,at:int,size:int,mime:string}> $files
	 * @param array<int,string> $gists what stands in them, see gist(), by the id of the file */
	public static function index(array $files, array $gists = []): array {
		$vocabulary = $text = [];
		foreach ($files as $i => $f) {
			$stem = preg_replace('/\.[A-Za-z0-9]{1,8}$/', '', $f['name']) ?? $f['name'];
			$own = array_values(array_unique(array_filter(self::words($stem), fn ($w) => !isset(self::DULL[$w]) && (mb_strlen($w) >= 4 && !ctype_digit($w)))));
			foreach ($own as $w) {
				$vocabulary[$w][$i] = 2;
			}
			foreach (self::words(basename($f['dir'])) as $w) {
				if (mb_strlen($w) >= 4 && !ctype_digit($w) && !isset(self::DULL[$w])) {
					$vocabulary[$w][$i] ??= 1;
				}
			}
			$files[$i]['own'] = count($own);
			foreach (explode(' ', $gists[$f['id']] ?? '') as $w) {
				foreach ($w === '' ? [] : ($w[0] === '#' ? [$w] : self::stem($w)) as $x) {
					$text[$x][$i] = 1;
				}
			}
		}
		return ['files' => $files, 'words' => $vocabulary, 'text' => $text];
	}

	/** Days somebody mentions: a month, a year, yesterday, last week. @param list<string> $said */
	private static function days(array $said, int $now, \DateTimeZone $zone): array {
		$out = ['month' => 0, 'year' => 0, 'from' => 0, 'to' => 0];
		$text = ' ' . implode(' ', $said) . ' ';
		foreach (self::MONTHS as $m => $names) {
			if ($m === 5) { // “mai” is never in Italian, “may” is no month most of the time
				$names = 'maggio|mayo|(?<= im | vom | am | ende | anfang | mitte | seit | en | de | du | fin )mai|mai(?= 20\d\d )|(?<= in | from | of | last | since )may|may(?= 20\d\d )';
			}
			if (preg_match('/ (' . $names . ') /', $text)) {
				$out['month'] = $m;
			}
		}
		if (preg_match('/ (20[0-4]\d) /', $text, $y)) {
			$out['year'] = (int)$y[1];
		}
		$midnight = (new \DateTimeImmutable('@' . $now))->setTimezone($zone)->setTime(0, 0);
		$today = $midnight->getTimestamp();
		if (preg_match('/ (yesterday|gestern|ieri|d hier|hier soir|ayer|gisteren) /', $text)) {
			[$out['from'], $out['to']] = [$midnight->modify('-1 day')->getTimestamp(), $today];
		} elseif (preg_match('/ (last week|letzten? woche|vorige woche|settimana scorsa|scorsa settimana|semaine derniere|semana pasada|vorige week) /', $text)) {
			[$out['from'], $out['to']] = [$today - 14 * 86400, $today];
		}
		return $out;
	}

	private static function dated(array $f, array $d, int $now, \DateTimeZone $zone): int {
		if ($d['from'] > 0) {
			return $f['at'] >= $d['from'] && $f['at'] < $d['to'] ? 3 : 0;
		}
		if ($d['month'] === 0 && $d['year'] === 0) {
			return 0;
		}
		$name = implode(' ', self::words($f['name']));
		$at = (new \DateTimeImmutable('@' . $f['at']))->setTimezone($zone);
		$years = preg_match_all('/(?<!\d)(20[0-4]\d)(?=$| |\d\d( |$)|\d{4}( |$))/', $name, $y) ? array_map('intval', $y[1]) : [];
		if ($d['month'] === 0) { // half of all files were changed this year, so only a name counts
			return in_array($d['year'], $years, true) ? 4 : 0;
		}
		if ($d['year'] > 0 && !in_array($d['year'], $years ?: [(int)$at->format('Y')], true)) {
			return 0;
		}
		// The day in the name says more than the day somebody last touched the file.
		$months = [];
		if (preg_match_all('/(?<!\d)20[0-4]\d ?(0[1-9]|1[0-2])(?=$| |\d\d( |$))/', $name, $m) || preg_match_all('/(?:^| )(0[1-9]|1[0-2]) 20[0-4]\d(?= |$)/', $name, $m)) {
			$months = array_map('intval', $m[1]);
		}
		foreach (self::MONTHS as $k => $names) {
			if (preg_match('/(^| )(' . $names . ')( |$)/', $name)) {
				$months[] = $k;
			}
		}
		if ($months) {
			return in_array($d['month'], $months, true) ? 4 : 0;
		}
		return (int)$at->format('n') === $d['month'] && ($d['year'] > 0 || $f['at'] > $now - 400 * 86400) ? 3 : 0;
	}

	/**
	 * The files that are meant, best first. One word in common is not enough by itself: it takes a second one, a day, or a name that was said as a whole.
	 * @param list<string> $said words, see words()
	 * @param bool $apart the words come from more than one sentence
	 * @return list<array{0:int,1:float}> number of the file and how well it fits
	 */
	public static function match(array $said, array $index, int $now, bool $asked = false, bool $apart = false, ?\DateTimeZone $zone = null): array {
		$zone ??= new \DateTimeZone('UTC');
		$files = $index['files'];
		$heard = [];
		foreach ($said as $k => $w) {
			if (!$asked && preg_match(self::MAYBE, $w) && !preg_match(self::ARTICLE, $said[$k - 1] ?? '')) {
				continue;
			}
			if (mb_strlen($w) >= ($asked ? 3 : 4) && !ctype_digit($w) && ($asked || self::telling($w))) {
				$heard[$w] = true;
			}
		}
		$cue = $asked || array_filter($said, fn ($w) => preg_match(self::CUE, $w) === 1) !== [];
		$hits = $where = [];
		foreach ($index['words'] as $word => $in) {
			$word = (string)$word;
			foreach ($heard as $w => $_) {
				if (self::alike((string)$w, $word) || ($asked && str_starts_with($word, (string)$w))) {
					$weight = log(1 + count($files) / count($in));
					foreach ($in as $i => $place) {
						$hits[$i][$word] = [$place, $weight, count($in), (string)$w];
					}
					break;
				}
			}
		}
		// What stands inside: a word many of the papers contain says nothing about one of them.
		$inside = $sort = [];
		$rare = max(3, (int)(count($files) * .15));
		foreach (array_keys($heard) as $w) {
			$w = (string)$w;
			if (($k = self::kind($w)) >= 0) {
				foreach ($index['text']['#' . $k] ?? [] as $i => $_) {
					$sort[$i] = true;
				}
				continue;
			}
			if (isset(self::COMMON[$w]) || preg_match(self::CUE, $w) || preg_match('/^(' . implode('|', self::MONTHS) . ')$/', $w)) {
				continue;
			}
			foreach (self::stem($w) as $x) {
				$in = $index['text'][$x] ?? [];
				if ($in && ($asked || count($in) <= $rare)) {
					foreach ($in as $i => $_) {
						$inside[$i][$w] = log(1 + count($files) / count($in));
					}
				}
			}
		}
		foreach ($inside + $sort as $i => $_) {
			$hits[$i] ??= [];
		}
		$told = array_filter($said, fn ($w) => preg_match(self::PAPER, $w)) !== [];
		$sorts = array_diff(array_unique(array_map(fn ($w) => self::kind((string)$w), array_keys($heard))), [-1]);
		// A budget, a schedule, a programme or prices are talked about without a paper in mind: that takes one more word.
		$firm = array_diff($sorts, [3, 4, 8, 9]) !== [];
		$days = self::days($said, $now, $zone);
		$when = $days['month'] || $days['year'] || $days['from'];
		$out = [];
		foreach ($hits as $i => $h) {
			$name = array_filter($h, fn ($x) => $x[0] === 2);
			$heardOf = array_unique(array_column($name, 3)); // "harbour" said once does not count twice
			$n = count($heardOf);
			$folder = count(array_filter($h, fn ($x) => $x[0] === 1 && !in_array($x[3], $heardOf, true)));
			$dated = self::dated($files[$i], $days, $now, $zone);
			$strong = count(array_filter($heardOf, fn ($w) => !isset(self::COMMON[$w])));
			$whole = $files[$i]['own'] > 0 && count($name) >= $files[$i]['own'];
			$one = $name ? reset($name) : [0, 0, 99, ''];
			$paper = array_filter($heardOf, fn ($w) => self::kind($w) >= 0) !== [];
			$more = array_diff_key($inside[$i] ?? [], array_flip(array_map('strval', $heardOf)));
			$deep = count($more);
			// Words inside a paper only count when a paper was spoken of.
			$found = !$apart && ($dated || !$when) && ((isset($sort[$i]) && $deep >= ($firm || $told ? 1 : 2)) || ($told && $deep >= ($n >= 1 ? 1 : 2)) || ($sorts && $n >= 1 && $deep >= 1 && $paper));
			if (!$name && !$asked && !$found) {
				continue;
			}
			if (!$asked && !$found && $n === 1 && preg_match(self::CUE, $one[3])) { // "a list" is any list
				continue;
			}
			if (!($asked || $found || ($n >= 2 && ($cue || $paper || ($strong >= 2 && !$apart))) || ($name && $dated) || ($folder > 0 && ($cue || $paper)) || ($whole && ($cue || $paper) && $one[2] <= 3))) {
				continue;
			}
			$score = array_sum(array_map(fn ($x) => $x[1] * ($x[0] === 2 ? 1 : .4), $h)) + $dated + ($whole ? 1 : 0) + .7 * array_sum($more) + (isset($sort[$i]) ? 1 : 0) + ($found ? 3 : 0) - ($dated === 0 && $when ? 9 : 0); // “from March” counts more than what stands inside
			$out[] = [$i, $score];
		}
		usort($out, fn ($a, $b) => $b[1] <=> $a[1] ?: $files[$b[0]]['at'] <=> $files[$a[0]]['at']);
		return $out;
	}

	/** The documents of somebody, the latest first. Asked anew every few minutes. */
	private function mine(string $uid, bool $anew = false): array {
		if (!$this->caches->isAvailable()) {
			return self::index($this->list($uid, self::FEW), array_column($this->db->all('rtv_papers', ['uid' => $uid], 'at', true, self::FEW), 'words', 'file_id'));
		}
		$cache = $this->caches->createDistributed('roundtable-finder');
		$key = hash('sha256', $uid);
		$x = $anew ? null : $cache->get($key);
		if (!is_array($x) || !isset($x['files'], $x['words'])) {
			$x = self::index($this->list($uid, self::MOST), array_column($this->db->all('rtv_papers', ['uid' => $uid]), 'words', 'file_id'));
			$cache->set($key, $x, self::FRESH);
		}
		return $x;
	}

	private function list(string $uid, int $most): array {
		$home = $this->root->getUserFolder($uid);
		try {
			$kinds = array_map(fn ($m) => new SearchComparison('eq', 'mimetype', $m), self::KINDS);
			$found = $home->search(new SearchQuery(new SearchBinaryOperator('or', $kinds), $most, 0, [new SearchOrder('desc', 'mtime')], $this->users->get($uid)));
		} catch (\Throwable $e) { // these classes belong to the inside of Nextcloud and may change
			$this->logger->info('Round Table looks through the latest files only', ['app' => 'roundtable', 'exception' => $e]);
			$found = $home->getRecent(300);
		}
		// Empty forms are not what anybody talks about.
		$forms = '/' . trim($this->config->getUserValue($uid, 'core', 'templateDirectory', ''), '/') . '/';
		$out = [];
		foreach ($found as $n) {
			$path = $home->getRelativePath($n->getPath());
			if ($n instanceof Folder || $path === null || str_contains($path, '/.') || ($forms !== '//' && str_starts_with($path, $forms)) || !in_array($n->getMimetype(), self::KINDS, true) || $n->getSize() === 0) {
				continue;
			}
			$out[] = ['id' => $n->getId(), 'name' => $n->getName(), 'dir' => trim(dirname($path), '/.'), 'at' => $n->getMTime(), 'size' => (int)$n->getSize(), 'mime' => $n->getMimetype()];
		}
		return $out;
	}

	public function on(string $uid): bool {
		return $this->config->getUserValue($uid, 'roundtable', 'finder', 'on') !== 'off';
	}

	/** Switched off, it also forgets what it knows about the papers. */
	public function switch(string $uid, bool $on): void {
		$this->config->setUserValue($uid, 'roundtable', 'finder', $on ? 'on' : 'off');
		if (!$on) {
			$this->db->delete('rtv_papers', ['uid' => $uid]);
			$this->caches->createDistributed('roundtable-finder')->remove(hash('sha256', $uid));
		}
	}

	/** Forgets the words of papers that are gone, and all of them when it is switched off. @return array{0:list<array>,1:array<int,array>} the papers there are and what is known */
	public function tidy(string $uid): array {
		if (!$this->on($uid)) {
			$this->db->delete('rtv_papers', ['uid' => $uid]);
			return [[], []];
		}
		$files = array_slice($this->mine($uid, true)['files'], 0, self::DEEP);
		// What was written down in a meeting holds the very words that are said again: it would always win. By name it is still found.
		$ids = array_column($files, 'id');
		$ours = array_flip([...array_column($this->db->all('rtv_calls', ['transcript_file' => $ids]), 'transcript_file'), ...array_column($this->db->all('rtv_calls', ['minutes_file' => $ids]), 'minutes_file')]);
		// Those of rooms that are gone have no call any more, but they still carry their name.
		$files = array_values(array_filter($files, fn ($f) => !isset($ours[$f['id']]) && !preg_match('/^\d{4}-\d\d-\d\d \d\d\.\d\d .+\.md$/u', $f['name'])));
		$known = array_column($this->db->all('rtv_papers', ['uid' => $uid]), null, 'file_id');
		foreach (array_chunk(array_values(array_diff(array_keys($known), array_column($files, 'id'))), 500) as $ids) {
			$this->db->delete('rtv_papers', ['uid' => $uid, 'file_id' => $ids]);
		}
		return [$files, $known];
	}

	/** Everybody has their turn now and then, also those who only come with the phone. One account each time keeps it cheap. */
	public function sweep(): void {
		$last = $this->db->all('rtv_papers', ['id' => ['>', 0]], 'id', true, 1)[0]['id'] ?? 0;
		$one = $last ? $this->db->all('rtv_papers', ['id' => ['>', random_int(0, $last - 1)]], 'id', false, 1) : [];
		if ($one) {
			$this->tidy($one[0]['uid']);
		}
	}

	/** Papers whose words are not known yet, the latest first. The browser of the one they belong to reads them. */
	public function todo(string $uid): array {
		[$files, $known] = $this->tidy($uid);
		// One that is being worked on is read again when it has been left alone for half an hour.
		$new = array_filter($files, fn ($f) => $f['size'] <= self::HEAVY && (!isset($known[$f['id']]) || ($known[$f['id']]['at'] !== $f['at'] && $f['at'] < time() - 1800)));
		return array_map(fn ($f) => self::view($f), array_slice(array_values($new), 0, 60));
	}

	/** @param int $at the version that was read: if there is a newer one by now, that is read as well */
	public function learn(string $uid, int $id, string $text, int $at): void {
		if (!$this->on($uid)) {
			throw new Refused('not_now', 409);
		}
		try {
			$this->files->find($uid, $id);
		} catch (Refused $e) {
			// Among the papers, but not to be passed on: it is remembered without words, so that nobody asks for it again.
			if (!in_array($id, array_column($this->mine($uid)['files'], 'id'), true)) {
				throw $e;
			}
			$text = '';
		}
		$set = ['at' => $at, 'words' => self::gist($text)];
		if ($this->db->update('rtv_papers', $set, ['uid' => $uid, 'file_id' => $id]) === 0) {
			$this->db->insertNew('rtv_papers', ['uid' => $uid, 'file_id' => $id] + $set);
		}
		// Switched off on another device in this very moment?
		\OCP\Server::get(\OCP\Config\IUserConfig::class)->clearCache($uid);
		if (!$this->on($uid)) {
			$this->db->delete('rtv_papers', ['uid' => $uid]);
		}
	}

	public function own(string $uid, int $id): File {
		return $this->files->find($uid, $id);
	}

	private static function view(array $f): array {
		return ['id' => $f['id'], 'name' => $f['name'], 'dir' => $f['dir'], 'at' => $f['at'], 'size' => $f['size'], 'mime' => $f['mime']];
	}

	/** Words that say something. */
	private static function telling(string $w): bool {
		return !isset(self::EMPTY[$w]) && MemoryService::stems($w) !== [];
	}

	/** Still there, and allowed to be shown to others: then with the name it has now. */
	private function there(string $uid, array $f): ?array {
		try {
			$n = $this->files->find($uid, $f['id']);
			return self::view(['name' => $n->getName(), 'size' => (int)$n->getSize(), 'at' => $n->getMTime()] + $f);
		} catch (Refused) {
			return null;
		}
	}

	/**
	 * The document that was just talked about. Null when none was meant.
	 * @param list<int> $not files that need not be shown (again)
	 */
	public function hear(Actor $me, array $call, array $not): ?array {
		$lines = array_values(array_filter($this->db->all('rtv_lines', ['call_id' => $call['id'], 'state' => ['ok', 'draft', 'better'], 'at' => ['>', time() - ($this->speech->isLive() ? self::EAR : self::EAR_SLOW)]], 'at', true, self::LINES), fn ($l) => $l['body'] !== ''));
		if (!$lines) {
			return null;
		}
		$index = $this->mine($me->uid);
		$good = $said = $fits = [];
		// The last sentence counts most. Only when it does not say which one is meant, those before it help.
		$each = array_map(fn ($l) => self::words((string)$l['body']), $lines);
		$tries = [[$each[0], false]];
		for ($k = 2; $k <= count($each); $k++) {
			$tries[] = [array_merge(...array_reverse(array_slice($each, 0, $k))), true];
		}
		foreach (array_slice($each, 1) as $w) {
			$tries[] = [$w, false];
		}
		$zone = $this->minutes->zone($me->uid);
		foreach ($tries as [$said, $apart]) {
			if ($fits = self::match($said, $index, time(), false, $apart, $zone)) {
				break;
			}
		}
		foreach (array_slice($fits, 0, 12) as [$i]) {
			$f = $index['files'][$i];
			if (!in_array($f['id'], $not, true) && ($v = $this->there($me->uid, $f))) {
				$good[] = $v;
			} elseif (!$good && in_array($f['id'], $not, true)) {
				return null; // the best one was shown already, the next best is not what is meant
			}
			if (count($good) > 3) {
				break;
			}
		}
		if (!$good) {
			return null;
		}
		return array_shift($good) + ['others' => $good, 'words' => array_values(array_unique(array_filter($said, fn ($w) => self::telling($w))))];
	}

	/** Asked by hand. Without a word it is what was last in use. @return list<array> */
	public function search(Actor $me, string $q): array {
		$words = self::words($q);
		$index = $this->mine($me->uid, !$words); // whoever just opened the window finds what was saved a moment ago
		$order = $words ? array_column(self::match($words, $index, time(), true, false, $this->minutes->zone($me->uid)), 0) : array_keys($index['files']);
		$out = [];
		foreach (array_slice($order, 0, 60) as $i) {
			if (count($out) < 12 && ($v = $this->there($me->uid, $index['files'][$i]))) {
				$out[] = $v;
			}
		}
		return $out;
	}

	public function file(Actor $me, int $id): File {
		return $this->files->find($me->uid, $id);
	}
}

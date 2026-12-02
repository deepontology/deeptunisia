/**
 * The landing count gate.
 *
 * The Citizen Budget landing used to print the stored answer count at any
 * number. At one answer, the owner's own, "1 answer collected" read as a
 * failed study rather than one in the field. Below COUNT_DISPLAY_MIN the page
 * now prints no number and says there are not enough answers yet, in all three
 * locales; at the threshold the count and its note return unchanged.
 *
 * These checks pin the boundary at 99, 100 and null, and the copy each state
 * shows. The 300 valid answers that results need is a different rule and is not
 * touched here; the method section and the board copy keep their own checks.
 *
 * Usage: `npx tsx scripts/test-budget-count.ts`
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	COUNT_DISPLAY_MIN,
	countBadgeFor,
	countIsPublic,
	countNoteFor,
	landingCopy,
	type Locale
} from '../src/lib/budget-study/landing-copy.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const LOCALES: Locale[] = ['en', 'fr', 'ar'];

const PENDING: Record<Locale, string> = {
	en: 'Not enough answers yet',
	fr: 'Pas encore assez de réponses',
	ar: 'لا توجد إجابات كافية بعد'
};

let checks = 0;
let failures = 0;
function ok(name: string, pass: boolean, detail = '') {
	checks++;
	if (pass) console.log(`  ok    ${name}${detail ? ` — ${detail}` : ''}`);
	else {
		failures++;
		console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
	}
}

console.log('\n  ── one threshold ──\n');

ok('the display floor is 100 answers', COUNT_DISPLAY_MIN === 100, String(COUNT_DISPLAY_MIN));
ok('99 answers are hidden', countIsPublic(99) === false);
ok('100 answers are shown', countIsPublic(100) === true);
ok('one stored answer is hidden', countIsPublic(1) === false);
ok('a null count is hidden', countIsPublic(null) === false);

console.log('\n  ── 99, 100 and null, in every locale ──\n');

for (const locale of LOCALES) {
	const copy = landingCopy[locale];

	ok(
		`${locale}: the waiting note is the agreed sentence`,
		copy.countPending === PENDING[locale],
		copy.countPending
	);

	const at1 = countNoteFor(copy, 'accepting', 1);
	ok(`${locale}: 1 answer shows the waiting note`, at1 === copy.countPending, at1);
	ok(`${locale}: 1 answer prints no number`, !/\d/.test(at1), at1);
	ok(`${locale}: 1 answer draws no tally pill`, countBadgeFor(copy, 1) === null);

	const at99 = countNoteFor(copy, 'accepting', 99);
	ok(`${locale}: 99 answers show the waiting note`, at99 === copy.countPending, at99);
	ok(`${locale}: 99 answers print no number`, !/\d/.test(at99), at99);
	ok(`${locale}: 99 answers draw no tally pill`, countBadgeFor(copy, 99) === null);

	const at100 = countNoteFor(copy, 'accepting', 100);
	ok(`${locale}: 100 answers restore the count note`, at100 === copy.countNote(100), at100);
	ok(`${locale}: 100 answers print the number`, at100.includes('100'), at100);
	const badge = countBadgeFor(copy, 100);
	ok(
		`${locale}: 100 answers restore the tally pill`,
		badge?.label === '100' && badge.noun === copy.tally.answers,
		badge ? `${badge.label} ${badge.noun}` : 'none'
	);

	const unknown = countNoteFor(copy, 'accepting', null);
	ok(`${locale}: a null count is admitted, not numbered`, unknown === copy.countUnknown, unknown);
	ok(`${locale}: a null count prints no number`, !/\d/.test(unknown), unknown);
	ok(`${locale}: a null count draws no tally pill`, countBadgeFor(copy, null) === null);

	ok(
		`${locale}: paused and design keep their own notes`,
		countNoteFor(copy, 'paused', 99) === copy.pausedNote &&
			countNoteFor(copy, 'design', 99) === copy.notCollecting
	);
}

console.log('\n  ── the component uses the shared helpers ──\n');

const page = readFileSync(join(ROOT, 'src/lib/budget-study/BudgetStudy.svelte'), 'utf8');
ok(
	'the landing takes the floor from the copy module',
	page.includes('countBadgeFor') &&
		page.includes('countNoteFor') &&
		!/count\s*>=\s*100/.test(page) &&
		!page.includes("pageState === 'design' ? '0'")
);
ok(
	'the strip prints a count only through the badge',
	/\{#if countBadge\}/.test(page) && !page.includes('{countLabel}') && !page.includes('{countNoun}')
);

console.log(`\n  ${checks - failures}/${checks} budget count checks passed${failures ? `, ${failures} FAILED` : ''}\n`);
process.exit(failures ? 1 : 0);

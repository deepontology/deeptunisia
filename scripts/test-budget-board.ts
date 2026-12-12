/**
 * The Treasury board engine, under both move rules.
 *
 *   npx tsx scripts/test-budget-board.ts
 *
 * Rule A (coin, the default): every move carries 100 MD, a transfer between
 * systems leaves the purse unchanged, and the board finishes at an empty purse.
 * Rule B (step): every move carries 5% of the line's draft, a transfer leaves
 * the step gap in the purse, and the board finishes within 0.5%.
 *
 * Both: money is conserved to the dinar over random walks, no line leaves 0 to
 * 200% of its draft, undo is exact, refusals never write, and every finished
 * board passes the allocation validator of the submission contract with the
 * instrument as committed.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { linesFrom, historyLines, MOVABLE_ORDER, LOCKED_ORDER, type LineId } from '../src/lib/budget-game/lines.ts';
import {
	COIN_MD,
	setLine,
	setProblem,
	DEFAULT_RULE,
	atDraft,
	finished,
	give,
	giveAmount,
	heldMd,
	keepDraft,
	placed,
	purse,
	startBoard,
	stepMd,
	take,
	takeAmount,
	toAllocation,
	transfer,
	transferProblem,
	undo,
	type Board,
	type BoardState,
	type MoveRule
} from '../src/lib/budget-game/board.ts';
import { compileInstrument, validateSubmission, type InstrumentDocument } from '../community/research-contract.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

let checks = 0;
let failures = 0;
function ok(name: string, cond: boolean, detail = '') {
	checks++;
	if (!cond) failures++;
	console.log(`  ${cond ? 'ok  ' : 'FAIL'} ${name}${detail && !cond ? `: ${detail}` : ''}`);
}

const figures = parse(readFileSync(join(ROOT, 'data/studies/dt-research-003/figures-2027.yaml'), 'utf8')) as {
	rows: { id: string; amount_md: number; memo?: boolean }[];
};
const lines = linesFrom(figures.rows);
const board: Board = { lines };
const ids = lines.movable.map((l) => l.id);

let seed = 20271;
const rand = () => {
	seed = (seed * 1103515245 + 12345) % 2147483648;
	return seed / 2147483648;
};
const pick = (): LineId => ids[Math.floor(rand() * ids.length)];
const sameHeld = (a: BoardState, b: BoardState) => JSON.stringify(a.held) === JSON.stringify(b.held);

// No catch-all line: the former residual group is split into named lines.
ok('there is no catch-all "other" line', !(ids as string[]).includes('other'));
const split = ['religious_affairs', 'communication_technologies', 'state_domains', 'courts_oversight'] as const;
ok('the former residual group is split into named lines', split.every((id) => ids.includes(id)) && !(ids as string[]).includes('rest'));
const splitRows = new Set([
	'religious_affairs_2027',
	'communication_technologies_2027',
	'state_domains_2027',
	'courts_oversight_2027',
	'anrd_2027',
	'higher_council_education_2027'
]);
const splitSum = figures.rows.filter((r) => splitRows.has(r.id)).reduce((s, r) => s + r.amount_md, 0);
ok('the six derived rows sum to the former group, 532.919 MD', Math.abs(splitSum - 532.919) < 1e-6, `${splitSum}`);

// Past years: every adopted law lands on the board's lines and adds up to its total.
const history = parse(readFileSync(join(ROOT, 'data/studies/dt-research-003/history-lf-2020-2026.yaml'), 'utf8')) as {
	years: Record<string, { total_md: number; missions: Record<string, { amount_md: number }>; programmes: Record<string, { amount_md: number }> }>;
};
const years = Object.entries(history.years);
ok('the history file holds 2024, 2025 and 2026', years.map(([y]) => y).includes('2024') && years.map(([y]) => y).includes('2025') && years.map(([y]) => y).includes('2026'));
for (const [year, y] of years) {
	const byLine = historyLines(y);
	const sum = Object.values(byLine).reduce((a, b) => a + b, 0);
	ok(`${year}: the board lines add up to the law's total`, Math.abs(sum - y.total_md) < 0.001, `${sum} vs ${y.total_md}`);
	ok(`${year}: every board line has a value, none negative`, [...MOVABLE_ORDER, ...LOCKED_ORDER].every((id) => typeof byLine[id] === 'number' && byLine[id] >= 0));
}

// The enacted subsidy split (Law No. 2026-22) sums to the memo, and the containing lines stay positive.
const subsidyEnergy = lines.movable.find((l) => l.id === 'subsidies_energy')!;
const subsidyFood = lines.movable.find((l) => l.id === 'subsidies_food')!;
const memo = figures.rows.find((r) => r.id === 'subsidies_total_memo')!;
const transportSubsidy = figures.rows.find((r) => r.id === 'subsidies_transport_2027')!;
ok('the enacted fuel and food lines are 7,090 and 4,036 MD', Math.abs(subsidyEnergy.draft - 7090) < 1e-6 && Math.abs(subsidyFood.draft - 4036) < 1e-6, `${subsidyEnergy.draft}, ${subsidyFood.draft}`);
ok('the enacted transport subsidy memo row is 720 MD', Math.abs(transportSubsidy.amount_md - 720) < 1e-6, `${transportSubsidy.amount_md}`);
ok(
	'the three enacted subsidy rows sum to the memo',
	Math.abs(subsidyEnergy.draft + subsidyFood.draft + transportSubsidy.amount_md - memo.amount_md) < 1e-6,
	`${subsidyEnergy.draft} + ${subsidyFood.draft} + ${transportSubsidy.amount_md} vs ${memo.amount_md}`
);
ok('the energy and trade remainder is the two missions less fuel and food subsidies', Math.abs(lines.movable.find((l) => l.id === 'energy_trade')!.draft - 992.8) < 1e-6);
for (const l of lines.movable) ok(`line ${l.id} is not negative`, l.draft >= 0, `${l.draft}`);

// Set a line to an exact amount: one undo, the difference goes to the purse, the cap and purse refuse.
{
	const s0 = startBoard(board, 'draft', 'coin');
	const target = 5000;
	const s1 = setLine(board, s0, 'education', target);
	ok('setLine sets the line and frees money to the purse', Math.abs(heldMd(board, s1, 'education') - target) < 1e-6 && purse(board, s1) > 0);
	ok('setLine logs the target level, not only the difference', s1.log.at(-1)?.kind === 'set' && Math.abs((s1.log.at(-1)?.targetMd ?? -1) - target) < 1e-6);
	ok('setLine is one undo', sameHeld(undo(s1), s0) && undo(s1).log.length === 0);
	const tiny = startBoard(board, 'draft', 'coin');
	ok('setLine above the purse is refused', setLine(board, tiny, 'education', 10000) === tiny && setProblem(board, tiny, 'education', 10000) === 'purse');
	const big = startBoard(board, 'empty', 'coin');
	const eduCap = lines.movable.find((l) => l.id === 'education')!.draft * 2;
	ok('setLine clamps above the 200% cap', Math.abs(heldMd(board, setLine(board, big, 'education', 999999), 'education') - eduCap) < 1e-6);
}

// The instrument, as committed, is the validator every finished board must pass.
const inst = parse(readFileSync(join(ROOT, 'research/portal/study-003/instrument-v0.yaml'), 'utf8')) as InstrumentDocument;
const allocItem = inst.items.find((i) => i.id === 'alloc_budget');
ok('the instrument has the allocation item', !!allocItem?.allocation);
const alloc = allocItem!.allocation!;
{
	const cats = new Map(alloc.categories.map((c) => [c.id, c]));
	const all = [...lines.movable, ...lines.locked];
	ok('the instrument lists every game line with the same draft', all.every((l) => cats.get(l.id) && Math.abs(cats.get(l.id)!.draft_md - l.draft) < 0.001));
	ok('the instrument envelope equals the game envelope', Math.abs(alloc.envelope_md - lines.envelope) < 0.001, `${alloc.envelope_md} vs ${lines.envelope}`);
	ok('the instrument locks exactly the two locked lines', alloc.categories.filter((c) => c.locked).length === 2);
	ok('the instrument accepts any whole basis point, so both rules validate', alloc.step_bp === 1 && alloc.max_bp === 20000);
}
ok('the order lists match the line model', MOVABLE_ORDER.length === 30 && LOCKED_ORDER.length === 2);
ok('the default rule is the coin (option A)', DEFAULT_RULE === 'coin' && COIN_MD === 100);
ok('every draft splits into 20 whole-dinar steps, so rule B lands on the draft', lines.movable.every((l) => Math.round(l.draft * 1e6) % 20 === 0));

// A minimal instrument built on the committed allocation block (consent plus the allocation item).
const doc: InstrumentDocument = {
	instrument: { id: 'it-board', study: 'dt-fixture', version: '1.0.0', source_locale: 'en', locales: ['en', 'fr', 'ar'], estimated_minutes: 5, completion_target_minutes_max: 15 },
	modules: [{ id: 'mod-1', label: 'Fixture', items: ['consent_fix', 'alloc_fix'] }],
	items: [
		{ id: 'consent_fix', module: 'mod-1', tier: 'core', response: 'consent', required: true, text_en: 'I consent.', text_fr: null, text_ar: null },
		{ id: 'alloc_fix', module: 'mod-1', tier: 'core', response: 'allocation', required: true, text_en: 'Move money.', text_fr: null, text_ar: null, allocation: alloc }
	]
} as InstrumentDocument;
const compiled = compileInstrument(doc);
const validate = (state: BoardState) =>
	validateSubmission(compiled, {
		instrumentHash: compiled.hash,
		locale: 'en',
		channel: 'test',
		consentVersion: 'consent-v1',
		startedAt: 1000,
		completionMs: 60000,
		answers: { consent_fix: true, alloc_fix: toAllocation(board, state) }
	});

function suite(rule: MoveRule) {
	console.log(`\n  rule ${rule}`);
	const draft = startBoard(board, 'draft', rule);
	const empty = startBoard(board, 'empty', rule);
	ok(`${rule}: draft start holds the drafts and an empty purse`, Math.abs(purse(board, draft)) < 1e-9 && atDraft(board, draft) && finished(board, draft));
	ok(`${rule}: empty start holds the whole envelope in the purse`, Math.abs(purse(board, empty) - lines.envelope) < 1e-6 && !finished(board, empty));
	ok(`${rule}: take from a line at zero is refused`, take(board, empty, 'education') === empty);
	ok(`${rule}: give from an empty purse is refused`, give(board, draft, 'education') === draft);

	// The size of one move.
	const edu = lines.movable.find((l) => l.id === 'education')!;
	const expected = rule === 'coin' ? COIN_MD : stepMd(edu);
	ok(`${rule}: one take from Education moves ${rule === 'coin' ? '100 MD' : '5% of its draft'}`, Math.abs(takeAmount(board, draft, 'education') - expected) < 1e-9);
	const t1 = take(board, draft, 'education');
	ok(`${rule}: the take lands in the purse`, Math.abs(purse(board, t1) - expected) < 1e-9);
	ok(`${rule}: the move is logged with its amount`, t1.log.at(-1)?.kind === 'take' && Math.abs(t1.log.at(-1)!.md - expected) < 1e-9);

	// Transfers.
	const moved = transfer(board, draft, 'education', 'health');
	ok(`${rule}: a transfer between two systems is one move`, moved.log.length === 1 && moved.log[0].kind === 'move');
	if (rule === 'coin') {
		ok('coin: a transfer moves exactly 100 MD and leaves the purse empty', Math.abs(heldMd(board, moved, 'health') - heldMd(board, draft, 'health') - 100) < 1e-9 && Math.abs(purse(board, moved)) < 1e-9);
	} else {
		const gap = stepMd(edu) - stepMd(lines.movable.find((l) => l.id === 'health')!);
		ok('step: a transfer leaves the step gap in the purse', Math.abs(purse(board, moved) - gap) < 1e-6, `${purse(board, moved)} vs ${gap}`);
	}
	ok(`${rule}: one undo takes back a whole transfer`, sameHeld(undo(moved), draft) && undo(moved).log.length === 0);
	ok(`${rule}: a transfer into itself is refused`, transferProblem(board, draft, 'health', 'health') === 'self' && transfer(board, draft, 'health', 'health') === draft);
	const atZero = { ...draft, held: { ...draft.held, culture: 0 } };
	ok(`${rule}: a transfer out of a line at zero is refused as zero`, transferProblem(board, atZero, 'culture', 'health') === 'zero');
	const health = lines.movable.find((l) => l.id === 'health')!;
	const atCap = { ...draft, held: { ...draft.held, health: Math.round(health.draft * 2e6) } };
	ok(`${rule}: a transfer into a line at 200% is refused as cap`, transferProblem(board, atCap, 'education', 'health') === 'cap');

	if (rule === 'coin') {
		// The short coin: Presidency empties to exactly zero, and its purse can be placed to the dinar.
		let s = draft;
		let n = 0;
		while (takeAmount(board, s, 'presidency') > 0 && n < 100) {
			s = take(board, s, 'presidency');
			n++;
		}
		const pres = lines.movable.find((l) => l.id === 'presidency')!;
		ok('coin: a small line empties to exactly zero, the last coin short', heldMd(board, s, 'presidency') === 0 && Math.abs(purse(board, s) - pres.draft) < 1e-9 && n === Math.ceil(pres.draft / 100), `${n} takes`);
		while (giveAmount(board, s, 'health') > 0) s = give(board, s, 'health');
		ok('coin: the purse can always be placed to the dinar', purse(board, s) === 0 && finished(board, s));
		ok('coin: that board passes the allocation validator', validate(s).ok, (() => { const r = validate(s); return r.ok ? '' : r.error; })());
	} else {
		const small = transferProblem(board, draft, 'culture', 'subsidies_energy');
		ok('step: a transfer the purse cannot pay is refused as purse', small === 'purse');
	}

	// Random walk: money is conserved, bounds hold, refusals never write, undo is exact.
	let state = startBoard(board, rand() < 0.5 ? 'draft' : 'empty', rule);
	let conserved = 0;
	let bounds = 0;
	let refusedWrote = 0;
	let undoBroke = 0;
	let refused = 0;
	let finishedSeen = 0;
	let finishedValid = 0;
	for (let i = 0; i < 20_000; i++) {
		const before = state;
		const r = rand();
		const a = pick();
		if (r < 0.3) state = take(board, state, a);
		else if (r < 0.6) state = give(board, state, a);
		else if (r < 0.92) state = transfer(board, state, a, pick());
		else if (r < 0.94) state = keepDraft(board, state);
		else state = undo(state);
		if (state === before && r < 0.94) refused++;
		if (state === before && JSON.stringify(state) !== JSON.stringify(before)) refusedWrote++;
		if (state !== before && r < 0.94) {
			const back = undo(state);
			if (!sameHeld(back, before) || back.log.length !== before.log.length) undoBroke++;
		}
		const sum = lines.movable.reduce((s, l) => s + state.held[l.id], 0);
		if (sum + Math.round(purse(board, state) * 1e6) !== Math.round(lines.envelope * 1e6)) conserved++;
		if (Math.abs(placed(board, state) + purse(board, state) - lines.envelope) > 1e-6) conserved++;
		for (const l of lines.movable) {
			const h = state.held[l.id];
			if (!Number.isInteger(h) || h < 0 || h > Math.round(l.draft * 2e6)) bounds++;
		}
		if (finished(board, state)) {
			finishedSeen++;
			if (validate(state).ok) finishedValid++;
		}
	}
	ok(`${rule}: 20,000 random moves conserve money to the dinar`, conserved === 0, `${conserved} broke`);
	ok(`${rule}: no line leaves 0 to 200% of its draft`, bounds === 0, `${bounds} broke`);
	ok(`${rule}: refused moves write nothing`, refused > 0 && refusedWrote === 0, `${refused} refused, ${refusedWrote} wrote`);
	ok(`${rule}: undo restores the holdings and the log exactly`, undoBroke === 0, `${undoBroke} broke`);
	ok(`${rule}: every finished board on the walk passes the validator`, finishedSeen > 0 && finishedValid === finishedSeen, `${finishedValid}/${finishedSeen}`);

	// Greedy fill from empty finishes and validates.
	let g = startBoard(board, 'empty', rule);
	// Lean on Health first, so the greedy board is not the draft.
	for (let i = 0; i < 30; i++) g = give(board, g, 'health');
	for (let i = 0; i < 10_000 && !finished(board, g); i++) {
		const next = give(board, g, ids[i % ids.length]);
		g = next;
	}
	ok(`${rule}: a greedy fill from empty finishes`, finished(board, g), `purse ${purse(board, g).toFixed(3)}`);
	ok(`${rule}: and passes the validator, not as kept_draft`, validate(g).ok && toAllocation(board, g).kept_draft === false);

	// Keep the draft from anywhere.
	const k = keepDraft(board, g);
	const ka = toAllocation(board, k);
	ok(`${rule}: keep the draft answers 10000 everywhere and kept_draft true`, ka.kept_draft === true && ids.every((id) => ka[id] === 10000) && validate(k).ok);
	ok(`${rule}: undo after keep returns to the board before`, sameHeld(undo(k), g));
	if (rule === 'step') {
		ok('step: every share is a multiple of 500 basis points', ids.every((id) => (toAllocation(board, g)[id] as number) % 500 === 0));
	}
}

suite('coin');
suite('step');

// The prototype route: draft start by default (owner decision D2), ?start=empty and ?rule=step as flags.
const route = readFileSync(join(ROOT, 'src/routes/(read)/research/citizen-budget/participate/+page.svelte'), 'utf8');
ok('the prototype route defaults to the draft start', /let\s+start\s*=\s*\$state<StartMode>\('draft'\)/.test(route));
ok('the prototype route reads ?start=empty', /get\('start'\)\s*===\s*'empty'/.test(route));
ok('the prototype route reads ?rule=step', /get\('rule'\)\s*===\s*'step'/.test(route));

// The drafts and the copy agree with the default rule, and derived lines say so in every locale.
const boardCopyText = readFileSync(join(ROOT, 'src/lib/budget-game/copy.ts'), 'utf8');
const preregText = readFileSync(join(ROOT, 'research/portal/study-003/preregistration.md'), 'utf8');
const protocolText = readFileSync(join(ROOT, 'research/portal/study-003/protocol.md'), 'utf8');
const designText = readFileSync(join(ROOT, 'research/portal/study-003/game-design.md'), 'utf8');
const instrumentText = readFileSync(join(ROOT, 'research/portal/study-003/instrument-v0.yaml'), 'utf8');
ok('the instrument no longer says shilling', !/shilling/i.test(instrumentText));
const derivedLabelCount = (id: string) =>
	(boardCopyText.match(new RegExp(`${id}: \\{ name: '[^']*\\((derived|dérivée|مشتقّ)\\)'`, 'g')) ?? []).length;
ok(
	'the derived lines are labelled in en, fr and ar',
	derivedLabelCount('energy_trade') === 3 &&
		['religious_affairs', 'communication_technologies', 'state_domains', 'courts_oversight'].every((id) => derivedLabelCount(id) === 3),
	`energy_trade ${derivedLabelCount('energy_trade')}, split ${['religious_affairs', 'communication_technologies', 'state_domains', 'courts_oversight'].map(derivedLabelCount).join('/')}`
);
for (const [name, text] of [['preregistration', preregText], ['protocol', protocolText], ['game design', designText], ['instrument', instrumentText]] as const) {
	ok(`the ${name} describes the 100 MD coin`, /100 MD/.test(text));
	ok(`the ${name} does not describe 5% steps as the study rule`, !/one step at a time|in 5% steps|A step is 5%/i.test(text));
}
ok('the instrument names the move-or-tick rule', /you have made a move or you tick/i.test(instrumentText));

// F7, F8 and F11: the conservative readings the owner can flip. These assertions
// fail if the copy drifts back to a decided floor, a change-of-basket claim, or a
// 2024 set presented as part of the study task.
const boardCopySource = readFileSync(join(ROOT, 'src/lib/budget-game/board-copy.ts'), 'utf8');
ok('the floor is confirmed, in the preregistration and the protocol', /\*\*A2\. Reporting floor\.\*\* The floor of 300 valid responses/.test(preregText) && /confirmed in preregistration amendment A2/.test(protocolText) && !/pending the owner's confirmation/.test(preregText + protocolText));
const landingSource = readFileSync(join(ROOT, 'src/lib/budget-study/landing-copy.ts'), 'utf8');
ok('the landing no longer says the floor is pending', !/proposed amendment|amendement proposé|تعديل مقترح/.test(landingSource));
ok('the Arabic floor is a minimum, not a ceiling', /إلّا فوق 300 إجابة/.test(landingSource) && !/سقف 300/.test(landingSource));
ok('the board no longer claims a change of basket', !/change of basket|changement de panier|تغيّر السلة/i.test(boardCopySource));
ok('the board states the enacted split in en, fr and ar', /7,090 MD for fuel and electricity/.test(boardCopySource) && /loi n° 2026-22/.test(boardCopySource) && /القانون عدد 2026-22/.test(boardCopySource) && /720 MD for public transport/.test(boardCopySource));
ok('the board no longer states the draft containment bound', !/7,617/.test(boardCopySource) && !/7 617/.test(boardCopySource) && !/177\.6/.test(boardCopySource) && !/177,6/.test(boardCopySource));
ok('the 2024 set is labelled a prototype aid', /Prototype aid/.test(boardCopySource) && /Aide au prototype/.test(boardCopySource) && /أداة نموذج أولي/.test(boardCopySource));
ok('the protocol does not promise the 2024 set as a study action', !/set to its 2024 level/.test(protocolText));
ok('the game design calls the 2024 set a prototype aid', /prototype\s+aid outside the study task/.test(designText));

console.log(`\n  ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}\n`);
process.exit(failures ? 1 : 0);

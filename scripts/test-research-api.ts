/**
 * Integration tests over the research endpoints, run through the community
 * handler exactly as a request arrives: handle() routes /api/studies to
 * handleResearch, so the routing itself is under test, not just the handler.
 *
 * Hermetic by construction: the community DB and the research DB are both
 * node:sqlite in memory under the D1-shaped interface the Worker will use, the
 * bot challenge is an injected verifier, and the fixture registry is a compiled
 * instrument with a study at fielding. The one thing read from disk is the real
 * src/generated/studies.json, whose study is asserted to be in design — so a
 * submit against it proves the status gate fires on the real registry too.
 *
 * What is tested here is mostly refusals, in the contract §4 order, plus the
 * anonymity property that outranks every happy path: a distinctive client
 * address is sent with a valid submission and must appear nowhere in the stored
 * row.
 *
 * Run after `npm run data` — the real-registry check needs the built registry.
 * Usage: `npx tsx scripts/test-research-api.ts`
 */
import { existsSync, readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { handle, type Env } from '../community/api.ts';
import type { Db } from '../community/db.ts';
import { localDb } from '../community/db-local.ts';
import { memoryLiveCache, type LiveCache } from '../community/live-cache.ts';
import { computeLive } from '../community/research-api.ts';
import {
	compileInstrument,
	gapAnswerKey,
	type InstrumentDocument,
	type RuntimeInstrument,
	type StudiesRegistry
} from '../community/research-contract.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const COMMUNITY_SCHEMA = readFileSync(join(HERE, '..', 'community', 'schema.sql'), 'utf8');
const RESEARCH_SCHEMA = readFileSync(join(HERE, '..', 'community', 'research-schema.sql'), 'utf8');

let failures = 0;
let checks = 0;

function ok(name: string, condition: boolean, detail = '') {
	checks++;
	if (condition) console.log(`  ok    ${name}${detail ? ` — ${detail}` : ''}`);
	else {
		failures++;
		console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
	}
}

function bail(message: string): never {
	console.error(`  FAIL  ${message}`);
	console.error('\n  0/1 checks passed, 1 FAILED\n');
	process.exit(1);
}

// ---------------------------------------------------------------------------
// Fixture: a compiled instrument and a registry holding it on one study at
// fielding and one at design.
// ---------------------------------------------------------------------------

const fixtureDoc = (): InstrumentDocument => ({
	instrument: {
		id: 'it-fixture',
		study: 'dt-fixture-001',
		version: '1.0.0',
		source_locale: 'en',
		locales: ['en', 'fr', 'ar'],
		estimated_minutes: 5,
		completion_target_minutes_max: 15
	},
	modules: [
		{ id: 'mod-1', label: 'Fixture module', items: ['consent_fix', 'scale_fix', 'choice_fix', 'text_fix', 'auto_fix'] }
	],
	items: [
		{
			id: 'consent_fix',
			module: 'mod-1',
			tier: 'core',
			response: 'consent',
			required: true,
			text_en: 'I consent.',
			text_fr: null,
			text_ar: null
		},
		{
			id: 'scale_fix',
			module: 'mod-1',
			tier: 'core',
			response: 'scale_0_10',
			required: true,
			text_en: 'Scale from 0 to 10.',
			text_fr: null,
			text_ar: null
		},
		{
			id: 'choice_fix',
			module: 'mod-1',
			tier: 'core',
			response: 'single_choice',
			required: false,
			text_en: 'Pick one.',
			text_fr: null,
			text_ar: null,
			options: ['alpha', 'beta']
		},
		{
			id: 'text_fix',
			module: 'mod-1',
			tier: 'extended',
			response: 'text_short',
			required: false,
			text_en: 'Say something.',
			text_fr: null,
			text_ar: null,
			max_chars: 40
		},
		{
			id: 'auto_fix',
			module: 'mod-1',
			tier: 'core',
			response: 'auto',
			required: true,
			text_en: null,
			text_fr: null,
			text_ar: null
		}
	],
	maxdiff_priority: null,
	gap_block: null,
	experiments: []
});

const fixtureInstrument: RuntimeInstrument = compileInstrument(fixtureDoc());

/**
 * The same instrument with a MaxDiff block whose design is still `to-generate`:
 * the state the real draft instrument is in until the freeze step generates it.
 */
const maxdiffFixtureDoc = (): InstrumentDocument => ({
	...fixtureDoc(),
	instrument: { ...fixtureDoc().instrument, id: 'it-fixture-maxdiff' },
	maxdiff_priority: {
		id: 'md-fixture',
		items_per_set: 2,
		sets: 2,
		pool: ['pool_a', 'pool_b', 'pool_c', 'pool_d'],
		design: { status: 'to-generate' },
		instruction_en: 'Pick the most and the least.',
		text_fr: null,
		text_ar: null
	}
});

const maxdiffFixtureInstrument: RuntimeInstrument = compileInstrument(maxdiffFixtureDoc());

/**
 * The same block with its design generated: the state the real instrument
 * reaches at freeze, where the runner sends one entry per set and the API must
 * store the choices rather than only validate them.
 */
const maxdiffGeneratedDoc = (): InstrumentDocument => {
	const base = maxdiffFixtureDoc();
	return {
		...base,
		instrument: { ...base.instrument, id: 'it-fixture-maxdiff-generated' },
		maxdiff_priority: {
			...base.maxdiff_priority!,
			items_per_set: 4,
			sets: 2,
			pool: ['pool_a', 'pool_b', 'pool_c', 'pool_d', 'pool_e', 'pool_f', 'pool_g', 'pool_h'],
			design: {
				status: 'generated',
				sets: [
					{ id: 'mds1', items: ['pool_a', 'pool_b', 'pool_c', 'pool_d'] },
					{ id: 'mds2', items: ['pool_e', 'pool_f', 'pool_g', 'pool_h'] }
				]
			}
		}
	};
};

const maxdiffGeneratedInstrument: RuntimeInstrument = compileInstrument(maxdiffGeneratedDoc());

/**
 * The same instrument with a presence block that re-asks an item an earlier
 * block already asked, the way the real instrument's does, so one submission
 * can carry both ratings of it. The API must store both keys, not the last.
 */
const presenceFixtureDoc = (): InstrumentDocument => ({
	...fixtureDoc(),
	instrument: { ...fixtureDoc().instrument, id: 'it-fixture-presence' },
	modules: [...fixtureDoc().modules, { id: 'presence', label: 'Present today', block: 'gap_block' }],
	gap_block: {
		id: 'gap_block',
		response: 'scale_present',
		instruction_en: 'How present is this today?',
		text_fr: null,
		text_ar: null,
		items: ['scale_fix']
	}
});

const presenceInstrument: RuntimeInstrument = compileInstrument(presenceFixtureDoc());

const study = (
	slug: string,
	status: string,
	id = 'dt-fixture-001',
	instrument: RuntimeInstrument = fixtureInstrument
) => ({
	id,
	slug,
	title_en: 'Fixture Study',
	status,
	instrument_versions: [{ id: instrument.id, version: instrument.version }]
});

const FIXTURE_REGISTRY: StudiesRegistry = {
	meta: { generated: 'fixture', count: 5, schemaVersion: 1 },
	studies: [
		study('fixture', 'fielding'),
		// A distinct id: the dev override matches a study by slug or id, so the
		// two plain fixture studies must be separable by either.
		study('fixture-design', 'design', 'dt-fixture-002'),
		// A to-generate MaxDiff block on a fielding study: strict submissions are
		// refused at the block gate, not the status gate.
		study('fixture-maxdiff', 'fielding', 'dt-fixture-003', maxdiffFixtureInstrument),
		// The same block on a design study: the local override has to clear the
		// status gate and the block gate for the runner to be answerable.
		study('fixture-maxdiff-design', 'design', 'dt-fixture-004', maxdiffFixtureInstrument),
		// A generated block on a fielding study: the payload must carry every set
		// and the choices have to reach storage.
		study('fixture-maxdiff-generated', 'fielding', 'dt-fixture-005', maxdiffGeneratedInstrument),
		// A presence block re-asking an earlier block's item, on a fielding study.
		study('fixture-presence', 'fielding', 'dt-fixture-006', presenceInstrument)
	],
	instruments: {
		[`${fixtureInstrument.id}@${fixtureInstrument.version}`]: fixtureInstrument,
		[`${maxdiffFixtureInstrument.id}@${maxdiffFixtureInstrument.version}`]: maxdiffFixtureInstrument,
		[`${maxdiffGeneratedInstrument.id}@${maxdiffGeneratedInstrument.version}`]: maxdiffGeneratedInstrument,
		[`${presenceInstrument.id}@${presenceInstrument.version}`]: presenceInstrument
	}
};

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/** A distinctive address: if any storage path leaks it, this string finds it. */
const ADDRESS = '203.0.113.77-deeptunisia-canary';

function researchEnv(over: Partial<Env> = {}): Env {
	const db = localDb(':memory:');
	void db.exec(COMMUNITY_SCHEMA);
	const researchDb = localDb(':memory:');
	void researchDb.exec(RESEARCH_SCHEMA);
	return {
		DB: db,
		RATE_PEPPER: 'a-pepper-long-enough-for-the-research-tests',
		MODERATORS: '',
		RESEARCH_DB: researchDb,
		RESEARCH_OPEN: '1',
		STUDIES: FIXTURE_REGISTRY,
		TURNSTILE_VERIFY: async () => true,
		...over
	};
}

const submitPayload = (over: Record<string, unknown> = {}) => ({
	instrumentHash: fixtureInstrument.hash,
	locale: 'en',
	channel: 'test',
	consentVersion: 'consent-v1',
	startedAt: Date.now() - 60_000,
	// The fixture instrument estimates five minutes, so the completion floor is
	// 120,000 ms; this payload clears it and the floor tests override it.
	completionMs: 150_000,
	answers: { consent_fix: true, scale_fix: 7 },
	...over
});

async function post(env: Env, path: string, data: unknown, ip = ADDRESS) {
	const res = await handle(
		new Request(`https://community.example${path}`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
			body: JSON.stringify(data)
		}),
		env
	);
	return { status: res.status, body: (await res.json()) as any };
}

async function get(env: Env, path: string, ip = ADDRESS) {
	const res = await handle(
		new Request(`https://community.example${path}`, {
			headers: { 'cf-connecting-ip': ip }
		}),
		env
	);
	return { status: res.status, body: (await res.json()) as any };
}

async function allRows(env: Env) {
	return (await env.RESEARCH_DB!.prepare('SELECT * FROM research_responses').all<any>()).results;
}

/** A live assignment from the study's instrument read, as the runner gets it. */
async function assignmentFor(env: Env, slug: string) {
	const read = await get(env, `/api/studies/${slug}/instrument`);
	return read.body.assignment as { blockOrder: string; scaleDirection: string; token: string };
}

/** POST a submission whose payload carries a live assignment from this env. */
async function submitAssigned(env: Env, slug: string, over: Record<string, unknown> = {}) {
	const assignment = await assignmentFor(env, slug);
	const result = await post(env, `/api/studies/${slug}/submit`, submitPayload({ assignment, ...over }));
	return { ...result, assignment };
}

// ---- proof-of-work helpers -------------------------------------------------

/** The leading zero bits of a SHA-256 digest: the proof-of-work score. */
function leadingZeroBits(bytes: Uint8Array): number {
	let bits = 0;
	for (const byte of bytes) {
		if (byte === 0) {
			bits += 8;
			continue;
		}
		bits += Math.clz32(byte) - 24;
		break;
	}
	return bits;
}

/** Solve a challenge the way the browser worker does. */
async function solve(salt: string, difficulty: number): Promise<number> {
	const encoder = new TextEncoder();
	for (let nonce = 0; ; nonce++) {
		const digest = new Uint8Array(
			await crypto.subtle.digest('SHA-256', encoder.encode(`${salt}:${nonce}`))
		);
		if (leadingZeroBits(digest) >= difficulty) return nonce;
	}
}

/** A nonce that does NOT clear the difficulty, for the wrong-nonce refusal. */
async function failSolve(salt: string, difficulty: number): Promise<number> {
	const encoder = new TextEncoder();
	for (let nonce = 0; ; nonce++) {
		const digest = new Uint8Array(
			await crypto.subtle.digest('SHA-256', encoder.encode(`${salt}:${nonce}`))
		);
		if (leadingZeroBits(digest) < difficulty) return nonce;
	}
}

/** A fresh 16-byte salt in hex, matching the server's. */
function randomSalt(): string {
	return [...crypto.getRandomValues(new Uint8Array(16))]
		.map((byte) => byte.toString(16).padStart(2, '0'))
		.join('');
}

/**
 * Sign a challenge exactly as the server does. Used to forge the one challenge
 * the endpoint refuses to issue itself: a valid signature over a difficulty
 * below the production constant, so the difficulty gate alone can refuse it.
 */
function signChallenge(env: Env, studyId: string, salt: string, difficulty: number, expires: number): string {
	return createHmac('sha256', env.ASSIGNMENT_SECRET ?? env.RATE_PEPPER)
		.update(`${studyId}|${salt}|${difficulty}|${expires}`)
		.digest('hex');
}

console.log('\n  ── reads: unauthenticated, unlimited ──\n');

{
	const env = researchEnv();
	const list = await get(env, '/api/studies');
	ok('the registry lists studies', list.status === 200 && Array.isArray(list.body.studies) && list.body.studies.length === 6);
	ok('a study reads as id, slug, status, title_en', JSON.stringify(list.body.studies[0]) === JSON.stringify({ id: 'dt-fixture-001', slug: 'fixture', status: 'fielding', title_en: 'Fixture Study' }));

	const one = await get(env, '/api/studies/fixture');
	ok('a study page reads with its instrument', one.status === 200 && one.body.study.slug === 'fixture' && one.body.instrument.id === fixtureInstrument.id);

	const instrument = await get(env, '/api/studies/fixture/instrument');
	ok('the instrument read returns the compiled hash', instrument.status === 200 && instrument.body.instrument.hash === fixtureInstrument.hash);

	// Both reads hand out the arm assignment the runner sends back at submit
	// (contract §10): one block order, one scale direction, one HMAC token.
	const assignmentShape = (a: any) =>
		a &&
		['core_first', 'extended_first'].includes(a.blockOrder) &&
		['ascending', 'descending'].includes(a.scaleDirection) &&
		/^[0-9a-f]{64}$/.test(a.token ?? '');
	ok('a study page returns an assignment', assignmentShape(one.body.assignment));
	ok('the instrument read returns an assignment', assignmentShape(instrument.body.assignment));

	const missing = await get(env, '/api/studies/no-such-study/instrument');
	ok('an unknown study is 404 on the instrument read', missing.status === 404);

	const none = researchEnv({ STUDIES: undefined });
	ok('a missing registry is 503 on reads', (await get(none, '/api/studies')).status === 503);
}

console.log('\n  ── the accepting flag on the study read ──\n');

{
	// A study at fielding with the gate open and storage present is taking
	// responses; the page reads this instead of the declared status, which
	// cannot see the gate or the storage.
	const open = await get(researchEnv(), '/api/studies/fixture');
	ok('a fielding study with the gate open accepts responses', open.body.study.accepting === true, String(open.body.study.accepting));

	const gated = await get(researchEnv({ RESEARCH_OPEN: '0' }), '/api/studies/fixture');
	ok('with the gate shut the same study accepts nothing', gated.body.study.accepting === false, String(gated.body.study.accepting));
	ok('though it still reads by its declared status', gated.body.study.status === 'fielding', gated.body.study.status);

	const storageless = await get(researchEnv({ RESEARCH_DB: undefined }), '/api/studies/fixture');
	ok('with no storage the study accepts nothing either', storageless.body.study.accepting === false, String(storageless.body.study.accepting));

	const design = await get(researchEnv(), '/api/studies/fixture-design');
	ok('a study in design accepts nothing', design.body.study.accepting === false, String(design.body.study.accepting));

	// The override is local only, and it is the one path where a design study
	// accepts: a submission against it would be stored, so the flag follows the
	// same gate rather than the registry status.
	const dev = await get(researchEnv({ RESEARCH_DEV_STUDY: 'fixture-design' }), '/api/studies/fixture-design');
	ok(
		'the dev override makes a design study fielding and accepting',
		dev.body.study.status === 'fielding' && dev.body.study.accepting === true,
		JSON.stringify({ status: dev.body.study.status, accepting: dev.body.study.accepting })
	);
}

console.log('\n  ── the per-study submission gate (RESEARCH_ACCEPT) ──\n');

{
	// Unset is the deployed state and must keep the old rule: the master alone
	// decides. Every test above ran in this state, and this one names it.
	const legacy = await get(researchEnv(), '/api/studies/fixture');
	ok('with no allowlist a fielding study accepts under the master', legacy.body.study.accepting === true, String(legacy.body.study.accepting));

	// Set to a study that is not this one: this study refuses, with the same 403
	// and the same message the master switch gives. The message does not say
	// which of the two closed it.
	const closed = researchEnv({ RESEARCH_ACCEPT: 'fixture-presence' });
	const closedRead = await get(closed, '/api/studies/fixture');
	ok('an allowlist that does not name the study closes it', closedRead.body.study.accepting === false, String(closedRead.body.study.accepting));
	const closedSubmit = await post(closed, '/api/studies/fixture/submit', submitPayload());
	ok(
		"and its submit is refused 403 with the master's message",
		closedSubmit.status === 403 && closedSubmit.body.error === 'submissions are closed',
		`${closedSubmit.status} ${closedSubmit.body.error ?? ''}`
	);

	// Named by slug and by id. Storage keys the study by id and a person writes
	// the slug, so an operator naming it either way must get the same answer.
	const namedBy: Array<[string, string]> = [
		['slug', 'fixture'],
		['id', ' dt-fixture-001 ']
	];
	for (const [how, value] of namedBy) {
		const env = researchEnv({ RESEARCH_ACCEPT: value });
		const read = await get(env, '/api/studies/fixture');
		const sent = await submitAssigned(env, 'fixture');
		ok(
			`a study named by ${how} accepts`,
			read.body.study.accepting === true && sent.status === 200,
			`${read.body.study.accepting} ${sent.status} ${sent.body.error ?? ''}`
		);
	}

	// Two fielding studies, one list: both accept. Then the same pair with only
	// one named: the other closes and the first stays open. This is the whole
	// point of the change, in one pair of reads.
	const both = researchEnv({ RESEARCH_ACCEPT: 'fixture,fixture-presence' });
	const fixtureBoth = await get(both, '/api/studies/fixture');
	const presenceBoth = await get(both, '/api/studies/fixture-presence');
	ok(
		'a list with both studies opens both',
		fixtureBoth.body.study.accepting === true && presenceBoth.body.study.accepting === true,
		`${fixtureBoth.body.study.accepting} / ${presenceBoth.body.study.accepting}`
	);
	const one = researchEnv({ RESEARCH_ACCEPT: 'fixture' });
	const fixtureOne = await get(one, '/api/studies/fixture');
	const presenceOne = await get(one, '/api/studies/fixture-presence');
	ok(
		'naming one study leaves the other exactly where it was',
		fixtureOne.body.study.accepting === true && presenceOne.body.study.accepting === false,
		`${fixtureOne.body.study.accepting} / ${presenceOne.body.study.accepting}`
	);
	const presenceSubmit = await post(one, '/api/studies/fixture-presence/submit', submitPayload());
	ok(
		'the unnamed study refuses the same submit 403',
		presenceSubmit.status === 403 && presenceSubmit.body.error === 'submissions are closed',
		`${presenceSubmit.status} ${presenceSubmit.body.error ?? ''}`
	);

	// The master still wins: naming a study does not survive RESEARCH_OPEN=0.
	const master = researchEnv({ RESEARCH_ACCEPT: 'fixture', RESEARCH_OPEN: '0' });
	const masterRead = await get(master, '/api/studies/fixture');
	const masterSubmit = await post(master, '/api/studies/fixture/submit', submitPayload());
	ok(
		'the master switch still closes a named study',
		masterRead.body.study.accepting === false && masterSubmit.status === 403,
		`${masterRead.body.study.accepting} ${masterSubmit.status}`
	);

	// A list that names nothing admits nothing; a blank list is the deployed
	// state and must behave exactly as unset.
	const unknown = researchEnv({ RESEARCH_ACCEPT: 'no-such-study' });
	const unknownRead = await get(unknown, '/api/studies/fixture');
	ok('a name that matches no study admits nothing', unknownRead.body.study.accepting === false, String(unknownRead.body.study.accepting));
	const blank = researchEnv({ RESEARCH_ACCEPT: ' , ' });
	const blankRead = await get(blank, '/api/studies/fixture');
	ok('a blank list behaves as unset', blankRead.body.study.accepting === true, String(blankRead.body.study.accepting));

	// The status gate comes first and the allowlist cannot make a draft study
	// fielding. That order is the honest one: a study in design is not open for
	// answers, whatever a list says.
	const designNamed = researchEnv({ RESEARCH_ACCEPT: 'fixture-design' });
	const designRead = await get(designNamed, '/api/studies/fixture-design');
	const designSubmit = await post(designNamed, '/api/studies/fixture-design/submit', submitPayload());
	ok(
		'a named design study is still refused 409 at the status step',
		designRead.body.study.accepting === false && designSubmit.status === 409,
		`${designRead.body.study.accepting} ${designSubmit.status} ${designSubmit.body.error ?? ''}`
	);
}

console.log('\n  ── the refusal ladder, in order ──\n');

{
	const env = researchEnv({ RESEARCH_OPEN: '0' });
	const closed = await post(env, '/api/studies/fixture/submit', submitPayload());
	ok('submissions are refused 403 while RESEARCH_OPEN is off', closed.status === 403);

	const design = await post(researchEnv(), '/api/studies/fixture-design/submit', submitPayload());
	ok('a study in design is refused 409', design.status === 409);

	const noStorage = researchEnv({ RESEARCH_DB: undefined });
	const stored = await post(noStorage, '/api/studies/fixture/submit', submitPayload());
	ok('a submission without research storage is refused 503', stored.status === 503);

	const trap = await post(researchEnv(), '/api/studies/fixture/submit', submitPayload({ website: 'http://spam.example' }));
	ok('a filled honeypot is refused 400', trap.status === 400);

	const noChallenge = researchEnv({ TURNSTILE_VERIFY: undefined });
	const bots = await post(noChallenge, '/api/studies/fixture/submit', submitPayload());
	ok('a submission without a proof of work is refused 403', bots.status === 403);

	const failedChallenge = researchEnv({ TURNSTILE_VERIFY: async () => false });
	const robot = await post(failedChallenge, '/api/studies/fixture/submit', submitPayload());
	ok('a failed bot challenge is refused', robot.status === 403);

	const unknownItem = await submitAssigned(researchEnv(), 'fixture', { answers: { consent_fix: true, scale_fix: 7, no_such_item: 3 } });
	ok('an unknown item id is refused 400', unknownItem.status === 400);

	const noConsent = await submitAssigned(researchEnv(), 'fixture', { answers: { scale_fix: 7 } });
	ok('a missing consent answer is refused 400', noConsent.status === 400);

	const stale = await submitAssigned(researchEnv(), 'fixture', { instrumentHash: '0'.repeat(64) });
	ok('a submission against another instrument version is refused 400', stale.status === 400);

	const oversized = await handle(
		new Request('https://community.example/api/studies/fixture/submit', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify(submitPayload({ pad: 'x'.repeat(21_000) }))
		}),
		researchEnv()
	);
	ok('a body over 20,000 bytes is refused 400', oversized.status === 400);
}

console.log('\n  ── a valid submission is stored, and names nobody ──\n');

{
	const env = researchEnv();
	const sent = await submitAssigned(env, 'fixture');
	ok('a valid submission is accepted with a receipt', sent.status === 200 && /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/.test(sent.body.receipt ?? ''), sent.body.error ?? '');

	const rows = await allRows(env);
	ok('exactly one row was written', rows.length === 1);
	const row = rows[0];
	const rowText = JSON.stringify(row);
	ok('the stored row contains no trace of the client address', !rowText.includes(ADDRESS) && !rowText.includes('203.0.113') && !rowText.includes('canary'));
	// The contract §5 table, column for column — anything else in here would be
	// an identifier column smuggled past the schema.
	const expectedColumns = [
		'receipt', 'study_id', 'instrument_id', 'instrument_version', 'instrument_hash',
		'locale', 'channel', 'consent_version', 'started_at', 'submitted_at',
		'completion_ms', 'block_order', 'scale_direction', 'answers', 'maxdiff', 'revision', 'created_at'
	];
	ok('the row carries exactly the contract columns and no identifier column', JSON.stringify(Object.keys(row)) === JSON.stringify(expectedColumns), Object.keys(row).join(', '));
	ok('the row records the study, instrument and hash', row.study_id === 'dt-fixture-001' && row.instrument_id === fixtureInstrument.id && row.instrument_hash === fixtureInstrument.hash);
	ok('the row records locale, and an unlisted channel as other', row.locale === 'en' && row.channel === 'other', String(row.channel));
	ok(
		'the consent version stored is the instrument\'s own, never the string the client sent',
		row.consent_version === `${fixtureInstrument.version}+${fixtureInstrument.hash.slice(0, 12)}` && row.consent_version !== 'consent-v1',
		String(row.consent_version)
	);
	ok(
		'the row records the assigned arms',
		row.block_order === sent.assignment.blockOrder && row.scale_direction === sent.assignment.scaleDirection,
		`${row.block_order} / ${row.scale_direction}`
	);
	ok('the answers are stored as accepted', JSON.parse(row.answers).scale_fix === 7 && !('auto_fix' in JSON.parse(row.answers)));

	// And the community DB, where the rate buckets live, holds only the hash.
	const buckets = (await env.DB.prepare('SELECT * FROM rate_buckets').all<any>()).results;
	const bucketKey0 = buckets[0]?.key.split(':') ?? [];
	ok('the rate bucket is a hash, not an address', buckets.length === 1 && bucketKey0[0] === 'response' && /^[0-9a-f]{64}$/.test(bucketKey0[1] ?? '') && !JSON.stringify(buckets).includes('203.0.113'));
}

console.log('\n  ── the channel is stored as a listed kind ──\n');

{
	const env = researchEnv();
	const cases: Array<[string, string]> = [['Reddit', 'reddit'], ['', 'direct'], ['u-0042-recipient', 'other'], ['x', 'x']];
	for (const [sent] of cases) await submitAssigned(env, 'fixture', { channel: sent });
	const stored = (await allRows(env)).map((r: any) => r.channel).sort();
	ok('Reddit, nothing, a per-person code and x are stored as reddit, direct, other and x', JSON.stringify(stored) === JSON.stringify(cases.map(([, kind]) => kind).sort()), JSON.stringify(stored));
	const raw = await post(env, '/api/studies/fixture/submit', submitPayload({ channel: 7, assignment: await assignmentFor(env, 'fixture') }));
	ok('a channel that is not a string is refused 400', raw.status === 400, raw.body.error ?? '');
}

console.log('\n  ── a rate bucket records the hour, never the moment ──\n');

{
	const env = researchEnv();
	const realNow = Date.now;
	// Twenty-three minutes into the hour, so an hour after the request and the
	// end of the hour are different instants.
	let clock = Date.UTC(2026, 10, 3, 9, 23, 17, 451);
	Date.now = () => clock;
	try {
		const first = await submitAssigned(env, 'fixture', { consentVersion: 'Synthetic Name, +216 00 000 000' });
		ok('a submission mid-hour is accepted', first.status === 200, first.body.error ?? '');
		const [row] = await allRows(env);
		ok('a free-text consent version is not stored', row.consent_version === `${fixtureInstrument.version}+${fixtureInstrument.hash.slice(0, 12)}`, String(row.consent_version));
		const bucket = (await env.DB.prepare('SELECT * FROM rate_buckets').all<any>()).results[0];
		ok('the bucket expires at the end of the clock hour', bucket?.expires_at === Date.UTC(2026, 10, 3, 10, 0, 0, 0), String(bucket?.expires_at));
		ok('the bucket expiry is not the stored answer\'s time plus an hour', bucket?.expires_at !== row.submitted_at + 3_600_000);

		clock += 60_000;
		await submitAssigned(env, 'fixture');
		const same = (await env.DB.prepare('SELECT * FROM rate_buckets').all<any>()).results;
		ok('a second answer in the same hour counts in the same bucket, expiry unchanged', same.length === 1 && same[0].count === 2 && same[0].expires_at === bucket.expires_at, JSON.stringify(same));

		// Two hours on, an answer from another address: the expired bucket goes.
		clock += 2 * 3_600_000;
		const later = await post(env, '/api/studies/fixture/submit', submitPayload({ assignment: await assignmentFor(env, 'fixture') }), '198.51.100.9');
		ok('a later answer from another address is accepted', later.status === 200, later.body.error ?? '');
		const left = (await env.DB.prepare('SELECT * FROM rate_buckets').all<any>()).results;
		ok('the expired bucket is deleted by the next submission', left.length === 1 && left[0].expires_at === Date.UTC(2026, 10, 3, 12, 0, 0, 0), JSON.stringify(left.map((b: any) => b.expires_at)));
	} finally {
		Date.now = realNow;
	}
}

console.log('\n  ── a re-asked item keeps both ratings ──\n');

{
	const env = researchEnv();
	const answers = { consent_fix: true, scale_fix: 7, [gapAnswerKey('scale_fix')]: 3 };
	const sent = await submitAssigned(env, 'fixture-presence', {
		instrumentHash: presenceInstrument.hash,
		answers
	});
	ok(
		'a submission carrying both ratings of one item is accepted',
		sent.status === 200,
		sent.status === 200 ? '' : sent.body.error ?? ''
	);
	const stored = JSON.parse((await allRows(env))[0].answers) as Record<string, unknown>;
	ok(
		'the row stores the item rating and the presence rating under different keys',
		stored['scale_fix'] === 7 && stored[gapAnswerKey('scale_fix')] === 3,
		JSON.stringify(stored)
	);
	const badValue = await submitAssigned(env, 'fixture-presence', {
		instrumentHash: presenceInstrument.hash,
		answers: { consent_fix: true, scale_fix: 7, [gapAnswerKey('scale_fix')]: 11 }
	});
	ok(
		'a presence value outside the block\'s own type is refused 400',
		badValue.status === 400 && String(badValue.body.error ?? '').includes('invalid-answer'),
		badValue.body.error ?? ''
	);
}

console.log('\n  ── withdraw, count ──\n');

{
	const env = researchEnv();
	const sent = await submitAssigned(env, 'fixture');
	const receipt = sent.body.receipt as string;

	const counted = await get(env, '/api/studies/fixture/count');
	ok('the count reads one response', counted.status === 200 && counted.body.count === 1);

	const first = await post(env, '/api/studies/fixture/withdraw', { receipt });
	ok('withdraw with the receipt deletes the response', first.status === 200 && first.body.deleted === true);
	const second = await post(env, '/api/studies/fixture/withdraw', { receipt });
	ok('a second withdraw with the same receipt reports false', second.status === 200 && second.body.deleted === false);

	const after = await get(env, '/api/studies/fixture/count');
	ok('the count falls back to zero', after.body.count === 0);

	const notOpen = await post(env, '/api/studies/fixture-design/withdraw', { receipt });
	ok('withdraw is refused 409 when the study is not fielding', notOpen.status === 409);

	const badBody = await post(env, '/api/studies/fixture/withdraw', {});
	ok('withdraw without a receipt is refused 400', badBody.status === 400);
}

console.log('\n  ── the body cap ──\n');

{
	const env = researchEnv();
	// A streamed body with no length header: refused once it passes the cap,
	// without the whole thing being read.
	let pulled = 0;
	const stream = new ReadableStream<Uint8Array>({
		pull(controller) {
			pulled++;
			if (pulled > 100) return controller.close();
			controller.enqueue(new Uint8Array(5_000).fill(32));
		}
	});
	const big = await handle(
		new Request('https://community.example/api/studies/fixture/submit', {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'cf-connecting-ip': ADDRESS },
			body: stream,
			duplex: 'half'
		} as RequestInit),
		env
	);
	ok('a streamed body over the cap is refused 400', big.status === 400);
	ok('and reading stops near the cap instead of draining the stream', pulled < 10, `${pulled} chunks pulled`);
	const declared = await handle(
		new Request('https://community.example/api/studies/fixture/withdraw', {
			method: 'POST',
			headers: { 'content-type': 'application/json', 'content-length': '999999', 'cf-connecting-ip': ADDRESS },
			body: '{}'
		}),
		env
	);
	ok('a declared length over the cap is refused before reading', declared.status === 400);
}

console.log('\n  ── updates, repeats and the month counters ──\n');

{
	const env = researchEnv();
	const tally = async () =>
		(await env.RESEARCH_DB!.prepare('SELECT received, withdrawn, replaced FROM research_tally').all<any>()).results;

	const first = await submitAssigned(env, 'fixture');
	const firstReceipt = first.body.receipt as string;
	ok('a first answer carries no revision', (await allRows(env))[0].revision === null && first.body.replaced === undefined);

	const replaced = await submitAssigned(env, 'fixture', { revision: 'update', replaces: firstReceipt });
	const afterReplace = await allRows(env);
	ok(
		'an update with the earlier receipt replaces that row in the same write',
		replaced.status === 200 &&
			replaced.body.replaced === true &&
			afterReplace.length === 1 &&
			afterReplace[0].receipt === replaced.body.receipt &&
			afterReplace[0].revision === 'replaced',
		JSON.stringify(afterReplace.map((r: any) => r.revision))
	);

	const unknown = await submitAssigned(env, 'fixture', { revision: 'update', replaces: 'not-a-receipt' });
	ok(
		'an update whose receipt matches nothing is kept and marked as an update',
		unknown.status === 200 && unknown.body.replaced === false && (await allRows(env)).some((r: any) => r.revision === 'update')
	);

	const shared = await submitAssigned(env, 'fixture', { revision: 'same-device' });
	ok('a browser that already answered marks the next answer same-device', shared.status === 200 && (await allRows(env)).some((r: any) => r.revision === 'same-device'));

	const invented = await submitAssigned(env, 'fixture', { revision: 'third' });
	ok('any other revision is refused 400', invented.status === 400);

	const withdrawn = await post(env, '/api/studies/fixture/withdraw', { receipt: shared.body.receipt });
	ok('a withdrawal still deletes', withdrawn.status === 200 && withdrawn.body.deleted === true);

	const [counts] = await tally();
	const stored = (await allRows(env)).length;
	ok(
		'the counters balance: stored = received - withdrawn - replaced',
		counts.received === 4 && counts.withdrawn === 1 && counts.replaced === 1 && stored === 2,
		JSON.stringify({ ...counts, stored })
	);

	const missing = await post(env, '/api/studies/fixture/withdraw', { receipt: shared.body.receipt });
	const [unchanged] = await tally();
	ok('a withdrawal that deletes nothing counts nothing', missing.body.deleted === false && unchanged.withdrawn === 1);
	// Two withdrawals of one receipt at once: both may find the row before either
	// deletes it, and only the one whose batch still finds it may count.
	const raced = await submitAssigned(env, 'fixture');
	const [a, b] = await Promise.all([
		post(env, '/api/studies/fixture/withdraw', { receipt: raced.body.receipt }),
		post(env, '/api/studies/fixture/withdraw', { receipt: raced.body.receipt })
	]);
	const [afterRace] = await tally();
	const storedAfterRace = (await allRows(env)).length;
	ok(
		'overlapping withdrawals of one receipt count it once',
		[a.body.deleted, b.body.deleted].filter((d) => d === true).length === 1 &&
			[a.body.deleted, b.body.deleted].includes(false) &&
			afterRace.withdrawn === 2 &&
			afterRace.received - afterRace.withdrawn - afterRace.replaced === storedAfterRace,
		JSON.stringify({ a: a.body, b: b.body, ...afterRace, stored: storedAfterRace })
	);
}

console.log('\n  ── the arm assignment ──\n');

{
	// The assignment from the instrument read verifies at submit and is stored.
	const env = researchEnv();
	const sent = await submitAssigned(env, 'fixture');
	ok('an assignment from the instrument read verifies and is accepted', sent.status === 200, sent.body.error ?? '');

	// The study read issues its own assignment; it verifies too.
	const detailEnv = researchEnv();
	const detail = await get(detailEnv, '/api/studies/fixture');
	const viaDetail = await post(
		detailEnv,
		'/api/studies/fixture/submit',
		submitPayload({ assignment: detail.body.assignment })
	);
	ok('an assignment from the study read verifies too', viaDetail.status === 200, viaDetail.body.error ?? '');

	// A token bound to other values, or a value outside the two arms, is refused.
	const tampered = {
		...sent.assignment,
		token: `${sent.assignment.token.slice(0, -1)}${sent.assignment.token.endsWith('0') ? '1' : '0'}`
	};
	const badToken = await post(
		researchEnv(),
		'/api/studies/fixture/submit',
		submitPayload({ assignment: tampered })
	);
	ok('a tampered token is refused 400', badToken.status === 400, badToken.body.error ?? '');

	const badValue = await post(
		researchEnv(),
		'/api/studies/fixture/submit',
		submitPayload({ assignment: { ...sent.assignment, blockOrder: 'sideways' } })
	);
	ok('an assignment value outside the two arms is refused 400', badValue.status === 400, badValue.body.error ?? '');

	// Absent: 400 while fielding in production, accepted with null arms under the
	// local dev override.
	const absent = await post(researchEnv(), '/api/studies/fixture/submit', submitPayload());
	ok('an absent assignment is refused 400 without the override', absent.status === 400, absent.body.error ?? '');

	const devEnv = researchEnv({ RESEARCH_DEV_STUDY: 'fixture', TURNSTILE_VERIFY: undefined });
	const waived = await post(devEnv, '/api/studies/fixture/submit', submitPayload());
	ok('an absent assignment is accepted under the override', waived.status === 200, waived.body.error ?? '');
	const devRow = (await allRows(devEnv))[0];
	ok(
		'the dev-path row stores null arms',
		Boolean(devRow) && devRow.block_order === null && devRow.scale_direction === null,
		`${devRow?.block_order} / ${devRow?.scale_direction}`
	);
}

console.log('\n  ── minimum completion time ──\n');

{
	// The fixture estimates five minutes, so the floor is 120,000 ms.
	const fastEnv = researchEnv();
	const fast = await submitAssigned(fastEnv, 'fixture', { completionMs: 119_999 });
	ok('a completion below the floor is refused 400', fast.status === 400, fast.body.error ?? '');
	ok(
		'the too-fast refusal keeps its message',
		fast.body.error === 'the completion time is below the study minimum',
		JSON.stringify(fast.body)
	);
	ok(
		'the too-fast refusal carries the remaining milliseconds',
		fast.body.retry_after_ms === 1,
		JSON.stringify(fast.body)
	);

	const early = await submitAssigned(researchEnv(), 'fixture', { completionMs: 30_000 });
	ok(
		'the wait is the exact gap to the floor',
		early.status === 400 && early.body.retry_after_ms === 90_000,
		JSON.stringify(early.body)
	);

	const floorEnv = researchEnv();
	const atFloor = await submitAssigned(floorEnv, 'fixture', { completionMs: 120_000 });
	ok('a completion at the floor is accepted', atFloor.status === 200, atFloor.body.error ?? '');
	ok('an accepted answer carries no wait', atFloor.body.retry_after_ms === undefined);

	const devEnv = researchEnv({ RESEARCH_DEV_STUDY: 'fixture', TURNSTILE_VERIFY: undefined });
	const waived = await post(devEnv, '/api/studies/fixture/submit', submitPayload({ completionMs: 1 }));
	ok('the dev override waives the floor', waived.status === 200, waived.body.error ?? '');

	// A study that pre-registers a speed exclusion (40 s) is refused at the door
	// only below half of it. A fast human between the two is stored and counted
	// by the published exclusion, instead of being shown an error at the end.
	const scored = {
		...fixtureInstrument,
		scoring: { exclusions: { min_completion_seconds: 40, straightline_items: [] } }
	} as unknown as typeof fixtureInstrument;
	const scoredRegistry: StudiesRegistry = {
		...FIXTURE_REGISTRY,
		instruments: { ...FIXTURE_REGISTRY.instruments, [`${fixtureInstrument.id}@${fixtureInstrument.version}`]: scored }
	};
	const bot = await submitAssigned(researchEnv({ STUDIES: scoredRegistry }), 'fixture', { completionMs: 19_999 });
	ok(
		'a scored study refuses below half its speed rule',
		bot.status === 400 && bot.body.retry_after_ms === 1,
		JSON.stringify(bot.body)
	);
	const human = await submitAssigned(researchEnv({ STUDIES: scoredRegistry }), 'fixture', { completionMs: 25_000 });
	ok('a fast human above that is accepted, for the published exclusion to count', human.status === 200, human.body.error ?? '');

	// The citizen budget's shape: exclusions only, 60 seconds. The door is 30
	// seconds, so a 45-second answer is stored and the 60-second rule counts it
	// in the published exclusion; a 20-second answer is refused with its wait.
	const exclusionsOnly = {
		...fixtureInstrument,
		scoring: { exclusions: { min_completion_seconds: 60 } }
	} as unknown as typeof fixtureInstrument;
	const exclusionsRegistry: StudiesRegistry = {
		...FIXTURE_REGISTRY,
		instruments: {
			...FIXTURE_REGISTRY.instruments,
			[`${fixtureInstrument.id}@${fixtureInstrument.version}`]: exclusionsOnly
		}
	};
	const at45Env = researchEnv({ STUDIES: exclusionsRegistry });
	const at45 = await submitAssigned(at45Env, 'fixture', { completionMs: 45_000 });
	ok('a 45-second completion is accepted above the 30-second door', at45.status === 200, at45.body.error ?? '');
	const stored45 = await allRows(at45Env);
	ok(
		'the 45-second answer is stored for the published exclusion to count',
		stored45.length === 1 && stored45[0].completion_ms === 45_000,
		JSON.stringify(stored45.map((row) => row.completion_ms))
	);
	const at20 = await submitAssigned(researchEnv({ STUDIES: exclusionsRegistry }), 'fixture', { completionMs: 20_000 });
	ok(
		'a 20-second completion is refused with the exact wait to the 30-second door',
		at20.status === 400 && at20.body.retry_after_ms === 10_000,
		JSON.stringify(at20.body)
	);
}

console.log('\n  ── the dev fielding override (local only) ──\n');

{
	// A design study, no challenge configured at all, override naming it: the
	// runner must be answerable end to end. The address rate limit, honeypot,
	// storage and validation stay on, and nothing in the response says why.
	const dev = researchEnv({ RESEARCH_DEV_STUDY: 'fixture-design', TURNSTILE_VERIFY: undefined });

	const read = await get(dev, '/api/studies/fixture-design');
	ok(
		'a design study reads as fielding under the override',
		read.status === 200 && read.body.study.status === 'fielding',
		read.body.study?.status
	);
	ok(
		'the override does not rewrite the registry entry',
		(FIXTURE_REGISTRY.studies[1] as { status: string }).status === 'design'
	);

	const sent = await post(dev, '/api/studies/fixture-design/submit', submitPayload());
	ok(
		'a submit succeeds with no challenge configured',
		sent.status === 200 && typeof sent.body.receipt === 'string',
		sent.body.error ?? ''
	);

	const rows = await allRows(dev);
	ok(
		'the row is stored against the design study',
		rows.length === 1 && rows[0].study_id === 'dt-fixture-002'
	);

	const counted = await get(dev, '/api/studies/fixture-design/count');
	ok('the count reflects the stored response', counted.status === 200 && counted.body.count === 1);

	const withdrawn = await post(dev, '/api/studies/fixture-design/withdraw', {
		receipt: sent.body.receipt
	});
	ok(
		'withdraw works under the override',
		withdrawn.status === 200 && withdrawn.body.deleted === true,
		withdrawn.body.error ?? ''
	);

	const after = await get(dev, '/api/studies/fixture-design/count');
	ok('the count falls back to zero', after.status === 200 && after.body.count === 0);

	// The override names a study by slug or id.
	const byId = researchEnv({ RESEARCH_DEV_STUDY: 'dt-fixture-002', TURNSTILE_VERIFY: undefined });
	const viaId = await post(byId, '/api/studies/fixture-design/submit', submitPayload());
	ok('the override names a study by id as well as slug', viaId.status === 200, viaId.body.error ?? '');

	const elsewhere = researchEnv({ RESEARCH_DEV_STUDY: 'fixture', TURNSTILE_VERIFY: undefined });
	const refused = await post(elsewhere, '/api/studies/fixture-design/submit', submitPayload());
	ok('an override naming another study does not open this one', refused.status === 409, refused.body.error ?? '');

	const declared = await get(researchEnv(), '/api/studies/fixture-design');
	ok(
		'without the override the study reads by its declared status',
		declared.status === 200 && declared.body.study.status === 'design',
		declared.body.study?.status
	);

	// Every other gate still applies under the override.
	const closed = await post(
		researchEnv({
			RESEARCH_DEV_STUDY: 'fixture-design',
			RESEARCH_OPEN: '0',
			TURNSTILE_VERIFY: undefined
		}),
		'/api/studies/fixture-design/submit',
		submitPayload()
	);
	ok('RESEARCH_OPEN still gates an overridden study', closed.status === 403);

	const trap = await post(
		dev,
		'/api/studies/fixture-design/submit',
		submitPayload({ website: 'http://spam.example' })
	);
	ok('the honeypot still refuses under the override', trap.status === 400);

	const limited = researchEnv({ RESEARCH_DEV_STUDY: 'fixture-design', TURNSTILE_VERIFY: undefined });
	const codes: number[] = [];
	for (let i = 0; i < 21; i++) {
		const r = await post(
			limited,
			'/api/studies/fixture-design/submit',
			submitPayload({ channel: `dev${i}` })
		);
		codes.push(r.status);
	}
	ok(
		'the response rate limit still applies under the override',
		codes.slice(0, 20).every((s) => s === 200) && codes[20] === 429,
		codes.join(',')
	);
}

console.log('\n  ── an ungenerated MaxDiff design ──\n');

{
	// Strict: a fielding study whose block has not been generated refuses the
	// submission at the block gate. The injected challenge passes first and the
	// assignment verifies, so the refusal can only be about the MaxDiff design.
	const strict = researchEnv();
	const strictAssignment = await assignmentFor(strict, 'fixture-maxdiff');
	const refused = await post(strict, '/api/studies/fixture-maxdiff/submit', {
		...submitPayload({ assignment: strictAssignment }),
		instrumentHash: maxdiffFixtureInstrument.hash
	});
	ok(
		'without the dev option a to-generate design is refused 409',
		refused.status === 409 &&
			refused.body.error === 'the MaxDiff design has not been generated for this instrument',
		refused.body.error ?? ''
	);

	// The local dev path: the override names the design study, no challenge is
	// configured, and the payload omits the block the runner cannot render.
	const dev = researchEnv({
		RESEARCH_DEV_STUDY: 'fixture-maxdiff-design',
		TURNSTILE_VERIFY: undefined
	});
	const accepted = await post(dev, '/api/studies/fixture-maxdiff-design/submit', {
		...submitPayload(),
		instrumentHash: maxdiffFixtureInstrument.hash
	});
	ok(
		'a dev-override submit that omits the block succeeds',
		accepted.status === 200 && typeof accepted.body.receipt === 'string',
		accepted.body.error ?? ''
	);

	// The same study without the override: the declared status gate refuses it.
	const designed = await post(researchEnv(), '/api/studies/fixture-maxdiff-design/submit', {
		...submitPayload(),
		instrumentHash: maxdiffFixtureInstrument.hash
	});
	ok('without the override the same submit is refused 409', designed.status === 409, designed.body.error ?? '');

	// The override does not make an ungenerated design scoreable: supplying a
	// block is still refused, exactly as it is in production.
	const supplied = await post(
		researchEnv({ RESEARCH_DEV_STUDY: 'fixture-maxdiff', TURNSTILE_VERIFY: undefined }),
		'/api/studies/fixture-maxdiff/submit',
		{ ...submitPayload(), instrumentHash: maxdiffFixtureInstrument.hash, maxdiff: [] }
	);
	ok(
		'the override still refuses a supplied block on a to-generate design',
		supplied.status === 409 &&
			supplied.body.error === 'the MaxDiff design has not been generated for this instrument',
		supplied.body.error ?? ''
	);
}

console.log('\n  ── a generated MaxDiff design stores its choices ──\n');

{
	const env = researchEnv({ RESEARCH_DEV_STUDY: 'fixture-maxdiff-generated', TURNSTILE_VERIFY: undefined });
	const assignment = await assignmentFor(env, 'fixture-maxdiff-generated');
	const submitted = await post(env, '/api/studies/fixture-maxdiff-generated/submit', {
		...submitPayload({ assignment }),
		instrumentHash: maxdiffGeneratedInstrument.hash,
		maxdiff: [
			{ set: 'mds1', most: 'pool_a', least: 'pool_d' },
			{ set: 'mds2', most: 'pool_e', least: 'pool_h' }
		]
	});
	ok(
		'a generated design accepts a complete block',
		submitted.status === 200 && typeof submitted.body.receipt === 'string',
		submitted.body.error ?? ''
	);
	const rows = await allRows(env);
	const stored = rows.length ? JSON.parse(String(rows[0].maxdiff ?? 'null')) : null;
	ok(
		'the MaxDiff choices are stored as JSON, not dropped',
		Array.isArray(stored) &&
			stored.length === 2 &&
			stored[0].set === 'mds1' &&
			stored[0].most === 'pool_a' &&
			stored[0].least === 'pool_d',
		JSON.stringify(stored)
	);
}

console.log('\n  ── the response rate limit ──\n');

{
	const env = researchEnv();
	const assignment = await assignmentFor(env, 'fixture');
	const statuses: number[] = [];
	for (let i = 0; i < 21; i++) {
		const r = await post(env, '/api/studies/fixture/submit', submitPayload({ assignment, channel: `wave${i}` }));
		statuses.push(r.status);
	}
	ok('twenty submissions from one address pass inside the window', statuses.slice(0, 20).every((s) => s === 200), statuses.join(','));
	ok('the twenty-first is refused 429', statuses[20] === 429);

	// The limit is per action, so the same address can still withdraw.
	const receipt = (await allRows(env))[0].receipt as string;
	const clean = await post(env, '/api/studies/fixture/withdraw', { receipt });
	ok('the response limit does not block withdraw', clean.status === 200 && clean.body.deleted === true);
}

console.log('\n  ── a partial first month counts like any month ──\n');

{
	// The real instrument opening on 23 October 2026. The clock is held at 25
	// October, so the check reads the same on any day it is run.
	const pmDoc = parseYaml(
		readFileSync(join(HERE, '..', 'research', 'portal', 'study-002', 'instrument-v0.yaml'), 'utf8')
	) as InstrumentDocument;
	const pmPolice = compileInstrument(pmDoc);
	const registry: StudiesRegistry = {
		meta: { generated: 'fixture', count: 1, schemaVersion: 1 },
		studies: [{ ...study('index', 'fielding', 'dt-research-002', pmPolice), fielding_window: { start: '2026-10-23', end: null } }],
		instruments: { [`${pmPolice.id}@${pmPolice.version}`]: pmPolice }
	};
	const env = researchEnv({ STUDIES: registry });
	const realNow = Date.now;
	const clock = Date.UTC(2026, 9, 25, 11, 0, 0);
	Date.now = () => clock;
	try {
		for (let i = 0; i < 120; i++) {
			await env.RESEARCH_DB!.prepare(
				`INSERT INTO research_responses
				 (receipt, study_id, instrument_id, instrument_version, instrument_hash, locale, channel,
				  consent_version, started_at, submitted_at, completion_ms, answers, created_at)
				 VALUES (?, 'dt-research-002', ?, ?, ?, 'en', 'direct', 'v1', ?, ?, 90000, ?, ?)`
			)
				.bind(
					`partial-${i}`, pmPolice.id, pmPolice.version, pmPolice.hash, clock - 90_000 - i * 1000, clock - i * 1000,
					JSON.stringify({
						pti_t1: 3 + (i % 5), pti_t2: 4, pti_t3: 5, pti_t4: 3, pti_t5: 4,
						pti_g1: 6, pti_g2: 4, pti_g3: 6, pti_g4: 6, pti_g6: 5, pti_g5: 6,
						pti_e1: 'no', pti_e5: ['none']
					}),
					clock - i * 1000
				)
				.run();
		}
		const live = await get(env, '/api/studies/index/live');
		const months = live.body.series?.months ?? [];
		ok('the series opens with October 2026, the partial first month', live.status === 200 && months.length === 1 && months[0].period === '2026-10', JSON.stringify(months.map((m: any) => m.period)));
		ok('the partial first month starts the monthly level at its own mean', months[0]?.n === 120 && months[0]?.index.level !== null && Math.abs(months[0].index.level - (months[0].results?.index.mean ?? -1)) < 1e-9);
		ok('it counts in the 12-month reading', live.body.series?.window?.n === 120, String(live.body.series?.window?.n));
		ok('it counts toward the first-figure floor and the since-launch figure', live.body.floor?.n === 120 && live.body.floor?.reached === true && live.body.results?.n === 120);
	} finally {
		Date.now = realNow;
	}
}

console.log('\n  ── the monthly live index ──\n');

{
	// The real study-002 instrument on a fielding fixture study, with rows
	// written straight to storage so they can sit in a month that has closed.
	const policeDoc = parseYaml(
		readFileSync(join(HERE, '..', 'research', 'portal', 'study-002', 'instrument-v0.yaml'), 'utf8')
	) as InstrumentDocument;
	const police = compileInstrument(policeDoc);
	const registry: StudiesRegistry = {
		meta: { generated: 'fixture', count: 1, schemaVersion: 1 },
		studies: [{ ...study('index', 'fielding', 'dt-research-002', police), fielding_window: { start: '2026-01-01', end: null } }],
		instruments: { [`${police.id}@${police.version}`]: police }
	};
	const env = researchEnv({ STUDIES: registry });
	const now = Date.now();
	const answers = (t: number) =>
		JSON.stringify({
			pti_t1: t, pti_t2: t, pti_t3: t, pti_t4: t, pti_t5: t,
			pti_g1: 6, pti_g2: 4, pti_g3: 6, pti_g4: 6, pti_g5: 6,
			pti_e1: 'no', pti_e5: ['none']
		});
	const insert = (receipt: string, submittedAt: number, t: number, channel = 'direct') =>
		env.RESEARCH_DB!.prepare(
			`INSERT INTO research_responses
			 (receipt, study_id, instrument_id, instrument_version, instrument_hash, locale, channel,
			  consent_version, started_at, submitted_at, completion_ms, answers, created_at)
			 VALUES (?, 'dt-research-002', ?, ?, ?, 'en', ?, 'v1', ?, ?, 90000, ?, ?)`
		)
			.bind(
				receipt,
				police.id,
				police.version,
				police.hash,
				channel,
				submittedAt - 90_000,
				submittedAt,
				answers(t),
				submittedAt
			)
			.run();
	const earlier = now - 40 * 86_400_000;
	// The channels: three answers through a minor link, five through the one
	// that carries this month, and the rest direct. The link codes are
	// distinctive strings so the payload can be searched for them.
	for (let i = 0; i < 40; i++) await insert(`old-${i}`, earlier + i * 1000, 3 + (i % 4), i < 3 ? 'clip' : 'direct');
	for (let i = 0; i < 5; i++) await insert(`new-${i}`, now - 60_000 - i * 1000, 7, 'wave');

	// Below the first-figure floor (100 valid answers): counts only.
	const early = await get(env, '/api/studies/index/live');
	const earlyMonths = early.body.series?.months ?? [];
	ok(
		'below the first-figure floor only counts are published',
		early.status === 200 &&
			early.body.floor?.reached === false &&
			early.body.floor?.n === 45 &&
			early.body.floor?.first_figure_n === 100 &&
			early.body.results === null &&
			earlyMonths.every((m: any) => m.results === null && m.index.level === null) &&
			early.body.series?.window?.results === null,
		JSON.stringify(early.body.floor)
	);
	ok(
		'and the link check waits for the floor with every other figure',
		early.body.series?.window?.links === null
	);
	ok(
		'and the counts are there: per month and in all',
		earlyMonths.reduce((sum: number, m: any) => sum + m.n, 0) === 45 && early.body.series?.window?.n === 45
	);

	// The commitment. These rows were written past the API, so no counter saw
	// them: exactly the case the ledger exists to expose.
	const commitments = early.body.commitments;
	ok(
		'the payload carries this month and last month, last month closed',
		commitments?.current?.closed === false &&
			commitments?.previous?.closed === true &&
			commitments.current.period > commitments.previous.period &&
			/^[0-9a-f]{64}$/.test(commitments.current.digest)
	);
	ok(
		'rows that no counter saw arrive show as an unbalanced month',
		commitments.current.stored === 5 && commitments.current.received === 0 && commitments.current.balanced === false,
		JSON.stringify(commitments.current)
	);
	const commitmentText = JSON.stringify(commitments);
	ok(
		'the commitment carries no receipt and no link code',
		!commitmentText.includes('new-') && !commitmentText.includes('wave') && !commitmentText.includes('clip')
	);

	// Past it: figures appear, and each month still needs 30 of its own.
	for (let i = 40; i < 100; i++) await insert(`old-${i}`, earlier + i * 1000, 3 + (i % 4));
	const live = await get(env, '/api/studies/index/live');
	const months = live.body.series?.months ?? [];
	ok('past the floor the figures are published', live.body.floor?.reached === true && live.body.results?.n === 105);
	ok('the live results carry a monthly series', live.status === 200 && months.length >= 2, `${months.length} months`);
	ok(
		'the series starts at the first fielding month',
		months[0]?.period === '2026-01',
		months[0]?.period ?? ''
	);
	const last = months[months.length - 1];
	ok(
		'the current month under the month floor publishes its count, not its figures',
		last?.closed === false && last?.n === 5 && last?.results === null
	);
	const observed = months.find((m: any) => m.n === 100);
	// 100 last month and 5 this month: the month's own figures beside the
	// all-time ones would give the 5, so the month keeps its level and its count
	// and withholds its figures (test-ledger covers the month showing them).
	ok(
		'a closed month publishes its level, and withholds its own figures while the rest is under the cell floor',
		observed?.closed === true && observed?.index.level !== null && observed?.n === 100 && observed?.results === null
	);
	ok(
		'a current month under the floor carries the closed level forward',
		last?.index.gain === null && last?.index.level === observed?.index.level
	);
	const window = live.body.series?.window;
	ok(
		'the live results carry the 12-month window, every recent answer in it',
		window?.months === 12 && window?.last === last?.period && window?.results?.n_total === 105,
		`${window?.first}..${window?.last} n_total ${window?.results?.n_total}`
	);
	ok(
		'no row, receipt or timestamp leaves the endpoint',
		!JSON.stringify(live.body).includes('old-0') && !JSON.stringify(live.body).includes(String(earlier))
	);
	ok(
		'and no link code leaves it either: the channels are read and never sent',
		!JSON.stringify(live.body).includes('wave') &&
			!JSON.stringify(live.body).includes('clip') &&
			!JSON.stringify(live.body).includes('"direct"'),
		JSON.stringify(window?.links)
	);
	// Eight of the 105 answers came through a link, five of them through the
	// dominant one. Each of the 100 direct answers scores
	// I = 100 · (t/10 + 0.4 + 1) / 3, with trust 3, 4, 5 and 6 in equal numbers,
	// so their mean index is 61.666…, while the five through the dominant link
	// answer 7 (I = 70), above it.
	const indexOf = (t: number) => ((t / 10 + 0.4 + 1) / 3) * 100;
	const directMean = (indexOf(3) + indexOf(4) + indexOf(5) + indexOf(6)) / 4;
	const links = window?.links;
	ok(
		'the payload carries the link check as three numbers',
		links?.linked_share === 8 / 105 &&
			links?.largest_link_share === 5 / 105 &&
			Object.keys(links ?? {}).length === 3,
		JSON.stringify(links)
	);
	ok(
		'and nothing but those three numbers: no code, no per-channel count',
		Object.keys(links ?? {}).join() === 'linked_share,largest_link_share,index_without_largest',
		Object.keys(links ?? {}).join()
	);
	// A link of five answers is below the cell floor of 20, so no counterfactual
	// is published from it: read beside the window mean, it would give that
	// group's own mean away.
	ok(
		'a dominant link under the cell floor publishes its shares and no counterfactual',
		links?.index_without_largest === null,
		JSON.stringify(links)
	);

	// Twenty more through the same link and thirty more direct: the link now
	// clears the cell floor, and 130 answers remain, so the counterfactual is a
	// figure. It is the mean over the answers that did not come through it.
	for (let i = 0; i < 20; i++) await insert(`link-${i}`, now - 30_000 - i * 1000, 7, 'wave');
	for (let i = 0; i < 30; i++) await insert(`direct-${i}`, now - 30_000 - i * 1000, 7, 'direct');
	const grown = await get(env, '/api/studies/index/live');
	const grownWindow = grown.body.series?.window;
	ok(
		'a dominant link over the cell floor publishes its counterfactual',
		grownWindow?.links?.linked_share === 28 / 155 &&
			grownWindow?.links?.largest_link_share === 25 / 155 &&
			Math.abs((grownWindow?.links?.index_without_largest ?? 0) - (100 * directMean + 30 * indexOf(7)) / 130) <
				1e-9,
		`n_total ${grownWindow?.results?.n_total} ${JSON.stringify(grownWindow?.links)}`
	);

	const closedMonth = await post(env, '/api/studies/index/withdraw', { receipt: 'old-0' });
	ok('an answer from a closed month cannot be deleted', closedMonth.status === 409, closedMonth.body.error ?? '');
	const thisMonth = await post(env, '/api/studies/index/withdraw', { receipt: 'new-0' });
	ok('an answer from this month can be deleted', thisMonth.status === 200 && thisMonth.body.deleted === true);
	const unknown = await post(env, '/api/studies/index/withdraw', { receipt: 'nobody' });
	ok('an unknown receipt reports false, not a month error', unknown.status === 200 && unknown.body.deleted === false);

	// The deleted answer was one of the dominant link's, so the shares move and
	// the same 130 answers remain: the counterfactual stays put.
	const afterDelete = await get(env, '/api/studies/index/live');
	const moved = afterDelete.body.series?.window?.links;
	ok(
		'a deleted answer moves the shares and leaves the counterfactual alone',
		moved?.linked_share === 27 / 154 &&
			moved?.largest_link_share === 24 / 154 &&
			moved?.index_without_largest === grownWindow?.links?.index_without_largest,
		JSON.stringify(moved)
	);
}

console.log('\n  ── the live payload is computed once a minute ──\n');

{
	// The real study-002 instrument and the same instrument one version
	// earlier: the cache key is the study and the instrument hash, so a new
	// wave must never be served the previous wave's payload.
	const policeDoc = parseYaml(
		readFileSync(join(HERE, '..', 'research', 'portal', 'study-002', 'instrument-v0.yaml'), 'utf8')
	) as InstrumentDocument;
	const police = compileInstrument(policeDoc);
	const prior = compileInstrument({ ...policeDoc, instrument: { ...policeDoc.instrument, version: '0.1.0' } });
	ok('the two instrument versions hash differently', police.hash !== prior.hash);

	const registry: StudiesRegistry = {
		meta: { generated: 'fixture', count: 3, schemaVersion: 1 },
		studies: [
			{ ...study('index', 'fielding', 'dt-research-002', police), fielding_window: { start: '2026-01-01', end: null } },
			{ ...study('index-prior', 'fielding', 'dt-research-002', prior), fielding_window: { start: '2026-01-01', end: null } },
			study('index-design', 'design', 'dt-research-002', police)
		],
		instruments: {
			[`${police.id}@${police.version}`]: police,
			[`${prior.id}@${prior.version}`]: prior
		}
	};

	// Computations counted through the storage interface, so a read served from
	// the cache is visible as a computation that never ran. One computation
	// reads the month counters exactly once (beside the rows it scores and the
	// rows it fingerprints), so that read is what is counted.
	const researchDb = localDb(':memory:');
	void researchDb.exec(RESEARCH_SCHEMA);
	let queries = 0;
	const db: Db = {
		prepare(sql: string) {
			if (sql.includes('FROM research_tally')) queries++;
			return researchDb.prepare(sql);
		},
		exec: (sql: string) => researchDb.exec(sql),
		batch: (statements) => researchDb.batch(statements)
	};

	// The cache carries its own clock, so a lifetime can pass in a test without
	// the test sleeping through a minute.
	let clock = Date.now();
	const inner = memoryLiveCache(() => clock);
	const touched: Array<{ op: 'get' | 'put'; key: string }> = [];
	const cache: LiveCache = {
		async get(key) {
			touched.push({ op: 'get', key });
			return inner.get(key);
		},
		async put(key, entry) {
			touched.push({ op: 'put', key });
			return inner.put(key, entry);
		}
	};

	const env = researchEnv({ STUDIES: registry, RESEARCH_DB: db, LIVE_CACHE: cache });
	const liveRead = async (target: Env, slug: string) => {
		const res = await handle(new Request(`https://community.example/api/studies/${slug}/live`), target);
		const text = await res.text();
		return { status: res.status, text, body: JSON.parse(text) as any, age: res.headers.get('cache-control') };
	};
	const puts = () => touched.filter((t) => t.op === 'put').map((t) => t.key);

	const now = Date.now();
	const answers = (t: number) =>
		JSON.stringify({
			pti_t1: t, pti_t2: t, pti_t3: t, pti_t4: t, pti_t5: t,
			pti_g1: 6, pti_g2: 4, pti_g3: 6, pti_g4: 6, pti_g5: 6,
			pti_e1: 'no', pti_e5: ['none']
		});
	const insert = (receipt: string, submittedAt: number, t: number, instrument: RuntimeInstrument) =>
		db
			.prepare(
				`INSERT INTO research_responses
				 (receipt, study_id, instrument_id, instrument_version, instrument_hash, locale, channel,
				  consent_version, started_at, submitted_at, completion_ms, answers, created_at)
				 VALUES (?, 'dt-research-002', ?, ?, ?, 'en', 'direct', 'v1', ?, ?, 90000, ?, ?)`
			)
			.bind(receipt, instrument.id, instrument.version, instrument.hash, submittedAt - 90_000, submittedAt, answers(t), submittedAt)
			.run();
	for (let i = 0; i < 3; i++) await insert(`cur-${i}`, now - 30_000 - i * 1000, 4 + i, police);
	for (let i = 0; i < 2; i++) await insert(`old-${i}`, now - 20_000 - i * 1000, 6, prior);

	const before = queries;
	const first = await liveRead(env, 'index');
	ok('the first live read computes the payload and stores it', first.status === 200 && queries === before + 1, `${queries - before} queries`);
	ok('and the response advertises the age the entry is kept for', first.age === 'public, max-age=60', first.age ?? '');

	const second = await liveRead(env, 'index');
	ok('a second read inside the minute runs no query', second.status === 200 && queries === before + 1, `${queries - before} queries`);
	ok('and it serves the stored payload byte for byte', second.text === first.text);
	ok('without rewriting the entry', puts().length === 1, puts().join(' '));

	const wave = await liveRead(env, 'index-prior');
	ok('a read for the other instrument hash recomputes', wave.status === 200 && queries === before + 2, `${queries - before} queries`);
	ok(
		'and the two waves never share an entry',
		first.body.instrument.hash === police.hash &&
			first.body.received === 3 &&
			wave.body.instrument.hash === prior.hash &&
			wave.body.received === 2,
		`${first.body.received} against ${wave.body.received}`
	);
	const waveAgain = await liveRead(env, 'index-prior');
	ok('the second wave is served from its own entry', waveAgain.status === 200 && waveAgain.text === wave.text && queries === before + 2);

	clock += 61_000;
	const later = await liveRead(env, 'index');
	ok('a read after the minute recomputes', later.status === 200 && queries === before + 3, `${queries - before} queries`);
	// The seed is fixed, so the same rows give the same figures; only the stamp
	// moves, and the stamp is the one field a recomputation owns.
	const withoutStamp = (body: any) => JSON.stringify({ ...body, generated_at: null });
	ok('and the recomputation gives the same figures', withoutStamp(later.body) === withoutStamp(first.body));

	const stored = puts();
	const notOpen = await liveRead(env, 'index-design');
	ok('a study not collecting responses is refused 409', notOpen.status === 409, notOpen.body?.error ?? '');
	const unknown = await liveRead(env, 'no-such-study');
	ok('an unknown study is refused 404', unknown.status === 404);
	ok(
		'and no refusal is ever stored, so nothing cached can be an error',
		JSON.stringify(puts()) === JSON.stringify(stored) && queries === before + 3,
		puts().join(' ')
	);

	// A cache that cannot be written must not take the endpoint down with it:
	// the read recomputes and answers, exactly as every read did before.
	const broken = researchEnv({
		STUDIES: registry,
		RESEARCH_DB: db,
		LIVE_CACHE: { get: async () => null, put: async () => { throw new Error('the edge is not interested'); } }
	});
	const unwritten = await liveRead(broken, 'index');
	ok('an unwritable cache does not fail the live read', unwritten.status === 200 && unwritten.body.received === 3, unwritten.body?.error ?? '');

	// Readers that miss together share the computation in flight, so a burst on
	// an expired entry costs one read of the table rather than one per reader.
	clock += 61_000;
	const burstBefore = queries;
	const burst = await Promise.all([liveRead(env, 'index'), liveRead(env, 'index'), liveRead(env, 'index')]);
	ok(
		'a burst of concurrent misses runs one computation',
		queries === burstBefore + 1,
		`${queries - burstBefore} queries`
	);
	ok(
		'and every reader in the burst is answered with the same body',
		burst.every((r) => r.status === 200 && r.text === burst[0].text),
		burst.map((r) => r.status).join(',')
	);
	// The shared work is released the moment it settles: the next burst
	// recomputes once rather than being handed the finished promise again.
	const again = await Promise.all([liveRead(env, 'index'), liveRead(env, 'index'), liveRead(env, 'index')]);
	ok(
		'a later burst recomputes once instead of reusing the settled promise',
		queries === burstBefore + 2 && again.every((r) => r.text !== burst[0].text),
		`${queries - burstBefore} queries`
	);

	// A shared computation can be lost: the request that started it is
	// cancelled, its promise never settles and is never released. Readers wait
	// on it for a bounded time and then compute for themselves, and the reader
	// that takes the key over is the one later readers share. Called directly,
	// with a wait of 50 ms instead of the endpoint's ten seconds.
	const WAIT = 50;
	const elapsed = async (run: () => Promise<string>) => {
		const t0 = Date.now();
		const value = await run();
		return { value, ms: Date.now() - t0 };
	};
	const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
	void computeLive('test:lost', () => new Promise<string>(() => {}), WAIT);
	const rescued = await elapsed(() => computeLive('test:lost', async () => 'own', WAIT));
	ok(
		'a reader behind a computation that never settles is answered by its own',
		rescued.value === 'own' && rescued.ms >= WAIT - 10 && rescued.ms < 1000,
		`${rescued.value} after ${rescued.ms} ms`
	);
	void computeLive('test:old', () => new Promise<string>(() => {}), WAIT);
	await sleep(WAIT + 20);
	const late = await elapsed(() => computeLive('test:old', async () => 'fresh', WAIT));
	ok(
		'a reader arriving after the wait has passed does not wait at all',
		late.value === 'fresh' && late.ms < WAIT,
		`${late.value} after ${late.ms} ms`
	);
	let runs = 0;
	let begun!: () => void;
	let finish!: (body: string) => void;
	const begin = new Promise<void>((resolve) => (begun = resolve));
	void computeLive('test:taken', () => new Promise<string>(() => {}), WAIT);
	const takeover = computeLive(
		'test:taken',
		() => {
			runs++;
			begun();
			return new Promise<string>((resolve) => (finish = resolve));
		},
		WAIT
	);
	await begin;
	const behind = computeLive('test:taken', async () => { runs++; return 'third'; }, WAIT);
	finish('taken over');
	ok(
		'and the reader that took the key over is the one later readers share',
		(await takeover) === 'taken over' && (await behind) === 'taken over' && runs === 1,
		`${await behind}, ${runs} computations`
	);

	// A body read from storage advertises what is left of its entry, so a
	// browser cannot hold a figure for two lifetimes by fetching at the end of
	// the first.
	const nearlyGone: LiveCache = {
		async get() {
			// 2.5 s rather than 3: the request's clock is read a moment before this
			// entry is, and a whole-second ceiling must not turn that moment into 4.
			return { body: '{"stored":true}', expires_at: Date.now() + 2_500 };
		},
		async put() {}
	};
	const aged = researchEnv({ STUDIES: registry, RESEARCH_DB: db, LIVE_CACHE: nearlyGone });
	const agedRead = await liveRead(aged, 'index');
	ok(
		'a stored body advertises the lifetime it has left',
		agedRead.status === 200 && agedRead.text === '{"stored":true}' && agedRead.age === 'public, max-age=3',
		agedRead.age ?? ''
	);
}

console.log('\n  ── the real registry ──\n');

{
	const REGISTRY = join(HERE, '..', 'src', 'generated', 'studies.json');
	if (!existsSync(REGISTRY)) {
		bail('src/generated/studies.json is missing — run `npm run data` (or `npm run build`) first');
	}
	const real = JSON.parse(readFileSync(REGISTRY, 'utf8')) as StudiesRegistry;
	const realStudy = real.studies[0] as { slug: string; status: string };
	ok('the real study is in design', realStudy.status === 'design', realStudy.slug);

	const env = researchEnv({ STUDIES: real, TURNSTILE_VERIFY: async () => true });
	const refused = await post(env, `/api/studies/${realStudy.slug}/submit`, submitPayload());
	ok('a submit against the real registry is refused 409', refused.status === 409, refused.body.error ?? '');

	// The police index is fielding once its instrument is frozen, and the
	// submission gate is what keeps it closed until a deployment opens it.
	const police = real.studies.find((entry) => (entry as { slug: string }).slug === 'police') as { slug: string; status: string } | undefined;
	ok('the real police index is fielding', police?.status === 'fielding', police?.status);
	const closedEnv = researchEnv({ STUDIES: real, RESEARCH_OPEN: undefined, TURNSTILE_VERIFY: async () => true });
	const closed = await post(closedEnv, '/api/studies/police/submit', submitPayload());
	ok('with RESEARCH_OPEN unset the fielding police index refuses a submit 403', closed.status === 403, `${closed.status} ${closed.body.error ?? ''}`);
	const read = await get(closedEnv, '/api/studies/police');
	ok('and reads as not accepting', read.body.study?.accepting === false && read.body.study?.status === 'fielding');
}

console.log('\n  ── the police study is byte-identical under the new gate ──\n');

{
	// Captured from the base commit before the gate change, with RESEARCH_OPEN=1,
	// storage present and no RESEARCH_ACCEPT. The study object is deterministic;
	// the assignment is not, so it is not in the capture and is not compared.
	//
	// This is the promise ticket 0029 makes: the police study's JSON does not
	// move when the per-study list is absent (the deployed state) or when the
	// police study is the one named.
	const REGISTRY = join(HERE, '..', 'src', 'generated', 'studies.json');
	const GOLDEN = join(HERE, 'fixtures', 'police-study-2026-11-17.json');
	if (!existsSync(REGISTRY)) bail('src/generated/studies.json is missing — run `npm run data` (or `npm run build`) first');
	if (!existsSync(GOLDEN)) bail('scripts/fixtures/police-study-2026-11-17.json is missing');
	const real = JSON.parse(readFileSync(REGISTRY, 'utf8')) as StudiesRegistry;
	const golden = readFileSync(GOLDEN, 'utf8').trim();

	const policeRead = async (over: Partial<Env>) => {
		const env = researchEnv({ STUDIES: real, TURNSTILE_VERIFY: async () => true, ...over });
		return get(env, '/api/studies/police');
	};
	const policeSubmit = async (over: Partial<Env>) => {
		const env = researchEnv({ STUDIES: real, TURNSTILE_VERIFY: async () => true, ...over });
		return post(env, '/api/studies/police/submit', submitPayload());
	};

	const before = await policeRead({});
	ok(
		'the police study object is byte-identical with no allowlist',
		JSON.stringify(before.body.study) === golden,
		`${JSON.stringify(before.body.study).length} bytes`
	);

	const listed = await policeRead({ RESEARCH_ACCEPT: 'police' });
	ok('and byte-identical when the police study is the allowlist', JSON.stringify(listed.body.study) === golden);

	const omitted = await policeRead({ RESEARCH_ACCEPT: 'citizen-budget' });
	const closedGolden = golden.replace(/"accepting":true}$/, '"accepting":false}');
	ok(
		'an allowlist that omits the police study changes only the accepting flag',
		JSON.stringify(omitted.body.study) === closedGolden,
		String(omitted.body.study.accepting)
	);
	ok('and the declared status is still fielding', omitted.body.study.status === 'fielding', omitted.body.study.status);

	// The gate, not the status, is what a submit meets. With the police study
	// named the plain fixture payload passes the gate and stops later (400, no
	// assignment); with it omitted the gate answers first with 403.
	const named = await policeSubmit({ RESEARCH_ACCEPT: 'police' });
	const gateClosed = await policeSubmit({ RESEARCH_ACCEPT: 'citizen-budget' });
	ok(
		'a submit to the named police study passes the gate and fails later',
		named.status === 400 && named.body.error !== 'submissions are closed',
		`${named.status} ${named.body.error ?? ''}`
	);
	ok(
		'a submit to the omitted police study stops at the gate',
		gateClosed.status === 403 && gateClosed.body.error === 'submissions are closed',
		`${gateClosed.status} ${gateClosed.body.error ?? ''}`
	);
}

console.log('\n  ── the first-party proof of work ──\n');

{
	// No Turnstile verifier in these envs: the proof-of-work path is the one
	// under test. The production difficulty is the one exercised — the tests
	// solve it for real, because lowering it here would be testing a different
	// gate from the one that ships.
	const env = researchEnv({ TURNSTILE_VERIFY: undefined });

	const challenge = await get(env, '/api/studies/fixture/challenge');
	ok(
		'a fielding study issues a challenge',
		challenge.status === 200 &&
			/^[0-9a-f]{32}$/.test(challenge.body.salt ?? '') &&
			challenge.body.difficulty === 17 &&
			/^[0-9a-f]{64}$/.test(challenge.body.sig ?? ''),
		challenge.body.error ?? ''
	);
	ok(
		'the challenge expires about two hours out',
		challenge.body.expires > Date.now() + 7_000_000 &&
			challenge.body.expires < Date.now() + 7_400_000,
		String(challenge.body.expires)
	);

	const missing = await get(env, '/api/studies/no-such-study/challenge');
	ok('an unknown study has no challenge', missing.status === 404);
	const notFielding = await get(env, '/api/studies/fixture-design/challenge');
	ok('a study not fielding has no challenge', notFielding.status === 409);

	// The issued challenge verifies: solve it and submit with a live assignment.
	const assignment = await assignmentFor(env, 'fixture');
	const nonce = await solve(challenge.body.salt, challenge.body.difficulty);
	const pow = { ...challenge.body, nonce };
	const accepted = await post(env, '/api/studies/fixture/submit', submitPayload({ assignment, pow }));
	ok('a solved challenge is accepted', accepted.status === 200, accepted.body.error ?? '');

	const spent = await env.RESEARCH_DB!.prepare('SELECT * FROM research_pow_used').all<any>();
	const spentRow = spent.results[0];
	ok(
		'the spent salt is recorded, and the table keeps nothing about a person',
		spent.results.length === 1 &&
			spentRow?.salt === challenge.body.salt &&
			JSON.stringify(Object.keys(spentRow ?? {})) === JSON.stringify(['salt', 'expires']),
		Object.keys(spentRow ?? {}).join(', ')
	);

	// The same solved challenge again, on another channel so the row would
	// differ: the salt is spent, so it is refused before a second row exists.
	const replayed = await post(
		env,
		'/api/studies/fixture/submit',
		submitPayload({ assignment, pow, channel: 'replay' })
	);
	ok(
		'a replayed salt is refused 403',
		replayed.status === 403 && replayed.body.error === 'the bot check failed',
		replayed.body.error ?? ''
	);

	// A wrong nonce under an otherwise valid challenge.
	const wrongEnv = researchEnv({ TURNSTILE_VERIFY: undefined });
	const wrongChallenge = await get(wrongEnv, '/api/studies/fixture/challenge');
	const wrongNonce = await failSolve(wrongChallenge.body.salt, wrongChallenge.body.difficulty);
	const wrong = await post(
		wrongEnv,
		'/api/studies/fixture/submit',
		submitPayload({ pow: { ...wrongChallenge.body, nonce: wrongNonce } })
	);
	ok(
		'a wrong nonce is refused 403',
		wrong.status === 403 && wrong.body.error === 'the bot check failed',
		wrong.body.error ?? ''
	);

	// A tampered signature over an issued challenge.
	const sigEnv = researchEnv({ TURNSTILE_VERIFY: undefined });
	const sigChallenge = await get(sigEnv, '/api/studies/fixture/challenge');
	const sig = sigChallenge.body.sig as string;
	const tampered = `${sig.slice(0, -1)}${sig.endsWith('0') ? '1' : '0'}`;
	const badSig = await post(
		sigEnv,
		'/api/studies/fixture/submit',
		submitPayload({ pow: { ...sigChallenge.body, sig: tampered, nonce: 0 } })
	);
	ok(
		'a tampered signature is refused 403',
		badSig.status === 403 && badSig.body.error === 'the bot check failed',
		badSig.body.error ?? ''
	);

	// An expired challenge, signed with the same secret but past its expiry.
	const expiredEnv = researchEnv({ TURNSTILE_VERIFY: undefined });
	const expiredSalt = randomSalt();
	const expiredAt = Date.now() - 1;
	const expired = await post(
		expiredEnv,
		'/api/studies/fixture/submit',
		submitPayload({
			pow: {
				salt: expiredSalt,
				difficulty: 17,
				expires: expiredAt,
				sig: signChallenge(expiredEnv, 'dt-fixture-001', expiredSalt, 17, expiredAt),
				nonce: 0
			}
		})
	);
	ok(
		'an expired challenge is refused 403',
		expired.status === 403 && expired.body.error === 'the bot check failed',
		expired.body.error ?? ''
	);

	// A difficulty lowered by the client: the test signs a challenge at 16 the
	// way the server signs its own, so only the difficulty gate can refuse it.
	const loweredEnv = researchEnv({ TURNSTILE_VERIFY: undefined });
	const loweredSalt = randomSalt();
	const loweredExpires = Date.now() + 3_600_000;
	const loweredNonce = await solve(loweredSalt, 16);
	const lowered = await post(
		loweredEnv,
		'/api/studies/fixture/submit',
		submitPayload({
			pow: {
				salt: loweredSalt,
				difficulty: 16,
				expires: loweredExpires,
				sig: signChallenge(loweredEnv, 'dt-fixture-001', loweredSalt, 16, loweredExpires),
				nonce: loweredNonce
			}
		})
	);
	ok(
		'a client-lowered difficulty is refused 403',
		lowered.status === 403 && lowered.body.error === 'the bot check failed',
		lowered.body.error ?? ''
	);
}

console.log('\n  ── Turnstile and the dev override are unchanged ──\n');

{
	// An injected verifier is still the challenge that runs: no proof of work is
	// sent, and the submission is accepted because the verifier said so.
	let verified = 0;
	const env = researchEnv({
		TURNSTILE_VERIFY: async () => {
			verified++;
			return true;
		}
	});
	const sent = await submitAssigned(env, 'fixture');
	ok(
		'the injected Turnstile verifier is still used',
		sent.status === 200 && verified === 1,
		sent.body.error ?? ''
	);

	// The local override skips the challenge entirely, exactly as before.
	const dev = researchEnv({ RESEARCH_DEV_STUDY: 'fixture', TURNSTILE_VERIFY: undefined });
	const waived = await post(dev, '/api/studies/fixture/submit', submitPayload());
	ok('the dev override still skips the check', waived.status === 200, waived.body.error ?? '');
}

console.log('\n  ── the Turnstile site-key switch ──\n');

{
	const SECRET = 'a-secret-value-that-is-not-a-real-key';
	const SITEKEY = 'a-public-site-key-that-is-not-a-real-key';

	// Off: no site key travels, and the only check is the first-party proof of work.
	const off = researchEnv({ TURNSTILE_VERIFY: undefined });
	const offChallenge = await get(off, '/api/studies/fixture/challenge');
	ok(
		'with neither variable set the challenge carries no site key',
		offChallenge.status === 200 && !('turnstileSiteKey' in offChallenge.body),
		Object.keys(offChallenge.body).join(', ')
	);

	// Secret only, behaving exactly as today: verification runs, but the site key
	// the widget needs is absent, so the page renders no widget and every
	// submission is refused. The site key is required for the switch to be usable;
	// with only the secret there is nothing to render, so the switch cannot open.
	const secretOnly = researchEnv({ TURNSTILE_SECRET: SECRET });
	const secretChallenge = await get(secretOnly, '/api/studies/fixture/challenge');
	ok(
		'with only the secret set the switch stays closed, because the site key is required',
		secretChallenge.status === 200 && !('turnstileSiteKey' in secretChallenge.body),
		Object.keys(secretChallenge.body).join(', ')
	);

	// Both set: the server announces the check to the page. The injected verifier
	// stands in for Cloudflare's siteverify so the test makes no network call.
	const bothOn = researchEnv({
		TURNSTILE_SITEKEY: SITEKEY,
		TURNSTILE_SECRET: SECRET,
		TURNSTILE_VERIFY: async () => false
	});
	const onChallenge = await get(bothOn, '/api/studies/fixture/challenge');
	ok(
		'with both set the challenge carries the site key',
		onChallenge.status === 200 && onChallenge.body.turnstileSiteKey === SITEKEY,
		String(onChallenge.body.turnstileSiteKey ?? '')
	);

	const assignment = await assignmentFor(bothOn, 'fixture');
	const noToken = await post(bothOn, '/api/studies/fixture/submit', submitPayload({ assignment }));
	ok(
		'with the check on a submission without a valid token is refused 403',
		noToken.status === 403 && noToken.body.error === 'the bot challenge failed',
		noToken.body.error ?? ''
	);

	// And a valid token still lands, under both variables set.
	const bothPass = researchEnv({
		TURNSTILE_SITEKEY: SITEKEY,
		TURNSTILE_SECRET: SECRET,
		TURNSTILE_VERIFY: async () => true
	});
	const passAssignment = await assignmentFor(bothPass, 'fixture');
	const accepted = await post(bothPass, '/api/studies/fixture/submit', submitPayload({ assignment: passAssignment }));
	ok('a valid token is accepted with the check on', accepted.status === 200, accepted.body.error ?? '');
}

console.log(
	`\n  ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}\n`
);
process.exit(failures > 0 ? 1 : 0);

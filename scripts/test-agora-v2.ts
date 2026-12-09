/**
 * Assertions for the shared Agora wiring (Spec 0106 Part B).
 *
 * The five defects, each proved by making the bad thing happen:
 *   1. illegal proposal transitions are refused with 409 on review,
 *      withdraw and applied, through the deepepisteme/agora machine
 *   2. a reviewer cannot decide their own proposal (403)
 *   3. the corrections register round-trips as a hash chain with an
 *      origin class only and no commit SHA
 *   4. ban and unban refuse writes while banned and allow them after
 *   5. typed intents validate, and the tier rule classifies supersede
 *      versus dispute, with erratum always superseding
 * Plus the static record page: a Corrections section appears only when
 * the register has lines for that record.
 */
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { localDb } from '../community/db-local.ts';
import { handle, type Env } from '../community/api.ts';
import { createIdentity, signAction, type SignedAction } from '../community/identity.ts';
import { modeAllows } from '../community/mode.ts';
import {
	createRegisterLine,
	parseRegisterJsonl,
	verifyRegisterChain,
	buildCorrectionsIndex,
	classifySourceConflict
} from 'deepepisteme/agora';
import { renderRecord, type World } from './records/page.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCHEMA = readFileSync(join(HERE, '..', 'community', 'schema.sql'), 'utf8');

let failures = 0;
let checks = 0;
function ok(name: string, condition: boolean, detail = '') {
	checks++;
	if (condition) console.log(`  ok    ${name}${detail ? ` - ${detail}` : ''}`);
	else {
		failures++;
		console.error(`  FAIL  ${name}${detail ? ` - ${detail}` : ''}`);
	}
}

const author = await createIdentity();
const reviewer = await createIdentity();
const outsider = await createIdentity();

function freshEnv(): Env {
	const db = localDb(':memory:');
	void db.exec(SCHEMA);
	return { DB: db, RATE_PEPPER: 'a-pepper-long-enough-for-tests', MODERATORS: `${reviewer.pubkey},${author.pubkey}`, mode: 'beta' };
}

async function call(env: Env, keys: CryptoKeyPair, pubkey: string, path: string, data: unknown = {}, ip?: string) {
	const action: SignedAction = await signAction(keys, pubkey, JSON.stringify({ path, data }));
	const res = await handle(
		new Request(`https://community.example${path}`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...(ip ? { 'cf-connecting-ip': ip } : {}) },
			body: JSON.stringify({ action, data })
		}),
		env
	);
	return { status: res.status, body: (await res.json()) as any };
}

async function get(env: Env, path: string) {
	const res = await handle(new Request(`https://community.example${path}`), env);
	return { status: res.status, body: (await res.json()) as any };
}

async function establish(env: Env, who: { keys: CryptoKeyPair; pubkey: string }) {
	await call(env, who.keys, who.pubkey, '/api/whoami');
	await env.DB.prepare('UPDATE identities SET trust_level = 2 WHERE pubkey = ?').bind(who.pubkey).run();
}

const proposal = (extra: Record<string, unknown> = {}) => ({
	target_type: 'position',
	target_id: 'p-pres-bourguiba',
	operation: 'set',
	reason: 'The appointment decree gives a different date.',
	changes: [{ field: 'start', old_value: '1957-07-25', new_value: '1957-07-26' }],
	sources: [{ url: 'https://www.iort.gov.tn/example', title: 'Decree of 26 July 1957' }],
	...extra
});

console.log('\n  -- shared mode gate --\n');
ok('beta allows a proposal through the shared gate', modeAllows('beta', 'propose') === true);
ok('off allows nothing through the shared gate', modeAllows('off', 'read') === false);
ok('read-only allows reads only through the shared gate', modeAllows('read-only', 'read') === true && modeAllows('read-only', 'propose') === false);

console.log('\n  -- illegal transitions are refused with 409 --\n');
{
	const env = freshEnv();
	await establish(env, author);
	await establish(env, reviewer);

	const first = await call(env, author.keys, author.pubkey, '/api/pr', proposal());
	ok('a sourced proposal is filed', first.status === 200, first.body.error ?? '');
	const withdrawn = await call(env, author.keys, author.pubkey, '/api/pr/withdraw', { pr_id: first.body.id });
	ok('the author withdraws a pending proposal', withdrawn.status === 200, withdrawn.body.error ?? '');

	const revive = await call(env, reviewer.keys, reviewer.pubkey, '/api/pr/review', {
		pr_id: first.body.id,
		decision: 'accept',
		reason: 'Checked against the gazette index.'
	});
	ok('withdrawn to accepted is refused with 409', revive.status === 409, `${revive.status} ${revive.body.error ?? ''}`);

	const markWithdrawn = await call(env, reviewer.keys, reviewer.pubkey, '/api/pr/applied', { pr_id: first.body.id, sha: 'abc1234' });
	ok('withdrawn to applied is refused with 409', markWithdrawn.status === 409, `${markWithdrawn.status} ${markWithdrawn.body.error ?? ''}`);

	const second = await call(env, author.keys, author.pubkey, '/api/pr', proposal(), '198.51.100.21');
	const rejected = await call(env, reviewer.keys, reviewer.pubkey, '/api/pr/review', {
		pr_id: second.body.id,
		decision: 'reject',
		reason: 'The decree index does not support this date.'
	});
	ok('a reviewer rejects the second proposal', rejected.status === 200 && rejected.body.status === 'rejected', rejected.body.error ?? '');
	const reviveRejected = await call(env, reviewer.keys, reviewer.pubkey, '/api/pr/review', {
		pr_id: second.body.id,
		decision: 'accept',
		reason: 'Reconsidering, although the state machine forbids it.'
	});
	ok('rejected to accepted is refused with 409', reviveRejected.status === 409, `${reviveRejected.status} ${reviveRejected.body.error ?? ''}`);

	const third = await call(env, author.keys, author.pubkey, '/api/pr', proposal(), '198.51.100.22');
	const accepted = await call(env, reviewer.keys, reviewer.pubkey, '/api/pr/review', {
		pr_id: third.body.id,
		decision: 'accept',
		reason: 'Checked against the gazette index; the decree is dated 26 July.'
	});
	ok('the third proposal is accepted', accepted.status === 200, accepted.body.error ?? '');
	const appliedRes = await call(env, reviewer.keys, reviewer.pubkey, '/api/pr/applied', { pr_id: third.body.id, sha: 'abc1234' });
	ok('an accepted proposal can be marked applied', appliedRes.status === 200, appliedRes.body.error ?? '');
	const redecide = await call(env, reviewer.keys, reviewer.pubkey, '/api/pr/review', {
		pr_id: third.body.id,
		decision: 'reject',
		reason: 'Changing my mind after it reached the graph.'
	});
	ok('applied to rejected is refused with 409', redecide.status === 409, `${redecide.status} ${redecide.body.error ?? ''}`);
	const withdrawApplied = await call(env, author.keys, author.pubkey, '/api/pr/withdraw', { pr_id: third.body.id });
	ok('applied to withdrawn is refused with 409', withdrawApplied.status === 409, `${withdrawApplied.status} ${withdrawApplied.body.error ?? ''}`);
}

console.log('\n  -- a reviewer cannot decide their own proposal --\n');
{
	const env = freshEnv();
	await establish(env, author);
	await establish(env, reviewer);
	const own = await call(env, author.keys, author.pubkey, '/api/pr', proposal());
	ok('the author files a proposal', own.status === 200, own.body.error ?? '');
	const self = await call(env, author.keys, author.pubkey, '/api/pr/review', {
		pr_id: own.body.id,
		decision: 'accept',
		reason: 'Approving my own evidence without a second reader.'
	});
	ok('self-review is refused with 403', self.status === 403, `${self.status} ${self.body.error ?? ''}`);
	const selfAsk = await call(env, author.keys, author.pubkey, '/api/pr/review', {
		pr_id: own.body.id,
		decision: 'needs-evidence',
		reason: 'Asking myself for evidence is still self-review.'
	});
	ok('self-review to ask for evidence is refused with 403', selfAsk.status === 403, `${selfAsk.status} ${selfAsk.body.error ?? ''}`);
	const other = await call(env, reviewer.keys, reviewer.pubkey, '/api/pr/review', {
		pr_id: own.body.id,
		decision: 'accept',
		reason: 'Checked against the gazette index; the decree is dated 26 July.'
	});
	ok('a different reviewer can decide the same proposal', other.status === 200, other.body.error ?? '');
}

console.log('\n  -- ban and unban --\n');
{
	const env = freshEnv();
	await establish(env, author);
	await establish(env, reviewer);
	await call(env, outsider.keys, outsider.pubkey, '/api/whoami');

	const thread = await call(env, author.keys, author.pubkey, '/api/thread', { target_type: 'open', title: 'A thread for the ban test' });
	ok('a thread exists for the ban test', thread.status === 200, thread.body.error ?? '');

	const notMod = await call(env, outsider.keys, outsider.pubkey, '/api/moderate', {
		target_type: 'identity',
		target_id: author.pubkey,
		action: 'ban',
		reason: 'A ban from someone who is not a moderator.'
	});
	ok('a non-moderator cannot ban', notMod.status === 403, `${notMod.status}`);

	const missing = await call(env, reviewer.keys, reviewer.pubkey, '/api/moderate', {
		target_type: 'identity',
		target_id: 'no-such-identity',
		action: 'ban',
		reason: 'Banning a key that does not exist.'
	});
	ok('banning a missing identity is 404', missing.status === 404, `${missing.status} ${missing.body.error ?? ''}`);

	const banned = await call(env, reviewer.keys, reviewer.pubkey, '/api/moderate', {
		target_type: 'identity',
		target_id: author.pubkey,
		action: 'ban',
		reason: 'Repeated unsourced proposals.'
	});
	ok('a moderator can ban an identity', banned.status === 200 && banned.body.banned === true, banned.body.error ?? '');
	const row = await env.DB.prepare('SELECT banned, banned_at, banned_reason FROM identities WHERE pubkey = ?').bind(author.pubkey).first<any>();
	ok('the ban flag and reason are stored', row?.banned === 1 && row?.banned_at && row?.banned_reason === 'Repeated unsourced proposals.', JSON.stringify(row));
	const log = await env.DB.prepare("SELECT action, target_type, reason FROM moderation_actions WHERE action = 'ban'").first<any>();
	ok('the ban is in the moderation log', log?.target_type === 'identity' && Boolean(log?.reason), JSON.stringify(log));

	const writes: [string, Record<string, unknown>][] = [
		['/api/thread', { target_type: 'open', title: 'A banned thread attempt' }],
		['/api/post', { thread_id: thread.body.id, body: 'A banned post attempt with enough words.' }],
		['/api/vote', { target_type: 'thread', target_id: thread.body.id, value: 1 }],
		['/api/pr', proposal() as any],
		['/api/pr/withdraw', { pr_id: 'anything' }]
	];
	let address = 30;
	for (const [path, data] of writes) {
		const r = await call(env, author.keys, author.pubkey, path, data, `198.51.100.${++address}`);
		ok(`a banned identity is refused ${path} with 403`, r.status === 403, `${r.status} ${r.body.error ?? ''}`);
	}

	const unbanned = await call(env, reviewer.keys, reviewer.pubkey, '/api/moderate', {
		target_type: 'identity',
		target_id: author.pubkey,
		action: 'unban',
		reason: 'The proposals were withdrawn and the record is clear.'
	});
	ok('a moderator can unban the identity', unbanned.status === 200 && unbanned.body.banned === false, unbanned.body.error ?? '');
	const cleared = await env.DB.prepare('SELECT banned, banned_at, banned_reason FROM identities WHERE pubkey = ?').bind(author.pubkey).first<any>();
	ok('unban clears the flag, stamp and reason', cleared?.banned === 0 && cleared?.banned_at === null && cleared?.banned_reason === null, JSON.stringify(cleared));

	const after = await call(env, author.keys, author.pubkey, '/api/post', {
		thread_id: thread.body.id,
		body: 'Posting again after the ban was lifted.'
	});
	ok('the unbanned identity can write again', after.status === 200, after.body.error ?? '');
}

console.log('\n  -- typed intents and the tier rule --\n');
ok('the engine classifies a stronger source as supersede', classifySourceConflict(3, 1) === 'supersede');
ok('the engine classifies an equal source as dispute', classifySourceConflict(2, 2) === 'dispute');
ok('the engine classifies a weaker source as dispute', classifySourceConflict(1, 4) === 'dispute');
{
	const env = freshEnv();
	await establish(env, author);
	let address = 50;
	const file = (extra: Record<string, unknown>) =>
		call(env, author.keys, author.pubkey, '/api/pr', proposal(extra), `198.51.100.${++address}`);

	const bogus = await file({ intent: 'fix-it' });
	ok('an unknown intent is refused', bogus.status === 400, `${bogus.status} ${bogus.body.error ?? ''}`);

	const badTier = await file({ intent: 'supersede', proposed_tier: 9, existing_tier: 2 });
	ok('a tier outside 1 to 5 is refused', badTier.status === 400, `${badTier.status} ${badTier.body.error ?? ''}`);

	const weaker = await file({ intent: 'supersede', proposed_tier: 4, existing_tier: 2 });
	ok('a weaker-tier proposal is filed', weaker.status === 200, weaker.body.error ?? '');
	const weakerRead = await get(env, `/api/pr?id=${weaker.body.id}`);
	ok('a weaker tier is classified dispute', weakerRead.body.source_conflict === 'dispute' && weakerRead.body.intent === 'supersede', JSON.stringify({ c: weakerRead.body.source_conflict, i: weakerRead.body.intent }));

	const equal = await file({ intent: 'dispute', proposed_tier: 2, existing_tier: 2 });
	const equalRead = await get(env, `/api/pr?id=${equal.body.id}`);
	ok('an equal tier is classified dispute', equalRead.body.source_conflict === 'dispute', equalRead.body.source_conflict ?? '');

	const stronger = await file({ intent: 'supersede', proposed_tier: 1, existing_tier: 3 });
	const strongerRead = await get(env, `/api/pr?id=${stronger.body.id}`);
	ok('a stronger tier is classified supersede', strongerRead.body.source_conflict === 'supersede', strongerRead.body.source_conflict ?? '');

	const erratum = await file({ intent: 'erratum', proposed_tier: 5, existing_tier: 1 });
	const erratumRead = await get(env, `/api/pr?id=${erratum.body.id}`);
	ok('an erratum supersedes regardless of tier', erratumRead.body.source_conflict === 'supersede' && erratumRead.body.intent === 'erratum', erratumRead.body.source_conflict ?? '');

	const plain = await file({});
	const plainRead = await get(env, `/api/pr?id=${plain.body.id}`);
	ok('intent and tiers stay optional', plain.status === 200 && plainRead.body.intent === null && plainRead.body.source_conflict === null, plain.body.error ?? '');
}

console.log('\n  -- corrections register hash chain --\n');
const baseLine = {
	date: '2026-12-09',
	target: { kind: 'person', id: 'bourguiba' },
	intent: 'erratum' as const,
	outcome: 'applied' as const,
	origin: 'community' as const,
	changes: [{ field: 'start', old: '1957-07-25', new: '1957-07-26' }],
	sources: ['https://www.iort.gov.tn/example'],
	reason: 'The appointment decree gives 26 July.',
	decided_by: 'reviewer',
	origin_class: 'anonymous-community'
};
const line1 = createRegisterLine('genesis', 1, { id: 'pr-reg-1', ...baseLine });
const line2 = createRegisterLine(line1.hash, 2, {
	...baseLine,
	id: 'pr-reg-2',
	intent: 'dispute',
	outcome: 'dispute-recorded',
	reason: 'A second reading is recorded beside the first.'
});
const jsonl = `${JSON.stringify(line1)}\n${JSON.stringify(line2)}\n`;
const parsed = parseRegisterJsonl(jsonl);
ok('the register parses back', parsed.length === 2 && parsed[0].hash === line1.hash);
ok('the register chain verifies', verifyRegisterChain(parsed).ok === true);
ok('the first line points at genesis and the second at the first hash', parsed[0].prev_hash === 'genesis' && parsed[1].prev_hash === parsed[0].hash);
ok('register lines carry an origin class and no commit', parsed.every((l) => l.origin_class === 'anonymous-community' && !('commit' in l)));
ok('register lines carry no handle or email', !JSON.stringify(parsed).includes('@') && !JSON.stringify(parsed).includes('anon-'));
const tampered = parsed.map((l, i) => (i === 0 ? { ...l, reason: 'A forged reason that changes the hash.' } : l));
ok('a tampered line fails verification', verifyRegisterChain(tampered).ok === false);
const index = buildCorrectionsIndex(parsed);
ok('the corrections index groups by target newest first', index.get('person:bourguiba')?.map((l) => l.seq).join(',') === '2,1');

console.log('\n  -- static record Corrections section --\n');
function emptyWorld(corrections?: World['corrections']): World {
	return {
		corrections,
		people: new Map(),
		institutions: new Map(),
		events: new Map(),
		places: new Map(),
		sources: new Map(),
		positionsByHolder: new Map(),
		positionsByInstitution: new Map(),
		relByEndpoint: new Map(),
		eventsByActor: new Map(),
		eventsByInstitution: new Map(),
		hash: '0'.repeat(64),
		generated: '2026-12-09'
	};
}
const rec = { id: 'bourguiba', name_en: 'Habib Bourguiba', sources: [] as string[] };
const withCorrections = renderRecord('person', rec as any, emptyWorld(index));
ok('a record page with corrections renders the section', withCorrections.html.includes('id=corrections') && withCorrections.html.includes('Corrections'));
ok('the section shows the register reason', withCorrections.html.includes('The appointment decree gives 26 July.'));
ok('the section shows the field change', withCorrections.html.includes('start') && withCorrections.html.includes('1957-07-26'));
ok('the twin carries the corrections', Array.isArray((withCorrections.twin as any).corrections) && (withCorrections.twin as any).corrections.length === 2);
const without = renderRecord('person', rec as any, emptyWorld(new Map()));
ok('a record page without corrections has no section', !without.html.includes('id=corrections'));
const absent = renderRecord('person', rec as any, emptyWorld(undefined));
ok('a record page with no register loaded has no section', !absent.html.includes('id=corrections'));

console.log(`\n  ${checks - failures}/${checks} checks passed${failures ? `, ${failures} FAILED` : ''}\n`);
if (failures) process.exit(1);

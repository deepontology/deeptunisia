/**
 * Tear trial, pass 1: a property over the proposal-apply mapping.
 *
 * The seam under test is the pure half of the proposal bridge: proposal-edit.ts
 * maps a stored proposal to emitter edits, emit.ts writes them into YAML text,
 * and apply-proposals.ts folds the edits over the file in order. The CLI, the
 * community app and the build gate around that fold are not exercised here;
 * they need a running server and a git checkout, so this trial covers the
 * mapping and the fold exactly as test-proposals.ts does.
 *
 * The rule: folding every edit of a generated multi-change `set` proposal over
 * a two-record fixture lands the last typed value for each changed field on the
 * target record, leaves fields the proposal did not name alone, and never
 * touches the neighbouring record. Values are built from a small token set so
 * commas, spaces and boolean words occur often; the historical regression this
 * guards (only the first change applied, the rest silently dropped) needs two
 * changes with different fields to show.
 *
 * Trial only: run with `npm run test:tear`. Not part of the `npm run test`
 * chain.
 */
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { gen, property } from '@anomaly/tear/pbt';
import { propTest } from '@anomaly/tear/pbt/node';
import { applyEdit } from './emit.ts';
import { editsFor, BOOL_FIELDS, PROSE_LIST_FIELDS, SLUG_LIST_FIELDS } from './proposal-edit.ts';

const FIXTURE = `- id: bourguiba
  tagline: initial tagline
  sources:
    - initial-source
  layers:
    - initiallayer
  notes:
    - initial note
  acting: false
- id: ben-ali
  name_en: Zine El Abidine Ben Ali
`;

const recordsOf = (text: string) => parse(text) as Array<Record<string, any>>;
const [initialTarget, initialNeighbour] = recordsOf(FIXTURE);

/** The documented typing of a proposal value, derived from the field classes. */
function expectedTyped(field: string, raw: string): unknown {
	if (SLUG_LIST_FIELDS.has(field)) {
		return raw
			.split(',')
			.map((s) => s.trim())
			.filter(Boolean);
	}
	if (PROSE_LIST_FIELDS.has(field)) {
		const text = raw.trim();
		return text ? [text] : [];
	}
	if (BOOL_FIELDS.has(field)) return raw.trim().toLowerCase() === 'true';
	return raw;
}

const FIELDS = ['tagline', 'sources', 'layers', 'notes', 'acting'] as const;

const changeGen = gen.record({
	field: gen.constantFrom(...FIELDS),
	value: gen.stringOf(gen.constantFrom('a', 'b', ',', ' ', 'true', '-', '1'), { minLength: 0, maxLength: 6 })
});

propTest(
	'proposal-apply fold: every change lands typed on the target and nowhere else',
	property(gen.array(changeGen, { minLength: 1, maxLength: 4 }), (changes, cx) => {
		cx.collect(`changes-${changes.length}`);
		const pr = {
			target_type: 'person',
			target_id: 'bourguiba',
			operation: 'set',
			changes: changes.map((c) => ({ field: c.field, new_value: c.value }))
		};

		const edits = editsFor(pr);
		assert.equal(edits.length, changes.length, 'every-change-mapped: one edit per change');

		let text = FIXTURE;
		for (const edit of edits) text = applyEdit(text, edit).text;

		const after = recordsOf(text);
		assert.deepEqual(
			after.map((r) => r.id),
			['bourguiba', 'ben-ali'],
			'record-ids-stable: same records in the same order'
		);
		assert.deepEqual(after[1], initialNeighbour, 'neighbour-untouched: the other record is byte-for-byte the same record');

		const lastWins = new Map<string, unknown>();
		for (const c of changes) lastWins.set(c.field, expectedTyped(c.field, c.value));
		for (const field of FIELDS) {
			if (lastWins.has(field)) {
				assert.deepEqual(after[0][field], lastWins.get(field), `field-${field}-typed: last change for the field, typed`);
			} else {
				assert.deepEqual(after[0][field], initialTarget[field], `field-${field}-unchanged: not named by the proposal`);
			}
		}
	})
);

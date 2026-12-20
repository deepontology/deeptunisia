<script lang="ts">
	import stats from '$data/stats.json';
	import figures from '$data/data-figures.json';
	import { t, tf } from '$lib/t.svelte';
	import { format } from '$lib/i18n';
	import { app } from '$lib/state.svelte';
	import { localName } from '$lib/local-name';
	import Content from '$lib/ui/Content.svelte';
	import Button from '$lib/ui/Button.svelte';

	/**
	 * The knowledge graph is the product; this page is where it leaves the building.
	 *
	 * A power map nobody can check is just an assertion with better typography. Every
	 * record, source and grading is downloadable, so the reasoning can be audited or
	 * disagreed with rather than taken on trust.
	 */

	// The review flags, most-damaging first — the same order the build emits them
	// in (scripts/review-coverage.ts). They OVERLAP: a record carries every flag
	// true of it, so the totals sum to more than the record count and neither
	// table is a partition. `attributed` is orthogonal to basis — it has its own
	// key beside the basis labels. Never re-sorted for display.
	const RISK_ORDER = ['unsubstantiated', 'attributed', 'inferred', 'reported', 'documented'] as const;
	const RISK_KEY: Record<(typeof RISK_ORDER)[number], string> = {
		unsubstantiated: 'basis.unsubstantiated',
		attributed: 'basis.attributed',
		inferred: 'basis.inferred',
		reported: 'basis.reported',
		documented: 'basis.documented'
	};

	const histogramRows = Object.entries(figures.cards.histogram).sort(
		(a, b) => Number(a[0]) - Number(b[0])
	);

	// The live numbers the caveats prose interpolates ({param} in content files).
	const caveatParams = {
		needsPrimary: Number(stats.needsPrimarySource),
		contradictions: Number(stats.contradictions),
		checkedByPerson: figures.review.reviewedHuman,
		passedByAgent: figures.review.reviewedAgent,
		unstated: figures.review.reviewedUnstated,
		reviewable: figures.review.reviewable
	};

	const DATASET_LD = {
		'@context': 'https://schema.org',
		'@type': 'Dataset',
		name: 'DeepTunisia knowledge graph',
		description:
			'An open, source-backed graph of political, military, security and economic power in Tunisia, 1956 to 2026, with an epistemic basis on every claim.',
		url: 'https://deeptunisia.org/data',
		license: 'https://creativecommons.org/licenses/by/4.0/',
		creator: { '@type': 'Organization', name: 'DeepTunisia' },
		temporalCoverage: '1956/2026',
		spatialCoverage: { '@type': 'Place', name: 'Tunisia' },
		distribution: [
			'dataset.json',
			'positions.csv',
			'relationships.csv',
			'sources.csv',
			'companies.csv',
			'contracts.csv',
			'licences.csv',
			'declarations.csv',
			'education.csv',
			'events.json',
			'institutions.json',
			'records-index.json'
		].map((name) => ({
			'@type': 'DataDownload',
			name,
			contentUrl: `https://deeptunisia.org/${name}`,
			encodingFormat: name.endsWith('.csv') ? 'text/csv' : 'application/json'
		}))
	};
	const DATASET_LD_JSON = JSON.stringify(DATASET_LD).replace(/</g, '\\u003c');

	const SCHEMA = [
		{
			name: 'Source',
			purpose: 'data.schema.source',
			fields: 'id, title, publisher, date, url, archive_url, tier (1–5), lang, excerpt'
		},
		{
			name: 'Institution',
			purpose: 'data.schema.institution',
			fields: 'id, name_en/fr/ar, abbr, type, layer, parent, active interval, sources'
		},
		{
			name: 'Role',
			purpose: 'data.schema.role',
			fields: 'id, title_en/fr/ar, institution, authority (published weight table)'
		},
		{
			name: 'Person',
			purpose: 'data.schema.person',
			fields: 'id, name_en/fr/ar, aliases, birth, death, layers, trajectory, basis, sources'
		},
		{
			name: 'Position',
			purpose: 'data.schema.position',
			fields:
				'id, role, holder, interval (4-field fuzzy), basis, datesInferred, reasoning, falsifiable_by, disputes, review, predecessorDerived, successorDerived, sources'
		},
		{
			name: 'Relationship',
			purpose: 'data.schema.relationship',
			fields: 'id, from, to, type, subtype, interval, basis, attributed_to, reasoning, falsifiable_by, disputes, sources'
		},
		{
			name: 'Event',
			purpose: 'data.schema.event',
			fields: 'id, date, title_en/fr/ar, category, rupture, actors, institutions, contested, disputes, sources'
		},
		{
			name: 'Era, Question, Hypothesis',
			purpose: 'data.schema.analytical',
			fields: 'era: interval, thesis, formula · question: kind, status · hypothesis: support, reasoning, falsifiable_by'
		}
	];

	const EXAMPLE = `{
  "id": "p-dgsn-saidane",
  "role": "dg-national-security",
  "holder": "mourad-saidane",
  "basis": "documented",
  "verification": "unflagged",
  "datesInferred": false,
  "interval": {
    "startEarliest": 1653955200000,
    "startLatest":   1653955200000,
    "endEarliest":   1759276800000,
    "endLatest":     1785110400000,
    "startPrecision": "day",
    "status": "last-verified",
    "raw": { "start": "2022-05-31", "end": "verified:2025-10-01" }
  },
  "review": { "by": "Initial compilation", "date": "2026-07-26",
              "method": "Checked directly against the JORT decree text" },
  "sources": ["jort-2022-546", "lapresse-saied-securite-2025"]
}`;

	let copied: string | null = $state(null);
	async function copyUrl(href: string) {
		const url = `https://deeptunisia.org${href}`;
		try {
			await navigator.clipboard.writeText(url);
			copied = href;
			setTimeout(() => {
				if (copied === href) copied = null;
			}, 1400);
		} catch {}
	}
</script>

<svelte:head>
	<title>Open data · DeepTunisia</title>
	<meta
		name="description"
		content="Download the full Tunisian power knowledge graph as JSON. Every record, source and grading, reproducible."
	/>
	{@html `<script type="application/ld+json">${DATASET_LD_JSON}</script>`}
</svelte:head>

<div class="page archive-page">
	<div class="data-sheet">
	<header class="archive-head">
		<span class="archive-eyebrow">{t('data.eyebrow')}</span>
		<h1 class="archive-title">{t('data.title')}</h1>
		<div class="archive-lede"><Content view="data" section="lede" /></div>
	</header>

	<div class="downloads">
		<div class="dl-card">
			<a class="dl primary" href="/dataset.json" download>
				<span class="dl-name">dataset.json</span>
				<span class="dl-desc">{t('data.dl.dataset')}</span>
				<span class="dl-meta mono">JSON · {t('data.meta.intervals')} · ~{Math.round(Number(stats.datasetKB))} KB</span>
			</a>
			<Button variant="ghost" size="xs" onclick={() => copyUrl('/dataset.json')} aria-label={tf('data.copyAria', { url: 'https://deeptunisia.org/dataset.json' })}>
				{copied === '/dataset.json' ? t('agora.copied') : t('agora.copylink')}
			</Button>
		</div>
		<div class="dl-card">
			<a class="dl" href="/positions.csv" download>
				<span class="dl-name">positions.csv</span>
				<span class="dl-desc">{t('data.dl.positions')}</span>
				<span class="dl-meta mono">CSV · {stats.positions} {t('data.meta.rows')}</span>
			</a>
			<Button variant="ghost" size="xs" onclick={() => copyUrl('/positions.csv')} aria-label={tf('data.copyAria', { url: 'https://deeptunisia.org/positions.csv' })}>
				{copied === '/positions.csv' ? t('agora.copied') : t('agora.copylink')}
			</Button>
		</div>
		<div class="dl-card">
			<a class="dl" href="/relationships.csv" download>
				<span class="dl-name">relationships.csv</span>
				<span class="dl-desc">{t('data.dl.relationships')}</span>
				<span class="dl-meta mono">CSV · {stats.relationships} {t('data.meta.rows')}</span>
			</a>
			<Button variant="ghost" size="xs" onclick={() => copyUrl('/relationships.csv')} aria-label={tf('data.copyAria', { url: 'https://deeptunisia.org/relationships.csv' })}>
				{copied === '/relationships.csv' ? t('agora.copied') : t('agora.copylink')}
			</Button>
		</div>
		<div class="dl-card">
			<a class="dl" href="/sources.csv" download>
				<span class="dl-name">sources.csv</span>
				<span class="dl-desc">{t('data.dl.sources')}</span>
				<span class="dl-meta mono">CSV · {stats.sources} {t('data.meta.rows')}</span>
			</a>
			<Button variant="ghost" size="xs" onclick={() => copyUrl('/sources.csv')} aria-label={tf('data.copyAria', { url: 'https://deeptunisia.org/sources.csv' })}>
				{copied === '/sources.csv' ? t('agora.copied') : t('agora.copylink')}
			</Button>
		</div>
	</div>

	<section class="more-tables">
		<h2>{t('data.moreTables')}</h2>
		<ul>
			<li><a href="/companies.csv" download>companies.csv</a></li>
			<li><a href="/contracts.csv" download>contracts.csv</a></li>
			<li><a href="/licences.csv" download>licences.csv</a></li>
			<li><a href="/declarations.csv" download>declarations.csv</a></li>
			<li><a href="/education.csv" download>education.csv</a></li>
		</ul>
		<p class="machine">
			<a href="/llms.txt" data-sveltekit-reload>llms.txt</a>
			<a href="/records-index.json" data-sveltekit-reload>records-index.json</a>
			<a href="/events.json" data-sveltekit-reload>events.json</a>
			<a href="/institutions.json" data-sveltekit-reload>institutions.json</a>
		</p>
	</section>

	<div class="prose">
		<Content view="data" section="read" />
	</div>

	<pre class="example"><code>{EXAMPLE}</code></pre>

	<div class="prose">
		<Content view="data" section="verification" />
		<ul class="verification-states">
			{#each ['unflagged', 'verified', 'needsPrimarySource', 'disputed'] as v (v)}
				<li>{t(`verification.${v}`)}</li>
			{/each}
		</ul>
	</div>

	<div class="prose">
		<h2>{t('data.schema.entityModel')}</h2>
	</div>

	<div class="table-scroll"><table class="schema">
		<thead>
			<tr><th>{t('data.schema.type')}</th><th>{t('data.schema.purpose')}</th><th>{t('data.schema.keyFields')}</th></tr>
		</thead>
		<tbody>
			{#each SCHEMA as s (s.name)}
				<tr>
					<td class="sname">{s.name}</td>
					<td class="spurpose">{t(s.purpose)}</td>
					<td class="sfields mono">{s.fields}</td>
				</tr>
			{/each}
		</tbody>
	</table></div>

	<div class="prose">
		<Content view="data" section="caveats" params={caveatParams} />

		<h2>{t('coverage.title')}</h2>
		<p>{t('coverage.subtitle')}</p>

		<div class="table-scroll"><table class="schema">
			<thead>
				<tr>
					<th>{t('coverage.presidential')}</th>
					<th>{t('coverage.edges')}</th>
					<th>{t('coverage.kin')}</th>
					<th>{t('coverage.missing')}</th>
				</tr>
			</thead>
			<tbody>
				{#each figures.coverage as p (p.id)}
					<tr>
						<td class="sname">
							{localName(p.name, app.locale)}
						</td>
						<td>{p.total}</td>
						<td>{p.kin}</td>
						<td class="spurpose mono">{p.missing.length ? p.missing.join(', ') : t('coverage.allPresent')}</td>
					</tr>
				{/each}
			</tbody>
		</table></div>

		<h2>{t('coverage.cards')}</h2>
		<div class="table-scroll"><table class="schema">
			<thead>
				<tr>
					<th>{t('coverage.histogram.sections')}</th>
					<th>{t('coverage.histogram.people')}</th>
				</tr>
			</thead>
			<tbody>
				{#each histogramRows as [k, count] (k)}
					<tr>
						<td>{k} / {figures.cards.sections.length}</td>
						<td>{count}</td>
					</tr>
				{/each}
			</tbody>
		</table></div>

		<h2>{t('coverage.queue')}</h2>
		<p>{t('coverage.queueNote')}</p>
		{#if figures.cards.worklist.length === 0}
			<p>{t('coverage.queueEmpty')}</p>
		{:else}
			<ul class="queue">
				{#each figures.cards.worklist as w (w.id)}
					<li>
						<a href={`/e/${encodeURIComponent(w.id)}`} data-sveltekit-reload>
							{localName(w.name, app.locale)}
						</a>
						<span class="mono">
							{format(app.locale, 'coverage.cardsOf', {
								count: w.filled,
								total: figures.cards.sections.length
							})}
						</span>
					</li>
				{/each}
			</ul>
		{/if}

		<h2>{t('coverage.byKind')}</h2>
		<p>{t('coverage.byKindNote')}</p>
		<div class="table-scroll"><table class="schema">
			<thead>
				<tr>
					<th>{t('about.review.claimtype')}</th>
					<th>{t('about.review.person')}</th>
					<th>{t('about.review.agent')}</th>
					<th>{t('about.review.unstated')}</th>
					<th>{t('coverage.reviewed.histogram')}</th>
				</tr>
			</thead>
			<tbody>
				{#each Object.entries(figures.review.byKind) as [kind, counts] (kind)}
					{@const pct = counts.total ? Math.round(((counts.reviewedHuman + counts.reviewedAgent + counts.reviewedUnstated) / counts.total) * 100) : 0}
					{@const notes = counts.reviewedHuman + counts.reviewedAgent + counts.reviewedUnstated}
					<tr>
						<td>{t(`coverage.kind.${kind}`)} <span class="mono">({notes}/{counts.total})</span></td>
						<td class="mono">{counts.reviewedHuman}</td>
						<td class="mono">{counts.reviewedAgent}</td>
						<td class="mono">{counts.reviewedUnstated}</td>
						<td>
							<span class="hist-track"><span class="hist-fill" style="width: {pct}%"></span></span>
							<span class="mono hist-pct">{pct}%</span>
						</td>
					</tr>
				{/each}
			</tbody>
		</table></div>

		<h2>{t('coverage.flags')}</h2>
		<p>{t('coverage.flagsNote')}</p>
		<div class="table-scroll"><table class="schema">
			<thead>
				<tr>
					<th>{t('coverage.reviewed.bucket')}</th>
					<th>{t('about.review.person')}</th>
					<th>{t('about.review.agent')}</th>
					<th>{t('about.review.unstated')}</th>
					<th>{t('coverage.reviewed.histogram')}</th>
				</tr>
			</thead>
			<tbody>
				{#each RISK_ORDER as flag (flag)}
					{@const counts = figures.review.flags[flag]}
					{@const pct = counts.total ? Math.round(((counts.reviewedHuman + counts.reviewedAgent + counts.reviewedUnstated) / counts.total) * 100) : 0}
					{@const notes = counts.reviewedHuman + counts.reviewedAgent + counts.reviewedUnstated}
					<tr>
						<td>{t(RISK_KEY[flag])} <span class="mono">({notes}/{counts.total})</span></td>
						<td class="mono">{counts.reviewedHuman}</td>
						<td class="mono">{counts.reviewedAgent}</td>
						<td class="mono">{counts.reviewedUnstated}</td>
						<td>
							<span class="hist-track"><span class="hist-fill" style="width: {pct}%"></span></span>
							<span class="mono hist-pct">{pct}%</span>
						</td>
					</tr>
				{/each}
			</tbody>
		</table></div>
		<p>{t('coverage.examinedNote')}</p>

		<Content view="data" section="rebuild" />
	</div>
	</div>
</div>

<style>
	.data-sheet {
		max-width: 1120px;
		margin-inline: auto;
		padding: 34px 24px 96px;
	}
	.prose {
		max-width: 68ch;
		padding: 0;
	}
	.verification-states {
		margin: 0 0 18px;
		padding-inline-start: 22px;
		font-family: var(--font-read);
		font-size: 15px;
		line-height: 1.6;
		color: var(--text-secondary);
	}
	.verification-states li {
		margin-bottom: 6px;
	}

	.downloads {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		column-gap: 24px;
		margin: 0 0 22px;
	}
	.dl-card {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 8px;
		min-width: 0;
		padding-block: 14px 4px;
		border-top: 1px solid var(--border-strong);
	}
	.dl-card .dl {
		flex: none;
		width: 100%;
	}
	.dl {
		display: flex;
		flex-direction: column;
		gap: 5px;
		padding: 0;
		border: none;
		border-radius: 0;
		background: transparent;
		text-decoration: none;
	}
	.dl:hover .dl-name {
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-underline-offset: 0.22em;
	}
	.dl-name {
		font-family: var(--font-display);
		font-size: 14px;
		font-weight: 600;
		letter-spacing: -0.01em;
		color: var(--accent);
		overflow-wrap: anywhere;
	}
	.dl-desc {
		font-family: var(--font-read);
		font-size: 14px;
		line-height: 1.5;
		color: var(--text-secondary);
	}
	.dl-meta {
		margin-top: 3px;
		font-family: var(--font-mono);
		font-size: 11.5px;
		color: var(--text-muted);
	}
	.dl-card :global(.btn) {
		min-height: 32px;
		padding: 4px 0;
		font-family: var(--font-mono);
		font-size: 11.5px;
		color: var(--text-muted);
	}
	.dl-card :global(.btn):hover {
		color: var(--accent);
	}

	.more-tables {
		margin: 10px 0 30px;
		padding-top: 14px;
		border-top: 1px solid var(--border-subtle);
	}
	.more-tables h2 {
		margin: 0 0 10px;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 500;
		letter-spacing: var(--track-caps);
		text-transform: uppercase;
		color: var(--text-muted);
	}
	.more-tables ul {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 18px;
		list-style: none;
		margin: 0;
		padding: 0;
	}
	.more-tables li {
		font-family: var(--font-mono);
		font-size: 12.5px;
	}
	.more-tables a {
		color: var(--text-secondary);
		text-decoration: underline;
		text-decoration-color: var(--border-default);
		text-decoration-thickness: 1px;
		text-underline-offset: 0.18em;
	}
	.more-tables a:hover {
		color: var(--accent);
		text-decoration-color: var(--accent);
	}
	.more-tables .machine {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 16px;
		margin: 12px 0 0;
		font-family: var(--font-mono);
		font-size: 11.5px;
	}
	.more-tables .machine a {
		color: var(--text-muted);
		border: none;
		text-decoration: none;
	}
	.more-tables .machine a:hover {
		color: var(--text-secondary);
		text-decoration: underline;
	}

	.example {
		margin: 4px 0 26px;
		padding: 14px 16px;
		max-width: 68ch;
		border: 1px solid var(--border-subtle);
		border-radius: var(--r-xs);
		background: var(--surface-sunken);
		overflow-x: auto;
		font-family: var(--font-mono);
		font-size: 12.5px;
		line-height: 1.55;
		color: var(--text-secondary);
	}

	.table-scroll {
		overflow-x: auto;
		margin: 8px 0 20px;
		-webkit-overflow-scrolling: touch;
	}
	table.schema {
		border-collapse: collapse;
		width: 100%;
		min-width: 560px;
		font-family: var(--font-read);
		font-size: 13.5px;
		line-height: 1.45;
	}
	.schema th,
	.schema td {
		text-align: start;
		vertical-align: top;
		padding: 9px 14px 9px 0;
		border-bottom: 1px solid var(--border-subtle);
	}
	.schema th {
		font-family: var(--font-mono);
		font-size: 10.5px;
		font-weight: 500;
		text-transform: uppercase;
		letter-spacing: var(--track-caps);
		color: var(--text-muted);
		white-space: nowrap;
	}
	.schema td {
		color: var(--text-secondary);
	}
	.sname {
		font-family: var(--font-display);
		font-size: 12.5px;
		font-weight: 600;
		color: var(--text-primary);
		white-space: nowrap;
	}
	.spurpose {
		max-width: 34ch;
	}
	.sfields {
		font-family: var(--font-mono);
		font-size: 11.5px;
		color: var(--text-muted);
		line-height: 1.5;
		overflow-wrap: anywhere;
	}

	.queue {
		list-style: none;
		padding: 0;
		margin: 8px 0 16px;
	}
	.queue li {
		display: flex;
		justify-content: space-between;
		gap: 16px;
		padding: 7px 0;
		border-bottom: 1px solid var(--border-subtle);
		font-family: var(--font-read);
		font-size: 14px;
	}
	.queue .mono {
		font-family: var(--font-mono);
		font-size: 11.5px;
		color: var(--text-muted);
		white-space: nowrap;
	}

	.hist-track {
		display: inline-block;
		width: 80px;
		height: 6px;
		margin-inline-end: 6px;
		vertical-align: middle;
		background: var(--surface-sunken);
		border: 1px solid var(--border-subtle);
		border-radius: var(--r-xs);
		overflow: hidden;
	}
	.hist-fill {
		display: block;
		height: 100%;
		background: var(--accent);
	}
	.hist-pct {
		font-family: var(--font-mono);
		font-size: 11px;
		color: var(--text-muted);
		vertical-align: middle;
	}
	:global([dir='rtl']) .more-tables h2,
	:global([dir='rtl']) .schema th {
		letter-spacing: 0;
	}
	@media (max-width: 900px) {
		.downloads {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
	}
	@media (max-width: 680px) {
		.data-sheet {
			padding: 24px 18px 72px;
		}
	}
	@media (max-width: 560px) {
		.downloads {
			grid-template-columns: 1fr;
		}
		.dl-card :global(.btn) {
			min-height: var(--touch, 44px);
		}
		.more-tables a {
			display: inline-flex;
			align-items: center;
			min-height: 36px;
		}
	}
</style>

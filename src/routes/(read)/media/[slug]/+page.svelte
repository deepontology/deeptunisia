<script lang="ts">
	import { app } from '$lib/state.svelte';
	import { t, formatDate } from '$lib/t.svelte';
	import { format } from '$lib/i18n';
	import { localized } from '$lib/media/meta';
	import EditorialState from '$lib/components/media/EditorialState.svelte';
	import FiscalMachineExperience from '$lib/components/media/FiscalMachineExperience.svelte';
	import type { InvestigationBundle } from '$lib/media/types';

	/**
	 * Investigation gateway — shows all available views for one investigation.
	 */

	let { data } = $props();
	const investigation = $derived(data.investigation as unknown as InvestigationBundle);
	const meta = $derived(investigation.meta);
	const research = $derived(investigation.research);
	const components = $derived(investigation.components);

	const compList = $derived((components as { components: Array<{ type: string }> }).components ?? []);
	const hasTimeline = $derived(compList.some((c) => c.type === 'timeline'));
	const hasDataTables = $derived(compList.some((c) => c.type === 'data-tables'));
	const hasExclusions = $derived(compList.some((c) => c.type === 'exclusions'));

	const claimCount = $derived((investigation.evidence?.claims ?? []).length);
	const sourceCount = $derived((investigation.sources?.sources ?? []).length);
	const disputedCount = $derived(
		(investigation.evidence?.claims ?? []).filter((c: { disputed?: boolean }) => c.disputed).length
	);
	const unresolvedCount = $derived(
		(investigation.evidence?.claims ?? []).filter((c: { grade?: string }) => c.grade === 'unsubstantiated').length
	);
	const timelineCount = $derived((investigation.timeline?.events ?? []).length);
	const exclusionCount = $derived((investigation.exclusions?.exclusions ?? []).length);
	const recordCount = $derived((research?.records_created ?? []).length);

	/** The bundle stores ISO dates; the rest of the site shows them in the reader's locale. */
	const when = (iso: string) => (iso ? formatDate(new Date(iso).getTime()) : '');

	/* Pinned to the English fields, matching the article route, so SSR and a
	   locale-switched client render the same JSON-LD. */
	const fiscalLd = $derived(
		JSON.stringify({
			'@context': 'https://schema.org',
			'@type': 'NewsArticle',
			headline: meta.title.en,
			description: meta.subtitle.en,
			datePublished: meta.published,
			inLanguage: 'en',
			author: { '@type': 'Organization', name: 'DeepTunisia' },
			publisher: { '@type': 'Organization', name: 'DeepTunisia' },
			mainEntityOfPage: 'https://deeptunisia.org/media/the-fiscal-machine',
			image: 'https://deeptunisia.org/og/fiscal-machine-square.png',
			keywords: (meta.tags ?? []).join(', ')
		}).replace(/</g, '\\u003c')
	);
</script>

<svelte:head>
	<title>{localized(meta.title)} · Media · DeepTunisia</title>
	<meta name="description" content={localized(meta.subtitle)} />
	{#if meta.slug === 'the-fiscal-machine'}
		{@html `<script type="application/ld+json">${fiscalLd}</script>`}
	{/if}
</svelte:head>

{#if meta.slug === 'the-fiscal-machine'}
	<FiscalMachineExperience {investigation} />
{:else}
<div class="page">
	<header class="page-head">
		{#if meta.series}
			<span class="eyebrow">{t('media.series.prefix')}: {localized(meta.series.title)} · #{meta.series.position}</span>
		{/if}
		<h1>{localized(meta.title)}</h1>
		<div class="dek">{localized(meta.subtitle)}</div>
		<div class="meta-line">
			<span>{t('media.published')}: {when(meta.published)}</span>
			<span>·</span>
			<span>{format(app.locale, 'media.article.readtime', { n: meta.reading_time_minutes })}</span>
		</div>
		<!-- Draft state and reviewer, read from the bundle: the route states what
		     the editorial record states, including a reviewer that is absent. -->
		<EditorialState
			status={investigation.status}
			state={investigation.editorial_state}
			reviewer={investigation.reviewer}
		/>
	</header>

	<div class="content">
		<!-- Primary CTA -->
		<a class="primary-cta" href="/media/{meta.slug}/article">
			<span class="cta-label">{t('media.article.read')}</span>
			<span class="cta-meta">{format(app.locale, 'media.article.readtime', { n: meta.reading_time_minutes })} · {format(app.locale, 'media.evidence.claims', { n: claimCount })} · {format(app.locale, 'media.card.sources', { n: sourceCount })}</span>
		</a>

		<!-- Evidence profile -->
		<div class="evidence-profile">
			<div class="ep-title">{t('media.evidence.profile')}</div>
			<div class="ep-stats">
				<span>{format(app.locale, 'media.evidence.claims', { n: claimCount })}</span>
				<span>·</span>
				<span>{format(app.locale, 'media.card.sources', { n: sourceCount })}</span>
				<span>·</span>
				<span>{format(app.locale, 'media.evidence.disputed', { n: disputedCount })}</span>
				<span>·</span>
				<span>{format(app.locale, 'media.evidence.unresolved', { n: unresolvedCount })}</span>
			</div>
		</div>

		<!-- Available views -->
		<div class="views-grid">
			<a class="view-card" href="/media/{meta.slug}/article">
				<span class="view-icon">📖</span>
				<span class="view-label">{t('media.view.article')}</span>
				<span class="view-desc">{t('media.view.article.desc')}</span>
			</a>
			<a class="view-card" href="/media/{meta.slug}/article">
				<span class="view-icon">📋</span>
				<span class="view-label">{t('media.evidence.title')}</span>
				<span class="view-desc">{format(app.locale, 'media.evidence.claims', { n: claimCount })}</span>
			</a>
			{#if hasTimeline}
				<a class="view-card" href="/media/{meta.slug}/article">
					<span class="view-icon">📅</span>
					<span class="view-label">{t('media.timeline.title')}</span>
					<span class="view-desc">{format(app.locale, 'media.timeline.events', { n: timelineCount })}</span>
				</a>
			{/if}
			<a class="view-card" href="/media/{meta.slug}/article">
				<span class="view-icon">📚</span>
				<span class="view-label">{t('media.sources.title')}</span>
				<span class="view-desc">{format(app.locale, 'media.sources.entries', { n: sourceCount })}</span>
			</a>
			{#if hasExclusions}
				<a class="view-card" href="/media/{meta.slug}/article">
					<span class="view-icon">🚫</span>
					<span class="view-label">{t('media.exclusions.title')}</span>
					<span class="view-desc">{format(app.locale, 'media.exclusions.items', { n: exclusionCount })}</span>
				</a>
			{/if}
		</div>

		<!-- Research details -->
		{#if research}
			<div class="research-details">
				<div class="rd-title">{t('media.research.title')}</div>
				<dl>
					<dt>{t('media.research.researcher')}</dt>
					<dd>{research.researcher}</dd>
					<dt>{t('media.research.period')}</dt>
					<dd>{research.research_period}</dd>
					<dt>{t('media.research.sources_consulted')}</dt>
					<dd>{format(app.locale, 'media.evidence.sources', { n: research.sources_consulted_count, n_primary: research.primary_sources_count })}</dd>
					<dt>{t('media.research.records_created')}</dt>
					<dd>{format(app.locale, 'media.research.files', { n: recordCount })}</dd>
				</dl>
			</div>
		{/if}
	</div>
</div>
{/if}

<style>
	.page {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
	}
	.page-head {
		max-width: 860px;
		margin-inline: auto;
		padding: 34px 24px 22px;
		border-bottom: 1px solid var(--border-default);
	}
	.page-head .eyebrow {
		font-family: var(--font-mono);
		font-size: 11px;
		letter-spacing: var(--track-caps);
		text-transform: uppercase;
		color: var(--text-muted);
	}
	.page-head h1 {
		margin: 10px 0 14px;
		font-family: var(--font-display);
		font-size: clamp(32px, 4.2vw, 48px);
		font-weight: 700;
		letter-spacing: -0.03em;
		line-height: 1.06;
		color: var(--text-primary);
	}
	.page-head .dek {
		font-family: var(--font-read);
		font-size: clamp(16px, 1.2vw, 18.5px);
		line-height: 1.55;
		color: var(--text-secondary);
		max-width: 56ch;
	}
	.meta-line {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 12px;
		margin-top: 12px;
		font-family: var(--font-mono);
		font-size: 12px;
		color: var(--text-muted);
	}

	.content {
		max-width: 860px;
		margin-inline: auto;
		padding: 24px 24px 80px;
	}

	.primary-cta {
		display: block;
		min-height: var(--touch, 44px);
		padding: 18px 24px;
		background: var(--text-primary);
		color: var(--surface-base);
		border: 1px solid var(--text-primary);
		border-radius: var(--r-xs);
		text-decoration: none;
		text-align: center;
		margin-bottom: 22px;
		transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
	}
	.primary-cta:hover {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-text);
	}
	.cta-label {
		display: block;
		font-family: var(--font-display);
		font-size: 17px;
		font-weight: 700;
		letter-spacing: -0.01em;
	}
	.cta-meta {
		display: block;
		font-family: var(--font-mono);
		font-size: 12px;
		margin-top: 5px;
		opacity: 0.85;
	}

	.evidence-profile {
		padding: 12px 0;
		border-top: 1px solid var(--border-subtle);
		border-bottom: 1px solid var(--border-subtle);
		border-radius: 0;
		background: transparent;
		margin-bottom: 24px;
	}
	.ep-title {
		font-family: var(--font-mono);
		font-size: 10.5px;
		letter-spacing: var(--track-caps);
		text-transform: uppercase;
		color: var(--text-muted);
		margin-bottom: 6px;
	}
	.ep-stats {
		font-family: var(--font-mono);
		font-size: 12.5px;
		color: var(--text-secondary);
		display: flex;
		flex-wrap: wrap;
		gap: 6px 10px;
	}

	.views-grid {
		display: grid;
		grid-template-columns: repeat(auto-fill, minmax(210px, 1fr));
		gap: 0 24px;
		margin-bottom: 28px;
	}
	.view-card {
		display: flex;
		flex-direction: column;
		justify-content: center;
		min-height: var(--touch, 44px);
		padding: 13px 0;
		border: none;
		border-top: 1px solid var(--border-subtle);
		border-radius: 0;
		text-decoration: none;
		color: inherit;
		transition: border-color var(--dur-fast) var(--ease-out), color var(--dur-fast) var(--ease-out);
	}
	.views-grid .view-card:last-child { border-bottom: 1px solid var(--border-subtle); }
	.view-card:hover {
		border-top-color: var(--accent);
		color: var(--accent);
	}
	.view-icon {
		display: none;
	}
	.view-label {
		font-family: var(--font-mono);
		font-size: 13px;
		font-weight: 600;
		color: inherit;
	}
	.view-desc {
		font-family: var(--font-read);
		font-size: 13.5px;
		color: var(--text-muted);
		margin-top: 3px;
	}

	.research-details {
		padding: 18px 0 0;
		border: none;
		border-top: 1px solid var(--border-default);
		border-radius: 0;
		background: transparent;
	}
	.rd-title {
		font-family: var(--font-mono);
		font-size: 10.5px;
		letter-spacing: var(--track-caps);
		text-transform: uppercase;
		color: var(--text-muted);
		margin-bottom: 10px;
	}
	dl {
		display: grid;
		grid-template-columns: auto 1fr;
		gap: 8px 18px;
		font-size: 14.5px;
	}
	dt {
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: 11.5px;
		padding-top: 2px;
	}
	dd {
		font-family: var(--font-read);
		color: var(--text-secondary);
		line-height: 1.5;
		margin: 0;
	}
	@media (max-width: 680px) {
		.page-head { padding: 24px 18px 18px; }
		.content { padding: 20px 18px 64px; }
		.primary-cta { padding: 16px 18px; }
	}
</style>

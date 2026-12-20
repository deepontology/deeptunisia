<script lang="ts">
	import { app } from '$lib/state.svelte';
	import { t, formatDate } from '$lib/t.svelte';
	import { format } from '$lib/i18n';
	import { localized } from '$lib/media/meta';
	import { confidenceTint, isConfidence } from '$lib/media/confidence';
	import EditorialState from '$lib/components/media/EditorialState.svelte';

	/**
	 * Media index — lists all investigations.
	 *
	 * Data loaded from src/generated/media/index.json (build output).
	 */

	let { data } = $props();
	const investigations = $derived(data.investigations);

	/** The bundle stores ISO dates; the rest of the site shows them in the reader's locale. */
	const when = (iso: string) => (iso ? formatDate(new Date(iso).getTime()) : '');
</script>

<svelte:head>
	<title>Media · DeepTunisia</title>
	<meta
		name="description"
		content="Investigative reporting on power, industry, and evidence in Tunisia — from the knowledge graph."
	/>
</svelte:head>

<div class="page">
	<header class="page-head">
		<span class="eyebrow">{t('media.eyebrow')}</span>
		<h1>{t('media.index.title')}</h1>
		<div class="lede">{t('media.index.subtitle')}</div>
	</header>

	<div class="grid">
		{#each investigations as inv (inv.slug)}
			{@const conf = isConfidence(inv.overall_confidence) ? inv.overall_confidence : null}
			<a class="card" href="/media/{inv.slug}">
				<div class="card-head">
					{#if inv.series}
						<span class="series">{t('media.series.prefix')}: {localized(inv.series.title)} · #{inv.series.position}</span>
					{/if}
					<h2>{localized(inv.title)}</h2>
					<p class="subtitle">{localized(inv.subtitle)}</p>
					<!-- The state is part of the listing, not a detail for the page behind it. -->
					<div class="state-row">
						<EditorialState
							status={inv.status}
							state={inv.editorial_state}
							reviewer={inv.reviewer}
							size="xs"
						/>
					</div>
				</div>
				<div class="card-meta">
					<span
						class="evidence-bar"
						style:--c={confidenceTint(inv.overall_confidence)}
						role={conf ? 'img' : undefined}
						aria-label={conf ? format(app.locale, 'media.confidence.aria', { grade: conf }) : undefined}
					></span>
					<span class="stats">
						{format(app.locale, 'media.evidence.claims', { n: inv.claim_count })} · {format(app.locale, 'media.card.sources', { n: inv.source_count })}
						{#if inv.disputed_count > 0} · {format(app.locale, 'media.evidence.disputed', { n: inv.disputed_count })}{/if}
						{#if inv.unresolved_count > 0} · {format(app.locale, 'media.evidence.unresolved', { n: inv.unresolved_count })}{/if}
					</span>
					<span class="readtime">{format(app.locale, 'media.article.readtime', { n: inv.reading_time_minutes })}</span>
				</div>
				{#if inv.tags.length > 0}
					<div class="tags">
						{#each inv.tags as tag}
							<span class="tag">{tag}</span>
						{/each}
					</div>
				{/if}
				<div class="date">{when(inv.published)}</div>
			</a>
		{/each}
	</div>
</div>

<style>
	.page {
		flex: 1;
		min-height: 0;
		overflow-y: auto;
	}
	.page-head {
		max-width: var(--measure);
		margin-inline: auto;
		padding: var(--s-9) var(--s-6) var(--s-5);
		border-bottom: 2px solid var(--border-strong);
	}
	.page-head .eyebrow {
		font-family: var(--font-mono);
		font-size: var(--t-sm);
		letter-spacing: var(--track-caps);
		text-transform: uppercase;
		color: var(--text-muted);
	}
	:global([dir='rtl']) .page-head .eyebrow {
		letter-spacing: 0;
	}
	.page-head h1 {
		margin: var(--s-3) 0 var(--s-4);
		font-family: var(--font-display);
		font-size: var(--step-4);
		font-weight: 700;
		letter-spacing: -0.03em;
		line-height: 1.08;
		color: var(--text-primary);
	}
	.page-head .lede {
		font-family: var(--font-read);
		font-size: var(--step-1);
		line-height: var(--lh-relaxed);
		color: var(--text-secondary);
	}

	.grid {
		max-width: var(--measure);
		margin-inline: auto;
		padding: var(--s-2) var(--s-6) var(--s-12);
		display: grid;
		gap: 0;
	}

	.card {
		display: block;
		padding: var(--s-7) var(--s-4);
		margin-inline: calc(-1 * var(--s-4));
		border: 0;
		border-bottom: 1px solid var(--border-default);
		border-radius: var(--r-xs);
		background: transparent;
		text-decoration: none;
		color: inherit;
		transition:
			background var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out);
	}
	.card:hover {
		background: var(--surface-hover);
		border-bottom-color: var(--accent);
	}
	.card:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	.card-head .series {
		font-family: var(--font-mono);
		font-size: var(--t-sm);
		letter-spacing: var(--track-wide);
		text-transform: uppercase;
		color: var(--accent);
	}
	:global([dir='rtl']) .card-head .series {
		letter-spacing: 0;
	}
	.card-head h2 {
		font-family: var(--font-read);
		font-size: var(--step-2);
		font-weight: 500;
		color: var(--text-primary);
		margin: var(--s-2) 0 var(--s-3);
		line-height: 1.22;
	}
	.card-head .subtitle {
		font-family: var(--font-read);
		font-size: var(--step-0);
		color: var(--text-secondary);
		line-height: var(--lh-normal);
		margin: 0;
	}
	.state-row {
		margin-top: var(--s-4);
	}

	.card-meta {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: var(--s-2) var(--s-3);
		margin-top: var(--s-5);
		font-family: var(--font-mono);
		font-size: var(--t-sm);
		color: var(--text-muted);
	}

	.evidence-bar {
		width: 32px;
		height: 4px;
		border-radius: var(--r-xs);
		background: var(--c);
	}

	.readtime {
		margin-inline-start: auto;
		white-space: nowrap;
	}

	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-2);
		margin-top: var(--s-3);
	}
	.tag {
		font-family: var(--font-mono);
		font-size: var(--t-sm);
		padding: 1px 7px;
		border: 1px solid var(--border-default);
		border-radius: var(--r-xs);
		color: var(--text-muted);
	}

	.date {
		font-family: var(--font-mono);
		font-size: var(--t-sm);
		color: var(--text-faint);
		margin-top: var(--s-3);
	}
</style>

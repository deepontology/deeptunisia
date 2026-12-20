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
		{#each investigations as inv, i (inv.slug)}
			{@const conf = isConfidence(inv.overall_confidence) ? inv.overall_confidence : null}
			<a class="card" href="/media/{inv.slug}">
				<span class="card-num" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
				<div class="card-head">
					{#if inv.series}
						<span class="series">{t('media.series.prefix')}: {localized(inv.series.title)} · #{inv.series.position}</span>
					{/if}
					<h2>{localized(inv.title)}</h2>
					<p class="subtitle">{localized(inv.subtitle)}</p>
					<!-- The state is part of the listing, not a detail for the page behind it. -->
					<EditorialState
						status={inv.status}
						state={inv.editorial_state}
						reviewer={inv.reviewer}
						size="xs"
					/>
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
	/* Archive register index: one editorial list, hairline rows, OpenMono
	   display and Libron prose. No boxed cards; the numbered row is the shape. */
	.page-head {
		max-width: 1120px;
		margin-inline: auto;
		padding: 34px 24px 24px;
	}
	.page-head .eyebrow {
		font-family: var(--font-mono);
		font-size: 11px;
		letter-spacing: var(--track-caps);
		text-transform: uppercase;
		color: var(--text-muted);
	}
	.page-head h1 {
		margin: 8px 0 14px;
		font-family: var(--font-display);
		font-size: clamp(34px, 4.4vw, 50px);
		font-weight: 700;
		letter-spacing: -0.035em;
		line-height: 1.05;
		color: var(--text-primary);
	}
	.page-head .lede {
		font-family: var(--font-read);
		font-size: clamp(16px, 1.25vw, 18.5px);
		line-height: 1.55;
		color: var(--text-secondary);
		max-width: 54ch;
	}

	.grid {
		max-width: 1120px;
		margin-inline: auto;
		padding: 0 24px 80px;
		border-top: 1px solid var(--border-default);
	}

	.card {
		position: relative;
		display: block;
		padding-block: 26px 24px;
		padding-inline: 0;
		padding-inline-start: 54px;
		border: none;
		border-bottom: 1px solid var(--border-subtle);
		border-radius: 0;
		background: transparent;
		text-decoration: none;
		color: inherit;
		transition: border-color var(--dur-fast) var(--ease-out);
	}
	.card:hover {
		border-bottom-color: var(--accent);
	}
	.card-num {
		position: absolute;
		inset-inline-start: 0;
		top: 31px;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0.06em;
		color: var(--text-muted);
	}

	.card-head .series {
		font-family: var(--font-mono);
		font-size: 11px;
		letter-spacing: 0.07em;
		text-transform: uppercase;
		color: var(--text-muted);
	}
	.card-head h2 {
		font-family: var(--font-display);
		font-size: clamp(22px, 2.1vw, 27px);
		font-weight: 700;
		letter-spacing: -0.025em;
		color: var(--text-primary);
		margin: 6px 0 8px;
		line-height: 1.2;
	}
	.card:hover .card-head h2 { color: var(--accent); }
	.card-head .subtitle {
		font-family: var(--font-read);
		font-size: 16.5px;
		color: var(--text-secondary);
		line-height: 1.55;
		margin: 0;
		max-width: 62ch;
	}

	.card-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 12px;
		margin-top: 14px;
		font-family: var(--font-mono);
		font-size: 12px;
		color: var(--text-muted);
	}

	.evidence-bar {
		width: 28px;
		height: 3px;
		border-radius: 2px;
		background: var(--c);
		opacity: 0.8;
	}

	.readtime {
		margin-inline-start: auto;
	}

	.tags {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
		margin-top: 12px;
	}
	.tag {
		font-family: var(--font-mono);
		font-size: 11px;
		padding: 2px 7px;
		border: 1px solid var(--border-subtle);
		border-radius: var(--r-xs);
		color: var(--text-muted);
	}

	.date {
		font-family: var(--font-mono);
		font-size: 11.5px;
		color: var(--text-muted);
		margin-top: 10px;
	}
	:global([dir='rtl']) .card-head .series,
	:global([dir='rtl']) .card-meta,
	:global([dir='rtl']) .tag,
	:global([dir='rtl']) .date {
		letter-spacing: 0;
	}
	@media (max-width: 680px) {
		.page-head { padding: 22px 18px 18px; }
		.grid { padding: 0 18px 64px; }
		.card { padding-block: 22px 20px; padding-inline: 0; padding-inline-start: 36px; }
		.card-num { top: 27px; }
		.card-head .series { font-size: 10.5px; }
		.card-head .subtitle { font-size: 15.5px; }
	}
</style>

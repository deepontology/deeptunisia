<script lang="ts">
	import changelogRaw from '$data/changelog.json';
	import type { ChangeEntry } from '$data/index';
	import Chip from '$lib/ui/Chip.svelte';
	import Content from '$lib/ui/Content.svelte';
	import { t, formatDate } from '$lib/t.svelte';

	/**
	 * The dataset's change history.
	 *
	 * /about states that corrections are published rather than quietly applied. The
	 * record for that already existed — the data is plain text under version control,
	 * so every factual change is a dated, attributable diff — but nothing surfaced it,
	 * which left the commitment unverifiable by exactly the people it addresses. This
	 * is the surfacing. It is generated, not written: nobody curates which changes are
	 * flattering enough to appear.
	 */

	type Kind = ChangeEntry['kind'];

	// The JSON import carries no types of its own; the index declares the shape.
	const changelog = changelogRaw as ChangeEntry[];

	const KIND_META: Record<Kind, { label: string; tint: string; blurb: string }> = {
		revision: {
			label: t('corr.kind.revision.label'),
			tint: 'var(--basis-reported)',
			blurb: t('corr.kind.revision.blurb')
		},
		expansion: {
			label: t('corr.kind.expansion.label'),
			tint: 'var(--basis-documented)',
			blurb: t('corr.kind.expansion.blurb')
		},
		retraction: {
			label: t('corr.kind.retraction.label'),
			tint: 'var(--basis-inferred)',
			blurb: t('corr.kind.retraction.blurb')
		}
	};

	const KIND_ORDER: Kind[] = ['revision', 'expansion', 'retraction'];

	let filter = $state<Kind | 'all'>('all');

	const shown = $derived(
		filter === 'all' ? changelog : changelog.filter((e) => e.kind === filter)
	);

	const tally = $derived.by(() => {
		const t = { revision: 0, expansion: 0, retraction: 0 } as Record<Kind, number>;
		for (const e of changelog) t[e.kind]++;
		return t;
	});

	const fmtDate = (iso: string) => formatDate(new Date(iso).getTime());

	const shortFile = (f: string) => f.replace(/^data\//, '');
</script>

<svelte:head>
	<title>Corrections · DeepTunisia</title>
	<meta
		name="description"
		content="Every change to the DeepTunisia dataset, generated from version control. Corrections are published, not quietly applied."
	/>
</svelte:head>

<div class="page archive-page">
	<div class="archive-sheet">
		<header class="archive-head">
			<span class="archive-eyebrow">{t('corr.eyebrow')}</span>
			<h1 class="archive-title">{t('corr.title')}</h1>
			<div class="archive-lede"><Content view="corrections" section="lede" /></div>
		</header>

		{#if changelog.length === 0}
			<p class="empty">{t('corr.empty')}</p>
		{:else}
			<div class="legend">
				{#each KIND_ORDER as k (k)}
					<div class="leg">
						<Chip tint={KIND_META[k].tint} dot>{KIND_META[k].label}</Chip>
						<span class="leg-blurb">{KIND_META[k].blurb}</span>
						<span class="leg-n">{tally[k]}</span>
					</div>
				{/each}
			</div>

			<div class="filters" role="group" aria-label={t('corr.filterAria')}>
				<button class:on={filter === 'all'} onclick={() => (filter = 'all')}>
					{t('corr.all')} <span class="n">{changelog.length}</span>
				</button>
				{#each KIND_ORDER as k (k)}
					<button class:on={filter === k} onclick={() => (filter = k)} disabled={tally[k] === 0}>
						{KIND_META[k].label} <span class="n">{tally[k]}</span>
					</button>
				{/each}
			</div>

			<ol class="entries">
				{#each shown as e (e.hash)}
					<li class="entry">
						<div class="meta">
							<time datetime={e.date}>{fmtDate(e.date)}</time>
							<code class="hash">{e.hash}</code>
							<Chip tint={KIND_META[e.kind].tint} dot>{KIND_META[e.kind].label}</Chip>
						</div>
						<p class="subject">{e.subject}</p>
						<ul class="files">
							{#each e.files as f (f.file)}
								<li>
									<span class="fname">{shortFile(f.file)}</span>
									<span class="delta">
										<span class="plus" class:nil={f.added === 0}>+{f.added}</span><span
											class="minus"
											class:nil={f.removed === 0}>−{f.removed}</span
										>
									</span>
								</li>
							{/each}
						</ul>
					</li>
				{/each}
			</ol>

			<div class="foot"><Content view="corrections" section="foot" /></div>
		{/if}
	</div>
</div>

<style>
	.empty,
	.legend,
	.filters,
	.entries,
	.foot {
		width: 100%;
	}
	.empty {
		padding: var(--s-4) var(--s-5);
		border-inline-start: 2px solid var(--basis-inferred);
		background: color-mix(in oklch, var(--basis-inferred) 6%, transparent);
		font-family: var(--font-read);
		font-size: 15px;
		line-height: 1.6;
		color: var(--text-secondary);
	}

	.legend {
		display: grid;
		gap: var(--s-3);
		margin-block-end: var(--s-6);
		padding-block: var(--s-4);
		border-top: 1px solid var(--border-default);
		border-bottom: 1px solid var(--border-subtle);
	}
	.leg {
		display: flex;
		align-items: baseline;
		flex-wrap: wrap;
		gap: var(--s-3);
	}
	.leg-blurb {
		font-family: var(--font-read);
		font-size: 14px;
		line-height: 1.45;
		color: var(--text-secondary);
	}
	.leg-n {
		margin-inline-start: auto;
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		font-size: 12px;
		color: var(--text-muted);
	}

	.filters {
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-3);
		margin-block-end: var(--s-6);
	}
	.filters button {
		min-height: 36px;
		font-family: var(--font-mono);
		font-size: 12px;
		font-weight: 500;
		color: var(--text-secondary);
		background: var(--surface-raised);
		border: 1px solid var(--border-subtle);
		border-radius: var(--r-xs);
		padding: var(--s-3) 12px;
		cursor: pointer;
		transition: background var(--dur-fast) var(--ease-out), border-color var(--dur-fast) var(--ease-out);
	}
	.filters button:hover:not(:disabled) {
		background: var(--surface-hover);
		border-color: var(--border-strong);
		color: var(--text-primary);
	}
	.filters button.on {
		color: var(--accent-text);
		background: var(--accent);
		border-color: var(--accent);
		font-weight: 600;
	}
	.filters button:disabled {
		opacity: 0.4;
		cursor: default;
	}
	.filters .n {
		font-variant-numeric: tabular-nums;
		opacity: 0.75;
		margin-inline-start: var(--s-1);
	}

	.entries {
		list-style: none;
		margin-block: 0;
		padding: 0;
		border-top: 1px solid var(--border-default);
	}
	.entry {
		padding: 20px 0 18px;
		border-bottom: 1px solid var(--border-subtle);
	}
	.meta {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 8px 14px;
		margin-block-end: 9px;
	}
	.meta time,
	.hash {
		font-family: var(--font-mono);
		font-variant-numeric: tabular-nums;
		font-size: 11.5px;
		color: var(--text-muted);
	}
	.hash {
		text-transform: none;
	}
	.subject {
		margin: 0 0 12px;
		font-family: var(--font-read);
		font-size: 16px;
		font-weight: 400;
		line-height: 1.5;
		color: var(--text-primary);
		overflow-wrap: anywhere;
	}

	.files {
		list-style: none;
		margin: 0;
		padding: 0;
		display: grid;
		gap: 4px;
	}
	.files li {
		display: flex;
		align-items: baseline;
		gap: var(--s-4);
		font-family: var(--font-mono);
		font-size: 12px;
		line-height: 1.5;
	}
	.fname {
		color: var(--text-muted);
		overflow-wrap: anywhere;
	}
	.delta {
		display: inline-flex;
		gap: var(--s-3);
		margin-inline-start: auto;
		flex-shrink: 0;
		font-variant-numeric: tabular-nums;
	}
	.plus {
		color: var(--basis-documented);
	}
	.minus {
		color: var(--basis-unsubstantiated);
	}
	/* A zero side of the diff is context, not a signal. Kept visible so the columns
	   stay aligned and the reader can see it really is zero, but drained of colour. */
	.plus.nil,
	.minus.nil {
		color: var(--text-faint);
	}

	.foot {
		margin-block-start: var(--s-7);
		padding-top: var(--s-5);
		border-top: 1px solid var(--border-subtle);
		font-family: var(--font-read);
		font-size: 14px;
		line-height: 1.6;
		color: var(--text-muted);
	}
	:global([dir='rtl']) .meta,
	:global([dir='rtl']) .filters button {
		letter-spacing: 0;
	}
	@media (max-width: 680px), (pointer: coarse) {
		.filters button {
			min-height: var(--touch, 44px);
		}
	}
</style>

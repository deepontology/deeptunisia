<script lang="ts">
	/**
	 * ClaimExpansion — the evidence card behind a claim indicator.
	 * Opens inline below the paragraph. Archival register: a headed card with
	 * the claim, its grade, its sources and any dispute — nothing decorative.
	 */

	import { app } from '$lib/state.svelte';
	import { t, tf } from '$lib/t.svelte';
	import { gradeLabel as formatGradeLabel, sourceCitation } from '$lib/media/fiscal-evidence';
	import type { Claim, Source } from '$lib/media/types';

	interface Props {
		claim: Claim;
		sources: Source[];
		onclose: () => void;
	}

	let { claim, sources, onclose }: Props = $props();

	const grade = $derived(claim.grade);
	const gradeLabel = $derived(formatGradeLabel(app.locale, grade));
	const dispute = $derived(claim.dispute);
	const isNegative = $derived(Boolean(claim.negative));
	const claimText = $derived(claim.text.en ?? '');
</script>

<div class="expansion" id={`claim-expansion-${claim.id}`} role="region" aria-label={tf('media.claim.aria', { id: claim.id, grade: gradeLabel })}>
	<header class="card-head">
		<span class="id">{claim.id}</span>
		<span class="grade" class:documented={grade === 'documented'} class:reported={grade === 'reported'} class:inferred={grade === 'inferred'} class:unsubstantiated={grade === 'unsubstantiated'}>
			{gradeLabel}
		</span>
		{#if isNegative}
			<span class="negative">{t('media.claim.negative')}</span>
		{/if}
		<button class="close" onclick={onclose} aria-label={t('media.claim.close')}>✕</button>
	</header>

	<p class="claim-text">{claimText}</p>

	{#if sources.length > 0}
		<div class="sources">
			<div class="label">{t('media.claim.evidence')}</div>
			{#each sources as source}
				<div class="source">
					<span class="source-id">{source.id}</span>
					{#if source.url}
						<a href={source.url} target="_blank" rel="noopener" class="source-cite">
							{sourceCitation(source, app.locale)}
							<span class="ext-mark" aria-hidden="true">{'↗'}</span>
						</a>
					{:else}
						<span class="source-cite">
							{sourceCitation(source, app.locale) || 'Source'}
						</span>
					{/if}
					<span class="tier">{tf('media.claim.tier', { n: source.tier ?? '' })}</span>
				</div>
			{/each}
		</div>
	{/if}

	{#if dispute}
		<div class="dispute">
			<div class="label">{t('media.claim.disputed')}</div>
			<p class="dispute-desc">{dispute.description}</p>
			{#each (dispute.positions ?? []) as pos}
				<div class="pos">
					<span class="pos-dot" aria-hidden="true"></span>
					<span class="pos-claim">{pos.claim}</span>
					<span class="pos-holder">— {pos.holder}</span>
				</div>
			{/each}
			{#if dispute.adopted}
				<div class="adopted">
					<strong>{t('media.claim.adopted')}:</strong> {dispute.adopted}
				</div>
			{/if}
		</div>
	{/if}
</div>

<style>
	.expansion {
		margin: var(--s-2) 0 var(--s-6);
		padding: var(--s-5) var(--s-5) var(--s-5);
		background: var(--surface-raised);
		border: 1px solid var(--border-default);
		border-inline-start: 2px solid var(--accent);
		border-radius: var(--r-xs);
		box-shadow: none;
		animation: rise-in var(--dur-normal) var(--ease-out);
	}

	.card-head {
		display: flex;
		align-items: center;
		gap: var(--s-3);
		margin-bottom: var(--s-3);
	}

	.id {
		font-family: var(--font-mono);
		font-size: 11.5px;
		font-weight: 600;
		letter-spacing: var(--track-wide);
		color: var(--accent);
	}

	/* The grade is a chip, not a badge: it names the standing of the claim. */
	.grade {
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		padding: 2px 8px;
		border-radius: var(--r-xs);
		border: 1px solid;
	}
	.documented {
		color: var(--basis-documented);
		border-color: color-mix(in oklch, var(--basis-documented) 40%, transparent);
		background: color-mix(in oklch, var(--basis-documented) 8%, transparent);
	}
	.reported {
		color: var(--basis-reported);
		border-color: color-mix(in oklch, var(--basis-reported) 40%, transparent);
		background: color-mix(in oklch, var(--basis-reported) 8%, transparent);
	}
	.inferred {
		color: var(--basis-inferred);
		border-color: color-mix(in oklch, var(--basis-inferred) 40%, transparent);
		background: color-mix(in oklch, var(--basis-inferred) 8%, transparent);
	}
	.unsubstantiated {
		color: var(--basis-unsubstantiated);
		border-color: color-mix(in oklch, var(--basis-unsubstantiated) 40%, transparent);
		background: color-mix(in oklch, var(--basis-unsubstantiated) 8%, transparent);
	}

	.negative {
		font-family: var(--font-mono);
		font-size: 11px;
		text-transform: uppercase;
		letter-spacing: 0.03em;
		color: var(--text-muted);
		border: 1px dashed var(--border-default);
		border-radius: var(--r-xs);
		padding: 2px 8px;
	}

	.close {
		margin-inline-start: auto;
		min-width: var(--touch, 44px);
		min-height: var(--touch, 44px);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		font-size: var(--t-sm);
		color: var(--text-faint);
		padding: var(--s-1) var(--s-2);
		border-radius: var(--r-xs);
		transition:
			color var(--dur-fast) var(--ease-out),
			background var(--dur-fast) var(--ease-out);
	}
	.close:hover {
		color: var(--text-primary);
		background: var(--surface-hover);
	}

	.claim-text {
		font-family: var(--font-serif);
		font-size: 15px;
		line-height: 1.6;
		color: var(--text-primary);
		margin: 0 0 var(--s-4);
	}

	.label {
		font-family: var(--font-mono);
		font-size: 10.5px;
		letter-spacing: var(--track-caps);
		text-transform: uppercase;
		color: var(--text-muted);
		margin-bottom: var(--s-2);
	}
	:global([dir='rtl']) .label,
	:global([dir='rtl']) .id,
	:global([dir='rtl']) .grade,
	:global([dir='rtl']) .negative {
		letter-spacing: 0;
	}

	.sources {
		padding-top: var(--s-3);
		border-top: 1px solid var(--border-subtle);
	}

	.source {
		display: flex;
		align-items: baseline;
		gap: var(--s-2);
		font-family: var(--font-read);
		font-size: 14px;
		line-height: 1.52;
		padding: var(--s-3) 0;
		border-bottom: 1px solid var(--border-subtle);
	}
	.source:last-child {
		border-bottom: none;
	}

	.source-id {
		font-family: var(--font-mono);
		font-size: 11.5px;
		font-weight: 600;
		color: var(--text-muted);
		flex-shrink: 0;
		min-width: 30px;
	}

	.source-cite {
		color: var(--text-secondary);
		word-break: break-word;
		flex: 1;
	}
	a.source-cite {
		color: var(--accent);
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-underline-offset: 0.16em;
		border-bottom: none;
		display: inline;
	}
	a.source-cite:hover,
	a.source-cite:focus-visible {
		color: var(--accent);
		text-decoration-thickness: 2px;
		background: color-mix(in oklch, var(--accent) 10%, transparent);
	}
	.ext-mark {
		display: inline-block;
		margin-inline-start: 0.28em;
		font-family: var(--font-mono);
		font-size: 0.9em;
		line-height: 1;
	}

	.tier {
		font-family: var(--font-mono);
		font-size: 11px;
		color: var(--text-muted);
		flex-shrink: 0;
	}

	/* Dispute block: the amber register of "sources disagree". */
	.dispute {
		margin-top: var(--s-4);
		padding: var(--s-4);
		background: color-mix(in oklch, var(--basis-reported) 7%, transparent);
		border: 1px solid color-mix(in oklch, var(--basis-reported) 25%, transparent);
		border-radius: var(--r-xs);
	}
	.dispute-desc {
		font-family: var(--font-read);
		font-size: 14px;
		line-height: 1.55;
		color: var(--text-secondary);
		margin: 0 0 var(--s-2);
	}
	.pos {
		display: flex;
		align-items: baseline;
		gap: var(--s-2);
		font-family: var(--font-read);
		font-size: 13.5px;
		line-height: 1.5;
		color: var(--text-muted);
		margin-top: var(--s-2);
	}
	.pos-dot {
		width: 4px;
		height: 4px;
		border-radius: 50%;
		background: var(--basis-reported);
		flex-shrink: 0;
	}
	.pos-claim {
		color: var(--text-secondary);
	}
	.adopted {
		font-family: var(--font-read);
		font-size: 13.5px;
		line-height: 1.55;
		color: var(--text-secondary);
		margin-top: var(--s-2);
		padding-top: var(--s-2);
		border-top: 1px solid color-mix(in oklch, var(--basis-reported) 20%, transparent);
	}
</style>
<script lang="ts">
	/**
	 * ClaimIndicator — renders a [C048] claim reference as an inline evidence
	 * marker. A small mono chip with a basis-colour dot and a disclosure chevron
	 * so the chip reads as an evidence affordance, not a static status tag. The
	 * colour stays quiet at rest and emerges on hover/expand, so the prose keeps
	 * the reading flow. On touch screens the hit area is at least 44px while the
	 * visible box stays compact.
	 *
	 * The dot is the same register the graph uses for basis colours — the reader
	 * who has learned the Chronicle's colours reads this without re-learning.
	 */

	import { app } from '$lib/state.svelte';
	import { t } from '$lib/t.svelte';
	import { format, translate } from '$lib/i18n';
	import type { Claim } from '$lib/media/types';

	interface Props {
		claim: Claim;
		expanded: boolean;
		onclick: () => void;
	}

	let { claim, expanded, onclick }: Props = $props();

	const grade = $derived(claim.grade);
	const id = $derived(claim.id);
	/** The grade as a word, from the dictionary; an unknown grade falls back to its id. */
	const gradeLabel = $derived.by(() => {
		const key = `media.claim.grade.${grade}`;
		const label = translate(app.locale, key);
		return label === key ? grade : label;
	});
	// Every known grade maps to its own basis colour. An UNKNOWN grade gets a
	// deliberately unclassified neutral: it must never borrow the documented
	// green, which would lend an ungraded claim the strongest standing in the
	// vocabulary. The build's grade validator keeps this branch rare; when it
	// does fire, faint ink is the honest rendering.
	const tint = $derived.by(() => {
		switch (grade) {
			case 'documented': return 'var(--basis-documented)';
			case 'reported': return 'var(--basis-reported)';
			case 'inferred': return 'var(--basis-inferred)';
			case 'unsubstantiated': return 'var(--basis-unsubstantiated)';
			default: return 'var(--text-faint)';
		}
	});
</script>

<button
	class="indicator"
	class:expanded
	style:--c={tint}
	aria-expanded={expanded}
	aria-controls={`claim-expansion-${id}`}
	aria-label={format(app.locale, 'media.claim.aria', { id, grade: gradeLabel })}
	title={format(app.locale, 'media.fiscal.chip.title', { id })}
	onclick={(e) => { e.stopPropagation(); onclick(); }}
>
	<span class="chip">
		<span class="dot" aria-hidden="true"></span>
		{id}
		{#if claim.disputed}
			<span class="disputed-mark" aria-label={t('media.claim.disputed')}>!</span>
		{/if}
		<svg class="cue" viewBox="0 0 10 10" width="8" height="8" aria-hidden="true">
			<path d="M2 3.5 L5 6.5 L8 3.5" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" />
		</svg>
	</span>
</button>

<style>
	.indicator {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		vertical-align: 1px;
		border: none;
		background: transparent;
		padding: 0;
		margin: 0;
		cursor: pointer;
		color: inherit;
	}

	.chip {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0.02em;
		line-height: 1.55;
		padding: 0 6px 0 5px;
		border-radius: var(--r-xs);
		border: 1px solid var(--border-default);
		background: var(--surface-sunken);
		color: var(--text-secondary);
		transition:
			border-color var(--dur-fast) var(--ease-out),
			background var(--dur-fast) var(--ease-out),
			color var(--dur-fast) var(--ease-out),
			box-shadow var(--dur-fast) var(--ease-out);
	}

	/* The basis dot — the only colour at rest. */
	.dot {
		width: 5px;
		height: 5px;
		border-radius: 50%;
		background: var(--c);
		flex-shrink: 0;
		opacity: 0.75;
		transition: opacity var(--dur-fast) var(--ease-out);
	}

	.cue {
		width: 8px;
		height: 8px;
		flex-shrink: 0;
		opacity: 0.7;
		transition: transform var(--dur-fast) var(--ease-out), opacity var(--dur-fast) var(--ease-out);
	}

	.indicator:hover .chip {
		border-color: color-mix(in oklch, var(--c) 45%, var(--border-default));
		color: var(--text-primary);
		background: var(--surface-raised);
	}
	.indicator:hover .dot {
		opacity: 1;
	}
	.indicator:hover .cue {
		opacity: 1;
	}

	.indicator:focus-visible {
		outline: none;
	}
	.indicator:focus-visible .chip {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}

	/* Expanded: the colour steps up but never fills — the prose stays readable. */
	.indicator.expanded .chip {
		border-color: color-mix(in oklch, var(--c) 55%, transparent);
		background: color-mix(in oklch, var(--c) 12%, var(--surface-raised));
		color: color-mix(in oklch, var(--c) 72%, var(--text-primary));
		box-shadow: 0 0 0 2px color-mix(in oklch, var(--c) 14%, transparent);
	}
	.indicator.expanded .dot {
		opacity: 1;
		box-shadow: 0 0 0 2px color-mix(in oklch, var(--c) 22%, transparent);
	}
	.indicator.expanded .cue {
		transform: rotate(180deg);
		opacity: 1;
	}

	/* Touch-sized hit area; the visual chip inside stays compact. */
	@media (max-width: 680px), (pointer: coarse) {
		.indicator {
			min-width: var(--touch, 44px);
			min-height: var(--touch, 44px);
			margin-block: -12px;
			margin-inline: -4px;
			vertical-align: middle;
		}
	}

	.disputed-mark {
		font-size: 9px;
		font-weight: 700;
		line-height: 1;
		display: grid;
		place-items: center;
		width: 11px;
		height: 11px;
		border-radius: 50%;
		background: color-mix(in oklch, var(--basis-unsubstantiated) 22%, var(--surface-sunken));
		color: var(--basis-unsubstantiated);
		border: 1px solid color-mix(in oklch, var(--basis-unsubstantiated) 35%, transparent);
	}
</style>

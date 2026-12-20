<script lang="ts">
	/**
	 * EditorialState — the line that says what state an investigation is in,
	 * what that state means, and who reviewed it.
	 *
	 * WHY IT IS DATA, NOT DICTIONARY
	 *
	 * The wording comes from src/content/media/editorial-state.yaml through the
	 * emitted bundle, for the same reason titles do: it is the piece's own
	 * editorial metadata, and the build refuses to ship a status it cannot
	 * label in all three locales. A reviewer of null renders the record's own
	 * words ("No reviewer recorded.") instead of a name or a silence, so
	 * publication never implies a review that did not happen.
	 */
	import Chip from '$lib/ui/Chip.svelte';
	import { localized, statusTint } from '$lib/media/meta';
	import type { EditorialState as EditorialStateData } from '$lib/media/types';

	interface Props {
		/** The resolved status, e.g. `draft`. Drives the chip's ink. */
		status: string;
		/** The localized wording for that status, from the emitted bundle. */
		state: EditorialStateData;
		/** The recorded reviewer, or null when the record names none. */
		reviewer?: string | null;
		size?: 'xs' | 'sm';
		/**
		 * Optional review-popup wiring for investigations that publish reviews.
		 * Omitted everywhere else, so the ordinary reviewer line is unchanged.
		 */
		reviewsOpen?: boolean;
		reviewsLabel?: string;
		onreviews?: (trigger?: HTMLElement) => void;
	}

	let {
		status,
		state,
		reviewer = null,
		size = 'sm',
		reviewsOpen = false,
		reviewsLabel = '',
		onreviews = undefined
	}: Props = $props();
</script>

<div class="editorial-state">
	<Chip {size} variant="soft" tint={statusTint(status)}>{localized(state.label)}</Chip>
	{#if state.note}
		<span class="note">{localized(state.note)}</span>
	{/if}
	<span class="reviewer">
		{#if reviewer}
			{#if onreviews}
				<button
					type="button"
					class="reviewer-trigger"
					aria-haspopup="dialog"
					aria-expanded={reviewsOpen}
					aria-controls="fiscal-reviews-dialog"
					onclick={(event) => onreviews?.(event.currentTarget as HTMLElement)}
				>
					<span class="reviewer-credit">{localized(state.reviewer_label)}: {reviewer}</span>
					{#if reviewsLabel}
						<span class="reviewer-cta">{reviewsLabel} <span aria-hidden="true">›</span></span>
					{/if}
				</button>
			{:else}
				{localized(state.reviewer_label)}: {reviewer}
			{/if}
		{:else}
			{localized(state.no_reviewer)}
		{/if}
	</span>
</div>

<style>
	.editorial-state {
		/*
		 * inline-flex, not flex: the article header centers its meta line while
		 * the index card and the gateway start theirs. An inline-level box is
		 * placed by the parent's text-align, so one component sits correctly
		 * in both without each caller overriding the alignment.
		 */
		display: inline-flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--s-3);
		margin: var(--s-3) 0 0;
		font-family: var(--font-mono);
		font-size: var(--t-sm);
		line-height: 1.5;
		color: var(--text-secondary);
	}
	.note {
		color: var(--text-secondary);
	}
	.reviewer {
		color: var(--text-muted);
	}
	.reviewer-trigger {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--s-2) var(--s-4);
		margin: 0;
		padding: 0;
		border: none;
		background: transparent;
		font: inherit;
		color: inherit;
		text-align: start;
		cursor: pointer;
	}
	.reviewer-trigger:hover .reviewer-credit,
	.reviewer-trigger:hover .reviewer-cta {
		color: var(--text-primary);
	}
	.reviewer-trigger:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.reviewer-cta {
		color: var(--accent);
		font-family: var(--font-mono);
		white-space: nowrap;
	}
	@media (max-width: 680px), (pointer: coarse) {
		.reviewer-trigger {
			min-height: var(--touch, 44px);
		}
	}
</style>

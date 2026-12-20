<script lang="ts">
	/**
	 * FiscalMachineReviews: the accessible reviews popup opened from the
	 * Fiscal Machine cover credit next to `Published`.
	 *
	 * Native <dialog> with showModal() supplies the modal top layer, focus
	 * containment and inert background; this component adds the close button,
	 * Escape and backdrop dismissal, moves focus into the dialog on open, and
	 * tells the parent to restore focus to the trigger and unlock scroll on
	 * close. Reviews render in chronological order, oldest first: Reddit 216
	 * (16 Dec 2026) then Mohamed El Masmoudi (Dec 2026). Each card keeps a
	 * short visible layer and a native <details> disclosure for the full text.
	 */
	import { FISCAL_REVIEWS_TEXT, MOHAMED_EL_MASMOUDI } from '$lib/media/fiscal-reviews';
	import type { FiscalReviewLang } from '$lib/media/fiscal-reviews';

	interface Props {
		open: boolean;
		lang: FiscalReviewLang;
		/** Localized correction record text, passed from the experience dictionary. */
		correctionTitle: string;
		correctionBody: string;
		/** Called after the dialog closes so the parent restores focus and scroll. */
		onclose: () => void;
	}

	let { open = false, lang, correctionTitle, correctionBody, onclose }: Props = $props();

	const copy = $derived(FISCAL_REVIEWS_TEXT[lang]);

	let dialogEl = $state<HTMLDialogElement | undefined>(undefined);
	let closeNotified = false;

	$effect(() => {
		const dialog = dialogEl;
		if (!dialog) return;
		if (open && !dialog.open) {
			closeNotified = false;
			dialog.showModal();
			const closeBtn = dialog.querySelector<HTMLElement>('[data-reviews-close]');
			closeBtn?.focus();
		} else if (!open && dialog.open) {
			dialog.close();
		}
	});

	function notifyClose() {
		if (closeNotified) return;
		closeNotified = true;
		onclose();
	}

	function requestClose() {
		if (dialogEl?.open) dialogEl.close();
		else notifyClose();
	}

	function handleClose() {
		notifyClose();
	}

	function handleCancel(event: Event) {
		event.preventDefault();
		requestClose();
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			requestClose();
		}
	}

	function handleBackdrop(event: MouseEvent) {
		if (event.target === dialogEl) requestClose();
	}
</script>

<dialog
	bind:this={dialogEl}
	id="fiscal-reviews-dialog"
	class="reviews-dialog"
	aria-modal="true"
	aria-labelledby="fiscal-reviews-title"
	onclose={handleClose}
	oncancel={handleCancel}
	onclick={handleBackdrop}
	onkeydown={handleKeydown}
>
	<div class="reviews-panel">
		<header class="reviews-head">
			<h2 id="fiscal-reviews-title" class="reviews-title">{copy.dialogTitle}</h2>
			<button
				type="button"
				class="reviews-close"
				data-reviews-close
				aria-label={copy.closeLabel}
				onclick={requestClose}
			>
				<span aria-hidden="true">×</span>
			</button>
		</header>

		<div class="reviews-list">
			<!-- Chronological order, oldest first: Reddit 216 before Mohamed El Masmoudi. -->
			<article class="review-card" data-review="reddit-216">
				<header class="review-head">
					<div class="review-ident">
						<h3 class="review-name">{copy.redditName}</h3>
						<span class="review-role">{copy.redditRole}</span>
					</div>
					<time class="review-date" datetime="2026-12-16">{copy.redditDate}</time>
				</header>

				<blockquote class="review-pull">{copy.redditSummary}</blockquote>

				<details class="review-details">
					<summary class="review-summary">{copy.redditToggle}</summary>
					<div class="review-full">
						<p class="review-full-title">{correctionTitle}</p>
						<p class="review-full-text">{correctionBody}</p>
						<p class="review-ref">
							<a href={copy.redditDetailsHref}>{copy.redditDetailsLabel}</a>
						</p>
					</div>
				</details>
			</article>

			<article class="review-card" data-review="mohamed-el-masmoudi">
				<header class="review-head">
					<div class="review-ident">
						<h3 class="review-name">{MOHAMED_EL_MASMOUDI.name}</h3>
						<a
							class="review-handle"
							href={MOHAMED_EL_MASMOUDI.url}
							target="_blank"
							rel="noopener"
						>{MOHAMED_EL_MASMOUDI.handle}</a>
						<span class="review-role">{copy.mohamedRole}</span>
					</div>
				</header>

				<blockquote class="review-pull review-pull-ar" lang="ar" dir="rtl">
					{MOHAMED_EL_MASMOUDI.quoteAr}
				</blockquote>
				<p class="review-translation" lang="en" dir="ltr">{MOHAMED_EL_MASMOUDI.quoteEn}</p>

				<ul class="review-tags" aria-label={copy.tagsLabel}>
					{#each MOHAMED_EL_MASMOUDI.tags as tag (tag)}
						<li class="review-tag">{tag}</li>
					{/each}
				</ul>

				<details class="review-details">
					<summary class="review-summary">{copy.mohamedToggle}</summary>
					<div class="review-full">
						<div class="review-full-ar" lang="ar" dir="rtl">
							{#each MOHAMED_EL_MASMOUDI.fullReview as paragraph, idx (idx)}
								<p>{paragraph}</p>
							{/each}
						</div>
						<p class="review-author-note">
							<strong>{copy.authorNoteLabel}:</strong>
							{' '}{copy.authorNoteBefore}<a href="/corrections">{copy.authorNoteLink}</a>{copy.authorNoteAfter}
						</p>
					</div>
				</details>
			</article>
		</div>
	</div>
</dialog>

<style>
	.reviews-dialog {
		width: min(760px, calc(100vw - var(--s-7)));
		max-width: calc(100vw - var(--s-7));
		max-height: min(86dvh, 900px);
		margin: auto;
		padding: 0;
		border: 1px solid var(--border-default);
		border-radius: var(--r-xs);
		background: var(--surface-raised);
		color: var(--text-secondary);
		box-shadow: var(--elev-4);
		overflow: hidden;
	}
	/* No backdrop-filter here: a full-viewport blur forces the browser to
	   re-rasterize the page behind the dialog on every scroll frame, which
	   makes scrolling inside the dialog severe jank, worst on phones. The
	   translucent scrim alone keeps the background dimmed. */
	.reviews-dialog::backdrop {
		background: color-mix(in oklch, var(--surface-sunken) 72%, transparent);
	}
	.reviews-dialog[open] {
		display: flex;
		flex-direction: column;
	}
	.reviews-panel {
		display: flex;
		flex-direction: column;
		min-height: 0;
		max-height: inherit;
	}
	.reviews-head {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-5);
		padding: var(--s-5) var(--s-6);
		border-bottom: 1px solid var(--border-subtle);
		background: var(--surface-raised);
	}
	.reviews-title {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--t-lg);
		line-height: 1.25;
		font-weight: 700;
		letter-spacing: -0.01em;
		color: var(--text-primary);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.reviews-close {
		flex-shrink: 0;
		min-width: var(--touch, 44px);
		min-height: var(--touch, 44px);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		padding: 0;
		border: 1px solid var(--border-subtle);
		border-radius: var(--r-sm);
		background: var(--surface-base);
		color: var(--text-muted);
		font-family: var(--font-mono);
		font-size: var(--t-xl);
		line-height: 1;
		cursor: pointer;
	}
	.reviews-close:hover {
		border-color: var(--accent);
		color: var(--text-primary);
	}
	.reviews-close:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.reviews-list {
		overflow-y: auto;
		overscroll-behavior: contain;
		padding: var(--s-5) var(--s-6) var(--s-7);
		display: flex;
		flex-direction: column;
		gap: var(--s-6);
	}
	.review-card {
		min-width: 0;
	}
	.review-card + .review-card {
		padding-top: var(--s-6);
		border-top: 1px solid var(--border-subtle);
	}
	.review-head {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		justify-content: space-between;
		gap: var(--s-3) var(--s-5);
		margin-bottom: var(--s-4);
	}
	.review-ident {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: var(--s-3) var(--s-5);
		min-width: 0;
	}
	.review-name {
		margin: 0;
		font-family: var(--font-display);
		font-size: var(--step-0);
		line-height: 1.25;
		font-weight: 700;
		letter-spacing: -0.01em;
		color: var(--text-primary);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.review-handle {
		font-family: var(--font-mono);
		font-size: var(--t-sm);
		color: var(--accent);
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-underline-offset: 0.16em;
		word-break: break-word;
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.review-handle:hover,
	.review-handle:focus-visible {
		text-decoration-thickness: 2px;
	}
	.review-role,
	.review-date {
		font-family: var(--font-mono);
		font-size: var(--t-xs);
		color: var(--text-muted);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.review-date {
		color: var(--text-faint);
	}
	.review-pull {
		margin: 0 0 var(--s-4);
		padding-inline-start: var(--s-5);
		border-inline-start: 2px solid var(--accent);
		font-family: var(--font-read);
		font-size: var(--step-0);
		line-height: 1.62;
		color: var(--text-primary);
	}
	.review-pull-ar,
	.review-full-ar {
		font-family: 'IBM Plex Sans Arabic', var(--font-read), sans-serif;
		letter-spacing: 0;
		line-height: 1.9;
		text-align: start;
	}
	.review-translation {
		margin: 0 0 var(--s-4);
		padding-inline-start: var(--s-5);
		font-family: var(--font-read);
		font-size: var(--step--1);
		line-height: 1.6;
		color: var(--text-muted);
	}
	.review-tags {
		list-style: none;
		margin: 0 0 var(--s-4);
		padding: 0;
		display: flex;
		flex-wrap: wrap;
		gap: var(--s-3);
	}
	.review-tag {
		font-family: var(--font-mono);
		font-size: var(--t-2xs);
		letter-spacing: 0.04em;
		color: var(--text-muted);
		padding: 2px var(--s-4);
		border: 1px solid var(--border-subtle);
		border-radius: var(--r-full);
		background: var(--surface-base);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.review-details {
		margin-top: var(--s-4);
		border-top: 1px solid var(--border-subtle);
	}
	.review-summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: var(--s-4);
		width: 100%;
		min-height: var(--touch, 44px);
		padding: var(--s-3) 0;
		cursor: pointer;
		list-style: none;
		font-family: var(--font-mono);
		font-size: var(--t-sm);
		font-weight: 600;
		letter-spacing: 0.04em;
		color: var(--accent);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.review-summary::-webkit-details-marker {
		display: none;
	}
	.review-summary::after {
		content: '▾';
		flex-shrink: 0;
		color: var(--text-muted);
		transition: transform var(--dur-fast) var(--ease-out);
	}
	.review-details[open] .review-summary::after {
		transform: rotate(180deg);
	}
	.review-summary:hover,
	.review-summary:focus-visible {
		color: var(--accent-hover);
	}
	.review-summary:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	.review-full {
		padding-bottom: var(--s-2);
		font-family: var(--font-read);
		font-size: var(--step--1);
		line-height: 1.68;
		color: var(--text-secondary);
	}
	.review-full p {
		margin: 0 0 var(--s-4);
	}
	.review-full-title {
		font-family: var(--font-mono);
		font-size: var(--t-xs);
		font-weight: 700;
		letter-spacing: 0.04em;
		color: var(--text-primary);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.review-full-text {
		font-family: var(--font-read);
	}
	.review-ref a,
	.review-author-note a {
		color: var(--accent);
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-underline-offset: 0.16em;
	}
	.review-ref a:hover,
	.review-ref a:focus-visible,
	.review-author-note a:hover,
	.review-author-note a:focus-visible {
		text-decoration-thickness: 2px;
	}
	.review-author-note {
		margin: var(--s-5) 0 0;
		padding-top: var(--s-4);
		border-top: 1px solid var(--border-subtle);
		font-size: var(--t-md);
		line-height: 1.6;
		color: var(--text-muted);
	}
	.review-author-note strong {
		color: var(--text-primary);
	}
	@media (max-width: 680px) {
		.reviews-dialog {
			width: calc(100vw - var(--s-5));
			max-width: calc(100vw - var(--s-5));
			max-height: 92dvh;
		}
		.reviews-head {
			padding: var(--s-4) var(--s-5);
		}
		.reviews-list {
			padding: var(--s-4) var(--s-5) var(--s-6);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.review-summary::after {
			transition: none;
		}
	}
</style>

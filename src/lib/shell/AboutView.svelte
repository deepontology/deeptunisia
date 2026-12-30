<script lang="ts">
	import { untrack } from 'svelte';
	import { page } from '$app/state';
	import { t } from '$lib/t.svelte';
	import { answerKeyFor } from '$lib/views';

	/**
	 * "About this view": the one place a view explains itself.
	 *
	 * Each view used to explain itself three times: a mono caption row above it
	 * (the sentence it answers, from the guide), an intro line in its toolbar, and
	 * paragraphs on the page. The caption row and the intro line are now one
	 * disclosure holding both texts, so a view gives up a row of chrome and loses
	 * no words. It is open on wide screens, where there is room to read it beside
	 * the controls, and closed on a phone, where the canvas needs the height.
	 *
	 * A button and a region rather than `<details>`, because it sits inline in a
	 * view's toolbar, beside the eyebrow and the controls, and has to lay out as
	 * one flex item there in every browser.
	 *
	 * Views with a toolbar place it there and pass their intro as `hint`. For
	 * routes without one, Viewport renders it as a standalone row instead of the
	 * old caption (see ABOUT_IN_TOOLBAR in views.ts).
	 */
	interface Props {
		/** The view's own intro line, already translated. */
		hint?: string;
		/** A row of its own above the view, for routes without a toolbar. */
		standalone?: boolean;
		/** Open on every screen size: for a menu the reader opened to read it. */
		expanded?: boolean;
	}

	let { hint, standalone = false, expanded = false }: Props = $props();

	/* The Chronicle is a view like any other now, with its own route. */
	const answerKey = $derived(answerKeyFor(page.url.pathname));
	const answer = $derived(answerKey ? t(answerKey) : '');

	/*
	 * Collapsed by default on every screen size so the instrument canvas gets the
	 * viewport immediately. Readers who want the view's explanation open it on
	 * demand; menus built specifically to be read pass `expanded`.
	 */
	let open = $state(untrack(() => expanded));
	let wrapEl = $state<HTMLDivElement | null>(null);

	// A toolbar button may sit anywhere along the row. Keep its note inside
	// the viewport even when the toolbar scrolls or the reading direction flips.
	let panel = $state<HTMLDivElement>();
	function fitPanel() {
		if (!open || standalone || expanded || !panel) return;
		panel.style.removeProperty('--shift');
		const box = panel.getBoundingClientRect();
		const gutter = parseFloat(getComputedStyle(panel).paddingInlineStart);
		const shift = Math.max(gutter - box.left, Math.min(0, innerWidth - gutter - box.right));
		panel.style.setProperty('--shift', shift + 'px');
	}

	function onDocDown(e: PointerEvent) {
		if (!open || expanded || standalone) return;
		if (wrapEl && !wrapEl.contains(e.target as Node)) open = false;
	}
	function onDocKey(e: KeyboardEvent) {
		if (open && !expanded && e.key === 'Escape') open = false;
	}

	$effect(() => {
		if (!open || standalone || expanded) return;
		fitPanel();
		window.addEventListener('scroll', fitPanel, true);
		return () => window.removeEventListener('scroll', fitPanel, true);
	});

	/* Stable across prerender and hydration. */
	const id = $props.id();
</script>

<svelte:window onresize={fitPanel} onpointerdown={onDocDown} onkeydown={onDocKey} />

{#if answer || hint}
	<div class="about" class:standalone class:open class:expanded bind:this={wrapEl}>
		<button type="button" class="about-toggle" aria-label={t('view.about')} aria-expanded={open} aria-controls={id} onclick={() => (open = !open)}>
			<svg viewBox="0 0 14 14" width="11" height="11" aria-hidden="true">
				<circle cx="7" cy="7" r="5.6" fill="none" stroke="currentColor" stroke-width="1.2" />
				<circle cx="7" cy="4.6" r="0.85" fill="currentColor" />
				<path d="M7 6.6 V10" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" />
			</svg>
			<span>{t('view.about')}</span>
		</button>
		<div bind:this={panel} class="about-panel" {id} hidden={!open}>
			<p class="about-text">
				{#if answer}<span class="answer">{answer}</span>{/if}
				{#if hint}<span class="hint">{hint}</span>{/if}
			</p>
		</div>
	</div>
{/if}

<style>
	.about {
		position: relative;
		display: inline-flex;
		align-items: center;
		flex: 0 0 auto;
		min-width: 0;
		font-size: var(--t-sm);
		line-height: var(--lh-snug);
	}
	.about.expanded {
		display: block;
		flex: 1 1 auto;
		max-width: 84ch;
	}
	.standalone {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		flex: 0 0 auto;
		padding: var(--s-2) calc(var(--s-5) + var(--safe-r)) var(--s-2) calc(var(--s-5) + var(--safe-l));
		border-bottom: 1px solid var(--border-subtle);
	}

	.about-toggle {
		display: inline-flex;
		align-items: center;
		gap: var(--s-2);
		height: 22px;
		padding: 0 var(--s-3);
		border: 1px solid var(--border-default);
		border-radius: var(--r-xs);
		background: transparent;
		font-family: var(--font-mono);
		font-size: var(--t-xs);
		letter-spacing: 0.06em;
		text-transform: uppercase;
		white-space: nowrap;
		color: var(--text-muted);
		transition:
			color var(--dur-fast) var(--ease-out),
			border-color var(--dur-fast) var(--ease-out),
			background var(--dur-fast) var(--ease-out);
	}
	.about-toggle:hover,
	.open .about-toggle {
		color: var(--text-primary);
		border-color: var(--border-strong);
		background: var(--surface-hover);
	}

	/* Floating editorial note card when opened from a toolbar, so opening it
	   never shoves the canvas below it down. */
	.about:not(.standalone):not(.expanded) .about-panel {
		position: absolute;
		inset-block-start: calc(100% + var(--s-3));
		translate: var(--shift, 0);
		inset-inline-start: 0;
		z-index: var(--z-chrome);
		width: min(56ch, calc(100vw - 2 * var(--s-6)));
		padding: var(--s-5) var(--s-6);
		background: var(--surface-overlay);
		border: 1px solid var(--border-strong);
		border-radius: var(--r-sm);
		box-shadow: var(--elev-3);
	}
	.about.standalone .about-panel,
	.about.expanded .about-panel {
		margin-top: var(--s-3);
		max-width: 78ch;
	}
	.about-panel[hidden] {
		display: none;
	}

	.about-text {
		margin: 0;
		color: var(--text-secondary);
		font-size: var(--t-base);
		line-height: var(--lh-normal);
	}
	.answer {
		color: var(--text-primary);
		font-weight: 500;
	}
	.answer + .hint::before {
		content: ' ';
	}

	@media (max-width: 680px), (pointer: coarse) {
		.about-toggle {
			height: auto;
			min-height: var(--touch, 44px);
			min-width: var(--touch, 44px);
			justify-content: center;
			padding-inline: var(--s-4);
			font-size: var(--t-xs);
		}
		.standalone {
			padding: var(--s-1) calc(var(--s-4) + var(--safe-r)) var(--s-1) calc(var(--s-4) + var(--safe-l));
		}
		.about:not(.standalone):not(.expanded) .about-toggle {
			padding-inline: var(--s-2);
		}
		.about:not(.standalone):not(.expanded) .about-toggle span {
			display: none;
		}
	}
</style>

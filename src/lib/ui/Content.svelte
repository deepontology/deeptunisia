<script lang="ts">
	/**
	 * The one renderer for long-form content files (i18n-spec §5).
	 *
	 * Renders the tree from src/lib/content.ts — never HTML, never a per-page
	 * renderer. Prose carries the document typography; a `compact` prop drops it
	 * into list views where a full document reading is not the point.
	 */
	import { app } from '$lib/state.svelte';
	import { content, type ContentBlock, type ContentInline } from '$lib/content';

	interface Props {
		view: string;
		/** Restrict to the section under this heading id (see content.ts). */
		section?: string;
		compact?: boolean;
		/**
		 * `{param}` interpolation for text nodes, same placeholder syntax the
		 * dictionary's format() uses. A missing param stays visible as `{key}` —
		 * a visible hole, not a silent one.
		 */
		params?: Record<string, string | number>;
		/**
		 * Drop the section's own heading, for a page that renders it elsewhere
		 * (a collapsible section's summary line).
		 */
		skipHeading?: boolean;
	}

	let { view, section, compact = false, params = {}, skipHeading = false }: Props = $props();

	const doc = $derived(content(view, app.locale));
	const sliced = $derived(section ? doc.section(section) : doc.blocks);
	const blocks = $derived(
		skipHeading && (sliced[0]?.t === 'h2' || sliced[0]?.t === 'h3') ? sliced.slice(1) : sliced
	);

	function text(v: string): string {
		return v.replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (m, k: string) => {
			const p = params[k];
			return p === undefined || p === null ? m : String(p);
		});
	}
</script>

{#snippet inline(nodes: ContentInline[])}
	{#each nodes as n, i (i)}
		{#if n.t === 'strong'}
			<strong>{@render inline(n.v)}</strong>
		{:else if n.t === 'em'}
			<em>{@render inline(n.v)}</em>
		{:else if n.t === 'code'}
			<code>{n.v}</code>
		{:else if n.t === 'link'}
			<a href={n.href}>{n.label}</a>
		{:else}
			{text(n.v)}
		{/if}
	{/each}
{/snippet}

<div class="content" class:compact>
	{#each blocks as b, i (i)}
		{#if b.t === 'h2' || b.t === 'h3'}
			{#if b.t === 'h2'}
				<h2>{@render inline(b.v)}</h2>
			{:else}
				<h3>{@render inline(b.v)}</h3>
			{/if}
		{:else if b.t === 'p'}
			{#if b.v.length}<p>{@render inline(b.v)}</p>{/if}
		{:else if b.t === 'ul'}
			<ul>
				{#each b.items as item, i (i)}
					<li>{@render inline(item)}</li>
				{/each}
			</ul>
		{:else if b.t === 'ol'}
			<ol>
				{#each b.items as item, i (i)}
					<li>{@render inline(item)}</li>
				{/each}
			</ol>
		{:else if b.t === 'quote'}
			<blockquote>{@render inline(b.v)}</blockquote>
		{:else if b.t === 'hr'}
			<hr />
		{/if}
	{/each}
</div>

<style>
	.content {
		font-family: var(--font-read);
		font-size: var(--step-0);
		line-height: var(--lh-relaxed);
		color: var(--text-secondary);
		max-width: var(--measure);
	}
	.content :global(h2) {
		font-family: var(--font-display);
		font-size: var(--step-2);
		font-weight: 700;
		line-height: 1.22;
		letter-spacing: -0.02em;
		color: var(--text-primary);
		margin: 2.1em 0 0.6em;
		font-feature-settings: 'calt' 1, 'cv01' 1;
		text-wrap: balance;
	}
	.content :global(h3) {
		font-family: var(--font-read);
		font-size: var(--step-1);
		font-weight: 700;
		line-height: 1.3;
		color: var(--text-primary);
		margin: 1.6em 0 0.4em;
	}
	:global([dir='rtl']) .content :global(h2) {
		font-family: 'IBM Plex Sans Arabic', var(--font-display);
		letter-spacing: 0;
	}
	.content :global(p) {
		margin: 0 0 12px;
	}
	.content :global(ul),
	.content :global(ol) {
		margin: 0 0 14px;
		padding-inline-start: 22px;
	}
	.content :global(li) {
		margin-bottom: 5px;
	}
	.content :global(blockquote) {
		margin: 0 0 14px;
		padding: 2px 14px;
		border-inline-start: 2px solid var(--border-default);
		color: var(--text-muted);
		font-style: italic;
	}
	.content :global(code) {
		font-family: var(--font-mono);
		font-size: 0.86em;
		background: var(--surface-sunken);
		border-radius: var(--r-xs);
		padding: 1px 5px;
	}
	.content :global(a) {
		/* --accent, not --accent-text: the latter is text ON an accent fill and
		   is near-black in dark mode — black links on a black page (smoke caught
		   it at 1.02:1 the day it shipped). */
		color: var(--accent);
	}
	.content :global(hr) {
		border: none;
		border-top: 1px solid var(--border-subtle);
		margin: 18px 0;
	}
	.content.compact {
		font-size: var(--t-sm);
		line-height: 1.6;
		max-width: 76ch;
	}
	.content.compact :global(h2),
	.content.compact :global(h3) {
		margin: 16px 0 6px;
	}
	.content.compact :global(h2) {
		font-size: var(--t-md);
	}
	.content.compact :global(h3) {
		font-size: var(--t-sm);
	}
</style>

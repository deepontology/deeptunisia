<script lang="ts">
	import { app } from '$lib/state.svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { LAYER_COLOR } from '$lib/vocab';
	import { formatDate, t, tf } from '$lib/t.svelte';
	import { loadSearch, search, searchError, searchStatus, type Hit } from '$lib/search.svelte';
	import { isReadingPath } from '$lib/shell/reading';

	let query = $state(app.searchQuery);
	let cursor = $state(0);
	let inputEl = $state<HTMLInputElement | null>(null);

	/*
	 * Two modes, one verdict per page.
	 *
	 * A reading page fetches the small index file: it holds the three kinds that
	 * page can open and costs no graph. An instrument page already holds the graph,
	 * so there the full index is loaded on demand and can also find connections,
	 * contracts, licences, declarations, education records, places and regions. The
	 * import is dynamic so a page of prose never follows this edge.
	 */
	const reading = isReadingPath(page.url.pathname);
	type RichSearch = typeof import('$lib/search-graph');
	let rich = $state<RichSearch | null>(null);
	let richError = $state('');

	const status = $derived(
		reading ? searchStatus() : rich ? 'ready' : richError ? 'error' : 'loading'
	);
	const results = $derived(
		reading
			? search(query, { limit: query.trim() ? 24 : 9 })
			: rich
				? rich.searchGraph(query, { limit: query.trim() ? 24 : 9 })
				: []
	);

	onMount(() => {
		if (app.searchQuery) {
			query = app.searchQuery;
			app.searchQuery = '';
		}
		if (reading) {
			void loadSearch();
			return;
		}
		void import('$lib/search-graph')
			.then(async (m) => {
				await m.buildGraphIndex();
				rich = m;
			})
			.catch((err) => (richError = err instanceof Error ? err.message : String(err)));
	});

	$effect(() => {
		inputEl?.focus();
	});

	$effect(() => {
		void query;
		cursor = 0;
	});

	function choose(r: Hit) {
		/* A reading page has no Inspector, so a hit opens the record's own page
		   there. An instrument page keeps the panel and the timeline. */
		if (isReadingPath(page.url.pathname)) {
			if (r.kind === 'relationship') {
				void goto(`/network?rel=${encodeURIComponent(r.id)}`);
			} else if (r.kind === 'place' || r.kind === 'region') {
				void goto(r.id.startsWith('gov-') ? `/world?region=${encodeURIComponent(r.id)}` : '/world?at=tunisia');
			} else {
				void goto(`/e/${encodeURIComponent(r.id)}`);
			}
			app.searchOpen = false;
			return;
		}
		if (r.kind === 'event') {
			// Jump the timeline to the event AND open its card. The date travels
			// with the hit, so this needs no graph lookup.
			if (r.date !== undefined) {
				app.playing = false;
				app.setDate(r.date);
			}
			app.selected = r.id;
		} else if (r.kind === 'relationship') {
			// A connection is not an entity, so there is nothing to select - it lives on
			// the map. Same route the entity panel's rows use.
			void goto(`/network?rel=${encodeURIComponent(r.id)}`);
		} else if (r.kind === 'place' || r.kind === 'region') {
			// Geographic records live on the map, not in the entity panel: a
			// governorate opens its card, anything else lands at country scale.
			void goto(r.id.startsWith('gov-') ? `/world?region=${encodeURIComponent(r.id)}` : '/world?at=tunisia');
		} else {
			// People, institutions, and the v0.0.2 records (contracts, licences,
			// declarations, education) all open their card in the Inspector.
			app.selected = r.id;
		}
		app.searchOpen = false;
	}

	function onKey(e: KeyboardEvent) {
		if (e.key === 'ArrowDown') {
			e.preventDefault();
			cursor = Math.min(results.length - 1, cursor + 1);
		} else if (e.key === 'ArrowUp') {
			e.preventDefault();
			cursor = Math.max(0, cursor - 1);
		} else if (e.key === 'Enter') {
			e.preventDefault();
			if (results[cursor]) choose(results[cursor]);
		}
	}
</script>

<div
	class="backdrop"
	onclick={() => (app.searchOpen = false)}
	onkeydown={(e) => e.key === 'Escape' && (app.searchOpen = false)}
	role="presentation"
></div>

<div class="palette" role="dialog" aria-modal="true" aria-label={t('ctl.search')}>
	<input
		bind:this={inputEl}
		bind:value={query}
		onkeydown={onKey}
		placeholder={t('search.placeholder')}
		aria-label={t('search.query')}
		autocomplete="off"
		spellcheck="false"
	/>
	<ul>
		{#each results as r, i (r.id)}
			<li>
				<button
					class:active={i === cursor}
					onclick={() => choose(r)}
					onmouseenter={() => (cursor = i)}
				>
					<i class="dot" style:background={LAYER_COLOR[r.layer]}></i>
					<span class="name">{r.name}</span>
					<!-- An event's date is re-formatted in the reader's language. The
					     file carries a timestamp, not a rendered date. -->
					<span class="detail">{r.date ? formatDate(r.date, 'month') : r.detail}</span>
					<span class="kind">{r.kind}</span>
				</button>
			</li>
		{/each}
		{#if results.length === 0}
			<li class="empty">
				{#if status === 'error'}
					{tf('search.unavailable', { error: (reading ? searchError() : richError) ?? '' })}
				{:else if status !== 'ready'}
					{t('search.loading')}
				{:else}
					{t('search.empty')}
				{/if}
			</li>
		{/if}
	</ul>
	<footer>
		<span><kbd>↑</kbd><kbd>↓</kbd> {t('search.navigate')}</span>
		<span><kbd>enter</kbd> {t('search.open')}</span>
		<span><kbd>esc</kbd> {t('search.dismiss')}</span>
	</footer>
</div>

<style>
	.backdrop {
		position: fixed;
		inset: 0;
		background: rgb(0 0 0 / 0.55);
		backdrop-filter: blur(2px);
		z-index: var(--z-search);
	}
	.palette {
		position: fixed;
		top: 12vh;
		left: 50%;
		transform: translateX(-50%);
		width: min(600px, calc(100vw - 32px));
		background: var(--surface-panel);
		border: 1px solid var(--border-strong);
		border-radius: var(--r-md);
		box-shadow: var(--elev-3);
		z-index: calc(var(--z-search) + 1);
		overflow: hidden;
	}
	input {
		width: 100%;
		border: none;
		background: transparent;
		color: var(--text-primary);
		font-family: var(--font-mono);
		font-size: 14px;
		padding: 15px 17px;
		border-bottom: 1px solid var(--border-default);
	}
	input:focus {
		outline: none;
	}
	input::placeholder {
		color: var(--text-faint);
	}
	ul {
		list-style: none;
		margin: 0;
		padding: 5px;
		max-height: 52vh;
		overflow-y: auto;
	}
	li button {
		display: flex;
		align-items: center;
		gap: 9px;
		width: 100%;
		text-align: left;
		padding: 6px 10px;
		border-radius: var(--r-md);
		font-size: 13px;
	}
	li button.active {
		background: var(--surface-raised);
	}
	.dot {
		width: 7px;
		height: 7px;
		border-radius: 2px;
		flex-shrink: 0;
	}
	.name {
		font-weight: 500;
		white-space: nowrap;
	}
	.detail {
		color: var(--text-faint);
		font-size: 11.5px;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		flex: 1;
		min-width: 0;
	}
	.kind {
		font-family: var(--font-mono);
		font-size: 9.5px;
		text-transform: uppercase;
		letter-spacing: 0.07em;
		color: var(--text-faint);
		flex-shrink: 0;
	}
	.empty {
		padding: 14px 12px;
		font-size: 12.5px;
		color: var(--text-faint);
	}
	footer {
		display: flex;
		gap: 14px;
		padding: 8px 14px;
		border-top: 1px solid var(--border-subtle);
		font-size: 10.5px;
		color: var(--text-faint);
	}
	kbd {
		font-family: var(--font-mono);
		font-size: 9.5px;
		border: 1px solid var(--border-default);
		border-radius: 3px;
		padding: 0 3px;
		margin-inline-end: 3px;
	}
</style>

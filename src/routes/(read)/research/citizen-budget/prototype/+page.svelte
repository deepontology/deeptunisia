<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { t } from '$lib/t.svelte';

	/**
	 * The old board address. Links already handed out still arrive here, so the
	 * page forwards to the clean participation route and carries the query with
	 * it: ?src= is the only attribution the study has, and dropping it here would
	 * store every social referral as direct. The static _redirects file answers
	 * the same path at the edge; this page is the answer when the site is served
	 * without that file, such as a local preview.
	 */
	const TARGET = '/research/citizen-budget/participate';
	let target = $state(TARGET);

	onMount(() => {
		const query = window.location.search;
		target = `${TARGET}${query}`;
		void goto(target, { replaceState: true });
	});
</script>

<svelte:head>
	<title>DeepTunisia</title>
	<meta name="robots" content="noindex" />
</svelte:head>

<p><a href={target}>{t('research.budget.continue')}</a></p>

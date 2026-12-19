<script lang="ts">
	import ArticleLayout from '$lib/components/media/ArticleLayout.svelte';
	import FiscalMachineExperience from '$lib/components/media/FiscalMachineExperience.svelte';
	import { localized } from '$lib/media/meta';
	import type { InvestigationBundle } from '$lib/media/types';

	/**
	 * The narrative article — the primary reading experience.
	 * Loads the investigation bundle and renders the article with evidence
	 * indicators, entity mentions, sidebar timeline, and entity card.
	 */

	let { data } = $props();
	const investigation = $derived(data.investigation as unknown as InvestigationBundle);

	/*
	 * The JSON-LD is pinned to the English fields, matching inLanguage below:
	 * rendered through localized() it differed between the server (default
	 * locale) and a locale-switched client, and a changed {@html} block is a
	 * hydration mismatch — the client value is discarded for the server's.
	 */
	const articleLd = $derived({
		'@context': 'https://schema.org',
		'@type': 'NewsArticle',
		headline: investigation.meta.title.en,
		description: investigation.meta.subtitle.en,
		datePublished: investigation.meta.published,
		inLanguage: 'en',
		author: { '@type': 'Organization', name: 'DeepTunisia' },
		publisher: { '@type': 'Organization', name: 'DeepTunisia' },
		mainEntityOfPage: `https://deeptunisia.org/media/${investigation.slug}/article`,
		image:
			investigation.slug === 'the-fiscal-machine'
				? 'https://deeptunisia.org/og/fiscal-machine-square.png'
				: 'https://deeptunisia.org/og/default.png',
		keywords: (investigation.meta.tags ?? []).join(', ')
	});
	const articleLdJson = $derived(JSON.stringify(articleLd).replace(/</g, '\\u003c'));
</script>

<svelte:head>
	<title>{localized(investigation.meta.title)} · DeepTunisia Media</title>
	<meta name="description" content={localized(investigation.meta.subtitle)} />
	{@html `<script type="application/ld+json">${articleLdJson}</script>`}
</svelte:head>

{#if investigation.slug === 'the-fiscal-machine'}
	<FiscalMachineExperience
		{investigation}
		pageUrl={`https://deeptunisia.org/media/${investigation.slug}/article`}
	/>
{:else}
	<ArticleLayout {investigation} />
{/if}

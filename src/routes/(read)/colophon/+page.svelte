<script lang="ts">
	import { t } from '$lib/t.svelte';
	import Content from '$lib/ui/Content.svelte';
</script>

<svelte:head>
	<title>{t('colophon.title')} · DeepTunisia</title>
	<meta
		name="description"
		content="How DeepTunisia was built: one maintainer directing parallel AI assistants, self-hosted OpenMono typography, zero cross-origin requests, and the compiler-enforced evidence gate."
	/>
</svelte:head>

<div class="page archive-page">
	<div class="archive-sheet">
		<header class="archive-head">
			<span class="archive-eyebrow">{t('colophon.eyebrow')}</span>
			<h1 class="archive-title">{t('colophon.title')}</h1>
			<div class="archive-lede"><Content view="colophon" section="intro" /></div>
		</header>

		<div class="prose">
			<Content view="colophon" section="what" />
			<Content view="colophon" section="type" />
			<Content view="colophon" section="paper" />
			<Content view="colophon" section="not" />
			<Content view="colophon" section="review" />
			<Content view="colophon" section="why" />
			<Content view="colophon" section="how" />
		</div>
	</div>
</div>

<style>
	.prose {
		max-width: none;
	}
</style>

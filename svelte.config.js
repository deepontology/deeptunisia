import adapter from '@sveltejs/adapter-static';

/** @type {import('@sveltejs/kit').Config} */
const config = {
	kit: {
		adapter: adapter({
			pages: 'build',
			assets: 'build',
			fallback: undefined,
			precompress: false,
			strict: true
		}),
		prerender: {
			/*
			 * Record pages are generated into build/e/ after vite has finished, so
			 * the prerender crawler cannot fetch them while it is following the new
			 * /e/<id> links from the index pages. Ignore that one 404 shape and let
			 * every other broken link fail the build.
			 */
			handleHttpError: ({ status, path }) => {
				if (status === 404 && /^\/e\/[^/]+$/.test(path)) return;
				/* The compact indexes are written after vite, like the records. */
				if (status === 404 && /^\/(events|institutions|records-index)\.json$/.test(path)) return;
				throw new Error(`prerender: ${status} ${path}`);
			}
		},
		alias: {
			$data: 'src/generated'
		}
	},
	compilerOptions: {
		runes: true
	}
};

export default config;

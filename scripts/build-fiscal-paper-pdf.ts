/**
 * Fiscal Machine working-paper PDFs (EN, FR, AR).
 *
 * Reproducible renderer for the three archival A4 editions served under
 * static/media/the-fiscal-machine/. Source narrative lives in
 * scripts/paper-sources/fiscal-machine/PAPER_<EDITION>.md; the flat
 * Appendix C source list is generated from the investigation's tracked
 * source registry in src/content/media/the-fiscal-machine/sources.yaml so
 * the PDF appendix can never drift from the web edition's 28 sources.
 *
 * Run:
 *   npx tsx scripts/build-fiscal-paper-pdf.ts
 * Optional output directory (for inspection):
 *   npx tsx scripts/build-fiscal-paper-pdf.ts --out-dir /tmp/fiscal-pdfs
 *
 * Requires Chromium (system /usr/bin/chromium or DT_CHROMIUM) and poppler is
 * only needed for the test assertions, not for rendering.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';
import { parse as parseYaml } from 'yaml';
import { chromium } from 'playwright';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const SOURCE_DIR = join(HERE, 'paper-sources', 'fiscal-machine');
const SOURCES_YAML = join(ROOT, 'src', 'content', 'media', 'the-fiscal-machine', 'sources.yaml');
const EVIDENCE_YAML = join(ROOT, 'src', 'content', 'media', 'the-fiscal-machine', 'evidence.yaml');
const OUT_DEFAULT = join(ROOT, 'static', 'media', 'the-fiscal-machine');

type EditionId = 'EN' | 'FR' | 'AR';
type Locale = 'en' | 'fr' | 'ar';

interface Edition {
	id: EditionId;
	locale: Locale;
	dir: 'ltr' | 'rtl';
	out: string;
	headerLeft: string;
	headerRight: string;
	footerLeft: string;
	title: string;
}

const EDITIONS: Edition[] = [
	{
		id: 'EN',
		locale: 'en',
		dir: 'ltr',
		out: 'PAPER_EN.pdf',
		headerLeft: 'DeepTunisia Empirical Policy Working Paper',
		headerRight: 'The Fiscal Machine · v1.2 · 16 December 2026',
		footerLeft: 'The Fiscal Machine · DeepTunisia',
		title: 'The Fiscal Machine: Empirical Policy Working Paper (English)'
	},
	{
		id: 'FR',
		locale: 'fr',
		dir: 'ltr',
		out: 'PAPER_FR.pdf',
		headerLeft: 'Document de travail empirique DeepTunisia',
		headerRight: 'La Machine budgétaire · v1.2 · 16 décembre 2026',
		footerLeft: 'La Machine budgétaire · DeepTunisia',
		title: 'La Machine budgétaire : document de travail empirique (français)'
	},
	{
		id: 'AR',
		locale: 'ar',
		dir: 'rtl',
		out: 'PAPER_AR.pdf',
		headerLeft: 'ورقة عمل تجريبية في السياسات من DeepTunisia',
		headerRight: 'الآلة المالية · النسخة 1.2 · 16 ديسمبر 2026',
		footerLeft: 'الآلة المالية · DeepTunisia',
		title: 'الآلة المالية: ورقة عمل تجريبية في السياسات (العربية)'
	}
];

interface SourceRecord {
	id: string;
	citation: { en?: string; ar?: string };
	url?: string | null;
	tier?: number | null;
	date_consulted?: string | null;
	archive_url?: string | null;
}

function appendixCHeading(locale: Locale, lastId: string): string {
	switch (locale) {
		case 'en':
			return `Appendix C: Primary Sources (S01-${lastId})`;
		case 'fr':
			return `Annexe C : Sources primaires (S01-${lastId})`;
		case 'ar':
			return `الملحق ج: المصادر الأولية (S01-${lastId})`;
	}
}

function appendixCIntro(locale: Locale, sourceCount: number, claimCount: number): string {
	switch (locale) {
		case 'en':
			return `Flat list of all ${sourceCount} primary sources cited by the ${claimCount} graded claims, with tier, date consulted, citation and a direct link.`;
		case 'fr':
			return `Liste complète des ${sourceCount} sources primaires citées par les ${claimCount} affirmations graduées, avec niveau, date de consultation, citation et lien direct.`;
		case 'ar':
			return `قائمة موحدة بجميع المصادر الأولية الـ ${sourceCount} المستشهد بها في الادعاءات المصنفة الـ ${claimCount}، مع المستوى وتاريخ الاطلاع والاقتباس والرابط المباشر.`;
	}
}

const LABEL_TIER: Record<Locale, string> = { en: 'tier', fr: 'niveau', ar: 'المستوى' };
const LABEL_CONSULTED: Record<Locale, string> = { en: 'Consulted', fr: 'Consulté le', ar: 'تاريخ الاطلاع' };

function escapeHtml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

function citationFor(source: SourceRecord, locale: Locale): string {
	if (locale === 'ar' && source.citation?.ar) return source.citation.ar;
	// The registry carries EN and AR citations only. French uses the registry's
	// English citation prose rather than inventing a translation.
	return source.citation?.en ?? source.citation?.ar ?? '';
}

function loadSources(): SourceRecord[] {
	const parsed = parseYaml(readFileSync(SOURCES_YAML, 'utf8')) as { sources?: SourceRecord[] };
	const list = parsed.sources ?? [];
	if (list.length < 28) throw new Error(`expected at least 28 Fiscal Machine sources, got ${list.length}`);
	for (let i = 0; i < list.length; i++) {
		const expected = `S${String(i + 1).padStart(2, '0')}`;
		if (list[i].id !== expected) throw new Error(`source #${i + 1} is ${list[i].id}, expected ${expected}`);
		if (!list[i].url) throw new Error(`${list[i].id} has no URL`);
		if (!list[i].date_consulted) throw new Error(`${list[i].id} has no date_consulted`);
		if (list[i].tier == null) throw new Error(`${list[i].id} has no tier`);
		if (!String(list[i].citation?.en ?? '').trim() || !String(list[i].citation?.ar ?? '').trim()) {
			throw new Error(`${list[i].id} is missing an English or Arabic citation`);
		}
	}
	return list;
}

function loadClaimCount(): number {
	const parsed = parseYaml(readFileSync(EVIDENCE_YAML, 'utf8')) as { claims?: unknown[] };
	const count = parsed.claims?.length ?? 0;
	if (count < 71) throw new Error(`expected at least 71 Fiscal Machine claims, got ${count}`);
	return count;
}

function appendixCHtml(locale: Locale, sources: SourceRecord[], claimCount: number): string {
	const lastId = `S${String(sources.length).padStart(2, '0')}`;
	const heading = escapeHtml(appendixCHeading(locale, lastId));
	const intro = escapeHtml(appendixCIntro(locale, sources.length, claimCount));
	const items = sources
		.map((source) => {
			const citation = escapeHtml(citationFor(source, locale));
			const urlRaw = String(source.url);
			const url = escapeHtml(urlRaw);
			const tier = `${LABEL_TIER[locale]} ${source.tier}`;
			const citationDir = locale === 'ar' ? ' dir="rtl"' : '';
			return `<div class="source-entry" id="source-${source.id}">
<div class="source-head"><span class="source-id" dir="ltr">${source.id}</span><span class="source-meta">${escapeHtml(tier)} · ${escapeHtml(String(LABEL_CONSULTED[locale]))} <span dir="ltr">${escapeHtml(String(source.date_consulted))}</span></span></div>
<div class="source-citation"${citationDir}>${citation}</div>
<div class="source-url" dir="ltr"><a href="${escapeHtml(urlRaw)}">${url}</a></div>
</div>`;
		})
		.join('\n');
	return `<section class="appendix-c" id="appendix-c">
<h2>${heading}</h2>
<p class="appendix-c-intro">${intro}</p>
<div class="appendix-c-list">
${items}
</div>
</section>`;
}

const PRINT_CSS = `
@page { size: A4; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #fff; color: #111; }
body {
  font-family: 'Liberation Serif', Georgia, 'Times New Roman', serif;
  font-size: 9.9pt;
  line-height: 1.46;
  -webkit-print-color-adjust: exact;
  print-color-adjust: exact;
}
h1, h2 {
  font-family: 'Liberation Serif', Georgia, 'Times New Roman', serif;
  font-weight: 700;
  color: #111;
  break-after: avoid;
}
h1 {
  font-size: 20pt;
  line-height: 1.18;
  margin: 0 0 11pt;
  padding-bottom: 7pt;
  border-bottom: 1.2pt solid #a5813f;
}
h2 {
  font-size: 13.8pt;
  line-height: 1.25;
  margin: 18pt 0 7pt;
  padding-bottom: 3pt;
  border-bottom: 0.6pt solid #bba878;
}
h3 {
  font-family: 'Liberation Serif', Georgia, 'Times New Roman', serif;
  font-size: 11pt;
  font-weight: 700;
  margin: 13pt 0 4pt;
  break-after: avoid;
}
p { margin: 0 0 6pt; text-align: justify; }
ul, ol { margin: 0 0 7pt; padding-inline-start: 17pt; }
li { margin-bottom: 2.5pt; text-align: justify; }
strong { font-weight: 700; }
code {
  font-family: 'JetBrains Mono', 'Liberation Mono', monospace;
  font-size: 0.84em;
  background: #f4f1ea;
  padding: 0 1.2pt;
  border-radius: 1.5pt;
  direction: ltr;
  unicode-bidi: embed;
}
pre {
  font-family: 'JetBrains Mono', 'Liberation Mono', monospace;
  font-size: 7.8pt;
  background: #f6f4ee;
  border: 0.5pt solid #d9d1c1;
  padding: 6pt;
  white-space: pre-wrap;
  word-break: break-word;
  margin: 7pt 0 11pt;
}
table {
  width: 100%;
  border-collapse: collapse;
  margin: 7pt 0 11pt;
  font-family: 'Liberation Sans', Arial, Helvetica, sans-serif;
  font-size: 7.8pt;
  line-height: 1.34;
}
thead { display: table-header-group; }
th, td {
  border: 0.5pt solid #c9c1b0;
  padding: 2.6pt 3.4pt;
  vertical-align: top;
  text-align: start;
}
th { background: #f1ece1; font-weight: 700; }
tr { break-inside: avoid; }
hr { border: 0; border-top: 0.6pt solid #d4cbb9; margin: 13pt 0; }
a { color: #1c4f82; text-decoration: underline; overflow-wrap: anywhere; }
blockquote {
  margin: 8pt 0;
  padding: 3pt 0 3pt 9pt;
  border-inline-start: 2pt solid #b79b63;
  color: #222;
  font-style: italic;
}
.appendix-c { break-before: page; }
.appendix-c h2 { margin-top: 0; }
.appendix-c-intro {
  font-size: 9.2pt;
  color: #333;
  margin-bottom: 7pt;
  text-align: start;
}
.appendix-c-list { border-top: 1pt solid #a5813f; }
.source-entry {
  break-inside: avoid;
  padding: 5pt 0 5.5pt;
  border-bottom: 0.5pt solid #ddd5c5;
}
.source-head {
  display: flex;
  flex-wrap: wrap;
  gap: 5pt 8pt;
  align-items: baseline;
  font-family: 'JetBrains Mono', 'Liberation Mono', monospace;
  font-size: 7.4pt;
  color: #555;
}
.source-id { font-weight: 700; color: #7a5a1e; }
.source-citation {
  margin: 2.5pt 0 2pt;
  text-align: start;
  font-size: 9.2pt;
  line-height: 1.42;
  overflow-wrap: anywhere;
}
.source-url {
  margin: 0;
  text-align: left;
  font-size: 7.5pt;
  line-height: 1.35;
}
.source-url a {
  font-family: 'JetBrains Mono', 'Liberation Mono', monospace;
  color: #1c4f82;
  text-decoration: underline;
  word-break: break-all;
  overflow-wrap: anywhere;
}
html[dir='rtl'] body {
  font-family: 'Noto Naskh Arabic', serif;
  font-size: 10.2pt;
  line-height: 1.62;
}
html[dir='rtl'] h1,
html[dir='rtl'] h2,
html[dir='rtl'] h3 { font-family: 'Noto Naskh Arabic', serif; }
html[dir='rtl'] h1 { font-size: 18.5pt; line-height: 1.35; }
html[dir='rtl'] h2 { font-size: 13.5pt; line-height: 1.4; }
html[dir='rtl'] table { font-family: 'Noto Naskh Arabic', serif; font-size: 8pt; }
html[dir='rtl'] .source-citation { font-size: 9.4pt; }
`;

function buildHtml(edition: Edition, markdownBody: string, appendix: string): string {
	return `<!doctype html>
<html lang="${edition.locale}" dir="${edition.dir}">
<head>
<meta charset="utf-8">
<title>${escapeHtml(edition.title)}</title>
<style>${PRINT_CSS}</style>
</head>
<body>
${markdownBody}
${appendix}
</body>
</html>`;
}

function headerTemplate(edition: Edition): string {
	const direction = edition.dir === 'rtl' ? 'direction:rtl;' : '';
	return `<div style="width:100%;font-family:'Liberation Sans',Arial,sans-serif;font-size:7.4pt;color:#666;padding:0 16mm;display:flex;justify-content:space-between;${direction}"><span>${escapeHtml(edition.headerLeft)}</span><span>${escapeHtml(edition.headerRight)}</span></div>`;
}

function footerTemplate(edition: Edition): string {
	const direction = edition.dir === 'rtl' ? 'direction:rtl;' : '';
	return `<div style="width:100%;font-family:'Liberation Sans',Arial,sans-serif;font-size:7.4pt;color:#666;padding:0 16mm;display:flex;justify-content:space-between;${direction}"><span>${escapeHtml(edition.footerLeft)}</span><span dir="ltr"><span class="pageNumber"></span> / <span class="totalPages"></span></span></div>`;
}

function pdfLiteral(value: string): string {
	return value.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

function pdfTextString(value: string): string {
	// ASCII titles stay literal strings; non-ASCII titles use UTF-16BE with BOM,
	// matching the PDF string encoding Chromium emits for localized metadata.
	if (/^[\x20-\x7e]*$/.test(value)) return `(${pdfLiteral(value)})`;
	const le = Buffer.from(value, 'utf16le');
	const be = Buffer.alloc(le.length);
	for (let i = 0; i < le.length; i += 2) {
		be[i] = le[i + 1];
		be[i + 1] = le[i];
	}
	return `<FEFF${be.toString('hex').toUpperCase()}>`;
}

/**
 * Replace Chromium's browser/timestamp Info dictionary with clean localized
 * metadata, preserving every other PDF object byte-for-byte and repairing the
 * classic xref offsets after the object 1 length change. Keeps the original
 * absence of XMP/ID and leaves text, links and annotations untouched.
 */
function sanitizePdfMetadata(pdfPath: string, title: string): void {
	const raw = readFileSync(pdfPath, 'latin1');
	const objStart = raw.indexOf('1 0 obj');
	if (objStart < 0) throw new Error(`${pdfPath}: Info object 1 0 obj not found`);
	const objEnd = raw.indexOf('endobj', objStart);
	if (objEnd < 0) throw new Error(`${pdfPath}: Info object endobj not found`);
	const oldObj = raw.slice(objStart, objEnd + 'endobj'.length);
	if (!oldObj.includes('/Title') || !oldObj.includes('/Creator') || !oldObj.includes('/Producer')) {
		throw new Error(`${pdfPath}: object 1 is not the expected Chromium Info dictionary`);
	}
	const newObj = `1 0 obj\n<</Title ${pdfTextString(title)}\n/Creator (DeepTunisia)\n/Producer (DeepTunisia)>>\nendobj`;
	const delta = newObj.length - oldObj.length;
	let out = raw.slice(0, objStart) + newObj + raw.slice(objStart + oldObj.length);

	const xrefMarker = '\nxref\n';
	const xrefIdx = out.lastIndexOf(xrefMarker);
	if (xrefIdx < 0) throw new Error(`${pdfPath}: classic xref table not found`);
	const xrefStart = xrefIdx + 1;
	const trailerIdx = out.indexOf('trailer', xrefStart);
	if (trailerIdx < 0) throw new Error(`${pdfPath}: trailer not found`);
	if (!out.slice(trailerIdx, trailerIdx + 120).includes('/Info 1 0 R')) {
		throw new Error(`${pdfPath}: trailer does not point Info at object 1`);
	}
	const xrefBody = out.slice(xrefStart + 'xref\n'.length, trailerIdx);
	const lines = xrefBody.split('\n');
	const updated = [lines[0]];
	for (let i = 1; i < lines.length; i++) {
		const line = lines[i];
		if (line === '') {
			updated.push(line);
			continue;
		}
		const match = line.match(/^(\d{10}) (\d{5}) ([nf]) $/);
		if (!match) throw new Error(`${pdfPath}: unexpected xref line: ${JSON.stringify(line)}`);
		let offset = Number(match[1]);
		if (match[3] === 'n' && offset > objStart) offset += delta;
		updated.push(`${String(offset).padStart(10, '0')} ${match[2]} ${match[3]} `);
	}
	out = out.slice(0, xrefStart + 'xref\n'.length) + updated.join('\n') + out.slice(trailerIdx);
	const startxrefRe = /startxref\n(\d+)\n%%EOF\s*$/;
	const tail = out.match(startxrefRe);
	if (!tail) throw new Error(`${pdfPath}: startxref/%%EOF tail not found`);
	const newStartxref = Number(tail[1]) + delta;
	out = out.replace(startxrefRe, `startxref\n${newStartxref}\n%%EOF\n`);
	writeFileSync(pdfPath, Buffer.from(out, 'latin1'));
}

function parseArgs(): { outDir: string; only?: EditionId } {
	let outDir = OUT_DEFAULT;
	let only: EditionId | undefined;
	const args = process.argv.slice(2);
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--out-dir' && args[i + 1]) outDir = resolve(args[++i]);
		else if (args[i].startsWith('--out-dir=')) outDir = resolve(args[i].slice('--out-dir='.length));
		else if (args[i] === '--only' && args[i + 1]) only = args[++i].toUpperCase() as EditionId;
		else if (args[i].startsWith('--only=')) only = args[i].slice('--only='.length).toUpperCase() as EditionId;
		else throw new Error(`unknown argument: ${args[i]}`);
	}
	return { outDir, only };
}

async function main() {
	const { outDir, only } = parseArgs();
	const sources = loadSources();
	const claimCount = loadClaimCount();
	const selected = EDITIONS.filter((e) => !only || e.id === only);
	if (!selected.length) throw new Error(`no edition matches ${only}`);
	mkdirSync(outDir, { recursive: true });
	const chromiumPath = process.env.DT_CHROMIUM ?? (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
	const browser = await chromium.launch(chromiumPath ? { executablePath: chromiumPath, args: ['--no-sandbox'] } : {});
	try {
		const page = await browser.newPage();
		for (const edition of selected) {
			const mdPath = join(SOURCE_DIR, `PAPER_${edition.id}.md`);
			const raw = readFileSync(mdPath, 'utf8');
			const body = await marked.parse(raw, { gfm: true, breaks: false });
			const appendix = appendixCHtml(edition.locale, sources, claimCount);
			const html = buildHtml(edition, body, appendix);
			await page.setContent(html, { waitUntil: 'load' });
			await page.evaluate(() => document.fonts.ready);
			const outPath = join(outDir, edition.out);
			await page.pdf({
				path: outPath,
				format: 'A4',
				printBackground: true,
				displayHeaderFooter: true,
				headerTemplate: headerTemplate(edition),
				footerTemplate: footerTemplate(edition),
				margin: { top: '18mm', bottom: '18mm', left: '16mm', right: '16mm' },
				preferCSSPageSize: false
			});
			sanitizePdfMetadata(outPath, edition.title);
			console.log(`fiscal paper pdf: ${outPath} (${edition.id}, ${sources.length} sources in Appendix C, metadata sanitized)`);
		}
	} finally {
		await browser.close();
	}
}

await main();

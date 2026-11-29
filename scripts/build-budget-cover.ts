/**
 * Generate the Citizen Budget 2027 landing cover plate (1280x720 WebP).
 *
 * Visual language: the study's own ink plate (EnvelopeField.svelte and
 * scripts/build-og-images.ts). Every square in the right-hand matrix represents
 * 100 MD of Tunisia's 2027 draft state budget from
 * data/studies/dt-research-003/figures-2027.yaml, computed via linesFrom():
 * locked obligations (debt interest and reserve) are drawn hollow; the 30
 * movable lines follow largest-first in alternating tonal bands. The left-hand
 * bars mirror the top lines to the same scale. No prose is baked into the image
 * so the plate works identically in English, French and Arabic.
 *
 * Run manually when the figures file changes:
 *   npx tsx scripts/build-budget-cover.ts
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { parse } from 'yaml';
import { linesFrom } from '../src/lib/budget-game/lines.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
const OUT_PATH = join(ROOT, 'static', 'research', 'media', 'citizen-budget-still.webp');

const COIN_MD = 100;

function buildBudgetCoverSvg(): string {
	const figures = parse(
		readFileSync(join(ROOT, 'data', 'studies', 'dt-research-003', 'figures-2027.yaml'), 'utf8')
	) as {
		rows: { id: string; amount_md: number; memo?: boolean }[];
	};
	const lines = linesFrom(figures.rows);
	const ordered = [
		...lines.locked,
		...[...lines.movable].sort((a, b) => b.draft - a.draft)
	];

	// Right-hand matrix: 1 square = 100 MD (the game's coin unit).
	// Total 68,895 MD -> ~689 coins across 29 columns x 24 rows (696 slots).
	const cols = 29;
	const cell = 24;
	const sq = 16;
	const mx0 = 528;
	const my0 = 76;

	// Build flat coin list preserving each line's band index and locked flag.
	const coins: { locked: boolean; band: number; id: string }[] = [];
	ordered.forEach((line, band) => {
		const count = Math.max(1, Math.round(line.draft / COIN_MD));
		for (let j = 0; j < count; j++) {
			coins.push({ locked: line.locked, band, id: line.id });
		}
	});

	// Accent cluster: 5 coins in the top movable band to echo moving 100 MD coins.
	const firstMovableIdx = coins.findIndex((c) => !c.locked);
	const accentStart = firstMovableIdx >= 0 ? firstMovableIdx + 4 : -1;
	const accentEnd = accentStart >= 0 ? accentStart + 5 : -1;

	let matrixSvg = '';
	const maxCells = cols * 24;
	const limit = Math.min(coins.length, maxCells);
	for (let i = 0; i < limit; i++) {
		const c = coins[i];
		const row = Math.floor(i / cols);
		const col = i % cols;
		const x = mx0 + col * cell;
		const y = my0 + row * cell;
		if (c.locked) {
			matrixSvg += `<rect x="${x + 1}" y="${y + 1}" width="${sq - 2}" height="${sq - 2}" fill="none" stroke="#f4f2ec" stroke-opacity="0.45" stroke-width="1.5"/>`;
		} else if (i >= accentStart && i < accentEnd) {
			matrixSvg += `<rect x="${x}" y="${y}" width="${sq}" height="${sq}" fill="#ddb049" fill-opacity="0.95"/>`;
		} else {
			const op = c.band % 2 === 0 ? '0.92' : '0.42';
			matrixSvg += `<rect x="${x}" y="${y}" width="${sq}" height="${sq}" fill="#f4f2ec" fill-opacity="${op}"/>`;
		}
	}

	// Left-hand proportional ledger bars: top 9 lines by draft size (including debt).
	const topLines = [...ordered].sort((a, b) => b.draft - a.draft).slice(0, 9);
	const maxDraft = topLines[0]?.draft || 1;
	const bx0 = 64;
	const by0 = 392;
	const maxBarW = 388;
	const barStep = 29;
	const barH = 12;

	let barsSvg = '';
	topLines.forEach((line, idx) => {
		const y = by0 + idx * barStep;
		const w = Math.max(12, Math.round((line.draft / maxDraft) * maxBarW));
		// Faint ledger baseline rule
		barsSvg += `<line x1="${bx0}" y1="${y + barH + 8}" x2="${bx0 + maxBarW}" y2="${y + barH + 8}" stroke="#f4f2ec" stroke-opacity="0.09" stroke-width="1"/>`;
		if (line.locked) {
			barsSvg += `<rect x="${bx0 + 0.75}" y="${y + 0.75}" width="${w - 1.5}" height="${barH - 1.5}" fill="none" stroke="#f4f2ec" stroke-opacity="0.55" stroke-width="1.5"/>`;
		} else if (idx === 0) {
			barsSvg += `<rect x="${bx0}" y="${y}" width="${w}" height="${barH}" fill="#ddb049" fill-opacity="0.9"/>`;
		} else {
			const op = idx % 2 === 0 ? '0.84' : '0.46';
			barsSvg += `<rect x="${bx0}" y="${y}" width="${w}" height="${barH}" fill="#f4f2ec" fill-opacity="${op}"/>`;
		}
	});

	return `<?xml version="1.0" encoding="UTF-8"?>
<svg width="1280" height="720" viewBox="0 0 1280 720" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Citizen Budget 2027">
  <rect width="1280" height="720" fill="#060605"/>
  <!-- Subtle vertical divider -->
  <line x1="490" y1="76" x2="490" y2="644" stroke="#f4f2ec" stroke-opacity="0.11" stroke-width="1"/>
  <!-- Left typographic and proportional ledger column -->
  <text x="64" y="108" font-family="'JetBrains Mono', 'JetBrainsMono NF', 'Liberation Mono', monospace" font-weight="600" font-size="24" letter-spacing="4.5" fill="#ddb049">DT · 003</text>
  <text x="58" y="294" font-family="'Liberation Serif', 'Noto Serif', Georgia, serif" font-weight="700" font-size="164" letter-spacing="-3" fill="#f4f2ec">2027</text>
  <rect x="64" y="340" width="76" height="3" fill="#ddb049"/>
  ${barsSvg}
  <!-- Right 100 MD Treasury coin field -->
  ${matrixSvg}
</svg>`;
}

async function main() {
	const svg = buildBudgetCoverSvg();
	const webp = await sharp(Buffer.from(svg))
		.webp({ lossless: true, effort: 6 })
		.toBuffer();
	mkdirSync(dirname(OUT_PATH), { recursive: true });
	writeFileSync(OUT_PATH, webp);
	const kb = (webp.length / 1024).toFixed(1);
	console.log(`  budget-cover  ${OUT_PATH.replace(ROOT + '/', '')}  1280x720  ${kb} KB`);
}

main().catch((err) => {
	console.error(err);
	process.exit(1);
});

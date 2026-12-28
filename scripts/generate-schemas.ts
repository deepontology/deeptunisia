/**
 * Generate Draft 2020-12 JSON Schemas for all 22 DeepTunisia record kinds
 * using `deepepisteme/ops` (`writeDeploymentSchemas`), plus `index.json` with
 * a ready-to-paste VS Code `yaml.schemas` map.
 */
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeDeploymentSchemas } from 'deepepisteme/ops';
import { engine } from './engine.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');

export function generateDeepTunisiaSchemas(outDir = join(ROOT, 'output', 'schemas')) {
	return writeDeploymentSchemas(engine, resolve(outDir), { deploymentName: 'DeepTunisia' });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	const outIdx = process.argv.indexOf('--out');
	const outDir = outIdx !== -1 && process.argv[outIdx + 1] ? process.argv[outIdx + 1] : undefined;
	const result = generateDeepTunisiaSchemas(outDir);
	console.log(`  wrote ${result.kindCount} DeepTunisia JSON Schemas (+ index.json) to ${result.outDir}`);
}

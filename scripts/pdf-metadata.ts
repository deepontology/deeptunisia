/**
 * Minimal PDF document-info sanitizer for Chromium-rendered PDFs.
 *
 * Chromium writes an Info dictionary with its browser user agent, a Skia
 * producer string and exact creation/modification timestamps. This helper
 * replaces only object referenced by the trailer's /Info entry with clean
 * metadata (Title, Creator/Producer DeepTunisia, no dates), repairs the classic
 * xref offsets for the changed object length, updates startxref, and strips a
 * trailer /ID if one is present. Every content stream, page object, link
 * annotation and font stays byte-for-byte untouched.
 */
import { readFileSync, writeFileSync } from 'node:fs';

export function pdfLiteral(value: string): string {
	return value.replaceAll('\\', '\\\\').replaceAll('(', '\\(').replaceAll(')', '\\)');
}

export function pdfTextString(value: string): string {
	// ASCII title stays a literal PDF string; non-ASCII uses UTF-16BE with BOM,
	// matching the encoding Chromium emits for localized metadata.
	if (/^[\x20-\x7e]*$/.test(value)) return `(${pdfLiteral(value)})`;
	const le = Buffer.from(value, 'utf16le');
	const be = Buffer.alloc(le.length);
	for (let i = 0; i < le.length; i += 2) {
		be[i] = le[i + 1];
		be[i + 1] = le[i];
	}
	return `<FEFF${be.toString('hex').toUpperCase()}>`;
}

/** The real human paper title comes from the first markdown H1, never the filename. */
export function paperTitleFromMarkdown(source: string, sourcePath: string): string {
	const heading = source.match(/^\s*#\s+(.+?)\s*#*\s*$/m)?.[1] ?? '';
	const title = heading.replace(/[*_`[\]]/g, '').trim();
	if (!title) throw new Error(`paper source ${sourcePath} has no H1 title`);
	return title;
}

export function sanitizePdfMetadata(pdfPath: string, title: string): void {
	const raw = readFileSync(pdfPath, 'latin1');
	const trailerIdx = raw.lastIndexOf('\ntrailer\n');
	if (trailerIdx < 0) throw new Error(`${pdfPath}: classic trailer not found`);
	const infoMatch = raw.slice(trailerIdx).match(/\/Info\s+(\d+)\s+0\s+R/);
	if (!infoMatch) throw new Error(`${pdfPath}: trailer has no /Info reference`);
	const infoId = infoMatch[1];
	const objToken = `${infoId} 0 obj`;
	const objMatch = raw.match(new RegExp(`(?:^|[\\r\\n])(${objToken})(?=[\\r\\n])`));
	if (!objMatch || objMatch.index === undefined) {
		throw new Error(`${pdfPath}: Info object ${infoId} 0 obj not found at an object boundary`);
	}
	// The match may include the preceding newline; objStart must stay on the first
	// byte of the object header so xref offsets compare correctly.
	const objStart = objMatch.index + objMatch[0].length - objMatch[1].length;
	const objEnd = raw.indexOf('endobj', objStart);
	if (objEnd < 0) throw new Error(`${pdfPath}: Info object endobj not found`);
	const oldObj = raw.slice(objStart, objEnd + 'endobj'.length);
	if (!oldObj.includes('/Producer') && !oldObj.includes('/Creator') && !oldObj.includes('/Title')) {
		throw new Error(`${pdfPath}: object ${infoId} is not the expected Chromium Info dictionary`);
	}
	const newObj = `${infoId} 0 obj\n<</Title ${pdfTextString(title)}\n/Creator (DeepTunisia)\n/Producer (DeepTunisia)>>\nendobj`;
	const delta = newObj.length - oldObj.length;
	let out = raw.slice(0, objStart) + newObj + raw.slice(objStart + oldObj.length);

	const xrefMarker = '\nxref\n';
	const xrefIdx = out.lastIndexOf(xrefMarker);
	if (xrefIdx < 0) throw new Error(`${pdfPath}: classic xref table not found`);
	const xrefStart = xrefIdx + 1;
	const trailerAfter = out.indexOf('trailer', xrefStart);
	if (trailerAfter < 0) throw new Error(`${pdfPath}: trailer after xref not found`);
	const xrefBody = out.slice(xrefStart + 'xref\n'.length, trailerAfter);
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
	out = out.slice(0, xrefStart + 'xref\n'.length) + updated.join('\n') + out.slice(trailerAfter);

	const startxrefRe = /startxref\n(\d+)\n%%EOF\s*$/;
	const tail = out.match(startxrefRe);
	if (!tail) throw new Error(`${pdfPath}: startxref/%%EOF tail not found`);
	const newStartxref = Number(tail[1]) + delta;
	out = out.replace(startxrefRe, `startxref\n${newStartxref}\n%%EOF\n`);

	// Strip a trailer /ID if a future renderer adds one. Removing trailer bytes
	// after xref does not move xref or the startxref byte offset.
	const tr = out.lastIndexOf('\ntrailer\n');
	const sx = out.lastIndexOf('\nstartxref');
	if (tr >= 0 && sx > tr) {
		const trailer = out.slice(tr, sx);
		const withoutId = trailer.replace(/\s*\/ID\s*\[\s*<[^>]*>\s*<[^>]*>\s*\]/, '');
		out = out.slice(0, tr) + withoutId + out.slice(sx);
	}
	writeFileSync(pdfPath, Buffer.from(out, 'latin1'));
}

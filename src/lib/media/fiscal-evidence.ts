/**
 * Fiscal Machine evidence mapping and ledger search.
 *
 * The page keeps inline evidence chips as highlights on selected paragraphs,
 * never as a complete claim-to-table mapping. This module owns the mapping so
 * the selection can be tested directly instead of only through the DOM, and
 * owns the ledger's filter and source-aware search so the sources appendix
 * and the graded claims ledger stay queryable by the same rule in every locale.
 */
import { translate, type Locale } from '../i18n';
import type { Claim, Source } from './types';

export type LedgerFilter = 'all' | 'documented' | 'reported' | 'unsubstantiated' | 'disputed';

/**
 * Paragraph anchors: each claim attaches to a paragraph only when its own
 * defining phrase or figure appears in that paragraph. The A26, D02, D15, D16
 * and B06 anchors are deliberately narrow: A26 is the enacted-law identity
 * paragraph, D02/D15/D16 anchor to the Afreximbank Section 4.1 paragraph, and
 * B06 only matches a standalone 9.60%/9.595%/20.978% free-products figure (not
 * the "19.60%" tax-share substring).
 */
export const CLAIM_ANCHORS: Array<[RegExp, string]> = [
	[/54[.,]28|54[.,]280/i, 'A01'],
	[/49[.,]60|91[.,]38%/i, 'A02'],
	[/68[.,]895/i, 'A10'],
	[/14[.,]615|14[.,]965/i, 'A11'],
	[/27[.,]349/i, 'A12'],
	[/21[.,]275/i, 'A14'],
	[/28[.,]12|28[.,]122/i, 'A15'],
	[/9[.,]80|9,800|9 800/i, 'A16'],
	[/2[.,]589|37[.,]65%/i, 'A17'],
	[/11[.,]846|11[.,]85/i, 'A19'],
	[/172 MD|172 مليون/i, 'A23'],
	[
		/promulgated on 10 December 2026|general entry into force on 1 January 2027|promulguée le 10 décembre 2026|entrée en vigueur générale le 1er janvier 2027|خُتم بتاريخ 10 ديسمبر 2026|دخول عام حيز النفاذ في 1 جانفي 2027/i,
		'A26'
	],
	[/200[.,]4|200[.,]381/i, 'B02'],
	[/227[.,]1|227[.,]133/i, 'B03'],
	[/5[.,]238%/i, 'B05'],
	[/(?<![\d.,])9[.,]60%|20[.,]978%|9[.,]595%/i, 'B06'],
	[/554[.,]736|2026-67/i, 'B07'],
	[/-14[.,]5%/i, 'B08'],
	[/-23[.,]5%|-27[.,]0%/i, 'B09'],
	[/42[.,]61%|19[.,]09%/i, 'C03'],
	[/16[.,]47%|3[.,]42%/i, 'C04'],
	[/202x|212x|202.*212/i, 'C05'],
	[/851 MD|251 MD|851.*251|\+2[.,]6/i, 'C06'],
	[/93[.,]00|Hormuz|هرمز|Ormuz/i, 'C09'],
	[/1[.,]472|1[.,]9 billion|1[.,]9 مليار|1[.,]9 Md/i, 'D01'],
	[/June-July 2026|juin-juillet 2026|جوان-جويلية 2026/i, 'D02'],
	[/85563/, 'D15'],
	[/5,010\.9|5 010,9/, 'D16'],
	[/SONEDE|111[.,]5|71M|71 مليون/i, 'D03'],
	[/127[.,]692|43[.,]12/i, 'D04'],
	[/EUR 700|700 million|700 مليون|2[.,]512[.,]8/i, 'D05'],
	[/23[.,]82|23[.,]818|10[.,]9x/i, 'D06'],
	[/18[.,]34%|35[.,]94|35[.,]935/i, 'D07'],
	[/66[.,]1%|-6[.,]23%/i, 'D08'],
	[/43[.,]4%|37[.,]7%|3[.,]652/i, 'D09'],
	[/87 days|87 jours|87 يوما|22[.,]886|22[.,]89/i, 'D10'],
	[/-3[.,]0%|5[.,]704/i, 'D11'],
	[/15[.,]97|8[.,]277/i, 'D12'],
	[/8[.,]131|3[.,]03 Mt/i, 'E01'],
	[/80[.,]5%/i, 'E04'],
	[/-11[.,]39|-11[.,]392/i, 'E05'],
	[/17[.,]640|107[.,]9/i, 'E06'],
	[/373|836[.,]808/i, 'E09'],
	[/135 MD|135 مليون/i, 'E10']
];

export function claimsForParagraph(text: string): string[] {
	const trimmed = text.trim();
	// Italic source notes live beside tables; they are citations, not prose
	// paragraphs to hang an evidence chip on.
	if (trimmed.startsWith('*') && !trimmed.startsWith('**')) return [];
	const found: string[] = [];
	for (const [re, cid] of CLAIM_ANCHORS) {
		if (re.test(text) && !found.includes(cid)) {
			found.push(cid);
			if (found.length >= 3) break;
		}
	}
	return found;
}

const GRADE_KEYS: Record<string, 'A' | 'B' | 'C'> = {
	documented: 'A',
	reported: 'B',
	unsubstantiated: 'C'
};

export function gradeKey(grade: string): 'A' | 'B' | 'C' | null {
	return GRADE_KEYS[grade] ?? null;
}

/** One vocabulary for rows, filters, legend and claim cards: "Documented (Grade A)" etc. */
export function gradeLabel(locale: Locale, grade: string): string {
	const letter = gradeKey(grade);
	if (letter) return translate(locale, `media.fiscal.grade.${letter}`);
	const key = `media.claim.grade.${grade}`;
	const label = translate(locale, key);
	return label === key ? grade : label;
}

/** Source citations are Arabic in Arabic, otherwise English (the bundle has no French citations). */
export function sourceCitation(source: Pick<Source, 'citation'>, locale: Locale): string {
	const citation = source.citation ?? {};
	if (locale !== 'en' && citation[locale]) return citation[locale];
	return citation.en ?? citation.ar ?? '';
}

/** Ledger search covers claim text and ID plus every source ID, citation and URL the claim cites. */
export function claimMatchesQuery(claim: Claim, sourcesById: Map<string, Source>, query: string): boolean {
	const q = query.trim().toLowerCase();
	if (!q) return true;
	// A bare source id (S05, S28) is an exact source filter: returns only the
	// claims that cite it, not claims whose other source citations mention it.
	if (/^s\d{2}$/.test(q)) {
		return (claim.sources ?? []).some((id) => id.toLowerCase() === q);
	}
	const cited = (claim.sources ?? [])
		.map((id) => sourcesById.get(id))
		.filter((s): s is Source => Boolean(s))
		.map((s) => `${s.id} ${s.citation?.en ?? ''} ${s.citation?.ar ?? ''} ${s.url ?? ''}`)
		.join(' ');
	const haystack = `${claim.id} ${claim.text?.en ?? ''} ${claim.text?.ar ?? ''} ${cited}`.toLowerCase();
	return haystack.includes(q);
}

export function filterClaims<T extends Claim>(
	claims: T[],
	sourcesById: Map<string, Source>,
	filter: LedgerFilter,
	query: string
): T[] {
	return claims.filter((claim) => {
		if (filter === 'disputed' && !claim.disputed) return false;
		if (filter !== 'all' && filter !== 'disputed' && claim.grade !== filter) return false;
		return claimMatchesQuery(claim, sourcesById, query);
	});
}

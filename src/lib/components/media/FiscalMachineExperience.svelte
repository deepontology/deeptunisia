<script lang="ts">
	import { onMount, tick } from 'svelte';
	import { app } from '$lib/state.svelte';
	import { tf, formatDate } from '$lib/t.svelte';
	import { localized } from '$lib/media/meta';
	import type { InvestigationBundle } from '$lib/media/types';
	import {
		claimsForParagraph,
		filterClaims,
		gradeLabel,
		sourceCitation,
		type LedgerFilter
	} from '$lib/media/fiscal-evidence';
	import { FISCAL_PAPER_EN, FISCAL_PAPER_FR, FISCAL_PAPER_AR, type PaperSection } from '$lib/media/fiscal-machine-paper';
	import { FISCAL_REVIEWS_TEXT } from '$lib/media/fiscal-reviews';
	import ClaimIndicator from './ClaimIndicator.svelte';
	import ClaimExpansion from './ClaimExpansion.svelte';
	import EditorialState from './EditorialState.svelte';
	import FiscalMachineReviews from './FiscalMachineReviews.svelte';
	import InterpretationPanel from './InterpretationPanel.svelte';

	interface Props {
		investigation: InvestigationBundle;
		pageUrl?: string;
	}

	let { investigation, pageUrl = 'https://deeptunisia.org/media/the-fiscal-machine' }: Props = $props();

	const lang = $derived(app.locale === 'ar' ? 'ar' : app.locale === 'fr' ? 'fr' : 'en');
	const meta = $derived(investigation.meta);
	const evidence = $derived(investigation.evidence);
	const sources = $derived(investigation.sources);
	const sourceCount = $derived(sources.sources.length);
	const claimCount = $derived(evidence.claims.length);
	const interpretations = $derived(investigation.interpretations?.interpretations ?? []);
	const paperSections: PaperSection[] = $derived(
		lang === 'ar' ? FISCAL_PAPER_AR : lang === 'fr' ? FISCAL_PAPER_FR : FISCAL_PAPER_EN
	);

	const OG_IMAGE = 'https://deeptunisia.org/og/fiscal-machine-square.png';
	const OG_ALT = 'The Fiscal Machine: Tunisia 2023-2027, a DeepTunisia investigation into the post-IMF budget, subsidies and credit crunch.';

	let shellEl = $state<HTMLElement | undefined>(undefined);
	let activeSecId = $state<string>('sec-0');
	let scrollPct = $state<number>(0);
	let expandedInlineClaim = $state<string | null>(null);
	let mobileTocOpen = $state(false);
	let reviewsOpen = $state(false);
	let reviewsTrigger = $state<HTMLElement | null>(null);

	function findClaim(id: string) {
		return evidence.claims.find((c) => c.id === id);
	}
	function toggleInlineClaim(key: string) {
		expandedInlineClaim = expandedInlineClaim === key ? null : key;
	}

	// Sec 1: Quiet Oil-Shock & External Financing Stress Test
	let brentPrice = $state<number>(93);
	let extScenario = $state<'full' | 'partial' | 'fail'>('partial');
	const extShortfallMd = $derived(extScenario === 'full' ? 0 : extScenario === 'partial' ? 1295 : 2589);
	const oilDelta = $derived(brentPrice - 80);
	const extraPressureMd = $derived(Math.round(oilDelta * 172));
	const adjSubsidiesMd = $derived(11846 + extraPressureMd);
	const adjDeficitMd = $derived(14615 + extraPressureMd);
	const adjDomesticMd = $derived(19845 + extShortfallMd + Math.max(0, extraPressureMd));

	const budgetScale = 30000;
	const budgetRows = $derived([
		{ id: 'wages', lbl: lang === 'ar' ? 'كتلة الأجور العمومية' : lang === 'fr' ? 'Masse salariale publique' : 'Public Wage Bill', lf26: 25267, law27: 27349, stress: 27349, locked: true },
		{ id: 'debt', lbl: lang === 'ar' ? 'خدمة الدين (فوائد + أصل)' : lang === 'fr' ? 'Service de la dette (int. + princ.)' : 'Debt Service (Interest + Principal)', lf26: 23057, law27: 21275, stress: 21275, locked: true },
		{ id: 'dom', lbl: lang === 'ar' ? 'الاقتراض الداخلي (فصل 7)' : lang === 'fr' ? 'Emprunt intérieur (Art. 7)' : 'Domestic Borrowing (Art. 7)', lf26: 19056, law27: 19845, stress: adjDomesticMd, locked: false },
		{ id: 'sub', lbl: lang === 'ar' ? 'نفقات الدعم' : lang === 'fr' ? 'Subventions (énergie, alim., transp.)' : 'Subsidies (Energy, Food, Transport)', lf26: 9772, law27: 11846, stress: adjSubsidiesMd, locked: false },
		{ id: 'bct', lbl: lang === 'ar' ? 'سقف المركزي (فصل 12)' : lang === 'fr' ? 'Plafond avances BCT (Art. 12)' : 'BCT Zero-Interest Ceiling (Art. 12)', lf26: 11000, law27: 9800, stress: 9800, locked: true },
		{ id: 'inv', lbl: lang === 'ar' ? 'الاستثمار المباشر (القسم 4)' : lang === 'fr' ? 'Investissement direct (Section 4)' : 'Direct Capital Investment (Sec. 4)', lf26: 6463, law27: 6971, stress: 6971, locked: false }
	]);

	// Sec 2: CPI vs Real SMIG (INS Oct 2026 Excel + cpi_smig.csv)
	const cpiSeries = [
		{ yr: '2015', cpi: 100.0, food: 100.0, smigCpi: 100.0, smigFood: 100.0 },
		{ yr: '2018', cpi: 117.1, food: 116.4, smigCpi: 95.5, smigFood: 96.1 },
		{ yr: '2020', cpi: 132.0, food: 130.2, smigCpi: 93.5, smigFood: 94.8 },
		{ yr: '2022', cpi: 151.1, food: 153.5, smigCpi: 87.1, smigFood: 85.8 },
		{ yr: '2024', cpi: 176.8, food: 192.1, smigCpi: 81.9, smigFood: 75.4 },
		{ yr: '2025', cpi: 186.3, food: 204.4, smigCpi: 85.4, smigFood: 77.9 },
		{ yr: '26 10M', cpi: 195.3, food: 218.7, smigCpi: 85.5, smigFood: 76.5 },
		{ yr: 'Oct 26', cpi: 200.4, food: 227.1, smigCpi: 83.4, smigFood: 73.6 }
	];
	let hoveredCpiIdx = $state<number>(7);
	const hoveredPt = $derived(cpiSeries[hoveredCpiIdx] ?? cpiSeries[7]);

	function cpiPath(key: 'cpi' | 'food' | 'smigCpi' | 'smigFood'): string {
		const x0 = 44;
		const x1 = 556;
		const y0 = 20;
		const y1 = 206;
		return cpiSeries
			.map((pt, idx) => {
				const x = x0 + (idx / (cpiSeries.length - 1)) * (x1 - x0);
				const y = y1 - ((pt[key] - 65) / (240 - 65)) * (y1 - y0);
				return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
			})
			.join(' ');
	}
	function cpiX(idx: number): number {
		return 44 + (idx / (cpiSeries.length - 1)) * (556 - 44);
	}
	function cpiY(val: number): number {
		return 206 - ((val - 65) / (240 - 65)) * (206 - 20);
	}

	// Sec 3: Subsidy Denominator Flipper (UN-ESCWA 2022 Tables 4.7 & 4.8)
	let subMode = $state<'dinars' | 'income'>('dinars');
	const deciles = [
		{ d: 'D1', dinars: 5.00, income: 16.47 },
		{ d: 'D2', dinars: 6.64, income: 13.23 },
		{ d: 'D3', dinars: 7.45, income: 11.22 },
		{ d: 'D4', dinars: 8.51, income: 10.26 },
		{ d: 'D5', dinars: 9.32, income: 9.22 },
		{ d: 'D6', dinars: 9.68, income: 7.97 },
		{ d: 'D7', dinars: 10.79, income: 7.30 },
		{ d: 'D8', dinars: 11.91, income: 6.33 },
		{ d: 'D9', dinars: 13.83, income: 5.37 },
		{ d: 'D10', dinars: 16.87, income: 3.42 }
	];

	// Sec 4: Afreximbank Deal Explorer
	let afrexIdx = $state<number>(2);
	const afrexDeals = [
		{
			yr: '2022',
			headline: '$700M',
			rate: '5.76% fixed',
			locked: 400,
			net: 300,
			total: 700,
			redacted: false,
			eff: 'BCT-for-State (Decree 2022-369) · $400M deposit @ 1.65% (Grade B) · 11.24% simple net cost'
		},
		{
			yr: '2023',
			headline: '$500M',
			rate: '3M SOFR + 5.25% (~10.28% var.)',
			locked: 0,
			net: 500,
			total: 500,
			redacted: false,
			eff: 'Direct MoF/Republic of Tunisia loan (Law 2023-1) · No cash deposit reported in ARP 85563 (Grade A)'
		},
		{
			yr: '2024',
			headline: '$500M',
			rate: '5.51% fixed',
			locked: 350,
			net: 150,
			total: 500,
			redacted: false,
			eff: 'BCT Amend. 1 (Law 2024-52; BCT 2024 disb. Grade A) · 70% locked @ 1.65% (Grade B) -> $150M net (14.52% 1st-yr simple net cost)'
		},
		{
			yr: '2026',
			headline: '$500M',
			rate: '5.86% fixed',
			locked: 0,
			net: 500,
			total: 500,
			redacted: true,
			eff: 'BCT Amend. 2 · Decree 2026-108 (authorizing BCT) & Law 2026-20 (ratifying)'
		}
	];
	const selectedDeal = $derived(afrexDeals[afrexIdx] ?? afrexDeals[2]);

	// Forensic Ledger
	let ledgerFilter = $state<LedgerFilter>('all');
	let ledgerQuery = $state<string>('');
	let expandedLedgerRow = $state<string | null>(null);

	const sourceById = $derived(new Map(sources.sources.map((s) => [s.id, s] as const)));
	const filters = $derived([
		{ id: 'all' as LedgerFilter, lbl: tf('media.fiscal.filter.all', { n: claimCount }) },
		{ id: 'documented' as LedgerFilter, lbl: gradeLabel(app.locale, 'documented') },
		{ id: 'reported' as LedgerFilter, lbl: gradeLabel(app.locale, 'reported') },
		{ id: 'unsubstantiated' as LedgerFilter, lbl: gradeLabel(app.locale, 'unsubstantiated') },
		{ id: 'disputed' as LedgerFilter, lbl: tf('media.claim.disputed') }
	]);

	const filteredClaims = $derived(filterClaims(evidence.claims, sourceById, ledgerFilter, ledgerQuery));

	function findSources(sourceIds: string[]) {
		const ids = new Set(sourceIds);
		return sources.sources.filter((s) => ids.has(s.id));
	}
	function findInterp(id: string) {
		return interpretations.find((i) => i.id === id);
	}
	function jumpTo(id: string) {
		const el = document.getElementById(id);
		if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
	}
	/** Close the phone contents sheet first so the target offset is measured after the layout settles. */
	function jumpFromMobileToc(id: string) {
		mobileTocOpen = false;
		void tick().then(() => jumpTo(id));
	}
	/** Section index in the Archive register's numbered-heading style. */
	const pad2 = (n: number) => String(n).padStart(2, '0');

	function openReviews(trigger?: HTMLElement) {
		reviewsTrigger =
			trigger ??
			(typeof document !== 'undefined' && document.activeElement instanceof HTMLElement ? document.activeElement : null);
		reviewsOpen = true;
	}
	function closeReviews() {
		reviewsOpen = false;
		const trigger = reviewsTrigger;
		reviewsTrigger = null;
		void tick().then(() => trigger?.focus());
	}

	/** Safe inline formatter for bold, italic, and monospace code in paper prose/tables. */
	interface InlineSeg {
		t: 'text' | 'strong' | 'em' | 'code';
		v: string;
	}
	function parseInlineText(raw: string): InlineSeg[] {
		const out: InlineSeg[] = [];
		const re = /(\*\*([^*]+)\*\*|`([^`]+)`|\*([^*]+)\*)/g;
		let last = 0;
		let m: RegExpExecArray | null;
		while ((m = re.exec(raw)) !== null) {
			if (m.index > last) out.push({ t: 'text', v: raw.slice(last, m.index) });
			if (m[2]) out.push({ t: 'strong', v: m[2].replace(/`/g, '') });
			else if (m[3]) out.push({ t: 'code', v: m[3] });
			else if (m[4]) out.push({ t: 'em', v: m[4] });
			last = m.index + m[0].length;
		}
		if (last < raw.length) out.push({ t: 'text', v: raw.slice(last) });
		return out;
	}

	onMount(() => {
		const scroller = shellEl;
		if (!scroller) return;
		const onScroll = () => {
			const max = Math.max(1, scroller.scrollHeight - scroller.clientHeight);
			scrollPct = Math.min(100, Math.max(0, (scroller.scrollTop / max) * 100));
			const topEdge = scroller.getBoundingClientRect().top + 140;
			const ids = [...paperSections.map((s) => s.id), 'sec-ledger', 'sec-sources'];
			for (const id of ids) {
				const el = document.getElementById(id);
				if (el && el.getBoundingClientRect().top <= topEdge) activeSecId = id;
			}
		};
		scroller.addEventListener('scroll', onScroll, { passive: true });
		return () => scroller.removeEventListener('scroll', onScroll);
	});

	const when = (iso: string) => (iso ? formatDate(new Date(iso).getTime()) : '');

	const dict = {
		en: {
			kicker: 'EMPIRICAL POLICY PAPER · LAW NO. 2026-22 · JORT NO. 118 · V1.3',
			readNote: 'Full interactive edition (9 sections, {claims} graded claims, {sources} primary sources, 20 reconciled contradictions, 13 open data gaps).',
			correctionTitle: 'Correction v1.2 (16 December 2026)',
			correctionBody: 'With thanks to a Reddit user code named "Reddit 216" (public correction review, 16 Dec 2026) who pointed us to Assembly Finance Committee Report No. 85563, our initial review had followed the three facilities under the BCT-signed master contract (USD 1.7B) and missed the separate standalone April 2023 USD 500M loan signed directly by the Republic of Tunisia / Ministry of Finance (Law No. 2023-1). We updated the Afreximbank record to four facilities totaling USD 2.20B committed (USD 1.70B / 5,150.7 MDT drawn across 2022-2024; 0 MDT in 2025), scoped BCT External Debt Report 2024 pp. 21-22 strictly to the 2024 1,588.6 MDT disbursement while keeping 2022/2024 deposit and fixed-rate terms at Grade B, clarified that Business News 10%-11.5% (Grade C) covers 2022-2024 combined whereas 2024 alone carries a 14.52% simple first-year net cost (2022 alone 11.24%), and distinguished Decree No. 2026-108 (authorizing BCT) from Law No. 2026-20 (ratifying Amendment 2, annexes unpublished). The v1.2 edition also updated JORT No. 118 page locators (pp. 2950-2976; Art. 54 pp. 2963-2964; Art. 66 p. 2966; Arts. 56-62 pp. 2964-2965; Arts. 21-22 p. 2953), replaces BCT Table IX-1 with BCT Portal PL130200, separates USGS Grade A phosphate rock from Grade B/C WMC commercial series, retains Grade B for AfDB 2026 SOE debt, clarifies IPC-IG 2018 (UNICEF fn. 25), coupon-inclusive bond totals, 25.18% cash-plus-BCT-deposits (24.54% deposits-only), Grade B labels for 134.9 MD / NPLs / state farms, ONEM 2,011 ktep rounding, chart series (Figures 1-4), and dataset metadata (73 claims, 34 sources, 10 disputed, 13 open gaps). This is a public correction review credit, not a full peer review.',
			heroStats: [
				{ k: 'TAX SHARE (LAW 2026-22)', v: '91.38%', s: '49.60B / 54.28B TND' },
				{ k: 'GROSS TREASURY NEEDS', v: '28.12B TND', s: '≈ $9.50B · 9.80B BCT Art. 12' },
				{ k: '2025 BANK CROSSOVER', v: '43.4% vs 37.7%', s: 'Securities portfolio gains overtook lending' },
				{ k: 'NET FX RESERVES', v: '87 Days', s: '22.89B TND (3 Dec 2026)' }
			],
			tocTitle: 'CONTENTS',
			tocLedger: 'Forensic Claim Ledger ({claims})',
			pdfEn: 'PDF (EN)',
			pdfFr: 'PDF (FR)',
			pdfAr: 'PDF (AR)',
			json: 'numbers.json',
			budget: 'Citizen Budget',
			inShort: 'IN PLAIN ENGLISH',
			takeaways: {
				'sec-1': 'Over 91% of Tunisia’s 2027 budget revenue comes from taxes because state oil, gas, phosphate, and SOE revenues have shrunk for 15 years. Even with taxes at record share, the Treasury still faces a 28.12B TND borrowing and financing requirement.',
				'sec-2': 'Official 5.6% inflation hides a sharp split: price-controlled food barely moved (+0.25%), but it is only 5.2% of the basket. Free-market food rose 38 times faster (+9.6%), eroding minimum-wage food purchasing power by 23.5% since 2015.',
				'sec-3': 'Both sides of Tunisia’s subsidy debate are right because they divide by different things: the richest 30% capture 42.6% of subsidy dinars, yet subsidies equal 16.5% of the poorest families’ income. Cutting them without cash transfers first would push poverty up +2.6 points.',
				'sec-4': 'Tunisia avoided default without the IMF thanks to 15.97B TND in diaspora remittances and tourism, but migrated its financing strain onto local banks and the Central Bank. In 2025, banks earned more from their total securities portfolio (43.4% of Net Banking Income, with state bonds part of it) than from lending margins (37.7%), while FX reserves fell to 87 days.',
				'sec-5': 'Phosphate output is less than half its 2010 level and energy independence fell from 80.5% to 32%, turning energy into an -11.39B TND nine-month trade deficit. Community companies remain tiny (0.045% of firms; 5 filed accounts) and cannot fill a 28B TND fiscal gap.',
				'sec-6': 'Rebuilding physical production takes 3 to 5 years, while FX reserves are already below 90 days. Escaping the loop requires sequencing cash-first protection before gasoline reform, transparent debt reporting, and releasing domestic credit back to productive firms.'
			} as Record<string, string>,
			fig1Title: 'Interactive Stress Test: Law No. 2026-22 Oil & External-Financing Sensitivity',
			fig1Slider: 'Sustained annual Brent crude price:',
			fig1Ext: '2027 uncontracted external borrowing (2,589 MD):',
			fig1Full: '100% Realized',
			fig1Partial: '50% Partial',
			fig1Fail: '0% Shortfall',
			fig1Cap: 'Calibrated common scale (0 to 30,000 MD): light bar = LF 2026, vertical mark = Law 2026-22 baseline, accent/red bar = selected stress scenario. Hatched swatch indicates statutory/non-discretionary commitments.',
			fig2Title: 'Figure 2: Cumulative Prices vs Real 48-Hour SMIG (2015 = 100, Hover Any Year)',
			fig3Title: 'Figure 3: The Subsidy Denominator Flipper (UN-ESCWA Tables 4.7 & 4.8)',
			fig3Dinars: 'Share of Total Subsidy Dinars',
			fig3Income: 'Share of Household Income',
			fig3CapDinars: 'Measured as share of total subsidy dinars, the top 3 deciles capture 42.61% vs 19.09% for the bottom 3 (gasoline gap: 202x-212x).',
			fig3CapIncome: 'Measured as share of household disposable income, subsidies equal 16.47% for D1 vs 3.42% for D10 (+2.6 pp poverty if cut uncompensated).',
			fig4Title: 'Figure 4: 2025 Commercial-Bank Crossover & Four Afreximbank Facilities ($2.20B)',
			fig4Sec: 'Total Securities Portfolio Gains: 43.4% of NBI (3,652 MD, +33.2%; state bonds part)',
			fig4Lend: 'Lending Net Interest Margin: 37.7% (3,170 MD, -14.6%)',
			fig4Redacted: 'Financial annex unpublished (Decree 2026-108 authorizing BCT & Law 2026-20 ratifying)',
			fig4Causal: 'Causal boundary: observed bank sovereign exposure doubled (9.04% -> 18.34%) alongside 4 years of real credit contraction; 9.05% zero-risk Treasury yields provide a plausible balance-sheet mechanism, though aggregate series alone do not isolate credit supply from demand.',
			ledgerTitle: 'Forensic Claim & Primary-Source Ledger',
			ledgerSub: 'Filter or click any of the {claims} graded claims to inspect its exact primary sources and audit note.',
			ledgerPlaceholder: 'Search claims or sources (e.g. Afreximbank, SMIG, BCT, S05)...',
			subViews: [
				{ href: '/media/the-fiscal-machine/PAPER_EN.pdf', lbl: 'Policy Paper (EN PDF)' },
				{ href: '/media/the-fiscal-machine/PAPER_FR.pdf', lbl: 'Policy Paper (FR PDF)' },
				{ href: '/media/the-fiscal-machine/PAPER_AR.pdf', lbl: 'Policy Paper (AR PDF)' },
				{ href: '/media/the-fiscal-machine/numbers.json', lbl: 'Open Dataset (numbers.json)' },
				{ href: '/research/citizen-budget', lbl: 'Interactive Citizen Budget' }
			]
		},
		fr: {
			kicker: 'DOCUMENT DE POLITIQUE EMPIRIQUE · LOI N° 2026-22 · JORT N° 118 · V1.3',
			readNote: 'Édition interactive intégrale (9 sections, {claims} faits gradués, {sources} sources primaires, 20 contradictions réconciliées, 13 lacunes de données).',
			correctionTitle: 'Correction v1.2 (16 décembre 2026)',
			correctionBody: 'Avec nos remerciements à un utilisateur de Reddit sous le nom de code « Reddit 216 » (relecture publique de correction, 16 déc. 2026) qui nous a signalé le rapport de la commission des finances de l\'ARP n° 85563, notre examen initial avait suivi les trois facilités relevant du contrat-cadre signé par la BCT (1,70 Md$) et omis le prêt autonome distinct d\'avril 2023 de 500 M$ signé directement par la République tunisienne / ministère des Finances (Loi n° 2023-1). Nous avons mis à jour le bilan Afreximbank à quatre facilités totalisant 2,20 Md$ engagés (1,70 Md$ / 5 150,7 MDT tirés sur 2022-2024 ; 0 MDT en 2025), restreint le Rapport de la BCT sur la dette extérieure 2024 pp. 21-22 au seul décaissement de 1 588,6 MDT en 2024 tout en maintenant les dépôts et taux fixes 2022/2024 au grade B, précisé que l\'estimation de 10 %-11,5 % (grade C) couvre 2022-2024 combinés contre 14,52 % sur 2024 seule (11,24 % sur 2022 seule), et distingué le décret n° 2026-108 (autorisant la BCT) de la loi n° 2026-20 (ratifiant l\'avenant n° 2, annexes non publiées). L\'édition v1.2 a également actualisé les pages du JORT n° 118 (pp. 2950-2976 ; art. 54 pp. 2963-2964 ; art. 66 p. 2966 ; arts. 56-62 pp. 2964-2965 ; arts. 21-22 p. 2953), cite le portail BCT PL130200, sépare les séries phosphate USGS (Grade A) et WMC (B/C), maintient la BAD en Grade B, précise IPC-IG 2018 (UNICEF note 25), les coupons obligataires, 25,18 % / 24,54 %, l\'arrondi ONEM 2 011 ktep, les séries graphiques (Figures 1-4) et les métadonnées du jeu de données (73 affirmations, 34 sources, 10 contestées, 13 lacunes ouvertes). Il s\'agit d\'un crédit de relecture publique de correction, et non d\'un examen par les pairs complet.',
			heroStats: [
				{ k: 'PART FISCALE (LOI 2026-22)', v: '91,38 %', s: '49,60 / 54,28 Md TND' },
				{ k: 'BESOINS TRÉSOR 2027', v: '28,12 Md TND', s: '≈ 9,50 Md$ · BCT 9,80 Md' },
				{ k: 'CROISEMENT BANCAIRE 2025', v: '43,4 % vs 37,7 %', s: 'Gains portefeuille-titres devant le crédit' },
				{ k: 'RÉSERVES NETTES BCT', v: '87 Jours', s: '22,89 Md TND (3 déc 2026)' }
			],
			tocTitle: 'SOMMAIRE',
			tocLedger: 'Registre des preuves ({claims})',
			pdfEn: 'PDF (EN)',
			pdfFr: 'PDF (FR)',
			pdfAr: 'PDF (AR)',
			json: 'numbers.json',
			budget: 'Budget Citoyen',
			inShort: 'EN BREF',
			takeaways: {
				'sec-1': 'Plus de 91 % des recettes budgétaires 2027 proviennent de l’impôt car les revenus du pétrole, du gaz, du phosphate et des entreprises publiques reculent depuis 15 ans. Malgré cette pression fiscale record, le Trésor doit encore mobiliser 28,12 Md TND.',
				'sec-2': 'L’inflation globale de 5,6 % masque un clivage net : l’alimentation administrée bouge à peine (+0,25 %), mais ne pèse que 5,2 % du panier. L’alimentation libre augmente 38 fois plus vite (+9,6 %), amputant de 23,5 % le pouvoir d’achat alimentaire du SMIG depuis 2015.',
				'sec-3': 'Les deux camps du débat sur les subventions ont raison car ils divisent par deux dénominateurs opposés : les 30 % les plus aisés captent 42,6 % des dinars, mais les subventions représentent 16,5 % du revenu des ménages les plus pauvres. Les couper sans transferts préalables ajoute +2,6 pts de pauvreté.',
				'sec-4': 'La Tunisie a évité le défaut sans le FMI grâce à 15,97 Md TND de transferts de la diaspora et de tourisme, mais la contrainte s’est déplacée vers les banques locales et la BCT. En 2025, les gains nets sur le portefeuille-titres total (43,4 % du produit net bancaire, dont les obligations de l\'État font partie) ont dépassé la marge de crédit (37,7 %), tandis que les réserves tombent à 87 jours.',
				'sec-5': 'Le phosphate reste sous la moitié de son niveau de 2010 et l’indépendance énergétique a chuté de 80,5 % à 32 %, creusant un déficit énergétique de -11,39 Md TND sur 9 mois. Les sociétés communautaires (0,045 % des entreprises ; 5 bilans déposés) ne peuvent combler un besoin de 28 Md TND.',
				'sec-6': 'Reconstruire la production physique prend 3 à 5 ans alors que les réserves sont déjà sous 90 jours. Sortir de la boucle exige des transferts monétaires avant la réforme de l’essence, la transparence de la dette et le retour du crédit aux entreprises productives.'
			} as Record<string, string>,
			fig1Title: 'Test de résistance : sensibilité de la Loi n° 2026-22 au pétrole et au financement extérieur',
			fig1Slider: 'Prix annuel moyen du Brent :',
			fig1Ext: 'Emprunt extérieur non contracté (2 589 MD) :',
			fig1Full: '100 % réalisé',
			fig1Partial: '50 % partiel',
			fig1Fail: '0 % échec',
			fig1Cap: 'Échelle commune calibrée (0 à 30 000 MD) : barre claire = LF 2026, repère vertical = Loi 2026-22, barre accent/rouge = scénario de stress. Le hachuré marque les charges rigides.',
			fig2Title: 'Figure 2 : Prix cumulés face au SMIG réel 48h (2015 = 100, survolez une année)',
			fig3Title: 'Figure 3 : Bascule du dénominateur des subventions (CESAO-ONU Tableaux 4.7 et 4.8)',
			fig3Dinars: 'Part des dinars de subvention',
			fig3Income: 'Part du revenu des ménages',
			fig3CapDinars: 'En part des dinars de subvention, les 30 % les plus aisés captent 42,61 % contre 19,09 % pour les 30 % les plus pauvres (écart essence : 202x-212x).',
			fig3CapIncome: 'En part du revenu disponible, les subventions pèsent 16,47 % pour D1 contre 3,42 % pour D10 (+2,6 pts de pauvreté sans compensation).',
			fig4Title: 'Figure 4 : Croisement bancaire 2025 et quatre facilités Afreximbank (2,20 Md$)',
			fig4Sec: 'Gains nets du portefeuille-titres total : 43,4 % du PNB (3 652 MD, +33,2 % ; les obligations de l\'État en font partie)',
			fig4Lend: 'Marge nette sur crédits : 37,7 % (3 170 MD, -14,6 %)',
			fig4Redacted: 'Annexe financière non publiée (Décret 2026-108 autorisant la BCT et Loi 2026-20 ratifiant)',
			fig4Causal: 'Limite causale : l’exposition souveraine bancaire a doublé (9,04 % -> 18,34 %) pendant 4 ans de recul du crédit réel ; les rendements souverains à 9,05 % offrent un mécanisme plausible sans isoler à eux seuls offre et demande.',
			ledgerTitle: 'Registre forensique des preuves et sources primaires',
			ledgerSub: 'Filtrez ou cliquez sur l’un des {claims} faits gradués pour inspecter ses sources primaires.',
			ledgerPlaceholder: 'Rechercher affirmations ou sources (ex. Afreximbank, SMIG, BCT, S05)...',
			subViews: [
				{ href: '/media/the-fiscal-machine/PAPER_FR.pdf', lbl: 'Rapport complet (PDF FR)' },
				{ href: '/media/the-fiscal-machine/PAPER_EN.pdf', lbl: 'Rapport complet (PDF EN)' },
				{ href: '/media/the-fiscal-machine/PAPER_AR.pdf', lbl: 'الورقة الكاملة (PDF AR)' },
				{ href: '/media/the-fiscal-machine/numbers.json', lbl: 'Jeu de données (numbers.json)' },
				{ href: '/research/citizen-budget', lbl: 'Budget Citoyen interactif' }
			]
		},
		ar: {
			kicker: 'ورقة سياسات تجريبية · القانون عدد 22 لسنة 2026 · الرائد الرسمي 118 · النسخة 1.3',
			readNote: 'النسخة التفاعلية الكاملة (9 أقسام، {claims} معطى مصنفا، {sources} مصدرا أوليا، 20 تناقضا مسوى، و13 فجوة بيانات).',
			correctionTitle: 'تصحيح النسخة 1.2 (16 ديسمبر 2026)',
			correctionBody: 'مع الشكر لمستخدم ريديت يحمل الاسم الرمزي «Reddit 216» (مراجعة تصحيح علنية، 16 ديسمبر 2026) الذي لفت انتباهنا إلى تقرير لجنة المالية بمجلس نواب الشعب عدد 85563، فقد تتبعت مراجعتنا الأولية التسهيلات الثلاثة المندرجة تحت العقد الإطاري الموقع من البنك المركزي التونسي (1.70 مليار دولار) وأغفلت القرض المنفصل المستقل المؤرخ في أفريل 2023 بقيمة 500 مليون دولار الموقع مباشرة من الجمهورية التونسية / وزارة المالية (القانون عدد 2023-1). وقد حدثنا سجل أفريكسيمبنك إلى أربعة تسهيلات بقيمة متعاقد عليها تبلغ 2.20 مليار دولار (سُحب منها 1.70 مليار دولار / 5,150.7 مليون دينار بين 2022 و2024 و0 م.د في 2025)، وحصرنا استشهاد تقرير البنك المركزي حول الدين الخارجي 2024 ص 21-22 في صرف 1,588.6 م.د لسنة 2024 مع إبقاء الودائع والفوائد الثابتة لسنتي 2022 و2024 في الدرجة B، وتوضيح أن 10%-11.5% (الدرجة C) تشمل 2022-2024 معا مقابل 14.52% على 2024 وحده (11.24% على 2022 وحده)، والتمييز بين الأمر 2026-108 والقانون 2026-20. كما حدّثت نسخة v1.2 صفحات الرائد الرسمي 118 (صص. 2950-2976؛ الفصل 54 صص. 2963-2964؛ الفصل 66 ص. 2966؛ الفصول 56-62 صص. 2964-2965؛ الفصول 21-22 ص. 2953)، وتعتمد بوابة PL130200، وتفصل سلاسل الفوسفات (USGS مقابل WMC)، وتبقي تقرير البنك الإفريقي بالدرجة B، وتوضح إحالة IPC-IG 2018 وتقريب 2,011 ktep والرسوم البيانية (الأشكال 1-4) وبيانات وصفية للمجموعة (73 ادعاء، 34 مصدرا، 10 متنازع عليها، 13 فجوة مفتوحة). وهذا اعتماد لمراجعة تصحيح علنية وليس مراجعة أقران كاملة.',
			heroStats: [
				{ k: 'حصة الجباية (قانون 2026-22)', v: '91.38%', s: '49.60 / 54.28 مليار دينار' },
				{ k: 'حاجيات الخزينة 2027', v: '28.12B TND', s: '≈ $9.50B · سقف المركزي 9.80' },
				{ k: 'تقاطع البنوك 2025', v: '43.4% vs 37.7%', s: 'أرباح محفظة الأوراق تجاوزت الإقراض' },
				{ k: 'صافي احتياطي العملة', v: '87 يوما', s: '22.89 مليار دينار (3 ديسمبر)' }
			],
			tocTitle: 'الفهرس',
			tocLedger: 'سجل الأدلة الجنائي ({claims})',
			pdfEn: 'PDF (EN)',
			pdfFr: 'PDF (FR)',
			pdfAr: 'PDF (AR)',
			json: 'numbers.json',
			budget: 'ميزانية المواطن',
			inShort: 'بإيجاز واضح',
			takeaways: {
				'sec-1': 'أكثر من 91% من موارد ميزانية 2027 تأتي من الجباية لأن مداخيل النفط والغاز والفوسفات والمؤسسات العمومية تراجعت طوال 15 سنة. ومع ذلك لا تزال الخزينة بحاجة إلى تعبئة 28.12 مليار دينار.',
				'sec-2': 'يخفي التضخم العام (5.6%) انقساما حادا: الغذاء المؤطر لم يرتفع سوى +0.25% لكنه لا يمثل غير 5.2% من السلة، بينما ارتفع الغذاء الحر أسرع بـ 38 مرة (+9.6%) ما قلص القدرة الشرائية الغذائية للأجر الأدنى بـ 23.5% منذ 2015.',
				'sec-3': 'كلا طرفي الجدل حول الدعم محقان لأنهما يستعملان مقامين مختلفين: الـ 30% الأغنى تحوز 42.6% من دنانير الدعم، لكنه يمثل 16.5% من دخل الأفقر. رفعه دون تحويلات نقدية مسبقة يرفع الفقر +2.6 نقطة.',
				'sec-4': 'تجنبت تونس التعثر دون صندوق النقد بفضل 15.97 مليار دينار من التحويلات والسياحة، لكنها رحلت الضغط نحو البنوك والبنك المركزي. في 2025 فاق صافي أرباح البنوك من محفظة الأوراق المالية الكل (43.4% من الناتج البنكي الصافي، وسندات الدولة جزء منها) هامش الإقراض (37.7%) وهبط الاحتياطي إلى 87 يوما.',
				'sec-5': 'تراجع الفوسفات لأقل من نصف مستوى 2010 وهبطت الاستقلالية الطاقية من 80.5% إلى 32% بعجز طاقي بلغ -11.39 مليار دينار في 9 أشهر. أما الشركات الأهلية (0.045% من المؤسسات و5 موازنات مودعة) فلا يمكنها سد فجوة بـ 28 مليارا.',
				'sec-6': 'إعادة بناء الإنتاج المادي تتطلب 3 إلى 5 سنوات بينما هبط الاحتياطي دون 90 يوما. الخروج من الحلقة يتطلب تحويلات نقدية مسبقة قبل إصلاح البنزين، وشفافية الديون، وإعادة توجيه الائتمان نحو المؤسسات المنتجة.'
			} as Record<string, string>,
			fig1Title: 'اختبار ضغط تفاعلي: حساسية القانون 2026-22 للنفط والتمويل الخارجي',
			fig1Slider: 'متوسط سعر برنت السنوي:',
			fig1Ext: 'الاقتراض الخارجي غير المتعاقد عليه (2,589 م.د):',
			fig1Full: 'تحقق 100%',
			fig1Partial: 'تحقق 50%',
			fig1Fail: 'تعذر كلي',
			fig1Cap: 'سلم قياس موحد (0 إلى 30,000 م.د): الشريط الفاتح = قانون 2026، العلامة العمودية = القانون 2026-22، الشريط البارز = سيناريو الضغط.',
			fig2Title: 'الشكل 2: تضاعف الأسعار مقابل تآكل الأجر الأدنى الحقيقي (2015 = 100)',
			fig3Title: 'الشكل 3: قلب مقام الدعم (جداول الإسكوا 4.7 و4.8)',
			fig3Dinars: 'الحصة من دنانير الدعم',
			fig3Income: 'الحصة من دخل الأسرة',
			fig3CapDinars: 'بمقياس الحصة من دنانير الدعم، تحوز الـ 30% الأغنى 42.61% مقابل 19.09% للأفقر (وفجوة البنزين 202-212 ضعفا).',
			fig3CapIncome: 'بمقياس الحصة من الدخل المتاح، يمثل الدعم 16.47% للعشر الأفقر مقابل 3.42% للأغنى (+2.6 نقطة فقر عند الرفع دون تعويض).',
			fig4Title: 'الشكل 4: تقاطع البنوك التجارية 2025 وتسهيلات أفريكسيمبنك الأربعة (2.20 مليار دولار)',
			fig4Sec: 'صافي أرباح محفظة الأوراق المالية الكل: 43.4% من الناتج البنكي الصافي (3,652 م.د، +33.2%؛ وسندات الدولة جزء منها)',
			fig4Lend: 'هامش الفائدة على الإقراض: 37.7% (3,170 م.د، -14.6%)',
			fig4Redacted: 'الملحق المالي غير منشور (الأمر 2026-108 المرخص للبنك المركزي والقانون 2026-20 المصادق)',
			fig4Causal: 'حدود السببية: تضاعف انكشاف البنوك السيادي (9.04% -> 18.34%) بالتوازي مع 4 سنوات انكماش ائتماني حقيقي؛ ويوفر عائد 9.05% آلية مرجحة دون أن تفصل السلاسل الكلية وحدها بين العرض والطلب.',
			ledgerTitle: 'السجل الجنائي للأدلة والمصادر الأولية',
			ledgerSub: 'ابحث أو اضغط على أي من المعطيات الـ {claims} لعرض مصادره الأولية وملاحظات التدقيق.',
			ledgerPlaceholder: 'ابحث في الادعاءات أو المصادر (مثل أفريكسيمبنك، BCT، S05)...',
			subViews: [
				{ href: '/media/the-fiscal-machine/PAPER_AR.pdf', lbl: 'الورقة الكاملة (PDF AR)' },
				{ href: '/media/the-fiscal-machine/PAPER_EN.pdf', lbl: 'الورقة الكاملة (PDF EN)' },
				{ href: '/media/the-fiscal-machine/PAPER_FR.pdf', lbl: 'الورقة الكاملة (PDF FR)' },
				{ href: '/media/the-fiscal-machine/numbers.json', lbl: 'البيانات الخام (numbers.json)' },
				{ href: '/research/citizen-budget', lbl: 'ميزانية المواطن التفاعلية' }
			]
		}
	} as const;

	const c = $derived(lang === 'ar' ? dict.ar : lang === 'fr' ? dict.fr : dict.en);
	const reviewCopy = $derived(FISCAL_REVIEWS_TEXT[lang]);
	const corrections: { title: string; body: string; changelogLink?: string }[] = $derived([
		{ title: reviewCopy.wordingTitle, body: reviewCopy.wordingBody, changelogLink: reviewCopy.changelogLink },
		{ title: c.correctionTitle, body: c.correctionBody }
	]);
	const interpBySection: Record<string, string> = {
		'sec-1': 'I1',
		'sec-2': 'I2',
		'sec-3': 'I3',
		'sec-4': 'I4',
		'sec-5': 'I5'
	};
</script>

<svelte:head>
	<link rel="canonical" href={pageUrl} />
	<meta property="og:type" content="article" />
	<meta property="og:site_name" content="DeepTunisia" />
	<meta property="og:title" content={`${localized(meta.title)} · DeepTunisia Media`} />
	<meta property="og:description" content={localized(meta.subtitle)} />
	<meta property="og:url" content={pageUrl} />
	<meta property="og:image" content={OG_IMAGE} />
	<meta property="og:image:alt" content={OG_ALT} />
	<meta property="og:image:width" content="1200" />
	<meta property="og:image:height" content="1200" />
	<meta name="twitter:card" content="summary" />
	<meta name="twitter:title" content={`${localized(meta.title)} · DeepTunisia Media`} />
	<meta name="twitter:description" content={localized(meta.subtitle)} />
	<meta name="twitter:image" content={OG_IMAGE} />
	<meta name="twitter:image:alt" content={OG_ALT} />
</svelte:head>

<div class="paper-shell" class:reviews-open={reviewsOpen} bind:this={shellEl}>
	<div class="top-progress" style="width: {scrollPct}%"></div>

	<!-- REFINED FULL-WIDTH EDITORIAL COVER HERO -->
	<header class="cover-hero">
		<div class="cover-inner">
			<div class="cover-kicker-row">
				<span class="paper-kicker">{c.kicker}</span>
				<span class="cover-date">{when(meta.published)}</span>
			</div>
			<h1 class="cover-title">{localized(meta.title)}</h1>
			<p class="cover-dek">{localized(meta.subtitle)}</p>

			<div class="cover-meta-row">
				<EditorialState
					status={investigation.status}
					state={investigation.editorial_state}
					reviewer={reviewCopy.reviewerCredit}
					reviewsOpen={reviewsOpen}
					reviewsLabel={reviewCopy.triggerLabel}
					onreviews={openReviews}
				/>
				<div class="cover-actions">
					<a class="c-btn solid" href="/media/the-fiscal-machine/PAPER_EN.pdf" target="_blank" rel="noopener">{c.pdfEn}</a>
					<a class="c-btn accent" href="#sec-sources" onclick={(e) => { e.preventDefault(); jumpTo('sec-sources'); }}>{tf('media.fiscal.sources.title', { sources: sourceCount })}</a>
					<a class="c-btn accent" href="/research/citizen-budget">{c.budget}</a>
					<span class="cover-files">
						<a class="c-btn quiet" href="/media/the-fiscal-machine/PAPER_FR.pdf" target="_blank" rel="noopener">{c.pdfFr}</a>
						<a class="c-btn quiet" href="/media/the-fiscal-machine/PAPER_AR.pdf" target="_blank" rel="noopener">{c.pdfAr}</a>
						<a class="c-btn quiet mono" href="/media/the-fiscal-machine/numbers.json" target="_blank" rel="noopener">{c.json}</a>
					</span>
				</div>
			</div>

			<div class="cover-stats">
				{#each c.heroStats as st}
					<div class="cs-cell">
						<span class="cs-k">{st.k}</span>
						<strong class="cs-v" dir="ltr">{st.v}</strong>
						<span class="cs-s">{st.s}</span>
					</div>
				{/each}
			</div>
		</div>
	</header>

	<div class="paper-layout">
		<!-- QUIET STICKY TABLE OF CONTENTS -->
		<aside class="toc-rail" aria-label={c.tocTitle}>
			<div class="toc-inner">
				<div class="toc-kicker">{c.tocTitle}</div>
				<nav class="toc-nav">
					{#each paperSections as sec}
						<button
							type="button"
							class="toc-item"
							class:active={activeSecId === sec.id}
							onclick={() => jumpTo(sec.id)}
						>
							{sec.title}
						</button>
					{/each}
					<button
						type="button"
						class="toc-item"
						class:active={activeSecId === 'sec-ledger'}
						onclick={() => jumpTo('sec-ledger')}
					>
						{c.tocLedger.replace('{claims}', String(claimCount))}
					</button>
					<button
						type="button"
						class="toc-item"
						class:active={activeSecId === 'sec-sources'}
						onclick={() => jumpTo('sec-sources')}
					>
						{tf('media.fiscal.sources.title', { sources: sourceCount })}
					</button>
				</nav>

				<div class="toc-files">
					<a href="/media/the-fiscal-machine/PAPER_EN.pdf" target="_blank" rel="noopener">{c.pdfEn}</a>
					<a href="/media/the-fiscal-machine/PAPER_FR.pdf" target="_blank" rel="noopener">{c.pdfFr}</a>
					<a href="/media/the-fiscal-machine/PAPER_AR.pdf" target="_blank" rel="noopener">{c.pdfAr}</a>
					<a href="/media/the-fiscal-machine/numbers.json" target="_blank" rel="noopener">{c.json}</a>
					<a class="accent" href="/research/citizen-budget">{c.budget}</a>
				</div>
			</div>
		</aside>

		<!-- CALM READING-FIRST PAPER COLUMN -->
		<article class="paper-main">
			<details class="mobile-toc" bind:open={mobileTocOpen}>
				<summary>{c.tocTitle}</summary>
				<nav aria-label={c.tocTitle}>
					{#each paperSections as sec (sec.id)}
						<a
							href={`#${sec.id}`}
							class:active={activeSecId === sec.id}
							onclick={(e) => { e.preventDefault(); jumpFromMobileToc(sec.id); }}
						>{sec.title}</a>
					{/each}
					<a
						href="#sec-ledger"
						class:active={activeSecId === 'sec-ledger'}
						onclick={(e) => { e.preventDefault(); jumpFromMobileToc('sec-ledger'); }}
					>{c.tocLedger.replace('{claims}', String(claimCount))}</a>
					<a
						href="#sec-sources"
						class:active={activeSecId === 'sec-sources'}
						onclick={(e) => { e.preventDefault(); jumpFromMobileToc('sec-sources'); }}
					>{tf('media.fiscal.sources.title', { sources: sourceCount })}</a>
				</nav>
			</details>
			<p class="edition-note">{c.readNote.replace('{claims}', String(claimCount)).replace('{sources}', String(sourceCount))}</p>
			<details class="correction-note">
				<summary class="cn-summary">
					<span class="cn-title">{corrections[0].title}</span>
					<span class="cn-chevron" aria-hidden="true">
						<svg width="12" height="12" viewBox="0 0 16 16" focusable="false">
							<path d="M6 3.5L10.5 8L6 12.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
						</svg>
					</span>
				</summary>
				<div class="cn-body">
					{#each corrections as corr (corr.title)}
						<section class="cn-entry">
							<h3 class="cn-entry-title">{corr.title}</h3>
							<p class="cn-entry-body">{corr.body}{#if corr.changelogLink} <a class="cn-link" href="/corrections">{corr.changelogLink}</a>.{/if}</p>
						</section>
					{/each}
				</div>
			</details>
			<details class="evidence-key">
				<summary class="ek-summary">
					<span class="ek-title">{tf('media.fiscal.key.title')}</span>
					<span class="ek-legend">
						<span class="ek-chip"><span class="ek-dot documented" aria-hidden="true"></span>{tf('media.fiscal.grade.A')}</span>
						<span class="ek-chip"><span class="ek-dot reported" aria-hidden="true"></span>{tf('media.fiscal.grade.B')}</span>
						<span class="ek-chip"><span class="ek-dot unsubstantiated" aria-hidden="true"></span>{tf('media.fiscal.grade.C')}</span>
						<span class="ek-chip"><span class="ek-bang" aria-hidden="true">!</span>{tf('media.claim.disputed')}</span>
					</span>
					<span class="ek-chevron" aria-hidden="true">
						<svg width="12" height="12" viewBox="0 0 16 16" focusable="false">
							<path d="M6 3.5L10.5 8L6 12.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" />
						</svg>
					</span>
				</summary>
				<ul class="ek-list">
					<li class="ek-item"><span class="ek-dot documented" aria-hidden="true"></span><span>{tf('media.fiscal.key.documented')}</span></li>
					<li class="ek-item"><span class="ek-dot reported" aria-hidden="true"></span><span>{tf('media.fiscal.key.reported')}</span></li>
					<li class="ek-item"><span class="ek-dot unsubstantiated" aria-hidden="true"></span><span>{tf('media.fiscal.key.unsubstantiated')}</span></li>
					<li class="ek-item"><span class="ek-bang" aria-hidden="true">!</span><span>{tf('media.fiscal.key.disputed')}</span></li>
					<li class="ek-item ek-explainer"><span class="ek-info" aria-hidden="true">i</span><span>{tf('media.fiscal.explainer', { claims: claimCount, sources: sourceCount })}</span></li>
				</ul>
			</details>

			{#each paperSections as sec, si (sec.id)}
				<section class="paper-sec" id={sec.id}>
					<h2 class="sec-h2"><span class="sec-num" aria-hidden="true">{pad2(si + 1)}</span>{sec.title}</h2>

					{#if c.takeaways[sec.id]}
						<div class="takeaway-box">
							<span class="tk-lbl">{c.inShort}</span>
							<p>{c.takeaways[sec.id]}</p>
						</div>
					{/if}

					<!-- PURPOSEFUL QUIET INTERACTIVE FIGURES ONLY WHERE THEY CLARIFY THE PAPER -->
					{#if sec.id === 'sec-1'}
						<figure class="ed-fig">
							<figcaption class="fig-cap-top">{c.fig1Title}</figcaption>
							<div class="stress-controls">
								<div class="sc-row">
									<label for="ed-brent">{c.fig1Slider} <strong dir="ltr">{`$${brentPrice}/bbl`}</strong></label>
									<div class="pill-row">
										<button type="button" class:on={brentPrice === 80} onclick={() => (brentPrice = 80)}>{'$80'}</button>
										<button type="button" class:on={brentPrice === 93} onclick={() => (brentPrice = 93)}>{'$93'}</button>
										<button type="button" class:on={brentPrice === 110} onclick={() => (brentPrice = 110)}>{'$110'}</button>
									</div>
								</div>
								<input id="ed-brent" type="range" min="65" max="120" step="1" bind:value={brentPrice} />
								<div class="sc-row">
									<span class="sc-sub">{c.fig1Ext}</span>
									<div class="pill-row">
										<button type="button" class:on={extScenario === 'full'} onclick={() => (extScenario = 'full')}>{c.fig1Full}</button>
										<button type="button" class:on={extScenario === 'partial'} onclick={() => (extScenario = 'partial')}>{c.fig1Partial}</button>
										<button type="button" class:on={extScenario === 'fail'} onclick={() => (extScenario = 'fail')}>{c.fig1Fail}</button>
									</div>
								</div>
							</div>

							<div class="cb-board">
								<div class="cb-ruler" dir="ltr">
									<span>{'0'}</span>
									<span>{'10,000 MD'}</span>
									<span>{'20,000 MD'}</span>
									<span>{'30,000 MD'}</span>
								</div>
								<div class="cb-list">
									{#each budgetRows as r (r.id)}
										{@const p26 = Math.min(100, (r.lf26 / budgetScale) * 100)}
										{@const p27 = Math.min(100, (r.law27 / budgetScale) * 100)}
										{@const pSt = Math.min(100, (r.stress / budgetScale) * 100)}
										<div class="cb-row">
											<div class="cb-top">
												<span class="cb-lbl">{#if r.locked}<i class="hatch"></i>{/if}{r.lbl}</span>
												<strong class="cb-num" dir="ltr">{`${r.stress.toLocaleString()} MD`}</strong>
											</div>
											<div class="cb-bars" dir="ltr">
												<span class="b-past" style="width: {p26}%"></span>
												<span class="b-stress" class:hot={r.stress > r.law27} style="width: {pSt}%"></span>
												<span class="b-mark" style="left: {p27}%"></span>
											</div>
										</div>
									{/each}
								</div>
							</div>
							<div class="fig-note">
								{`${c.fig1Cap} (${extraPressureMd >= 0 ? '+' : ''}${extraPressureMd.toLocaleString()} MD oil delta · Deficit -${(adjDeficitMd / 1000).toFixed(2)}B TND)`}
							</div>
						</figure>

					{:else if sec.id === 'sec-2'}
						<figure class="ed-fig">
							<figcaption class="fig-cap-top">{c.fig2Title}</figcaption>
							<div class="readout-strip" dir="ltr">
								<strong>{hoveredPt.yr}</strong>
								<span class="c-red">{`Food CPI: ${hoveredPt.food}`}</span>
								<span class="c-acc">{`Headline CPI: ${hoveredPt.cpi}`}</span>
								<span class="c-grn">{`Real SMIG (CPI): ${hoveredPt.smigCpi}`}</span>
								<span class="c-mut">{`Real SMIG (Food): ${hoveredPt.smigFood}`}</span>
							</div>
							<svg viewBox="0 0 580 236" class="chart-svg" role="img" aria-label={c.fig2Title}>
								{#each [100, 150, 200] as tick}
									<line x1="44" x2="556" y1={cpiY(tick)} y2={cpiY(tick)} stroke="var(--border-subtle)" stroke-dasharray={tick === 100 ? '4 4' : ''} />
									<text x="6" y={cpiY(tick) + 4} class="ax">{tick}</text>
								{/each}
								<path d={cpiPath('food')} fill="none" stroke="var(--basis-unsubstantiated)" stroke-width="2.5" />
								<path d={cpiPath('cpi')} fill="none" stroke="var(--accent)" stroke-width="2" />
								<path d={cpiPath('smigCpi')} fill="none" stroke="var(--basis-documented)" stroke-width="2" stroke-dasharray="5 3" />
								<path d={cpiPath('smigFood')} fill="none" stroke="var(--text-muted)" stroke-width="2" />
								{#each cpiSeries as pt, idx}
									<g
										class="hit"
										role="button"
										tabindex="0"
										onmouseenter={() => (hoveredCpiIdx = idx)}
										onclick={() => (hoveredCpiIdx = idx)}
										onkeydown={(e) => e.key === 'Enter' && (hoveredCpiIdx = idx)}
									>
										<rect x={cpiX(idx) - 24} y="14" width="48" height="200" fill="transparent" />
										{#if hoveredCpiIdx === idx}
											<line x1={cpiX(idx)} x2={cpiX(idx)} y1="18" y2="206" stroke="var(--border-subtle)" stroke-width="1.5" />
										{/if}
										<circle cx={cpiX(idx)} cy={cpiY(pt.food)} r={hoveredCpiIdx === idx ? 5 : 3} fill="var(--basis-unsubstantiated)" />
										<circle cx={cpiX(idx)} cy={cpiY(pt.cpi)} r={hoveredCpiIdx === idx ? 4.5 : 2.8} fill="var(--accent)" />
										<circle cx={cpiX(idx)} cy={cpiY(pt.smigCpi)} r={hoveredCpiIdx === idx ? 4.5 : 2.8} fill="var(--basis-documented)" />
										<circle cx={cpiX(idx)} cy={cpiY(pt.smigFood)} r={hoveredCpiIdx === idx ? 4.5 : 2.8} fill="var(--text-muted)" />
										<text x={cpiX(idx)} y="226" text-anchor="middle" class="ax">{pt.yr}</text>
									</g>
								{/each}
							</svg>
						</figure>

					{:else if sec.id === 'sec-3'}
						<figure class="ed-fig">
							<figcaption class="fig-cap-top">{c.fig3Title}</figcaption>
							<div class="fig-head-row">
								<div class="pill-row">
									<button type="button" class:on={subMode === 'dinars'} onclick={() => (subMode = 'dinars')}>{c.fig3Dinars}</button>
									<button type="button" class:on={subMode === 'income'} onclick={() => (subMode = 'income')}>{c.fig3Income}</button>
								</div>
							</div>
							<div class="dec-stage" dir="ltr">
								{#each deciles as row}
									{@const val = subMode === 'dinars' ? row.dinars : row.income}
									{@const hPct = Math.min(100, (val / 18) * 100)}
									<div class="dec-col">
										<span class="dec-n">{`${val.toFixed(2)}%`}</span>
										<div class="dec-well">
											<div class="dec-bar" class:rich={subMode === 'dinars'} class:poor={subMode === 'income'} style="height: {hPct}%"></div>
										</div>
										<span class="dec-l">{row.d}</span>
									</div>
								{/each}
							</div>
							<div class="fig-note">{subMode === 'dinars' ? c.fig3CapDinars : c.fig3CapIncome}</div>
						</figure>

					{:else if sec.id === 'sec-4'}
						<figure class="ed-fig">
							<figcaption class="fig-cap-top">{c.fig4Title}</figcaption>
							<div class="s4-grid">
								<div class="s4-pane">
									<svg viewBox="0 0 320 144" class="chart-svg" role="img" aria-label={c.fig4Title}>
										<line x1="42" x2="306" y1="26" y2="26" stroke="var(--border-subtle)" />
										<line x1="42" x2="306" y1="73" y2="73" stroke="var(--border-subtle)" />
										<line x1="42" x2="306" y1="120" y2="120" stroke="var(--border-subtle)" />
										<text x="6" y="30" class="ax">{'45%'}</text>
										<text x="6" y="77" class="ax">{'35%'}</text>
										<text x="6" y="124" class="ax">{'25%'}</text>
										<path d="M 64 34 L 166 44 L 272 60.3" fill="none" stroke="var(--text-muted)" stroke-width="2.1" stroke-dasharray="5 3" />
										<path d="M 64 106 L 166 76.8" fill="none" stroke="var(--basis-unsubstantiated)" stroke-width="2" stroke-dasharray="3 3" opacity="0.7" />
										<path d="M 166 76.8 L 272 33.5" fill="none" stroke="var(--basis-unsubstantiated)" stroke-width="2.8" />
										<circle cx="166" cy="76.8" r="3.4" fill="var(--basis-unsubstantiated)" />
										<circle cx="272" cy="33.5" r="3.8" fill="var(--basis-unsubstantiated)" />
										<circle cx="272" cy="60.3" r="3.8" fill="var(--text-muted)" />
										<circle cx="222" cy="54" r="4.5" fill="var(--accent)" />
										<text x="166" y="92" text-anchor="middle" class="ax">{'34.2%'}</text>
										<text x="272" y="21" text-anchor="middle" class="ax">{'43.4%'}</text>
										<text x="276" y="76" text-anchor="middle" class="ax">{'37.7%'}</text>
										<text x="64" y="137" text-anchor="middle" class="ax">{'2023 (est.)'}</text>
										<text x="166" y="137" text-anchor="middle" class="ax">{'2024'}</text>
										<text x="272" y="137" text-anchor="middle" class="ax">{'2025'}</text>
									</svg>
									<div class="s4-leg">
										<span class="c-red">{c.fig4Sec}</span>
										<span>{c.fig4Lend}</span>
									</div>
								</div>

								<div class="s4-pane">
									<div class="pill-row">
										{#each afrexDeals as d, idx}
											<button type="button" class:on={afrexIdx === idx} onclick={() => (afrexIdx = idx)}>{`${d.yr} (${d.headline})`}</button>
										{/each}
									</div>
									{#if selectedDeal.redacted}
										<div class="redact-note">{`${c.fig4Redacted} · ${selectedDeal.headline} (${selectedDeal.rate})`}</div>
									{:else}
										<div class="vault-track" dir="ltr">
											{#if selectedDeal.locked > 0}
												<div class="v-lock" style="width: {(selectedDeal.locked / selectedDeal.total) * 100}%">{`$${selectedDeal.locked}M`}</div>
											{/if}
											<div class="v-net" style="width: {(selectedDeal.net / selectedDeal.total) * 100}%">{`$${selectedDeal.net}M`}</div>
										</div>
										<div class="fig-note" dir="ltr">{`${selectedDeal.rate} · ${selectedDeal.eff}`}</div>
									{/if}
								</div>
							</div>
							<div class="fig-note causal-note">{c.fig4Causal}</div>
						</figure>
					{/if}

					<!-- FULL PAPER CONTENT (EVERY SUBSECTION, PARAGRAPH, LIST, AND TABLE) -->
					<div class="sec-body">
						{#each sec.blocks as blk, bi (bi)}
							{#if blk.t === 'h3'}
								<h3 class="sec-h3">{@render inlineText(blk.text)}</h3>
							{:else if blk.t === 'p'}
								{@const pClaims = claimsForParagraph(blk.text)}
								<p class="sec-p">
									{@render inlineText(blk.text)}
									{#each pClaims as cid}
										{@const cl = findClaim(cid)}
										{@const cKey = `${sec.id}-${bi}-${cid}`}
										{#if cl}
											{' '}<ClaimIndicator
												claim={cl}
												expanded={expandedInlineClaim === cKey}
												onclick={() => toggleInlineClaim(cKey)}
											/>
										{/if}
									{/each}
								</p>
								{#each pClaims as cid}
									{@const cl = findClaim(cid)}
									{@const cKey = `${sec.id}-${bi}-${cid}`}
									{#if cl && expandedInlineClaim === cKey}
										<div class="inline-claim-box">
											<ClaimExpansion
												claim={cl}
												sources={findSources(cl.sources as string[])}
												onclose={() => (expandedInlineClaim = null)}
											/>
										</div>
									{/if}
								{/each}
							{:else if blk.t === 'quote'}
								<blockquote class="sec-quote">{@render inlineText(blk.text)}</blockquote>
							{:else if blk.t === 'ul'}
								<ul class="sec-list">
									{#each blk.items as item}<li>{@render inlineText(item)}</li>{/each}
								</ul>
							{:else if blk.t === 'ol'}
								<ol class="sec-list">
									{#each blk.items as item}<li>{@render inlineText(item)}</li>{/each}
								</ol>
							{:else if blk.t === 'table'}
								<div class="tbl-wrap">
									<table class="paper-tbl">
										<thead>
											<tr>{#each blk.headers as h}<th>{@render inlineText(h)}</th>{/each}</tr>
										</thead>
										<tbody>
											{#each blk.rows as row}
												<tr>{#each row as cell}<td>{@render inlineText(cell)}</td>{/each}</tr>
											{/each}
										</tbody>
									</table>
								</div>
							{/if}
						{/each}
					</div>

					{#if interpBySection[sec.id]}
						{@const interp = findInterp(interpBySection[sec.id])}
						{#if interp}
							<div class="interp-slot">
								<InterpretationPanel {interp} />
							</div>
						{/if}
					{/if}
				</section>
			{/each}

			<!-- INTERACTIVE FORENSIC EVIDENCE LEDGER -->
			<section class="paper-sec" id="sec-ledger">
				<h2 class="sec-h2"><span class="sec-num" aria-hidden="true">{pad2(paperSections.length + 1)}</span>{c.ledgerTitle}</h2>
				<p class="sec-p muted">{c.ledgerSub.replace('{claims}', String(claimCount))}</p>
				<p class="ledger-top-link">
					<a
						class="ledger-sources-link"
						href="#sec-sources"
						onclick={(e) => { e.preventDefault(); jumpTo('sec-sources'); }}
					>{tf('media.fiscal.sources.ledgerLink', { sources: sourceCount })}</a>
				</p>

				<div class="ledger-bar">
					<input type="search" class="ledger-q" bind:value={ledgerQuery} placeholder={c.ledgerPlaceholder} />
					<div class="pill-row">
						{#each filters as f (f.id)}
							<button type="button" class:on={ledgerFilter === f.id} onclick={() => (ledgerFilter = f.id)}>{f.lbl}</button>
						{/each}
					</div>
				</div>

				<div class="ledger-box">
					{#each filteredClaims as claim (claim.id)}
						<div class="l-item">
							<button
								type="button"
								class="l-btn"
								aria-expanded={expandedLedgerRow === claim.id}
								onclick={() => (expandedLedgerRow = expandedLedgerRow === claim.id ? null : claim.id)}
							>
								<span class="l-id" dir="ltr">{claim.id}</span>
								<span class="l-g" data-g={claim.grade}>{gradeLabel(app.locale, claim.grade)}</span>
								<span class="l-t">{lang === 'ar' && claim.text.ar ? claim.text.ar : claim.text.en}</span>
							</button>
							{#if expandedLedgerRow === claim.id}
								<div class="l-exp">
									<ClaimExpansion
										{claim}
										sources={findSources(claim.sources as string[])}
										onclose={() => (expandedLedgerRow = null)}
									/>
								</div>
							{/if}
						</div>
					{/each}
				</div>

				<div class="subview-row">
					{#each c.subViews as sv}
						<a href={sv.href}>{sv.lbl}</a>
					{/each}
				</div>
			</section>

			<!-- FLAT PRIMARY-SOURCE APPENDIX -->
			<section class="paper-sec" id="sec-sources">
				<h2 class="sec-h2"><span class="sec-num" aria-hidden="true">{pad2(paperSections.length + 2)}</span>{tf('media.fiscal.sources.title', { sources: sourceCount })}</h2>
				<p class="sec-p muted">{tf('media.fiscal.sources.sub', { sources: sourceCount, claims: claimCount })}</p>
				<ol class="source-list">
					{#each sources.sources as s (s.id)}
						<li class="source-item" id={`source-${s.id}`}>
							<div class="source-meta">
								<span class="source-id" dir="ltr">{s.id}</span>
								{#if s.tier != null}
									<span class="source-tier">{tf('media.claim.tier', { n: s.tier })}</span>
								{/if}
								{#if s.date_consulted}
									<span class="source-date">{tf('media.fiscal.sources.consulted', { date: when(String(s.date_consulted)) })}</span>
								{/if}
							</div>
							{#if s.url}
								<a class="source-link" href={s.url} target="_blank" rel="noopener">
									{sourceCitation(s, app.locale)}
									<span class="ext-mark" aria-hidden="true">{'↗'}</span>
								</a>
							{:else}
								<span class="source-cite">{sourceCitation(s, app.locale)}</span>
							{/if}
						</li>
					{/each}
				</ol>
			</section>
		</article>
	</div>
</div>

<FiscalMachineReviews
	open={reviewsOpen}
	{lang}
	correctionTitle={c.correctionTitle}
	correctionBody={c.correctionBody}
	onclose={closeReviews}
/>

{#snippet inlineText(raw: string)}
	{#each parseInlineText(raw) as seg}
		{#if seg.t === 'strong'}<strong>{seg.v}</strong>
		{:else if seg.t === 'em'}<em>{seg.v}</em>
		{:else if seg.t === 'code'}<code dir="ltr">{seg.v}</code>
		{:else}{seg.v}{/if}
	{/each}
{/snippet}

<style>
	.paper-shell {
		width: 100%;
		height: 100%;
		overflow-y: auto;
		overflow-x: hidden;
		-webkit-overflow-scrolling: touch;
		background: var(--surface-base);
		color: var(--text-secondary);
		font-family: var(--font-read);
		font-size: var(--step-0);
	}
	/* The paper column is its own scroll container; lock it while the reviews
	   dialog is modal so the background cannot scroll behind the popup. */
	.paper-shell.reviews-open {
		overflow: hidden;
	}
	:global([dir='rtl']) .paper-shell {
		font-family: 'IBM Plex Sans Arabic', var(--font-read), sans-serif;
	}
	.top-progress {
		position: sticky;
		top: 0;
		z-index: 30;
		height: 2px;
		background: var(--accent);
		transition: width 0.1s linear;
	}
	.paper-layout {
		max-width: 1180px;
		margin: 0 auto;
		padding: 32px 24px 84px;
		display: grid;
		grid-template-columns: 236px minmax(0, 1fr);
		gap: 48px;
		align-items: start;
	}
	@media (max-width: 980px) {
		.paper-layout {
			grid-template-columns: 1fr;
			gap: 18px;
			padding: 20px 18px 72px;
		}
		.toc-rail { display: none; }
	}

	/* Quiet Sticky TOC */
	.toc-rail {
		position: sticky;
		top: 24px;
	}
	.toc-inner {
		display: flex;
		flex-direction: column;
		gap: 18px;
		border-inline-end: 1px solid var(--border-subtle);
		padding-inline-end: 18px;
	}
	.toc-kicker {
		font-family: var(--font-mono);
		font-size: 11px;
		letter-spacing: 0.1em;
		color: var(--text-faint);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	:global([dir='rtl']) .toc-kicker { letter-spacing: 0; }
	.toc-nav {
		display: flex;
		flex-direction: column;
		gap: 1px;
		counter-reset: toc;
	}
	.toc-item {
		display: flex;
		align-items: baseline;
		gap: 9px;
		border: none;
		background: transparent;
		text-align: start;
		font-family: var(--font-read);
		font-size: 13.5px;
		line-height: 1.45;
		color: var(--text-muted);
		padding: 5px 8px;
		border-inline-start: 2px solid transparent;
		cursor: pointer;
		counter-increment: toc;
	}
	.toc-item::before {
		content: counter(toc, decimal-leading-zero);
		flex: 0 0 auto;
		font-family: var(--font-mono);
		font-size: 10px;
		font-weight: 500;
		letter-spacing: 0.04em;
		color: var(--text-faint);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.toc-item:hover { color: var(--text-primary); }
	.toc-item:hover::before { color: var(--text-muted); }
	.toc-item.active {
		color: var(--text-primary);
		font-weight: 700;
		border-inline-start-color: var(--accent);
	}
	.toc-item.active::before { color: var(--accent); }
	.toc-files {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 12px;
		padding-top: 14px;
		border-top: 1px solid var(--border-subtle);
	}
	.toc-files a {
		font-family: var(--font-mono);
		font-size: 11.5px;
		padding: 4px 0;
		border: none;
		color: var(--text-muted);
		text-decoration: underline;
		text-decoration-color: var(--border-default);
		text-underline-offset: 0.22em;
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.toc-files a:hover {
		color: var(--text-primary);
		text-decoration-color: var(--accent);
	}
	.toc-files a.accent {
		color: var(--accent);
		text-decoration-color: var(--accent-border);
	}

	/* Compact in-flow contents control for phones and narrow tablets. Keeps the
	   reading-first column and adds no fixed chrome. */
	.mobile-toc {
		display: none;
		margin: 0 0 20px;
		border-top: 1px solid var(--border-default);
		border-bottom: 1px solid var(--border-default);
		background: transparent;
	}
	@media (max-width: 980px) {
		.mobile-toc { display: block; }
	}
	.mobile-toc summary {
		min-height: var(--touch, 44px);
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 12px;
		padding: 8px 2px;
		cursor: pointer;
		list-style: none;
		font-family: var(--font-mono);
		font-size: 12px;
		letter-spacing: 0.08em;
		color: var(--text-muted);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	:global([dir='rtl']) .mobile-toc summary { letter-spacing: 0; }
	.mobile-toc summary::-webkit-details-marker { display: none; }
	.mobile-toc summary::after { content: '▾'; font-size: 12px; }
	.mobile-toc[open] summary::after { content: '▴'; }
	.mobile-toc nav {
		display: flex;
		flex-direction: column;
		border-top: 1px solid var(--border-subtle);
	}
	.mobile-toc nav a {
		display: flex;
		align-items: center;
		min-height: var(--touch, 44px);
		padding: 8px 2px;
		border-bottom: 1px solid var(--border-subtle);
		border-inline-start: 2px solid transparent;
		color: var(--text-muted);
		font-family: var(--font-read);
		font-size: 14px;
		line-height: 1.4;
		text-decoration: none;
	}
	.mobile-toc nav a:last-child { border-bottom: none; }
	.mobile-toc nav a:hover,
	.mobile-toc nav a:focus-visible { color: var(--text-primary); }
	.mobile-toc nav a.active {
		color: var(--text-primary);
		font-weight: 700;
		border-inline-start-color: var(--accent);
	}

	/* Editorial Broadsheet Cover Header (no grid-paper backdrop or boxed bento) */
	.cover-hero {
		border-bottom: 1px solid var(--border-default);
		background: var(--surface-raised);
	}
	.cover-inner {
		max-width: 1180px;
		margin: 0 auto;
		padding: 38px 24px 0;
	}
	@media (max-width: 980px) {
		.cover-inner {
			padding: 24px 18px 0;
		}
	}
	.cover-kicker-row {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 4px 14px;
		margin-bottom: 12px;
	}
	.cover-date {
		font-family: var(--font-mono);
		font-size: 12px;
		color: var(--text-muted);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.cover-title {
		font-family: var(--font-display);
		font-size: clamp(34px, 4.6vw, 56px);
		line-height: 1.04;
		letter-spacing: -0.035em;
		font-weight: 700;
		color: var(--text-primary);
		margin: 0 0 16px;
		max-width: 22ch;
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	:global([dir='rtl']) .cover-title {
		font-family: 'IBM Plex Sans Arabic', sans-serif;
		letter-spacing: 0;
		line-height: 1.2;
		font-feature-settings: normal;
	}
	.cover-dek {
		font-family: var(--font-read);
		font-size: clamp(17px, 1.35vw, 20px);
		line-height: 1.55;
		color: var(--text-secondary);
		max-width: 58ch;
		margin: 0 0 24px;
		text-wrap: pretty;
	}
	:global([dir='rtl']) .cover-dek {
		font-family: 'IBM Plex Sans Arabic', sans-serif;
	}
	.cover-meta-row {
		display: flex;
		flex-direction: column;
		align-items: flex-start;
		gap: 14px;
		margin-bottom: 24px;
	}
	.cover-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 18px;
	}
	.cover-files {
		display: inline-flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 2px 14px;
	}
	.c-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-height: 36px;
		padding: 6px 2px;
		font-family: var(--font-mono);
		font-size: 12.5px;
		font-weight: 500;
		border: 1px solid transparent;
		border-radius: var(--r-xs);
		background: transparent;
		color: var(--text-secondary);
		text-decoration: none;
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.c-btn:hover {
		color: var(--text-primary);
	}
	.c-btn.solid {
		background: var(--text-primary);
		color: var(--surface-base);
		border-color: var(--text-primary);
		font-weight: 700;
		padding: 8px 16px;
		min-height: 40px;
	}
	.c-btn.solid:hover {
		background: var(--accent);
		border-color: var(--accent);
		color: var(--accent-text);
	}
	.c-btn.mono { font-family: var(--font-mono); font-size: 12px; }
	.c-btn.accent {
		border: none;
		color: var(--accent);
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-decoration-color: var(--accent-border);
		text-underline-offset: 0.24em;
		font-weight: 600;
	}
	.c-btn.accent:hover {
		color: var(--accent);
		text-decoration-thickness: 2px;
		text-decoration-color: var(--accent);
	}
	.c-btn.quiet {
		border: none;
		color: var(--text-muted);
		font-size: 12px;
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-decoration-color: var(--border-default);
		text-underline-offset: 0.24em;
	}
	.c-btn.quiet:hover {
		color: var(--text-primary);
		text-decoration-color: var(--accent);
	}
	@media (max-width: 680px), (pointer: coarse) {
		.c-btn,
		.c-btn.solid {
			min-height: var(--touch, 44px);
		}
	}

	/* Open broadsheet hairline stat strip */
	.cover-stats {
		display: grid;
		grid-template-columns: repeat(4, minmax(0, 1fr));
		border-top: 1px solid var(--border-default);
	}
	.cs-cell {
		padding: 14px 18px 18px;
		display: flex;
		flex-direction: column;
		gap: 3px;
		border-inline-start: 1px solid var(--border-subtle);
	}
	.cs-cell:first-child {
		padding-inline-start: 0;
		border-inline-start: none;
	}
	@media (max-width: 780px) {
		.cover-stats {
			grid-template-columns: repeat(2, minmax(0, 1fr));
		}
		.cs-cell {
			padding: 12px 12px 14px;
		}
		.cs-cell:nth-child(odd) {
			padding-inline-start: 0;
			border-inline-start: none;
		}
		.cs-cell:nth-child(n + 3) {
			border-top: 1px solid var(--border-subtle);
		}
	}
	.cs-k {
		font-family: var(--font-mono);
		font-size: 11px;
		line-height: 1.35;
		letter-spacing: 0.05em;
		color: var(--text-muted);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	:global([dir='rtl']) .cs-k { letter-spacing: 0; }
	.cs-v {
		font-family: var(--font-mono);
		font-size: clamp(18px, 4.1vw, 23px);
		font-weight: 600;
		letter-spacing: -0.01em;
		color: var(--text-primary);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.cs-s {
		font-family: var(--font-read);
		font-size: 13px;
		line-height: 1.4;
		color: var(--text-muted);
	}
	.edition-note {
		font-family: var(--font-read);
		font-size: 14px;
		line-height: 1.55;
		color: var(--text-muted);
		max-width: 56ch;
		margin: 0 0 14px;
	}
	.correction-note {
		max-width: 56ch;
		margin: 0 0 18px;
		border: none;
		border-top: 1px solid var(--border-subtle);
		border-bottom: 1px solid var(--border-subtle);
		background: transparent;
	}
	.cn-summary {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 10px;
		min-height: var(--touch, 44px);
		padding: 8px 0;
		cursor: pointer;
		list-style: none;
		border-radius: 0;
	}
	.cn-summary::-webkit-details-marker { display: none; }
	.cn-summary:hover .cn-title,
	.cn-summary:hover .cn-chevron { color: var(--accent); }
	.cn-summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
	.cn-title {
		font-family: var(--font-mono);
		font-size: 12px;
		font-weight: 600;
		letter-spacing: 0.03em;
		color: var(--text-secondary);
		font-feature-settings: 'calt' 1, 'cv01' 1;
		text-align: start;
	}
	:global([dir='rtl']) .cn-title { letter-spacing: 0; }
	.cn-chevron {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: var(--text-muted);
		transition: transform 160ms ease, color 160ms ease;
	}
	.cn-chevron svg { display: block; }
	.correction-note[open] .cn-chevron { transform: rotate(90deg); }
	:global([dir='rtl']) .cn-chevron { transform: scaleX(-1); }
	:global([dir='rtl']) .correction-note[open] .cn-chevron { transform: scaleX(-1) rotate(90deg); }
	.cn-body {
		margin: 0;
		padding: 0 0 14px;
		font-family: var(--font-read);
		font-size: 14px;
		line-height: 1.6;
		color: var(--text-secondary);
	}
	.cn-entry + .cn-entry {
		margin-top: 12px;
		padding-top: 12px;
		border-top: 1px solid var(--border-subtle);
	}
	.cn-entry-title {
		margin: 0 0 6px;
		font-family: var(--font-mono);
		font-size: 11.5px;
		font-weight: 700;
		letter-spacing: 0.04em;
		color: var(--text-primary);
		font-feature-settings: 'calt' 1, 'cv01' 1;
		text-align: start;
	}
	:global([dir='rtl']) .cn-entry-title { letter-spacing: 0; }
	.cn-entry-body {
		margin: 0;
	}
	.cn-link {
		color: var(--accent);
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-underline-offset: 0.16em;
	}
	.cn-link:hover,
	.cn-link:focus-visible {
		text-decoration-thickness: 2px;
	}

	/* Evidence key: the summary already maps each grade letter to its word, and
	   the full definitions stay one disclosure away. */
	.evidence-key {
		max-width: 100%;
		margin: 0 0 28px;
		padding: 0;
		border: none;
		border-top: 1px solid var(--border-subtle);
		border-bottom: 1px solid var(--border-subtle);
		background: transparent;
	}
	.ek-summary {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px 16px;
		min-height: var(--touch, 44px);
		padding: 9px 0;
		cursor: pointer;
		list-style: none;
	}
	.ek-summary::-webkit-details-marker { display: none; }
	.ek-summary:hover .ek-chevron { color: var(--accent); }
	.ek-summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
	.ek-title {
		flex: 0 0 auto;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0.1em;
		text-transform: uppercase;
		color: var(--text-muted);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	:global([dir='rtl']) .ek-title { letter-spacing: 0; }
	.ek-legend {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 4px 16px;
		flex: 1 1 280px;
	}
	.ek-chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		font-family: var(--font-read);
		font-size: 13.5px;
		line-height: 1.35;
		color: var(--text-secondary);
		white-space: nowrap;
	}
	.ek-chip .ek-dot { margin-top: 0; }
	.ek-chip .ek-bang { margin-top: 0; }
	.ek-chevron {
		flex-shrink: 0;
		display: inline-flex;
		align-items: center;
		justify-content: center;
		color: var(--text-muted);
		transition: transform 160ms ease, color 160ms ease;
	}
	.ek-chevron svg { display: block; }
	.evidence-key[open] .ek-chevron { transform: rotate(90deg); }
	:global([dir='rtl']) .ek-chevron { transform: scaleX(-1); }
	:global([dir='rtl']) .evidence-key[open] .ek-chevron { transform: scaleX(-1) rotate(90deg); }
	.ek-list {
		list-style: none;
		margin: 0;
		padding: 12px 0 14px;
		display: flex;
		flex-direction: column;
		gap: 7px;
	}
	.ek-item {
		display: flex;
		align-items: flex-start;
		gap: 9px;
		font-family: var(--font-read);
		font-size: 13.5px;
		line-height: 1.52;
		color: var(--text-secondary);
	}
	.ek-dot {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		flex-shrink: 0;
		margin-top: 6px;
	}
	.ek-dot.documented { background: var(--basis-documented); }
	.ek-dot.reported { background: var(--basis-reported); }
	.ek-dot.unsubstantiated { background: var(--basis-unsubstantiated); }
	.ek-bang {
		flex-shrink: 0;
		margin-top: 4px;
		width: 13px;
		height: 13px;
		border-radius: 50%;
		display: inline-grid;
		place-items: center;
		font-family: var(--font-mono);
		font-size: 9px;
		font-weight: 700;
		color: var(--basis-unsubstantiated);
		background: color-mix(in oklch, var(--basis-unsubstantiated) 22%, var(--surface-sunken));
		border: 1px solid color-mix(in oklch, var(--basis-unsubstantiated) 35%, transparent);
	}
	.ek-explainer {
		margin-top: 2px;
		padding-top: 9px;
		border-top: 1px solid var(--border-subtle);
		color: var(--text-muted);
	}
	.ek-info {
		flex-shrink: 0;
		margin-top: 4px;
		width: 13px;
		height: 13px;
		border-radius: 50%;
		display: inline-grid;
		place-items: center;
		font-family: var(--font-mono);
		font-size: 8px;
		font-weight: 700;
		line-height: 1;
		color: var(--text-faint);
		border: 1px solid var(--border-strong);
	}

	/* Main Reading Column */
	.paper-main {
		max-width: 780px;
		min-width: 0;
	}
	.paper-kicker {
		font-family: var(--font-mono);
		font-size: 11.5px;
		letter-spacing: 0.09em;
		color: var(--accent);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}

	/* Paper Sections */
	.paper-sec {
		padding-bottom: 46px;
		margin-bottom: 46px;
		border-bottom: 1px solid var(--border-subtle);
	}
	.paper-sec:last-child { border-bottom: none; }
	.sec-h2 {
		font-family: var(--font-display);
		font-size: clamp(23px, 2.3vw, 29px);
		line-height: 1.22;
		letter-spacing: -0.02em;
		font-weight: 700;
		color: var(--text-primary);
		max-width: 44ch;
		margin: 0 0 20px;
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.sec-num {
		display: block;
		margin-bottom: 7px;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0.1em;
		color: var(--accent);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	:global([dir='rtl']) .sec-num { letter-spacing: 0; }
	.sec-h3 {
		font-family: var(--font-read);
		font-size: 21px;
		line-height: 1.32;
		font-weight: 700;
		letter-spacing: normal;
		max-width: 56ch;
		margin: 34px 0 12px;
		color: var(--text-primary);
		font-feature-settings: normal;
	}
	.sec-p {
		font-family: var(--font-read);
		font-size: var(--step-0);
		line-height: 1.74;
		max-width: 56ch;
		margin: 0 0 20px;
		color: var(--text-secondary);
		font-feature-settings: normal;
		text-wrap: pretty;
		overflow-wrap: anywhere;
	}
	.sec-p :global(strong),
	.sec-list :global(strong),
	.paper-tbl :global(strong),
	.takeaway-box :global(strong) {
		font-weight: 700;
		color: var(--text-primary);
	}
	:global([dir='rtl']) .sec-h2,
	:global([dir='rtl']) .sec-h3,
	:global([dir='rtl']) .sec-p,
	:global([dir='rtl']) .sec-list,
	:global([dir='rtl']) .sec-quote,
	:global([dir='rtl']) .takeaway-box p,
	:global([dir='rtl']) .edition-note,
	:global([dir='rtl']) .cn-body,
	:global([dir='rtl']) .ek-item,
	:global([dir='rtl']) .toc-item,
	:global([dir='rtl']) .mobile-toc nav a,
	:global([dir='rtl']) .source-link,
	:global([dir='rtl']) .source-cite,
	:global([dir='rtl']) .l-t {
		font-family: 'IBM Plex Sans Arabic', sans-serif;
		letter-spacing: 0;
		font-feature-settings: normal;
	}
	.sec-p.muted { color: var(--text-muted); font-size: 15px; }
	.sec-p :global(code),
	.sec-list :global(code),
	.paper-tbl :global(code) {
		font-family: var(--font-mono);
		font-size: 0.85em;
		padding: 0.08em 0.3em;
		border-radius: var(--r-xs);
		background: var(--surface-raised);
		color: var(--text-primary);
		unicode-bidi: isolate;
		overflow-wrap: anywhere;
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.sec-list {
		font-family: var(--font-read);
		font-size: var(--step-0);
		line-height: 1.72;
		max-width: 56ch;
		padding-inline-start: 22px;
		margin: 0 0 22px;
		color: var(--text-secondary);
		overflow-wrap: anywhere;
	}
	.sec-list li { margin-bottom: 10px; }
	.sec-list li::marker { color: var(--text-muted); }
	.sec-quote {
		font-family: var(--font-read);
		font-size: var(--step-0);
		line-height: 1.7;
		max-width: 54ch;
		margin: 24px 0;
		padding: 14px 18px;
		border-inline-start: 2px solid var(--accent);
		background: var(--surface-panel);
		color: var(--text-secondary);
		font-style: italic;
	}

	/* Plain-English standfirst: the one paragraph a general reader should not
	   miss, kept unboxed and led by the reading face in primary ink. */
	.takeaway-box {
		max-width: 56ch;
		margin: 0 0 26px;
		padding-block: 2px;
		padding-inline-start: 16px;
		padding-inline-end: 0;
		border: none;
		border-inline-start: 2px solid var(--accent);
		background: transparent;
	}
	.tk-lbl {
		display: block;
		font-family: var(--font-mono);
		font-size: 11px;
		font-weight: 600;
		letter-spacing: 0.1em;
		color: var(--text-muted);
		margin-bottom: 5px;
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	:global([dir='rtl']) .tk-lbl { letter-spacing: 0; }
	.takeaway-box p {
		margin: 0;
		font-family: var(--font-read);
		font-size: 17px;
		line-height: 1.6;
		color: var(--text-primary);
	}

	/* Print-Journal Tables */
	.tbl-wrap {
		width: 100%;
		overflow-x: auto;
		margin: 24px 0 30px;
		border-top: 1.5px solid var(--text-primary);
		border-bottom: 1.5px solid var(--text-primary);
	}
	.paper-tbl {
		width: 100%;
		border-collapse: collapse;
		font-family: var(--font-read);
		font-size: 14px;
		line-height: 1.5;
		color: var(--text-secondary);
	}
	.paper-tbl th {
		text-align: start;
		font-family: var(--font-mono);
		font-size: 11.5px;
		font-weight: 600;
		color: var(--text-muted);
		padding: 10px 12px;
		border-bottom: 1px solid var(--border-subtle);
		background: var(--surface-panel);
		font-feature-settings: 'calt' 1, 'cv01' 1;
		letter-spacing: 0.02em;
	}
	:global([dir='rtl']) .paper-tbl th { letter-spacing: 0; }
	.paper-tbl td {
		padding: 10px 12px;
		border-bottom: 1px solid var(--border-subtle);
		vertical-align: top;
		overflow-wrap: anywhere;
	}
	.paper-tbl tr:last-child td { border-bottom: none; }

	/* Whisper-Quiet Interactive Figures */
	.ed-fig {
		margin: 26px 0 34px;
		padding: 18px 20px;
		border: 1px solid var(--border-subtle);
		border-top: 2px solid var(--border-strong);
		background: var(--surface-panel);
	}
	@media (max-width: 680px) {
		.ed-fig { padding: 14px 12px; }
	}
	.fig-head-row {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 10px;
		margin-bottom: 12px;
	}
	.fig-cap-top {
		font-family: var(--font-mono);
		font-size: 12.5px;
		font-weight: 600;
		letter-spacing: 0.02em;
		color: var(--text-primary);
		margin-bottom: 12px;
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	:global([dir='rtl']) .fig-cap-top { letter-spacing: 0; }
	.fig-note {
		margin-top: 12px;
		font-family: var(--font-read);
		font-size: 14px;
		line-height: 1.55;
		color: var(--text-muted);
	}
	.causal-note {
		padding-top: 10px;
		border-top: 1px solid var(--border-subtle);
	}
	.pill-row {
		display: flex;
		flex-wrap: wrap;
		gap: 6px;
	}
	.pill-row button {
		min-height: 32px;
		font-family: var(--font-mono);
		font-size: 12px;
		padding: 6px 11px;
		border: 1px solid var(--border-subtle);
		border-radius: var(--r-xs);
		background: var(--surface-raised);
		color: var(--text-muted);
		cursor: pointer;
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.pill-row button:hover { color: var(--text-primary); border-color: var(--border-strong); }
	.pill-row button.on {
		background: var(--accent);
		color: var(--accent-text);
		border-color: var(--accent);
		font-weight: 600;
	}
	@media (max-width: 680px), (pointer: coarse) {
		.pill-row button { min-height: var(--touch, 44px); }
	}

	/* Sec 1 Calibrated Board */
	.stress-controls {
		display: flex;
		flex-direction: column;
		gap: 8px;
		margin-bottom: 14px;
	}
	.sc-row {
		display: flex;
		flex-wrap: wrap;
		justify-content: space-between;
		align-items: center;
		gap: 8px;
		font-family: var(--font-read);
		font-size: 14.5px;
		color: var(--text-primary);
	}
	.sc-row label { font-family: var(--font-read); }
	.sc-row label strong { font-family: var(--font-mono); font-size: 13px; }
	.sc-sub { color: var(--text-muted); font-family: var(--font-read); font-size: 14px; }
	input[type='range'] { width: 100%; accent-color: var(--accent); }
	.cb-board {
		border: 1px solid var(--border-subtle);
		background: var(--surface-base);
	}
	.cb-ruler {
		display: grid;
		grid-template-columns: repeat(4, 1fr);
		padding: 6px 12px;
		border-bottom: 1px solid var(--border-subtle);
		font-family: var(--font-mono);
		font-size: 10.5px;
		color: var(--text-faint);
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.cb-ruler span:nth-child(2),
	.cb-ruler span:nth-child(3) { text-align: center; }
	.cb-ruler span:nth-child(4) { text-align: right; }
	.cb-list {
		display: grid;
		grid-template-columns: 1fr;
		gap: 1px;
		background: var(--border-subtle);
	}
	.cb-row {
		background: var(--surface-base);
		padding: 9px 12px;
		display: flex;
		flex-direction: column;
		gap: 5px;
	}
	.cb-top {
		display: flex;
		justify-content: space-between;
		align-items: baseline;
		gap: 8px;
		font-family: var(--font-read);
		font-size: 13.5px;
		color: var(--text-primary);
	}
	.cb-lbl { display: inline-flex; align-items: center; gap: 6px; }
	.hatch {
		width: 10px;
		height: 10px;
		display: inline-block;
		background: repeating-linear-gradient(135deg, var(--text-faint) 0 2px, transparent 2px 4px);
		box-shadow: inset 0 0 0 1px var(--border-subtle);
	}
	.cb-num { font-family: var(--font-mono); font-size: 13px; font-feature-settings: 'calt' 1, 'cv01' 1; }
	.cb-bars {
		position: relative;
		height: 14px;
		display: flex;
		flex-direction: column;
		justify-content: center;
		gap: 2px;
		background-image: linear-gradient(to right, color-mix(in oklch, var(--border-subtle) 65%, transparent) 1px, transparent 1px);
		background-size: 33.33% 100%;
	}
	.b-past { height: 3px; background: var(--text-faint); opacity: 0.45; }
	.b-stress { height: 5px; background: var(--accent); transition: width 0.25s ease; }
	.b-stress.hot { background: var(--basis-unsubstantiated); }
	.b-mark { position: absolute; top: 0; bottom: 0; width: 1.5px; background: var(--text-primary); opacity: 0.5; }

	/* Sec 2 Line Chart */
	.readout-strip {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 14px;
		font-family: var(--font-mono);
		font-size: 12.5px;
		margin-bottom: 8px;
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.c-red { color: var(--basis-unsubstantiated); }
	.c-acc { color: var(--accent); }
	.c-grn { color: var(--basis-documented); }
	.c-mut { color: var(--text-muted); }
	.chart-svg { width: 100%; height: auto; display: block; }
	.ax { font-family: var(--font-mono); font-size: 11px; fill: var(--text-muted); }
	.hit { cursor: pointer; }

	/* Sec 3 Flipper */
	.dec-stage {
		display: grid;
		grid-template-columns: repeat(10, minmax(0, 1fr));
		gap: 7px;
		height: 185px;
		align-items: end;
		padding: 12px 4px 6px;
		border-bottom: 1px solid var(--border-subtle);
	}
	.dec-col { height: 100%; display: flex; flex-direction: column; align-items: center; gap: 4px; }
	.dec-well { flex: 1; width: 100%; display: flex; align-items: flex-end; justify-content: center; }
	.dec-bar { width: 72%; transition: height 0.4s ease, background 0.25s ease; }
	.dec-bar.rich { background: var(--basis-unsubstantiated); }
	.dec-bar.poor { background: var(--basis-documented); }
	.dec-n, .dec-l { font-family: var(--font-mono); font-size: 11px; color: var(--text-muted); }
	@media (max-width: 680px) {
		.dec-stage { gap: 4px; }
		.dec-n, .dec-l { font-size: 10px; }
	}

	/* Sec 4 Grid */
	.s4-grid {
		display: grid;
		grid-template-columns: 1fr 1fr;
		gap: 18px;
		align-items: center;
	}
	@media (max-width: 680px) { .s4-grid { grid-template-columns: 1fr; } }
	.s4-pane { display: flex; flex-direction: column; gap: 10px; }
	.s4-leg { display: flex; flex-direction: column; gap: 3px; font-family: var(--font-read); font-size: 13px; line-height: 1.45; color: var(--text-muted); }
	.vault-track { height: 30px; display: flex; font-family: var(--font-mono); font-size: 11.5px; font-weight: 600; }
	.v-lock { background: var(--basis-unsubstantiated); color: #fff; display: flex; align-items: center; justify-content: center; }
	.v-net { background: var(--basis-documented); color: #fff; display: flex; align-items: center; justify-content: center; }
	.redact-note {
		padding: 12px;
		border: 1px dashed var(--basis-unsubstantiated);
		font-family: var(--font-mono);
		font-size: 12px;
		color: var(--basis-unsubstantiated);
	}

	.interp-slot {
		margin-top: 24px;
		max-width: 56ch;
	}
	.inline-claim-box {
		max-width: 56ch;
		margin: 8px 0 20px;
	}

	/* Forensic Ledger */
	.ledger-bar {
		display: flex;
		flex-wrap: wrap;
		gap: 10px;
		justify-content: space-between;
		align-items: center;
		margin-bottom: 14px;
	}
	.ledger-q {
		flex: 1;
		min-width: 220px;
		min-height: 40px;
		padding: 9px 12px;
		border: 1px solid var(--border-default);
		border-radius: var(--r-xs);
		background: var(--surface-panel);
		color: var(--text-primary);
		font-family: var(--font-read);
		font-size: 15px;
	}
	.ledger-q:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
	.ledger-top-link { margin: 0 0 14px; }
	.ledger-sources-link {
		font-family: var(--font-mono);
		font-size: 12.5px;
		color: var(--accent);
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-decoration-color: var(--accent-border);
		text-underline-offset: 0.18em;
		border-bottom: none;
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.ledger-sources-link:hover,
	.ledger-sources-link:focus-visible {
		text-decoration-thickness: 2px;
		text-decoration-color: var(--accent);
		background: color-mix(in oklch, var(--accent) 10%, transparent);
	}
	.ledger-box {
		border-top: 1.5px solid var(--text-primary);
		border-bottom: 1.5px solid var(--text-primary);
	}
	.l-item { border-bottom: 1px solid var(--border-subtle); }
	.l-item:last-child { border-bottom: none; }
	.l-btn {
		width: 100%;
		border: none;
		background: transparent;
		text-align: start;
		padding: 12px 8px;
		display: grid;
		grid-template-columns: 52px 176px minmax(0, 1fr);
		gap: 12px;
		cursor: pointer;
		color: var(--text-primary);
	}
	.l-btn:hover { background: var(--surface-panel); }
	.l-id { font-family: var(--font-mono); font-size: 12.5px; font-weight: 600; color: var(--accent); font-feature-settings: 'calt' 1, 'cv01' 1; }
	.l-g { font-family: var(--font-mono); font-size: 12px; color: var(--text-muted); }
	.l-g[data-g='documented'] { color: var(--basis-documented); }
	.l-g[data-g='reported'] { color: var(--basis-reported); }
	.l-g[data-g='unsubstantiated'] { color: var(--basis-unsubstantiated); }
	.l-t {
		min-width: 0;
		font-family: var(--font-read);
		font-size: 15px;
		line-height: 1.54;
		color: var(--text-secondary);
		overflow-wrap: anywhere;
	}
	.l-exp { padding: 0 8px 16px; }
	@media (max-width: 680px), (pointer: coarse) {
		.ledger-q { min-height: var(--touch, 44px); }
	}

	/* Phone ledger rows stack to full width instead of holding the three-column
	   desktop grid that squeezed the claim text into ~180px. */
	@media (max-width: 680px) {
		.l-btn {
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-areas: 'id grade' 'text text';
			row-gap: 6px;
			padding: 12px 8px;
			min-height: var(--touch, 44px);
		}
		.l-id { grid-area: id; }
		.l-g { grid-area: grade; text-align: end; }
		.l-t { grid-area: text; }
		.l-exp { padding: 0 0 14px; }
	}

	/* Flat sources appendix */
	.source-list {
		list-style: none;
		max-width: 56ch;
		margin: 0;
		padding: 0;
		border-top: 1.5px solid var(--text-primary);
	}
	.source-item {
		padding: 14px 0;
		border-bottom: 1px solid var(--border-subtle);
		display: flex;
		flex-direction: column;
		gap: 6px;
	}
	.source-meta {
		display: flex;
		flex-wrap: wrap;
		align-items: baseline;
		gap: 5px 12px;
		font-family: var(--font-mono);
		font-size: 12px;
		color: var(--text-muted);
	}
	.source-id { color: var(--accent); font-weight: 600; }
	.source-tier { color: var(--text-muted); }
	.source-date { color: var(--text-muted); }
	.source-link {
		font-family: var(--font-read);
		font-size: 15.5px;
		line-height: 1.55;
		color: var(--accent);
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-decoration-color: var(--accent-border);
		text-underline-offset: 0.18em;
		border-bottom: none;
		word-break: break-word;
	}
	.source-link:hover,
	.source-link:focus-visible {
		text-decoration-thickness: 2px;
		text-decoration-color: var(--accent);
		background: color-mix(in oklch, var(--accent) 10%, transparent);
	}
	.source-link .ext-mark {
		display: inline-block;
		margin-inline-start: 0.28em;
		font-family: var(--font-mono);
		font-size: 0.9em;
		line-height: 1;
	}
	.source-cite {
		font-family: var(--font-read);
		font-size: 15.5px;
		line-height: 1.55;
		color: var(--text-secondary);
	}

	.subview-row {
		margin-top: 24px;
		display: flex;
		flex-wrap: wrap;
		gap: 4px 18px;
	}
	.subview-row a {
		display: inline-flex;
		align-items: center;
		min-height: 36px;
		font-family: var(--font-mono);
		font-size: 12.5px;
		color: var(--accent);
		text-decoration: underline;
		text-decoration-thickness: 1px;
		text-decoration-color: var(--accent-border);
		text-underline-offset: 0.18em;
		padding: 6px 0;
		border: none;
		font-feature-settings: 'calt' 1, 'cv01' 1;
	}
	.subview-row a:hover {
		text-decoration-thickness: 2px;
		text-decoration-color: var(--accent);
	}
	@media (max-width: 680px), (pointer: coarse) {
		.subview-row a { min-height: var(--touch, 44px); }
	}
</style>

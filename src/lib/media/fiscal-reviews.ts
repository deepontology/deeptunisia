/**
 * Fiscal Machine public reviews: Reddit 216 and Mohamed El Masmoudi.
 *
 * The public text lives here so the reviews popup and the cover credit read the
 * same strings in all three site locales. The full Arabic review is reproduced
 * verbatim below, with only the opening greeting and final signature removed
 * because the reviewer name is already in the header.
 */

export type FiscalReviewLang = "en" | "fr" | "ar";

export interface FiscalReviewsCopy {
	reviewerCredit: string;
	triggerLabel: string;
	dialogTitle: string;
	closeLabel: string;
	redditName: string;
	redditRole: string;
	redditDate: string;
	redditSummary: string;
	redditToggle: string;
	redditDetailsLabel: string;
	redditDetailsHref: string;
	mohamedRole: string;
	mohamedToggle: string;
	authorNoteLabel: string;
	authorNoteBefore: string;
	authorNoteLink: string;
	authorNoteAfter: string;
	wordingTitle: string;
	wordingBody: string;
	changelogLink: string;
	tagsLabel: string;
}

export const FISCAL_REVIEWS_TEXT: Record<FiscalReviewLang, FiscalReviewsCopy> = {
	en: {
		reviewerCredit: "a Reddit user code named \"Reddit 216\" (public correction review, 16 Dec 2026)",
		triggerLabel: "Read reviews (2)",
		dialogTitle: "Reviews (2)",
		closeLabel: "Close reviews",
		redditName: "Reddit 216",
		redditRole: "Reddit user · Public correction review",
		redditDate: "16 Dec 2026",
		redditSummary: "This public correction review flagged the missing standalone April 2023 Afreximbank facility and pointed us to ARP Finance Committee Report No. 85563. We verified the report and corrected the record in v1.2 to four facilities totaling USD 2.20B committed.",
		redditToggle: "Read full correction review",
		redditDetailsLabel: "Correction details and Afreximbank record",
		redditDetailsHref: "/media/the-fiscal-machine#sec-4",
		mohamedRole: "Finance & Economy Creator · Reviewed Dec 2026",
		mohamedToggle: "Read full review",
		authorNoteLabel: "Author note",
		authorNoteBefore: "After this review we tightened the BCT securities wording: 43.4% is the share of the total securities portfolio in Net Banking Income in 2025, of which state bonds are part, not a sovereign-only share. See the ",
		authorNoteLink: "changelog",
		authorNoteAfter: ".",
		wordingTitle: "Correction v1.3 (17 December 2026)",
		wordingBody: "Following a public review by Mohamed El Masmoudi (Finance & Economy Creator), we tightened the wording on the 2025 bank income crossover across the site and paper: the 43.4% figure is the share of the total securities portfolio in Net Banking Income, of which state bonds are part, not a sovereign-only share.",
		changelogLink: "changelog",
		tagsLabel: "Review topics",
	},
	fr: {
		reviewerCredit: "un utilisateur de Reddit sous le nom de code « Reddit 216 » (relecture publique de correction, 16 déc. 2026)",
		triggerLabel: "Lire les avis (2)",
		dialogTitle: "Avis (2)",
		closeLabel: "Fermer les avis",
		redditName: "Reddit 216",
		redditRole: "Utilisateur de Reddit · Relecture publique de correction",
		redditDate: "16 déc. 2026",
		redditSummary: "Cette relecture publique de correction a signalé la facilité Afreximbank autonome manquante d'avril 2023 et nous a indiqué le rapport de la commission des finances de l'ARP n° 85563. Nous avons vérifié ce rapport et corrigé le dossier en v1.2 à quatre facilités totalisant 2,20 Md$ engagés.",
		redditToggle: "Lire la relecture complète",
		redditDetailsLabel: "Détails de la correction et dossier Afreximbank",
		redditDetailsHref: "/media/the-fiscal-machine#sec-4",
		mohamedRole: "Créateur de contenu finance et économie · Relu en déc. 2026",
		mohamedToggle: "Lire l'avis complet",
		authorNoteLabel: "Note de l'auteur",
		authorNoteBefore: "Après cet avis, nous avons précisé la formulation sur les titres de la BCT : 43,4 % est la part de l'ensemble du portefeuille-titres dans le produit net bancaire en 2025, dont les obligations de l'État font partie, et non une part souveraine exclusive. Voir le ",
		authorNoteLink: "journal des corrections",
		authorNoteAfter: ".",
		wordingTitle: "Correction v1.3 (17 décembre 2026)",
		wordingBody: "À la suite d'un avis public de Mohamed El Masmoudi (créateur de contenu finance et économie), nous avons précisé la formulation sur le croisement des revenus bancaires de 2025 sur le site et dans le document : le chiffre de 43,4 % est la part de l'ensemble du portefeuille-titres dans le produit net bancaire, dont les obligations de l'État font partie, et non une part souveraine exclusive.",
		changelogLink: "journal des corrections",
		tagsLabel: "Thèmes de l’avis",
	},
	ar: {
		reviewerCredit: "مستخدم ريديت يحمل الاسم الرمزي «Reddit 216» (مراجعة تصحيح علنية، 16 ديسمبر 2026)",
		triggerLabel: "اقرأ المراجعات (2)",
		dialogTitle: "المراجعات (2)",
		closeLabel: "إغلاق المراجعات",
		redditName: "Reddit 216",
		redditRole: "مستخدم ريديت · مراجعة تصحيح علنية",
		redditDate: "16 ديسمبر 2026",
		redditSummary: "سجّلت هذه المراجعة العلنية للتصحيح غياب التسهيل المنفصل المستقل لأفريكسيمبنك المؤرخ في أفريل 2023، ولفتت انتباهنا إلى تقرير لجنة المالية بمجلس نواب الشعب عدد 85563. تحققنا من التقرير وصحّحنا السجل في النسخة 1.2 إلى أربعة تسهيلات بقيمة متعاقد عليها تبلغ 2.20 مليار دولار.",
		redditToggle: "اقرأ مراجعة التصحيح كاملة",
		redditDetailsLabel: "تفاصيل التصحيح وسجل أفريكسيمبنك",
		redditDetailsHref: "/media/the-fiscal-machine#sec-4",
		mohamedRole: "منشئ محتوى في المالية والاقتصاد · روجعت في ديسمبر 2026",
		mohamedToggle: "اقرأ المراجعة كاملة",
		authorNoteLabel: "ملاحظة المؤلف",
		authorNoteBefore: "بعد هذه المراجعة دققنا صياغة الأوراق المالية للبنك المركزي: 43.4% هي حصة محفظة الأوراق المالية الكل في الناتج البنكي الصافي لسنة 2025، وسندات الدولة جزء منها، وليست حصة سيادية وحدها. راجع ",
		authorNoteLink: "سجل التصحيحات",
		authorNoteAfter: ".",
		wordingTitle: "تصحيح النسخة 1.3 (17 ديسمبر 2026)",
		wordingBody: "بعد مراجعة علنية من محمد المصمودي (منشئ محتوى في المالية والاقتصاد)، دققنا صياغة تقاطع مداخيل البنوك لسنة 2025 في الموقع والورقة: نسبة 43.4% هي حصة محفظة الأوراق المالية الكل في الناتج البنكي الصافي، وسندات الدولة جزء منها، وليست حصة سيادية وحدها.",
		changelogLink: "سجل التصحيحات",
		tagsLabel: "محاور المراجعة",
	},
};

export const MOHAMED_EL_MASMOUDI = {
	name: "Mohamed El Masmoudi",
	handle: "@mohamed_masmoudii",
	url: "https://www.instagram.com/mohamed_masmoudii/",
	quoteAr: "كي نبّهكم شكون لتقرير لجنة المالية على قروض أفريكسيم بنك، رجعتوا للوثيقة... وخلّيتوا القارئ يفهم وين تبدّلت الحسبة وعلاش. التفاصيل هاذي هي اللي تخلّيني نعطيكم الثقة في خدمتكم ونعرف كيفاش نرجع نثبّت في الأرقام بيدي.",
	quoteEn: "“When someone pointed you to the Finance Committee report on Afreximbank’s loans, you went back to the document... and let the reader understand where the math changed and why. Details like this are what give me confidence in your work, and show me how to go back and verify the numbers myself.”",
	tags: ["Methodology", "BCT Data", "Follow-up", "Policy pitch"],
	fullReview: [
		"أولاً، يعطيكم الصحة على الخدمة والمجهود المبذول في التحقيق. حبيت نشارك معاكم شوية ملاحظات وأفكار جاتني وأنا نقرى فيه، سواء على مستوى المضمون الاقتصادي أو طريقة تقديم المعلومة.",
		"عجبتني في تحقيقكم الحاجة هذي بالذات. إنو كي نبّهكم شكون لتقرير لجنة المالية على قروض أفريكسيم بنك، رجعتوا للوثيقة، وتبيّن اللي فما قرض مستقلّ في 2023 ما تحسبش في النسخة الأولى ياخي صحّحتوا العدد من ثلاثة قروض لأربعة، وخلّيتوا القارئ يفهم وين تبدّلت الحسبة وعلاش. التفاصيل هاذي هي اللي تخلّيني نعطيكم الثقة في خدمتكم ونعرف كيفاش نرجع نثبّت في الأرقام بيدي.",
		"و بالنسبة ليلي، أقوى سؤال طرحتوه هو كيفاش تونس واصلت تخلّص ديونها للخارج من غير ما يدخل برنامج صندوق النقد حيّز التنفيذ، وشكون تحمّل الكلفة في الداخل… السياحة وتحويلات التوانسة بالخارج دخّلوا الدوفيز للبلاد، وفي نفس الوقت الخزينة زادت عوّلت على البنوك التونسية وعلى البنك المركزي باش تدبّر الدينارات اللي تستحقّهم. وهوني فمّا تفصيل يستاهل يتفسّر للناس. في 2027، العجز المبرمج قرابة 14.6 مليار دينار، أمّا الخزينة يلزمها تدبّر قرابة 28.1 مليار، خاطر عندها زادة ديون قديمة جا وقت ترجيعها. الفرق بين الرقمين وحدو يفسّر علاش الدولة تلقى روحها كلّ عام تلوّج على تمويل جديد.",
		"أما في حكاية البنوك، عندي ملاحظة تنجّم تزيد تدقّق الفكرة. حسب التقرير السنوي للبنك المركزي، الـ43.4% هي حصّة محفظة الأوراق المالية الكلّ من الناتج البنكي الصافي في 2025، وسندات الدولة جزء منها. اللي نحب نشوفو بحذا الرقم هذا هو وضعية مول معمل حبّ يشري ماكينة. قداش من مؤسّسة طلبت قرض تجهيز وتقبلتلها المطالب؟ وقدّاش من مؤسّسة أجّلت الاستثمار من أصلو؟ هكّا نقرّبوا أكثر للإجابة على سؤالكم على \"تأثير تسليف الدولة على تمويل الاقتصاد\" بالطبيعة هذا كان متاح.",
		"وأقرب جزء لحياة المواطن، في رأيي، هو الربط بين السميغ وقفّة الدار. حسب حسابتكم، السميغ متاع 48 ساعة كان يشري في معدّل أوّل عشرة شهور من 2026 ماكلة أقلّ بقرابة الربع مقارنة بمعدّل 2015. هوني نفهم زادة علاش ترتيب إصلاح الدعم مهمّ. الدار اللي تستهلك أكثر تنجم تستنفع بقيمة أكثر من الدعم و أنا من تجربتي الشخصية نرى في محلات الملاوي يستهلكو في الفارينة المدعمة… كيف كيف المطاعم فاش قام تستهلك في المواد المدعمة و القهاوي ياخذو في الحليب المدعم.. و المشكل إنو الكميات اللي يستهلكوها راهي بالحق تتجاوز أضعاف ما يستهلكه المواطن العادي",
		"المفروض يصير رفع الدعم و يُقدم كمنحة لمحدودي الدخل (و بالطبيعة هذا مجرد رأي)",
		"وعجبتني الزاوية متاع الوقت. الدين عندو نهار خلاص معروف، أمّا تصليح السكّة باش الفسفاط يوصل للميناء، ولا تدخيل مشروع طاقة ينقّص من التوريد، ياخو سنين. يهمّني نشوفكم ترجعوا للملف هذا بعد عام وتتبّعوا شنوّة تبدّل بالحق. قداش فسفاط وصل وتصدّر؟ قداش نقصت الحاجة لتوريد الطاقة؟ وقدّاش من خدمة قارّة خلقتها المشاريع اللي تموّلت؟",
		"أخيرا و ليس آخرا نقترح نعملو مقارنة مع المغرب. اللي في تقديرات 2027، من كلّ مية درهم تدخل للميزانية قبل الاقتراض، قرابة 91 جاية من الضرائب زادة (كيفنا). أمافي 2025، الاستثمار الثابت متاع الدولة والخواص مثّل قرابة 28% من حجم الاقتصاد في المغرب مقابل 15.4% في تونس. الفرق هذا بيدو يستاهل تحقيق. ونحب نشوفو يبدأ من زوز معامل يخدموا في نفس القطاع، واحد في تونس وواحد في المغرب. من نهار كلّ واحد يطلب تمويل لماكينة جديدة، لنهار توصلو الماكينة من الميناء ويبدأ ينتج بيها، وين بالضبط يربح الوقت ووين يخسرو؟ هكّا نكمّلوا السؤال اللي فتحتوه. بعد ما فهمنا شكون يموّل الدولة، نفهموا زادة شنوّة تنجم تعمل الدولة باش اللي يخلّص الضريبة اليوم ينجم يكبّر ويخدّم غدوة.",
		"مرة أخرى، يعطيكم الصحة على الخدمة. نتمنّى الملاحظات والمقترحات هاذي تكون إضافة للنقاش،",
	]
} as const;

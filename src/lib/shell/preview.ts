/**
 * Pages that write their own preview tags.
 *
 * The share shells, the police study page, the Citizen Budget study page, the
 * introduction and the Fiscal Machine pages set a title, a canonical link and
 * a card in their own markup. Everywhere else the frame supplies the default
 * card. A path test, so the frame that decides costs no data.
 */
export function ownsPreviewTags(pathname: string): boolean {
	return /^\/(share\/|research\/police\/?$|research\/citizen-budget\/?$|introduction\/?$|media\/the-fiscal-machine(?:\/article)?\/?$)/.test(pathname);
}

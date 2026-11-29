/**
 * Section titles typed as a bold line on their own ("<p><strong>Photo Booths We Offer</strong></p>") look like
 * headings to people but not to Google or AI search. When the page is shown, they become real <h2> headings.
 * The saved text is not changed.
 */
export function promoteBoldHeadings(html: string | null | undefined) {
  return String(html || '').replace(/<p>\s*<strong>([^<]{3,90}?)<\/strong>\s*<\/p>/gi, (_m, t: string) => {
    const text = t.trim();
    // a full sentence is emphasis, not a title
    if (/[.!]$/.test(text) && !/\?$/.test(text)) return _m;
    // a question (often in an FAQ block) becomes a smaller heading; a section title becomes a main heading
    return /\?$/.test(text) ? `<h3>${text}</h3>` : `<h2>${text.replace(/:$/, '')}</h2>`;
  });
}

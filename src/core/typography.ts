/**
 * Typography a model does not copy back, folded where a document is parsed so every quote check
 * can stay exact: no-break and fixed-width spaces (U+00A0, U+2000–200A, U+202F, U+205F) become a
 * space, curly quotes (U+201C–201E, U+2018–2019) straight ones. Dashes and the ellipsis stay.
 * Applied to the formats reviewers upload (PDF, DOCX, DOC, HWP, HWPX), not to Markdown or text.
 */
const FOLD = new Map<string, string>([..."   ", ...Array.from({ length: 11 }, (_, i) => String.fromCharCode(0x2000 + i))]
  .map(c => [c, " "] as [string, string]).concat([["“", '"'], ["”", '"'], ["„", '"'], ["‘", "'"], ["’", "'"]]));
export const foldTypography = (text: string) => text.replace(/[  -   “-„‘’]/g, c => FOLD.get(c)!);

/**
 * The text Python's html.parser.HTMLParser (3.11.15) hands to handle_data when fed a string once
 * and never closed, as reference_review._Plain uses it for Crossref abstracts; and html.unescape.
 * Tags, comments, declarations and processing instructions are dropped; RAWTEXT elements (script,
 * style, ...) keep their text unescaped; text the parser would still wait on (an unterminated tag,
 * a trailing "&name" without a terminator) is never handed over, as without close().
 */
import { compile } from "./compat/regex.ts";
import { cpLength, cpOffset, strip, utf16Offset } from "./compat/text.ts";
import { HTML5, INVALID_CHARREFS, INVALID_CODEPOINTS } from "./html-entities.ts";

const CHARREF = compile("&(#[0-9]+;?|#[xX][0-9a-fA-F]+;?|[^\\t\\n\\f <&#;]{1,32};?)");
const INVALID = new Set(INVALID_CODEPOINTS);

function replaceCharref(s: string): string {
  if (s[0] === "#") {
    const hex = s[1] === "x" || s[1] === "X", digits = s.slice(hex ? 2 : 1).replace(/;+$/, "");
    const big = BigInt(hex ? "0x" + digits : digits), num = big > 0x10ffffn ? Infinity : Number(big);
    if (Object.hasOwn(INVALID_CHARREFS, String(num))) return INVALID_CHARREFS[String(num)];
    if ((num >= 0xd800 && num <= 0xdfff) || num > 0x10ffff) return "�";
    if (INVALID.has(num)) return "";
    return String.fromCodePoint(num);
  }
  if (Object.hasOwn(HTML5, s)) return HTML5[s];
  // The longest matching name, as the standard defines it.
  const cps = Array.from(s);
  for (let x = cps.length - 1; x > 1; x--) {
    const head = cps.slice(0, x).join("");
    if (Object.hasOwn(HTML5, head)) return HTML5[head] + cps.slice(x).join("");
  }
  return "&" + s;
}

/** html.unescape. */
export function unescape(s: string): string {
  if (!s.includes("&")) return s;
  return CHARREF.sub(m => replaceCharref(m.group(1)!), s);
}

const STARTTAG_OPEN = compile("<[a-zA-Z]"), ENDTAG_OPEN = compile("</[a-zA-Z]");
const COMMENT_CLOSE = compile("--!?>"), COMMENT_ABRUPT_CLOSE = compile("-?>"), PI_CLOSE = compile(">");
const TAGFIND = compile("([a-zA-Z][^\\t\\n\\r\\f />]*)(?:[\\t\\n\\r\\f ]|/(?!>))*");
// attrfind_tolerant and locatetagend, written out of their re.VERBOSE form (a class keeps its space).
const ATTRFIND = compile("((?<=['\"\\t\\n\\r\\f /])[^\\t\\n\\r\\f />][^\\t\\n\\r\\f /=>]*)"
  + "([\\t\\n\\r\\f ]*=[\\t\\n\\r\\f ]*('[^']*'|\"[^\"]*\"|(?!['\"])[^>\\t\\n\\r\\f ]*))?(?:[\\t\\n\\r\\f ]|/(?!>))*");
const LOCATE_TAGEND = compile("[a-zA-Z][^\\t\\n\\r\\f />]*[\\t\\n\\r\\f /]*"
  + "(?:(?<=['\"\\t\\n\\r\\f /])[^\\t\\n\\r\\f />][^\\t\\n\\r\\f /=>]*"
  + "(?:[\\t\\n\\r\\f ]*=[\\t\\n\\r\\f ]*(?:'[^']*'|\"[^\"]*\"|(?!['\"])[^>\\t\\n\\r\\f ]*))?[\\t\\n\\r\\f /]*)*>?");
const AMP_END = compile("[\\t\\n\\r\\f ;]");
const CDATA_CONTENT = ["script", "style", "xmp", "iframe", "noembed", "noframes"], RCDATA_CONTENT = ["textarea", "title"];

/** Every handle_data argument of HTMLParser().feed(data), in order. */
export function htmlData(raw: string): string[] {
  const parts: string[] = [];
  let cdata: string | null = null, escapable = true, interesting = compile("[&<]");
  const n = raw.length;
  const setCdata = (elem: string, canEscape: boolean) => {
    cdata = elem.toLowerCase(); escapable = canEscape;
    // re.IGNORECASE | re.ASCII: only ASCII letters fold.
    interesting = cdata === "plaintext" ? compile("\\Z")
      : compile("</" + [...cdata].map(c => `[${c}${c.toUpperCase()}]`).join("") + "(?=[\\t\\n\\r\\f />])");
  };
  const clearCdata = () => { interesting = compile("[&<]"); cdata = null; escapable = true; };
  const bogusComment = (i: number) => { const pos = raw.indexOf(">", i + 2); return pos < 0 ? -1 : pos + 1; };
  const comment = (i: number) => {
    const m = COMMENT_CLOSE.search(raw, i + 4) ?? COMMENT_ABRUPT_CLOSE.match(raw, i + 4);
    return m ? m.end() : -1;
  };
  const declaration = (i: number) => {
    if (raw.startsWith("<!--", i)) return comment(i);
    if (raw.startsWith("<![CDATA[", i)) { const j = raw.indexOf("]]>", i + 9); return j < 0 ? -1 : j + 3; }
    if (raw.slice(i, i + 9).toLowerCase() === "<!doctype") { const gt = raw.indexOf(">", i + 9); return gt < 0 ? -1 : gt + 1; }
    if (raw.startsWith("<![", i)) { const j = raw.indexOf(">", i + 3); return j < 0 ? -1 : j + 1; }
    return bogusComment(i);
  };
  const startTag = (i: number) => {
    const end = LOCATE_TAGEND.match(raw, i + 1)!.end();
    if (raw[end - 1] !== ">") return -1;
    const name = TAGFIND.match(raw, i + 1)!;
    let k = name.end();
    const tag = name.group(1)!.toLowerCase();
    while (k < end) {
      const m = ATTRFIND.match(raw, k);
      if (!m) break;
      k = m.end();
    }
    const rest = strip(raw.slice(k, end));
    if (rest !== ">" && rest !== "/>") { parts.push(raw.slice(i, end)); return end; }
    if (rest !== "/>") {
      if (CDATA_CONTENT.includes(tag) || tag === "plaintext") setCdata(tag, false);
      else if (RCDATA_CONTENT.includes(tag)) setCdata(tag, true);
    }
    return end;
  };
  const endTag = (i: number) => {
    if (raw.indexOf(">", i + 2) < 0) return -1;
    if (!ENDTAG_OPEN.match(raw, i)) return raw.slice(i + 2, i + 3) === ">" ? i + 3 : bogusComment(i);
    const end = LOCATE_TAGEND.match(raw, i + 2)!.end();
    if (raw[end - 1] !== ">") return -1;
    clearCdata();
    return end;
  };
  let i = 0;
  while (i < n) {
    let j: number;
    if (!cdata) {
      j = raw.indexOf("<", i);
      if (j < 0) {
        // A reference cut at the end may continue in a later feed: Python waits for it.
        const from = utf16Offset(raw, Math.max(cpOffset(raw, i), cpLength(raw) - 34));
        const amp = raw.lastIndexOf("&");
        if (amp >= from && amp >= i && !AMP_END.search(raw, amp)) break;
        j = n;
      }
    } else {
      const m = interesting.search(raw, i);
      if (!m) break;
      j = m.start();
    }
    if (i < j) parts.push(escapable ? unescape(raw.slice(i, j)) : raw.slice(i, j));
    i = j;
    if (i === n) break;
    // Only "<" is reached here: outside RAWTEXT the scan stops at "<", inside it at "</name".
    let k: number;
    if (STARTTAG_OPEN.match(raw, i)) k = startTag(i);
    else if (raw.startsWith("</", i)) k = endTag(i);
    else if (raw.startsWith("<!--", i)) k = comment(i);
    else if (raw.startsWith("<?", i)) { const m = PI_CLOSE.search(raw, i + 2); k = m ? m.end() : -1; }
    else if (raw.startsWith("<!", i)) k = declaration(i);
    else if (i + 1 < n) { parts.push("<"); k = i + 1; }
    else break;
    if (k < 0) break;
    i = k;
  }
  return parts;
}

import { commentScanner } from "./md.mjs";

// A small HTML tokenizer: text, tags with attributes (quoted values may contain ">"), comments and raw-text elements (script, style).
// Tokens carry source offsets: { t: "text"|"tag"|"skip", s, e, name, close, selfClosed, attrs: [{ name, value, pos }] }. selfClosed: a "/>" tag in svg/math content, which closes at once.
const TAG_NAME = /<(\/?)([a-zA-Z][^\s/>]*)/y, ATTR_NAME = /[^\s=>/]+/y, UNQUOTED = /[^\s>]*/y; // sticky: matched in place, never on a cut-off copy
const FOREIGN_TEXT = new Set(["text", "tspan", "textpath", "title", "desc", "mi", "mo", "mn", "ms", "mtext"]); // foreign elements whose text a reader sees
const INTEGRATION = new Set(["foreignobject", "desc", "title", "mi", "mo", "mn", "ms", "mtext"]); // their children are HTML elements
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
export function tokenizeHtml(src) {
  const toks = [], n = src.length, cEnd = commentScanner(src), fstack = []; let i = 0, textFrom = 0, foreign = 0; // foreign: depth of open <svg>/<math> elements (foreign content, where "/>" closes any tag)
  const flush = (to) => { if (to > textFrom) toks.push({ t: "text", s: textFrom, e: to }); };
  while (i < n) {
    const lt = src.indexOf("<", i); if (lt < 0) break;
    i = lt;
    if (src.startsWith("<!--", i)) { flush(i); const e = cEnd(i); i = e < 0 ? n : e; toks.push({ t: "skip", s: lt, e: i, c: true }); textFrom = i; continue; }
    // HTML spec: <![CDATA[ opens a CDATA section only when the current element is in foreign content (svg/math); it runs to "]]>" and is literal text. In HTML content it is a bogus comment that ends at the first ">".
    if (fstack.length && !fstack.at(-1).html && src.startsWith("<![CDATA[", i)) {
      flush(i); const from = i + 9, e = src.indexOf("]]>", from), to = e < 0 ? n : e; i = e < 0 ? n : e + 3;
      toks.push({ t: "skip", s: lt, e: from });
      if (to > from) toks.push(FOREIGN_TEXT.has(fstack.at(-1).name) ? { t: "text", s: from, e: to, raw: true } : { t: "skip", s: from, e: to });
      if (i > to) toks.push({ t: "skip", s: to, e: i });
      textFrom = i; continue;
    }
    if (/^<[!?]/.test(src.slice(i, i + 2))) { flush(i); const e = src.indexOf(">", i); i = e < 0 ? n : e + 1; toks.push({ t: "skip", s: lt, e: i }); textFrom = i; continue; }
    TAG_NAME.lastIndex = i; const m = TAG_NAME.exec(src); // sticky: the whole name is read, at any length
    if (!m) { i++; continue; } // a bare "<" is text
    flush(i);
    const tok = { t: "tag", s: i, name: m[2].toLowerCase(), close: !!m[1], attrs: [] }; i += m[0].length;
    let slash = false;
    for (;;) {
      slash = false; while (i < n && /[\s/]/.test(src[i])) { slash = src[i] === "/"; i++; }
      if (i >= n) break;
      if (src[i] === ">") { i++; break; }
      ATTR_NAME.lastIndex = i; const an = ATTR_NAME.exec(src), apos = i;
      if (!an) { i++; continue; }
      i += an[0].length; while (i < n && /\s/.test(src[i])) i++;
      let value = "", vpos = i;
      if (src[i] === "=") {
        i++; while (i < n && /\s/.test(src[i])) i++;
        vpos = i + (src[i] === '"' || src[i] === "'" ? 1 : 0);
        if (src[i] === '"' || src[i] === "'") { const q = src[i], e = src.indexOf(q, i + 1); value = src.slice(i + 1, e < 0 ? n : e); i = e < 0 ? n : e + 1; }
        else { UNQUOTED.lastIndex = i; const v = UNQUOTED.exec(src); value = v[0]; i += v[0].length; } // an unquoted value runs to whitespace or ">", at any length
      }
      tok.attrs.push({ name: an[0].toLowerCase(), value, pos: apos, vpos });
    }
    tok.e = i; toks.push(tok); textFrom = i;
    // HTML spec: in foreign content (inside <svg>/<math>) a self-closing tag is closed; in HTML content "/>" on a non-void element is ignored, so <script/> still opens a script.
    const selfClosed = slash && src[i - 1] === ">" && src[i - 2] === "/";
    if (tok.name === "svg" || tok.name === "math") { if (tok.close) foreign = Math.max(0, foreign - 1); else if (!selfClosed) foreign++; }
    tok.selfClosed = !tok.close && selfClosed && (foreign > 0 || tok.name === "svg" || tok.name === "math"); // closed at once: it never opens a subtree
    // the open elements inside svg/math: a child of an integration point (foreignObject, desc, title, MathML text elements) is HTML again, except a nested svg/math
    if (foreign > 0 || tok.name === "svg" || tok.name === "math") {
      if (tok.close) { const k = fstack.findLastIndex((x) => x.name === tok.name); if (k >= 0) fstack.length = k; }
      else if (!tok.selfClosed && !VOID.has(tok.name)) { const p = fstack.at(-1), root = tok.name === "svg" || tok.name === "math"; fstack.push({ name: tok.name, html: !root && !!p && (p.html || INTEGRATION.has(p.name)) }); }
    }
    if (selfClosed && foreign > 0) continue;
    // an svg title is foreign content, not RCDATA.
    // textarea is RCDATA: its content runs to the matching end tag and is literal field text (a comment-shaped sequence in it is visible), so it is one text token.
    if (!tok.close && (tok.name === "textarea" || tok.name === "title") && !(foreign > 0 && fstack.at(-1)?.name === tok.name && !fstack.at(-1).html)) { const end = new RegExp("</" + tok.name + "(?=[\\s/>])", "gi"); end.lastIndex = i; const e = end.exec(src)?.index ?? -1, to = e < 0 ? n : e; if (to > i) toks.push({ t: "text", s: i, e: to }); i = to; textFrom = i; }
    // xmp is RAWTEXT (visible, no character references) and runs to its end tag; plaintext is RAWTEXT to the end of the file and has no end tag. A comment-shaped sequence in either is visible text.
    if (!tok.close && tok.name === "plaintext") { if (n > i) toks.push({ t: "text", s: i, e: n, raw: true }); i = n; textFrom = i; }
    if (!tok.close && tok.name === "xmp") { const end = new RegExp("</xmp(?=[\\s/>])", "gi"); end.lastIndex = i; const e = end.exec(src)?.index ?? -1, to = e < 0 ? n : e; if (to > i) toks.push({ t: "text", s: i, e: to, raw: true }); i = to; textFrom = i; }
    if (!tok.close && (tok.name === "script" || tok.name === "style" || tok.name === "iframe")) { const end = new RegExp("</" + tok.name + "(?=[\\s/>])", "gi"); end.lastIndex = i; const e = end.exec(src)?.index ?? -1, to = e < 0 ? n : e; if (to > i) toks.push({ t: "skip", s: i, e: to }); i = to; textFrom = i; }
  }
  flush(n);
  return toks;
}

// Offsets of the real comment tokens in an HTML source. A directive counts only at the start of one of these (not in an attribute value, textarea text or a larger comment); check.mjs and strip-invisible.mjs share this.
export const htmlCommentStarts = (src) => new Set(tokenizeHtml(src).filter((t) => t.c).map((t) => t.s));

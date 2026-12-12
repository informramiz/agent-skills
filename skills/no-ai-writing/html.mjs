import { commentScanner } from "./md.mjs";

// A small HTML tokenizer: text, tags with attributes (quoted values may contain ">"), comments and raw-text elements (script, style).
// Tokens carry source offsets: { t: "text"|"tag"|"skip", s, e, name, close, selfClosed, attrs: [{ name, value, pos }] }. selfClosed: a "/>" tag in svg/math content, which closes at once.
// HTML whitespace is tab, line feed, form feed, carriage return and space only: a no-break space, U+3000, U+2028 and a vertical tab are ordinary characters in a name or an unquoted value.
const TAG_NAME = /<(\/?)([a-zA-Z][^\t\n\f\r />]*)/y, ATTR_NAME = /[^\t\n\f\r =>/]+/y, UNQUOTED = /[^\t\n\f\r >]*/y; // sticky: matched in place, never on a cut-off copy
const WS = /[\t\n\f\r ]/, WS_SLASH = /[\t\n\f\r /]/;
const FOREIGN_TEXT = new Set(["text", "tspan", "textpath", "title", "desc", "mi", "mo", "mn", "ms", "mtext"]); // foreign elements whose text a reader sees
// Start tags that end foreign content (the WHATWG tree-construction list); font does so only with a color, face or size attribute. An end tag </p> or </br> does too.
const BREAKOUT = new Set(["b", "big", "blockquote", "body", "br", "center", "code", "dd", "div", "dl", "dt", "em", "embed", "h1", "h2", "h3", "h4", "h5", "h6", "head", "hr", "i", "img", "li", "listing", "menu", "meta", "nobr", "ol", "p", "pre", "ruby", "s", "small", "span", "strong", "strike", "sub", "sup", "table", "tt", "u", "ul", "var"]);
const MATH_TEXT = new Set(["mi", "mo", "mn", "ms", "mtext"]);
// An integration point: "html" (children are HTML elements: svg foreignObject, desc, title; annotation-xml with a text/html or application/xhtml+xml encoding) or "mtext" (a MathML text element: HTML children, except mglyph and malignmark).
const integration = (ns, name, attrs) => ns === "svg" ? (name === "foreignobject" || name === "desc" || name === "title" ? "html" : null)
  : ns === "math" ? (MATH_TEXT.has(name) ? "mtext" : name === "annotation-xml" && attrs.some((a) => a.name === "encoding" && /^(?:text\/html|application\/xhtml\+xml)$/i.test(a.value)) ? "html" : null) : null;
// Whether a start tag is read by the foreign-content rules, given the current element: not under an HTML element or an integration point (annotation-xml also hands a start <svg> to the HTML rules).
const foreignRules = (cur, name) => !!cur && !cur.html && cur.ip !== "html" && !(cur.ip === "mtext" && name !== "mglyph" && name !== "malignmark") && !(cur.ns === "math" && cur.name === "annotation-xml" && name === "svg");
const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
export function tokenizeHtml(src) {
  const toks = [], n = src.length, cEnd = commentScanner(src), fstack = [], openN = new Map(); let i = 0, textFrom = 0; // openN: how many open elements carry each name, so an end tag with no open element of its name is ignored without a search
  const popTo = (k) => { while (fstack.length > k) { const x = fstack.pop(); openN.set(x.name, openN.get(x.name) - 1); } };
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
    let slash = false; const names = new Set();
    for (;;) {
      slash = false; while (i < n && WS_SLASH.test(src[i])) { slash = src[i] === "/"; i++; }
      if (i >= n) break;
      if (src[i] === ">") { i++; break; }
      ATTR_NAME.lastIndex = i; const an = ATTR_NAME.exec(src), apos = i;
      if (!an) { i++; continue; }
      i += an[0].length; while (i < n && WS.test(src[i])) i++;
      let value = "", vpos = i;
      if (src[i] === "=") {
        i++; while (i < n && WS.test(src[i])) i++;
        vpos = i + (src[i] === '"' || src[i] === "'" ? 1 : 0);
        if (src[i] === '"' || src[i] === "'") { const q = src[i], e = src.indexOf(q, i + 1); value = src.slice(i + 1, e < 0 ? n : e); i = e < 0 ? n : e + 1; }
        else { UNQUOTED.lastIndex = i; const v = UNQUOTED.exec(src); value = v[0]; i += v[0].length; } // an unquoted value runs to whitespace or ">", at any length
      }
      const aname = an[0].toLowerCase(); // a repeated attribute name is a parse error and the first one wins: later ones are dropped
      if (!names.has(aname)) { names.add(aname); tok.attrs.push({ name: aname, value, pos: apos, vpos }); }
    }
    tok.e = i; toks.push(tok); textFrom = i;
    // HTML spec: in foreign content (inside <svg>/<math>) a self-closing tag is closed; in HTML content "/>" on a non-void element is ignored, so <script/> still opens a script.
    const selfSlash = slash && src[i - 1] === ">" && src[i - 2] === "/", { name } = tok;
    // fstack: the open elements from the outermost svg/math down, each with its namespace (ns) and integration point kind (ip). A child of an integration point is an HTML element.
    let foreignMode = !tok.close && foreignRules(fstack.at(-1), name);
    // a breakout tag (or an end tag </p>, </br>) leaves foreign content: the open foreign elements are closed (tok.breakout counts them) and the tag is read as HTML
    if ((foreignMode && (BREAKOUT.has(name) || (name === "font" && tok.attrs.some((a) => a.name === "color" || a.name === "face" || a.name === "size")))) || (tok.close && (name === "p" || name === "br"))) {
      let k = 0; while (fstack.length && !fstack.at(-1).html && !fstack.at(-1).ip) { popTo(fstack.length - 1); k++; }
      if (k) tok.breakout = k;
      foreignMode = false;
    }
    const ns = tok.close ? null : foreignMode ? fstack.at(-1).ns : name === "svg" || name === "math" ? name : "html";
    tok.ns = ns; // "svg" or "math" for a start tag read as foreign content, "html" otherwise (null on an end tag)
    tok.selfClosed =!tok.close && selfSlash && ns !== "html"; // closed at once: it never opens a subtree
    if (tok.close) { if (openN.get(name) > 0) popTo(fstack.findLastIndex((x) => x.name === name)); }
    else if (!tok.selfClosed && !VOID.has(name) && (fstack.length || ns !== "html")) { fstack.push({ name, ns, html: ns === "html", ip: integration(ns, name, tok.attrs) }); openN.set(name, (openN.get(name) || 0) + 1); }
    if (tok.selfClosed) continue;
    // an svg title is foreign content, not RCDATA.
    // textarea is RCDATA: its content runs to the matching end tag and is literal field text (a comment-shaped sequence in it is visible), so it is one text token.
    if (!tok.close && (tok.name === "textarea" || tok.name === "title") && ns === "html") { const end = new RegExp("</" + tok.name + "(?=[\\t\\n\\f\\r />])", "gi"); end.lastIndex = i; const e = end.exec(src)?.index ?? -1, to = e < 0 ? n : e; if (to > i) toks.push({ t: "text", s: i, e: to }); i = to; textFrom = i; }
    // xmp is RAWTEXT (visible, no character references) and runs to its end tag; plaintext is RAWTEXT to the end of the file and has no end tag. A comment-shaped sequence in either is visible text.
    if (!tok.close && tok.name === "plaintext") { if (n > i) toks.push({ t: "text", s: i, e: n, raw: true }); i = n; textFrom = i; }
    if (!tok.close && tok.name === "xmp") { const end = new RegExp("</xmp(?=[\\t\\n\\f\\r />])", "gi"); end.lastIndex = i; const e = end.exec(src)?.index ?? -1, to = e < 0 ? n : e; if (to > i) toks.push({ t: "text", s: i, e: to, raw: true }); i = to; textFrom = i; }
    if (!tok.close && (tok.name === "script" || tok.name === "style" || tok.name === "iframe")) { const end = new RegExp("</" + tok.name + "(?=[\\t\\n\\f\\r />])", "gi"); end.lastIndex = i; const e = end.exec(src)?.index ?? -1, to = e < 0 ? n : e; if (to > i) toks.push({ t: "skip", s: i, e: to }); i = to; textFrom = i; }
  }
  flush(n);
  return toks;
}

// Offsets of the real comment tokens in an HTML source. A directive counts only at the start of one of these (not in an attribute value, textarea text or a larger comment); check.mjs and strip-invisible.mjs share this.
export const htmlCommentStarts = (src) => new Set(tokenizeHtml(src).filter((t) => t.c).map((t) => t.s));

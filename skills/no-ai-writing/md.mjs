// no-ai-writing: one small markdown tokenizer, shared by the scanner and the CLI.
// A single left-to-right pass finds, in this order of precedence: code fences (line-anchored, CRLF-aware), inline code spans, HTML comments,
// angle-bracket autolinks and link reference definitions. A second pass over the text between those finds links: inline `[t](dest)`, full `[t][id]`,
// collapsed `[t][]` and shortcut `[t]` (the last three only when a definition with that label exists).
// Everything inside a code span or fence is code, so a comment delimiter there is never a comment, and a backtick inside a comment is never code.
// Returns source offsets only; the caller decides what to mask. Node built-ins only.

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
// The delimiter parser every fence consumer shares. A row is judged without its trailing carriage return, so LF, CRLF and mixed files agree.
export const fenceOpen = (row) => { const m = FENCE_OPEN.exec(row.replace(/\r$/, "")); return m && !(m[1][0] === "`" && m[2].includes("`")) ? { ch: m[1][0], n: m[1].length } : null; };
export const fenceClose = (row, f) => { const c = FENCE_CLOSE.exec(row.replace(/\r$/, "")); return !!c && c[1][0] === f.ch && c[1].length >= f.n; };

const NEXT = /[\\`<\n]/g;
// the one quote-aware tag tokenizer (shared with tells.mjs): a "<!--" inside a quoted attribute value is not a comment opener.
export const TAG_ATTRS = `(?:[^<>"']|"[^"]*"|'[^']*')*`;
const HTML_TAG = new RegExp(`</?[A-Za-z][A-Za-z0-9-]*(?:[ \\t\\r\\n]${TAG_ATTRS})?/?>`, "y");
const AUTOLINK = /<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*|[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)*)>/y;
const DEF = /^ {0,3}\[(?!\^)([^\]\n]{1,300})\]:[ \t]*(<[^>\n]*>|\S+)(?:[ \t]+("[^"\n]*"|'[^'\n]*'|\([^)\n]*\)))?[ \t]*$/;
const INLINE = /\([ \t]*(?:\n[ \t]*)?(<[^<>\n]*>|[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)(?:[ \t\n]+("[^"]*"|'[^']*'|\([^)]*\)))?[ \t\n]*\)/y;
const LABEL = /\[([^\[\]]*)\]/y;
const BLANK = /\n[ \t]*\r?\n/g;
const indW = (r) => { let w = 0; for (const ch of r) { if (ch === " ") w++; else if (ch === "\t") w += 4 - (w % 4); else break; } return w; };
export const norm = (l) => l.trim().replace(/\s+/g, " ").toLowerCase();

// `](<dest>)`, `]( <dest>)` or `](` + newline + `<dest>)`: an angle-bracket destination owned by a complete inline link is not a standalone autolink (the inline parser's own grammar decides).
// `[t](dest "title <!-- x -->")`: the opener at i sits inside a complete inline link's destination or title (the inline grammar decides).
const BLANK_ANY = /\n[ \t]*\r?\n/;
// HTML comment end per the HTML spec: `<!-->` and `<!--->` are complete (empty) comments, and `--!>` closes a comment like `-->` does.
// commentScanner(text) returns end(i): the offset just past the comment that opens at i (a "<!--"), or -1 when it never closes. A failed search is remembered, so a run of unclosed openers stays linear.
const CEND = /--!?>/g;
export function commentScanner(text) {
  let none = Infinity;
  return (i) => {
    if (text.startsWith(">", i + 4)) return i + 5;
    if (text.startsWith("->", i + 4)) return i + 6;
    if (i >= none) return -1;
    CEND.lastIndex = i + 4; const m = CEND.exec(text);
    if (!m) { none = i; return -1; }
    return m.index + m[0].length;
  };
}
// 1-based line number of offset i in s (what s.slice(0, i).split("\n").length gives), by binary search over a cached table of line starts.
const LINE_TABLES = new Map();
export function lineNumber(s, i) {
  if (i < 0) return s.slice(0, i).split("\n").length;
  let t = LINE_TABLES.get(s);
  if (!t) { t = [0]; for (let p = s.indexOf("\n"); p >= 0; p = s.indexOf("\n", p + 1)) t.push(p + 1); LINE_TABLES.set(s, t); if (LINE_TABLES.size > 8) LINE_TABLES.delete(LINE_TABLES.keys().next().value); }
  let lo = 0, hi = t.length - 1, r = 0; while (lo <= hi) { const mid = (lo + hi) >> 1; if (t[mid] <= i) { r = mid; lo = mid + 1; } else hi = mid - 1; }
  return r + 1;
}
// ls: sorted offsets of every "](" in the text, so "the nearest one before i" is a binary search instead of a backwards scan.
function lastLink(ls, i) { let lo = 0, hi = ls.length - 1, r = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (ls[mid] <= i) { r = ls[mid]; lo = mid + 1; } else hi = mid - 1; } return r; }
function inInline(text, i, ls) {
  const k = lastLink(ls, i); if (k < 0 || i - k > 2000 || BLANK_ANY.test(text.slice(k, i))) return false;
  INLINE.lastIndex = k + 1; const m = INLINE.exec(text);
  return !!m && k + 1 + m[0].length > i;
}
function inlineDest(text, i) {
  let k = i - 1; while (k >= 0 && (text[k] === " " || text[k] === "\t" || text[k] === "\n" || text[k] === "\r")) k--;
  if (k < 1 || text[k] !== "(" || text[k - 1] !== "]") return false;
  INLINE.lastIndex = k; const m = INLINE.exec(text);
  return !!m && m[1].startsWith("<") && k + m[0].length > i;
}

// opts.code: recognise inline code spans (false where backticks are copy). Fences are always recognised (callers mask or only report them).
export function mdTokenize(text, { code = true } = {}) {
  const n = text.length, indented = [], fences = [], codes = [], comments = [], autolinks = [], defs = [], titles = [], protectedR = [], tags = [];
  const defLabels = new Set(), labels = [], rendered = []; // rendered: the label range of every link kind, as published (a definition label or a reference identifier is not)
  const cEnd = commentScanner(text), linkAt = []; for (let p = text.indexOf("]("); p >= 0; p = text.indexOf("](", p + 1)) linkAt.push(p);
  let i = 0, atLine = true, paraEnd = -1, sawBlank = true, listCtx = false, listBase = 0; // sawBlank: no paragraph is open (start, after a blank line or a fence); listCtx: the current block is a list item, whose indented rows are continuations, not code
  const para = (from) => { if (from < paraEnd) return paraEnd; BLANK.lastIndex = from; const m = BLANK.exec(text); paraEnd = m ? m.index : n; return paraEnd; };
  // A code span never runs across a row that starts a new block: a bullet, a "1." item, an ATX heading or a fence opener (a stray backtick must not swallow the next item).
  let stops = null;
  const stopAfter = (from) => {
    if (!stops) { stops = []; for (const s of text.matchAll(/^ {0,3}(?:#{1,6}(?:[ \t]|$)|[-*+][ \t]+\S|1[.)][ \t]+\S|`{3,}|~{3,})/gm)) stops.push(s.index); }
    let lo = 0, hi = stops.length - 1, r = n; while (lo <= hi) { const mid = (lo + hi) >> 1; if (stops[mid] > from) { r = stops[mid]; hi = mid - 1; } else lo = mid + 1; }
    return r;
  };
  let paraOpen = false; // the previous non-blank row is paragraph text (a link definition cannot interrupt it)
  while (i < n) {
    if (atLine) {
      atLine = false;
      let nl = text.indexOf("\n", i); if (nl < 0) nl = n;
      const row = text.slice(i, nl), wasPara = paraOpen; let f = fenceOpen(row), lf = null, ended = -1, closeAt = -1;
      // a fence opened inside a list item (`- ```...`) is a fence too; it counts only when a closing row follows (its content is indented, so the closer may be too)
      if (!f) { const lm = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+)(.*)$/.exec(row.replace(/\r$/, "")); const o = lm && fenceOpen(lm[4]); if (o) { const col = lm[1].length + lm[2].length + (lm[3].length > 4 ? 1 : lm[3].length); /* the fence belongs to this item: it closes only on a row inside the item (indented to its content column); an unindented non-blank row ends the item, and the fence with it */ let last = nl; for (let p = nl + 1; nl < n && p <= n;) { let q = text.indexOf("\n", p); if (q < 0) q = n; const r = text.slice(p, q); if (r.trim() && indW(r) < col) { if (last > nl) { lf = o; ended = last; } break; } if (r.trim()) last = q; if (r.trim() && fenceClose(r.trimStart(), o)) { lf = o; ended = -1; closeAt = q; break; } if (q >= n) break; p = q + 1; } } }
      // Indented code block (CommonMark 4.4): 4+ spaces or a tab, only where no paragraph is open and not inside a list item. It runs over indented rows and the blank rows between them.
      if (!f && !lf && row.trim()) {
        const ind = /^(?: {4}|\t)/.test(row);
        // inside a list item, code starts four columns beyond the item's content column (after a blank line); a nested list row is never code
        const codeRow = (r) => (listCtx ? indW(r) >= listBase + 4 && !/^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]/.test(r) : /^(?: {4}|\t)/.test(r));
        if (ind && sawBlank && codeRow(row)) {
          let last = nl, p = nl + 1;
          while (p <= n) { let q = text.indexOf("\n", p); if (q < 0) q = n; const r = text.slice(p, q); if (r.trim()) { if (codeRow(r)) last = q; else break; } if (q >= n) break; p = q + 1; }
          indented.push({ s: i, e: last }); protectedR.push([i, last]); i = last; sawBlank = false; paraOpen = false; continue;
        }
        if (!ind) { const lm = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+)/.exec(row); if (lm) { listCtx = true; listBase = lm[1].length + lm[2].length + (lm[3].length > 4 ? 1 : lm[3].length); } else if (sawBlank) listCtx = false; }
        sawBlank = false;
        paraOpen = !/^ {0,3}(?:#{1,6}(?:[ \t]|$)|[-*_][ \t]*[-*_][ \t]*[-*_][-*_ \t]*$|<!--.*-->[ \t]*$)/.test(row.replace(/\r$/, ""));
      } else if (!row.trim()) { sawBlank = true; paraOpen = false; }
      if (f || lf) {
        const fo = f || lf; let e = n, closed = false, p = nl + 1;
        if (lf && closeAt >= 0) { e = closeAt; closed = true; } else if (lf) { e = ended; closed = true; } // a list-item fence is resolved above: it closed in the item, or ended with it
        else while (p <= n && nl < n) { let q = text.indexOf("\n", p); if (q < 0) q = n; if (fenceClose(text.slice(p, q), fo)) { e = q; closed = true; break; } if (q >= n) break; p = q + 1; }
        const t = { s: i, e, closed, row, line: lineNumber(text, i) };
        fences.push(t); protectedR.push([i, e]); i = e; sawBlank = true; paraOpen = false; continue;
      }
      const d = wasPara ? null : DEF.exec(row.replace(/\r$/, "")); // a definition cannot interrupt a paragraph: inside one the row is visible text
      if (d) { paraOpen = false; if (d[3]) { const tp = i + row.replace(/\r$/, "").lastIndexOf(d[3]); titles.push([tp, tp + d[3].length]); } const dest = d[2], at = i + row.indexOf(dest, d[0].indexOf("]:") + 2); defs.push({ s: i, e: i + row.replace(/\r$/, "").length, label: norm(d[1]), dest: [at, at + dest.length] }); defLabels.add(norm(d[1])); labels.push([i, i + row.indexOf("]:") + 1]); protectedR.push([i, i + row.replace(/\r$/, "").length]); i += row.replace(/\r$/, "").length; continue; }
    }
    NEXT.lastIndex = i; const m = NEXT.exec(text); if (!m) break;
    i = m.index; const c = text[i];
    if (c === "\n") { i++; atLine = true; continue; }
    if (c === "\\") { if (text[i + 1] === "\n") { i += 2; atLine = true; } else i += 2; continue; }
    if (c === "`") {
      let k = 1; while (text[i + k] === "`") k++;
      if (code) {
        const lim = Math.min(para(i), stopAfter(i)), re = /`+/g; re.lastIndex = i + k; let hit = -1;
        for (let r = re.exec(text); r && r.index < lim; r = re.exec(text)) if (r[0].length === k) { hit = r.index; break; }
        if (hit >= 0) { codes.push({ s: i, e: hit + k }); i = hit + k; continue; }
      }
      i += k; continue;
    }
    // c === "<"
    if (inInline(text, i, linkAt)) { i++; continue; }
    // every whole HTML tag (quote-aware, rows inside a quoted attribute value included) is one token: the scan resumes after it, so a row inside an attribute value is never a fence, definition or comment, and its span is reported in `tags`.
    if (!text.startsWith("<!--", i)) { HTML_TAG.lastIndex = i; const t = HTML_TAG.exec(text); if (t) { tags.push({ s: i, e: i + t[0].length }); i += t[0].length; continue; } }
    if (text.startsWith("<!--", i)) { const e = cEnd(i); if (e >= 0) { comments.push({ s: i, e }); protectedR.push([i, e]); i = e; continue; } i += 4; continue; }
    AUTOLINK.lastIndex = i; const a = AUTOLINK.exec(text);
    // `](<dest>)`: an angle-bracket link destination belongs to the inline link (parsed in pass 2), not a standalone autolink.
    if (a && !inlineDest(text, i)) { autolinks.push({ s: i, e: i + a[0].length }); protectedR.push([i, i + a[0].length]); i += a[0].length; continue; }
    i++;
  }
  // Pass 2: links, in the gaps between the protected ranges (protectedR is already in source order).
  const del = defs.map((d) => [d.s, d.e]), dests = defs.map((d) => d.dest), links = [];
  // a code span is opaque, not a barrier: it is masked with same-length filler, so a link label may contain one.
  const T2 = maskRanges(text, codes.map((c) => [c.s, c.e]), (x) => x.replace(/[^\n]/g, "x"));
  const bang = (p, ga) => (p - 1 >= ga && T2[p - 1] === "!" && T2[p - 2] !== "\\" ? p - 1 : p); // an image `![alt](src)` is a link with a leading "!": the "!" is syntax, not text
  // The next "[" at or after `from`. The answer is remembered (also "none left"), so thousands of short gaps between comments do not each rescan the rest of the text.
  let openAt = -2; const nextOpen = (f) => { if (openAt === -1) return -1; if (openAt < f) openAt = T2.indexOf("[", f); return openAt; };
  let from = 0, nextClose = -1; const gaps = [];
  for (const [a, b] of protectedR) { if (a > from) gaps.push([from, a]); from = Math.max(from, b); }
  if (from < n) gaps.push([from, n]);
  for (const [ga, gb] of gaps) {
    let p = ga;
    for (;;) {
      p = nextOpen(p); if (p < 0 || p >= gb) break;
      if (p > ga && T2[p - 1] === "\\") { p++; continue; }
      if (!(nextClose > p)) nextClose = T2.indexOf("]", p + 1); // the first "]" after p stays the first one for every later "[" before it: one scan, not one per bracket
      const q = nextClose;
      if (q < 0 || q >= gb) break;
      if (q - p > 1000) { p++; continue; }
      const label = T2.slice(p + 1, q);
      if (/[\[]/.test(label) || /\n[ \t]*\r?\n/.test(label)) { p++; continue; }
      const nx = q + 1 < gb ? T2[q + 1] : "";
      if (nx === "(") {
        INLINE.lastIndex = q + 1; let m = null; try { m = INLINE.exec(T2); } catch (e) { if (!(e instanceof RangeError)) throw e; } // a destination with millions of paren pairs exhausts the regex stack: it is left as plain text
        if (m && q + 1 + m[0].length <= gb) { const e = q + 1 + m[0].length, at = q + 1 + m[0].indexOf(m[1], 1); del.push([bang(p, ga), p + 1], [q, e]); if (m[1]) dests.push([at, at + m[1].length]); if (m[2]) { const tp = q + 1 + m[0].lastIndexOf(m[2]); titles.push([tp, tp + m[2].length]); } links.push({ kind: "inline", s: p, e }); labels.push([p, q + 1]); rendered.push([p, q + 1]); p = e; continue; }
      } else if (nx === "[") {
        LABEL.lastIndex = q + 1; const m = LABEL.exec(T2), id = m ? norm(m[1] || label) : "";
        if (m && q + 1 + m[0].length <= gb && defLabels.has(id)) { const e = q + 1 + m[0].length; del.push([bang(p, ga), p + 1], [q, e]); links.push({ kind: m[1] ? "full" : "collapsed", s: p, e }); labels.push([p, q + 1], [q + 1, e]); rendered.push([p, q + 1]); p = e; continue; }
      } else if (defLabels.has(norm(label)) && nx !== ":") {
        del.push([bang(p, ga), p + 1], [q, q + 1]); links.push({ kind: "shortcut", s: p, e: q + 1 }); labels.push([p, q + 1]); rendered.push([p, q + 1]); p = q + 1; continue;
      }
      p++;
    }
  }
  del.sort((x, y) => x[0] - y[0]); dests.sort((x, y) => x[0] - y[0]); titles.sort((x, y) => x[0] - y[0]);
  return { tags, titles, indented, fences, codes, comments, autolinks, defs, links, labels, rendered, del, dests };
}

export const blankRange = (s) => s.replace(/[^\n]/g, " ");
// Replace the given [start, end) ranges of s with `ch` (newlines kept), so offsets and line numbers hold.
export function maskRanges(s, ranges, fill = blankRange) {
  let out = "", p = 0;
  for (const [a, b] of ranges) { if (a < p) continue; out += s.slice(p, a) + fill(s.slice(a, b)); p = b; }
  return out + s.slice(p);
}

// Thin wrappers over the tokenizer for the fence consumers.
export function unclosedFence(text) { const f = mdTokenize(text).fences.find((x) => !x.closed); return f ? f.line : 0; }
export function fenceOpeners(text) { return mdTokenize(text, { code: false }).fences.map((f) => [f.line, f.row, f.s]); }
export function blankFences(text) { return maskRanges(text, mdTokenize(text).fences.map((f) => [f.s, f.e])); }

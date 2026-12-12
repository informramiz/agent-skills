#!/usr/bin/env node
// no-ai-writing CLI. Usage: node check.mjs <file>... [--channel <name>] [--json] [--stdin] [--allow-exempt] [--code-only]
// Exit 0 PASS, 1 FAIL, 2 usage error or an input that cannot be scanned (unreadable, not UTF-8 text, over 5 MB, empty). Node only, no dependencies.
import { realpathSync, statSync } from "node:fs";
import { readText, printable, writeStdout } from "./readtext.mjs";
import { extname, resolve } from "node:path";
import { decode } from "./entities.mjs";
import { mdTokenize, lineNumber, maskRanges } from "./md.mjs";
import { tokenizeHtml, htmlCommentStarts } from "./html.mjs";
import { invisibleHits, maskSource, seeThrough, blankSpans } from "./invisible.mjs";
import { CHANNELS, NO_MD, BLOCK_NAMES, scanProse, scanBatch, applyExempt, findMarkers, markerProblem, unclosedFence } from "./tells.mjs";

// Markdown blocks that publish nothing: a closed code fence with no code, a table made only of empty cells and a delimiter row, and a heading, list item or quote marker with no text after it.
const emptyFence = (text, f) => { if (!f.closed) return false; const r = text.slice(f.s, f.e).split("\n"); return r.length >= 2 && r.slice(1, -1).every((l) => !l.trim()) && /^[ \t>]*(?:`{3,}|~{3,})[ \t]*$/.test(r[r.length - 1]); };
const PIPE_ROW = /^[ \t|:-]+$/;
const INVISIBLE_FILL = /[\p{Cf}\u034f\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0\ufffc]/gu; // format and filler characters: removed before judging whether a block is empty
const HAS_VISIBLE = /[^\s\p{Cf}\p{Cc}\u034f\u115f\u1160\u17b4\u17b5\u2800\u3164\uffa0\ufffc]/u; // a character a reader can see: whitespace, format, control and filler characters are not
const emptyBlocks = (s) => {
  const rows = s.split("\n");
  if (rows.some((l) => l.includes("|") && l.includes("-") && PIPE_ROW.test(l))) s = rows.map((l) => (l.includes("|") && PIPE_ROW.test(l) ? "" : l)).join("\n"); // a delimiter row makes the pipe rows a table
  return s.replace(/^(?:[ \t]*(?:>|[-*+]|\d{1,9}[.)]))*[ \t]*(?:#{1,6}(?:[ \t]+#*)?[ \t]*)?$/gm, "");
};

class UsageExit extends Error {} // thrown after a usage error is written; the exit code is set and the process ends on its own once the output is drained
const usage = () => { console.error(`usage: node check.mjs <file>... [--channel ${CHANNELS.join("|")}] [--json] [--stdin] [--allow-exempt] [--code-only] [--]`); throw new UsageExit(); };

// A text builder that remembers which source line each output offset came from.
function mapped() {
  const parts = []; let len = 0;
  return {
    text: "",
    push(s, line) { if (s) { parts.push([len, line]); len += s.length; this.text += s; } },
    lineAt(i) { let lo = 0, hi = parts.length - 1, r = 1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (parts[mid][0] <= i) { r = parts[mid][1]; lo = mid + 1; } else hi = mid - 1; } return r; },
  };
}



// A URL attribute loses leading and trailing C0 controls and spaces (U+0000 to U+0020) only; srcset candidates are split on HTML whitespace (tab, LF, FF, CR, space) only. A no-break space belongs to the URL.
const urlLead = (s) => { let i = 0; while (i < s.length && s.charCodeAt(i) <= 32) i++; return i; };
const urlTrimEnd = (s) => { let e = s.length; while (e > 0 && s.charCodeAt(e - 1) <= 32) e--; return e === s.length ? s : s.slice(0, e); };
const HTML_WS_LEAD = /^[\t\n\f\r ]*/;
const BLOCK = new Set(BLOCK_NAMES); // shared with the Markdown visible-text path (tells.mjs)
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
// HTML implied end tags (HTML Standard: the p element, optional tags). A start tag in P_CLOSERS closes an open p in button scope; the rows of IMPLIED close an open sibling of the same family.
// Each step is [names it closes, names where the search stops]; the closed element takes everything open inside it along.
const T = (s) => new Set(s.split(" ")), ALL = { has: () => true }; // ALL: only the element on top of the stack counts
const P_CLOSERS = T("address article aside blockquote center details dialog dir div dl dd dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr li listing main menu nav ol p plaintext pre search section summary table ul xmp");
const P_SCOPE = T("applet caption html table td th marquee object template button foreignobject desc title"); // button scope: a p beyond one of these stays open
const SPECIAL = T("address applet article aside blockquote body button caption center colgroup dd details dialog dir div dl dt fieldset figcaption figure footer form frameset h1 h2 h3 h4 h5 h6 head header hgroup html iframe li listing main marquee menu nav noembed noframes noscript object ol p plaintext pre script search section select style summary table tbody td template textarea tfoot th thead title tr ul xmp");
const LIST_STOP = new Set([...SPECIAL].filter((x) => !["address", "div", "p"].includes(x))); // li, dt and dd close an open sibling through anything except another special element
const STEPS = []; // every distinct step, numbered: an open element remembers, per step, the nearest open element at or below it that the step would stop at
const step = (targets, stops) => { const x = { targets, stops, k: STEPS.length }; STEPS.push(x); return x; };
const LI = step(T("li"), LIST_STOP), DTDD = step(T("dt dd"), LIST_STOP), OPTION = step(T("option"), ALL), OPTGROUP = step(T("optgroup"), ALL), RUBY = step(T("rt rp"), T("ruby"));
const CELL = step(T("td th"), T("tr table template")), ROW = step(T("tr"), T("tbody thead tfoot table template")), SECTION = step(T("thead tbody tfoot"), T("table template"));
const IMPLIED = Object.assign(Object.create(null), { li: [LI], dt: [DTDD], dd: [DTDD], option: [OPTION], optgroup: [OPTION, OPTGROUP], td: [CELL], th: [CELL], tr: [CELL, ROW], thead: [SECTION], tbody: [SECTION], tfoot: [SECTION], rt: [RUBY], rp: [RUBY] }); // keyed by tag names from the input: no inherited names
const HEADING = /^h[1-6]$/;
// SVG and MathML elements whose content is never drawn where it stands (a reference may draw it elsewhere, which is not followed): their subtree is not copy.
const SVG_UNRENDERED = T("defs symbol clippath mask pattern marker lineargradient radialgradient filter metadata"), MATH_UNRENDERED = T("annotation annotation-xml"), NONE = T("");
const trimEndBlank = (s) => { let e = s.length; while (e > 0 && (s[e - 1] === " " || s[e - 1] === "\t")) e--; return e === s.length ? s : s.slice(0, e); }; // strips trailing spaces and tabs in one backward pass (a regex `[ \t]+$` retries at every space)
function fromHtml(src) {
  const m = mapped(), attr = mapped(); let line = 1, at = 0, pending = false, hd = null; // hd: the open heading { line, wrote, sp }: its visible text is one collapsed run at the opening tag's line; // pending: an <li> marker waits for the item's first visible text
  const flush = (ln) => { if (pending) { m.push("\n- ", ln); pending = false; } };
  m.attr = attr; m.alts = []; m.headings = []; m.hasCopy = false; // hasCopy: visible text or an image name exists (synthesized heading and list markers do not count) // link and image destinations: a separate stream (text-56 only), so a href never cuts a visible phrase
  const nl = (a, b) => (src.slice(a, b).match(/\n/g) || []).length;
  // heading text (and an image's alt text inside a heading) is one collapsed run; each fragment keeps its own source line, only the "#" marker sits at the opening tag
  const hdText = (decoded, ln) => {
    const raw = decoded.replace(/\s+/g, " "), d = raw.trim();
    if (d) { flush(ln); if (HAS_VISIBLE.test(d)) m.hasCopy = true; if (hd.wrote && (hd.sp || raw[0] === " ")) m.push(" ", ln); m.push(d, ln); hd.wrote = true; }
    hd.sp = !!d ? raw.endsWith(" ") : hd.sp || raw.length > 0;
  };
  const open = [], openBy = new Map(); let hiddenN = 0;
  const drop = (x) => { if (x.hidden) hiddenN--; openBy.set(x.name, openBy.get(x.name) - 1); };
  const closeUp = (st) => { const top = open.at(-1); if (!top) return; const k = top.near[st.k]; if (k >= 0 && st.targets.has(open[k].name)) for (const x of open.splice(k)) drop(x); }; // closes the nearest open target and what is inside it, unless a stop element comes first; the nearest target-or-stop element is remembered per open element, so this costs one step however deep the stack
  const closeP = () => { const top = open.at(-1); if (top && top.p > top.st) for (const x of open.splice(top.p)) drop(x); }; // each open element knows its nearest open p (p) and nearest scope boundary (st) below it, so this costs one step however deep the stack
  // open elements (openBy: how many carry each name) and how many of them have the `hidden` attribute or are a <template>: their subtree is never shown to a reader, so its text is not copy (destinations and invisible characters are still checked)
  for (const tok of tokenizeHtml(src)) {
    line += nl(at, tok.s); at = tok.s;
    if (tok.t === "tag") {
      for (let k = tok.breakout || 0; k > 0 && open.length; k--) drop(open.pop()); // a tag that leaves svg/math content closes the foreign elements first
      if (!tok.close) { // implied end tags come first: a hidden p, li, cell... ends where the browser ends it, so it never swallows a visible sibling
        const { name } = tok;
        if (P_CLOSERS.has(name)) closeP();
        if (HEADING.test(name) && HEADING.test(open.at(-1)?.name ?? "")) drop(open.pop());
        for (const st of IMPLIED[name] || []) closeUp(st);
      }
      if (!VOID_TAGS.has(tok.name)) { // a void element has no subtree; an svg/math tag closed by "/>" has none either
        if (tok.close) { const k = openBy.get(tok.name) > 0 ? open.findLastIndex((x) => x.name === tok.name) : -1; if (k >= 0) for (const x of open.splice(k)) drop(x); } // an end tag with no open element of that name is ignored without a search
        else if (!tok.selfClosed) { const h = tok.name === "template" || tok.attrs.some((a) => a.name === "hidden") || (tok.ns === "svg" ? SVG_UNRENDERED : tok.ns === "math" ? MATH_UNRENDERED : NONE).has(tok.name); const prev = open.at(-1); open.push({ name: tok.name, hidden: h, near: STEPS.map((s) => (s.targets.has(tok.name) || s.stops.has(tok.name) ? open.length : prev ? prev.near[s.k] : -1)), p: tok.name === "p" ? open.length : prev?.p ?? -1, st: P_SCOPE.has(tok.name) ? open.length : prev?.st ?? -1 }); openBy.set(tok.name, (openBy.get(tok.name) || 0) + 1); if (h) hiddenN++; }
      }
    }
    if (tok.t === "text" && hiddenN) { /* text inside a hidden element is not shown */ }
    else if (tok.t === "text" && hd) {
      src.slice(tok.s, tok.e).split("\n").forEach((row, k) => hdText((k ? " " : "") + (tok.raw ? row : decode(row)), line + k));// one row at a time, so each fragment keeps its own source line
    } else if (tok.t === "text") {
      const rows = src.slice(tok.s, tok.e).split("\n");
      rows.forEach((row0, k) => { const row = k < rows.length - 1 ? trimEndBlank(row0) : row0; let d = tok.raw ? row : decode(row);
           // source-only trailing spaces before a newline are not a Markdown hard break in HTML
           if (d.trim()) { flush(line + k); if (HAS_VISIBLE.test(d)) m.hasCopy = true; } if (!pending) m.push(d, line + k); if (k < rows.length - 1) m.push("\n", line + k); });
    } else if (tok.t === "tag") {
      const { name, close } = tok;
      let cp = tok.s, cl = line; const attrLine = (p) => { cl += p >= cp ? nl(cp, p) : -nl(p, cp); cp = p; return cl; }; // the source line of an attribute value: counted from the previous attribute, not from the start of the tag, so a tag with thousands of attributes stays linear
      if (hiddenN) { /* no visible output from a hidden element's tags; its link and image destinations are read below */ }
      else if (pending && (/^h[1-6]$/.test(name) || name === "img" || name === "br")) flush(line);
      if (hiddenN) { /* skipped */ }
      else if (/^h[1-6]$/.test(name)) { hd = close ? null : { line, wrote: false, sp: false }; if (!close) m.headings.push(m.text.length + 2); m.push(close ? "\n\n" : "\n\n" + "#".repeat(+name[1]) + " ", line); } // real h1-h6 record the output offset of their "#"; any other "#" text is literal
      else if (name === "img" && !close && !tok.attrs.some((a) => a.name === "hidden")) { // an image with its own hidden attribute shows no alt text; otherwise the image's accessible name is reader-facing copy: its own paragraph, at the line of the attribute value
        for (const a of tok.attrs) if (a.name === "alt" && decode(a.value).trim() && hd) { const rows = a.value.split("\n"), b0 = attrLine(a.vpos); rows.forEach((row, k) => hdText(" " + decode(row) + (k === rows.length - 1 ? " " : ""), b0 + k)); } // each physical row keeps its own source line
        else if (a.name === "alt" && decode(a.value).trim()) { if (HAS_VISIBLE.test(decode(a.value))) m.hasCopy = true; const base = attrLine(a.vpos); m.push("\n\n", base); const a0 = m.text.length; decode(a.value).split("\n").forEach((row, k) => { if (k) m.push("\n", base + k); m.push(row, base + k); }); m.alts.push([a0, m.text.length]); m.push("\n\n", base); }
      }
      else if (name === "br") m.push("\n", line); // a soft break: folded to a space in the phrase stream, kept as a line boundary for line-anchored rules
      else if (name === "li" && !close) { flush(line); pending = true; }
      else if (BLOCK.has(name)) { if (!pending) m.push("\n\n", line); }
      else if (name === "td" || name === "th") { if (!pending) m.push(" ", line); } // adjacent cells never fuse into one word
      // a page description is published copy (search results, link previews): its own paragraph, at the line of the attribute value
      if (name === "meta" && !close && !hiddenN) { const nm = tok.attrs.find((a) => a.name === "name" || a.name === "property"), c = tok.attrs.find((a) => a.name === "content"); if (nm && c && /^(?:og:|twitter:)?description$/i.test(decode(nm.value).trim()) && decode(c.value).trim()) { if (HAS_VISIBLE.test(decode(c.value))) m.hasCopy = true; const base = attrLine(c.vpos); m.push("\n\n", base); decode(c.value).split("\n").forEach((row, k) => { if (k) m.push("\n", base + k); m.push(row, base + k); }); m.push("\n\n", base); } }
      // link and image destinations go to the attribute stream for the tool-trace rule (text-56); their source line is the line of the attribute
      // A value that spans lines keeps the line of each row (the URL parser drops the line breaks, so the rows join with nothing between them).
      for (const a of tok.attrs) if (a.name === "href" || a.name === "src" || (a.name === "srcset" && (name === "img" || name === "source"))) { // srcset candidates are image destinations too
        if (a.name === "srcset") { const base = attrLine(a.vpos); let seen = 0; for (const c of a.value.split(",")) { const row = c.slice(HTML_WS_LEAD.exec(c)[0].length).split(/[\t\n\f\r ]/)[0]; if (row) { const ln = base + seen + (HTML_WS_LEAD.exec(c)[0].match(/\n/g) || []).length; attr.push(decode(row, true), ln); attr.push("\n", ln); } seen += (c.match(/\n/g) || []).length; } attr.push("\n", base); continue; } // seen: source lines consumed by the candidates before this one, so each candidate costs only its own length
        const base = attrLine(a.vpos), rows = a.value.split("\n"), lead = urlLead(rows[0]);
        let wrote = false;
        rows.forEach((row, k) => { let r = decode(row.replace(/\r$/, ""), true); if (k === 0) r = r.slice(Math.min(lead, r.length)); if (k === rows.length - 1) r = urlTrimEnd(r); if (r) { attr.push(r, base + k); wrote = true; } });
        if (wrote) attr.push("\n", base + rows.length - 1);
      }
    }
    line += nl(tok.s, tok.e); at = tok.e;
  }
  return m;
}

// Subtitles. .ass: Dialogue rows. .srt/.vtt: a cue starts at an anchored timestamp line and runs to the next blank line, and every row inside it is dialogue
// (even one that contains "-->" or starts with NOTE). The header block, cue identifiers and (vtt) NOTE / STYLE / REGION blocks are syntax, only outside a cue.
const CUE_TIME = /^[ \t]*(?:\d+:)?\d{1,2}:\d{2}[.,]\d{3}[ \t]+-->[ \t]+(?:\d+:)?\d{1,2}:\d{2}[.,]\d{3}(?:[ \t].*)?$/;
// cue times are tracked; a gap of more than GAP seconds after the previous cue ends is a paragraph boundary, so a phrase never joins two unrelated cues.
const GAP = 2, secs = (x) => x.split(":").reduce((a, v) => a * 60 + parseFloat(v.replace(",", ".")), 0);
const CUE_PAIR = /^[ \t]*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{3})[ \t]+-->[ \t]+((?:\d+:)?\d{1,2}:\d{2}[.,]\d{3})/;
const SUB_TAG = /<\/?(?:b|i|u|s|c|v|lang|ruby|rt|rp|font)(?:[.\s][^<>]*)?>|<(?:\d+:)?\d{1,2}:\d{2}[.,]\d{3}>/gi;
// Removes ASS {override} blocks, each from "{" to the next "}". An unclosed "{" is text. One pass: a pattern would rescan the row from every unclosed "{".
function stripOverrides(s) {
  let out = "", p = 0;
  for (let a = s.indexOf("{"); a >= 0; a = s.indexOf("{", p)) { const b = s.indexOf("}", a); if (b < 0) break; out += s.slice(p, a); p = b + 1; }
  return out + s.slice(p);
}
function fromSubs(src, ext) {
  const m = mapped(), rows = src.split(/\r?\n/); let state = ext === ".vtt" && /^WEBVTT(?:[ \t]|$)/.test((rows[0] || "").replace(/^\uFEFF/, "")) ? "header" : "idle"; // idle | cue | block | header
  let prevEnd = null, section = "", ti = 9, si = 1, ei = 2; // ass: the current [Section] and the Text, Start and End positions from its Format line (resolved once per Format line, not per row)
  const gapTo = (start, end, line) => { if (prevEnd !== null && start - prevEnd > GAP) m.push("\n\n", line); prevEnd = Math.max(prevEnd ?? 0, end); };
  rows.forEach((row, i) => {
    let t = row;
    if (ext === ".ass") {
      const sec = /^\[([^\]]*)\][ \t]*$/.exec(t); if (sec) { section = sec[1].trim().toLowerCase(); return; }
      if (section === "events" && /^Format:/i.test(t)) { const fmt = t.replace(/^Format:/i, "").split(",").map((x) => x.trim().toLowerCase()); ti = fmt.includes("text") ? fmt.indexOf("text") : 9; si = fmt.indexOf("start"); ei = fmt.indexOf("end"); return; } // the [Events] Format line names the fields; the Text field takes the rest of the row, commas included
      if (!/^Dialogue:/i.test(t)) return;
      const body = t.replace(/^Dialogue:[ \t]*/i, "");
      const f = []; let p = 0; for (let k = 0; k < ti; k++) { const c = body.indexOf(",", p); if (c < 0) break; f.push(body.slice(p, c)); p = c + 1; }
      if (f.length === ti) { if (si >= 0 && ei >= 0 && si < ti && ei < ti) gapTo(secs(f[si]), secs(f[ei]), i + 1); t = body.slice(p); }
      else { const g = body.split(","); t = g.length > 1 ? g[g.length - 1] : body; } // a short (malformed) row is still shown by a player: its last field is read as the text
      t = stripOverrides(t);
    }
    else {
      if (!t.trim()) { state = "idle"; return; }
      if (state === "header" && CUE_TIME.test(t)) state = "idle"; // WebVTT parsing: a header line containing "-->" ends the header and is read as the first cue timing, blank line or not
      if (state === "block" || state === "header") return;
      if (state === "cue") { // a timing line with no blank line before it starts the next cue; in srt a bare number just before it is that cue's identifier, not dialogue
        if (CUE_TIME.test(t)) state = "idle";
        else if (ext === ".srt" && /^\d+\s*$/.test(t) && CUE_TIME.test(rows[i + 1] || "")) return;
      }
      if (state === "idle") {
        if (CUE_TIME.test(t)) { state = "cue"; const c = CUE_PAIR.exec(t); if (c) gapTo(secs(c[1]), secs(c[2]), i + 1); return; }
        if (ext === ".vtt" && /^(NOTE|STYLE|REGION)(?:[ \t]|$)/.test(t)) { state = "block"; return; }
        if (/^\d+\s*$/.test(t) || CUE_TIME.test(rows[i + 1] || "")) return; // cue identifier
      }
      t = t.replace(SUB_TAG, ""); // only real srt/vtt markup is removed; a literal < or > (a comparison) stays. Braces are visible text in srt and vtt (only .ass defines {override} tags)
    }
    // an ASS \N or \n is a hard line break in the displayed text: each piece is its own mapped line (the folded stream still joins them)
    for (const piece of ext === ".ass" ? t.split(/\\[Nn]/) : [t]) {
      const p = decode(piece).trim().replace(/<!--/g, "<\u2060!--"); // decoded cue text is dialogue, never a comment: break "<!--" (the joiner is dropped from the visible stream)
      if (p) m.push(p + "\n", i + 1);
    } // a real line break between rows and cues; the folded stream joins soft breaks, the line-anchored stream keeps them
  });
  return m;
}

// YAML quoted scalars (spec 1.2, 7.3): a double-quoted scalar has the escapes \0 \a \b \t \n \v \f \r \e \space \" \/ \\ \N \_ \L \P \xHH \uHHHH \UHHHHHHHH and the
// escaped line break (backslash at the end of a line joins the next line with no space); a single-quoted scalar has only '' for one quote. In both, a plain line break
// folds into one space and a blank line into a newline. Returns the decoded pieces with their source lines and the index of the last row used. Unknown escapes stay literal.
const YESC = { 0: "\0", a: "\x07", b: "\b", t: "\t", "\t": "\t", n: "\n", v: "\v", f: "\f", r: "\r", e: "\x1b", " ": " ", '"': '"', "/": "/", "\\": "\\", N: "\u0085", _: "\u00a0", L: "\u2028", P: "\u2029" };
const YHEX = { x: 2, u: 4, U: 8 };
function readQuoted(row, i, end, rest, q) {
  const pieces = []; let ln = i, s = rest, k = 0, out = "", keep = 0, last = i;
  const flush = () => { if (out) pieces.push([out, ln + 1]); out = ""; keep = 0; };
  for (;;) {
    let closed = false, cont = false;
    while (k < s.length) {
      const c = s[k];
      if (q === "'") { if (c === "'") { if (s[k + 1] === "'") { out += "'"; keep = out.length; k += 2; continue; } closed = true; break; } out += c; if (c !== " " && c !== "\t") keep = out.length; k++; continue; }
      if (c === '"') { closed = true; break; }
      if (c === "\\") {
        const d = s[k + 1];
        if (d === undefined) { cont = true; k++; break; } // escaped line break
        if (Object.hasOwn(YHEX, d)) { const n = YHEX[d], h = s.slice(k + 2, k + 2 + n); if (h.length === n && /^[0-9a-fA-F]+$/.test(h)) { const cp = parseInt(h, 16); out += cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : ""; keep = out.length; k += 2 + n; continue; } }
        else if (Object.hasOwn(YESC, d)) { out += YESC[d]; keep = out.length; k += 2; continue; }
        out += c; keep = out.length; k++; continue; // unknown escape: keep the backslash literally
      }
      out += c; if (c !== " " && c !== "\t") keep = out.length; k++;
    }
    if (closed) { flush(); return { pieces, last }; }
    // the scalar continues on the next non-blank, indented row (an unindented row ends it: the scalar was never closed)
    let blanks = 0, j = last + 1;
    while (j < end && !row(j).trim()) { blanks++; j++; }
    if (j >= end || !/^[ \t]+\S/.test(row(j))) { flush(); return { pieces, last }; }
    if (!cont) out = out.slice(0, keep);
    flush();
    const sep = cont ? "\n".repeat(blanks) : blanks ? "\n".repeat(blanks) : " ";
    ln = j; last = j; s = row(j).trim(); k = 0;
    if (sep) pieces.push([sep, ln + 1]);
  }
}

// Markdown: YAML frontmatter is skipped except title, deck, description and excerpt, whose scalar values are scanned as text.
// Plain, quoted, literal (|) and folded (>) scalars are handled, with indentation and chomping indicators (>2, |-, >+). Folded lines join with a
// space, as YAML does, so a phrase split over two lines is still found. Every piece keeps the source line it came from.
// Character references (&#39; &rsquo; &amp;) are decoded where the channel renders Markdown, as a reader sees them. A reference that would become Markdown or HTML syntax (< > & * _ ` [ ] ( ) \ # ~ | !) stays as written.
const TOML_ESC = { b: "\b", t: " ", n: " ", f: "\f", r: "\r", '"': '"', "\\": "\\", e: "\x1b" }; // a tab or newline reads as one space
// A basic string's escapes (\b \t \n \f \r \" \\ \e, \xHH, \uHHHH, \UHHHHHHHH) are decoded in one pass; an unknown or invalid escape stays as written.
const tomlUnesc = (s) => s.replace(/\\(?:u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|x([0-9a-fA-F]{2})|(.))/g, (m, u, U, x, c) => { const h = u || U || x; if (h) { const cp = parseInt(h, 16); return cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : m; } return Object.hasOwn(TOML_ESC, c) ? TOML_ESC[c] : m; });
// A multi-line string ("""...""" with escapes, or '''...''' as written) runs to its closing delimiter, which may be followed by up to two more quote characters that belong to the text.
// The newline right after the opening delimiter is dropped; in a basic string a backslash at the end of a row joins the next non-blank row with no space. Each row keeps its own source line.
function readTomlMulti(row, i, end, rest, q) {
  const basic = q === '"', pieces = []; let s = rest, ln = i, trim = false;
  for (;;) {
    let k = 0, hit = -1, extra = 0;
    while (k < s.length) { if (basic && s[k] === "\\") { k += 2; continue; } if (s[k] === q && s[k + 1] === q && s[k + 2] === q) { let r = 3; while (r < 5 && s[k + r] === q) r++; hit = k; extra = r - 3; break; } k++; }
    let seg = hit >= 0 ? s.slice(0, hit + extra) : s, join = false;
    if (hit < 0 && basic && /(?:^|[^\\])(?:\\\\)*\\[ \t]*$/.test(seg)) { seg = seg.replace(/\\[ \t]*$/, ""); join = true; }
    if (trim) { seg = seg.trimStart(); if (seg) trim = false; }
    if (join) trim = true;
    const t = basic ? tomlUnesc(seg) : seg; if (t) pieces.push([t, ln + 1]);
    if (hit >= 0 || ln + 1 >= end) return { pieces, last: ln };
    if (!trim && !(ln === i && s === "")) pieces.push(["\n", ln + 1]);
    ln++; s = row(ln);
  }
}
const SYNTAX_CHAR =/^[<>&*_`\[\]()\\#~|!]$/;
const decodeRefs = (s) => (s.includes("&") ? s.replace(/&(?:#[xX][0-9a-fA-F]+|#[0-9]+|[a-zA-Z][a-zA-Z0-9]*);?/g, (e) => { const d = decode(e); return SYNTAX_CHAR.test(d) ? e : d; }) : s);
// Every line between the markers is a key line, a list item, a table header, an indented continuation, a comment or blank. TOML multi-line strings and multi-line arrays or inline tables may hold any text.
function frontMatterShaped(lines, end, toml) {
  const key = toml ? /^(?:["'][^"'\n]+["']|[\w.-]+)[ \t]*=/ : /^(?:["'][^"'\n]+["']|[^\s#:'"\-][^:\n]*):(?:[ \t]|$)/;
  const ym = (l) => key.test(l) || /^-(?:[ \t]|$)/.test(l);
  let multi = "", depth = 0;
  for (let i = 1; i < end; i++) {
    const l = lines[i].replace(/\r$/, "");
    if (toml && multi) { if (l.includes(multi)) { multi = ""; depth = tomlDepth(l.slice(l.indexOf(multi) + 3), depth); } continue; }
    if (toml && depth > 0) { depth = tomlDepth(l, depth); continue; }
    if (!l.trim() || /^[ \t]/.test(l) || l.startsWith("#")) continue;
    if (toml ? /^\[\[?[^\]\n]+\]\]?[ \t]*(?:#.*)?$/.test(l) : ym(l)) continue;
    if (toml && key.test(l)) {
      const v = l.slice(l.indexOf("=") + 1), q = /"""|'''/.exec(v);
      if (q && !v.slice(q.index + 3).includes(q[0])) { multi = q[0]; continue; }
      depth = tomlDepth(v, 0); continue;
    }
    return false;
  }
  return true;
}
// The open-bracket depth after a TOML value: strings and comments are ignored.
const tomlDepth = (s, d) => { for (const c of s.replace(/"(?:[^"\\\n]|\\.)*"|'[^'\n]*'/g, "").replace(/#.*$/, "")) { if (c === "[" || c === "{") d++; else if (c === "]" || c === "}") d = Math.max(0, d - 1); } return d; };
function fromMarkdown(src, entities = false) {
  const m = mapped(), lines = src.split("\n"), dec = entities ? decodeRefs : (s) => s;
  // frontmatter: YAML between `---` and `---` (or the YAML end marker `...`), or TOML between `+++` and `+++`
  const fence = lines[0]?.trim(), toml = fence === "+++";
  let end = -1; if (fence === "---" || toml) end = lines.findIndex((l, i) => i > 0 && (toml ? l.trim() === "+++" : l.trim() === "---" || l.trim() === "..."));
  // the block is frontmatter only when its first content line is a mapping key (or it is empty) and every line in it has the shape of front matter; otherwise it is two horizontal rules around ordinary prose.
  if (end > 0) { const first = lines.slice(1, end).find((l) => l.trim() && !l.trim().startsWith("#")); if (first && !(toml ? /^(?:["'][^"'\n]+["']|[\w.-]+)[ \t]*=|^\[/ : /^(?:["'][^"'\n]+["']|[\w.-]+)[ \t]*:(?:[ \t]|$)/).test(first.replace(/\r$/, "")) || !frontMatterShaped(lines, end, toml)) end = -1; }
  if (end > 0 && toml) { // TOML: the title, deck, description and excerpt strings are copy: basic, literal, and multi-line basic and literal strings
    const trow = (j) => lines[j].replace(/\r$/, "");
    for (let i = 1; i < end; i++) {
      const f = trow(i).match(/^[ \t]*(["']?)(title|deck|description|excerpt)\1[ \t]*=[ \t]*/i); if (!f) continue;
      const rest = trow(i).slice(f[0].length), q3 = rest.slice(0, 3);
      let pieces;
      if (q3 === '"""' || q3 === "'''") { const r = readTomlMulti(trow, i, end, rest.slice(3), q3[0]); pieces = r.pieces; i = Math.max(i, r.last); }
      else { const s = /^(?:"((?:[^"\\]|\\.)*)"|'([^']*)')/.exec(rest); if (!s) continue; pieces = [[s[1] !== undefined ? tomlUnesc(s[1]) : s[2], i + 1]]; } // a literal string is kept as written
      for (const [t, ln] of pieces) m.push(dec(t).replace(/<!--/g, "<\u2060!--"), ln);
      m.push("\n\n", pieces.length ? pieces[pieces.length - 1][1] : i + 1);
    }
  } else if (end > 0) {
    const row = (j) => lines[j].replace(/\r$/, ""), indent = (l) => l.match(/^ */)[0].length;
    for (let i = 1; i < end; i++) {
      const f = row(i).match(/^(["']?)(title|deck|description|excerpt)\1[ \t]*:[ \t]*(.*)$/i); if (!f) continue; // plain or quoted key
      const rest = f[3], pieces = []; let j = i;
      const bs = rest.match(/^([>|])(?:([1-9])([+-]?)|([+-])([1-9]?))?[ \t]*(?:#.*)?$/);
      if (bs) {
        const folded = bs[1] === ">"; let ind = +(bs[2] || bs[5] || 0), blanks = 0, prevMore = false, first = true;
        for (j = i + 1; j < end; j++) {
          const l = row(j);
          if (!l.trim()) { blanks++; continue; }
          if (!ind) { ind = indent(l); if (ind < 1) break; }
          if (indent(l) < ind) break;
          const c = l.slice(ind), more = /^[ \t]/.test(c);
          if (!first) pieces.push([folded ? (blanks ? "\n".repeat(blanks) : more || prevMore ? "\n" : " ") : "\n".repeat(blanks + 1), j + 1]);
          pieces.push([c, j + 1]); first = false; blanks = 0; prevMore = more;
        }
        j--;
      } else {
        const q = /^["']/.test(rest) ? rest[0] : "";
        if (q) { const r = readQuoted(row, i, end, rest.slice(1), q); for (const p of r.pieces) pieces.push(p); j = r.last; } // a loop, not push(...): a long quoted value would overflow the argument limit
        else {
          let hash = rest.indexOf("#"); while (hash >= 0 && (hash === 0 || (rest[hash - 1] !== " " && rest[hash - 1] !== "\t"))) hash = rest.indexOf("#", hash + 1); // a comment starts at a "#" after a space or tab
          pieces.push([hash >= 0 ? trimEndBlank(rest.slice(0, hash)) : rest, i + 1]);
          let blanks = 0;
          for (let k = i + 1; k < end; k++) {
            const l = row(k); if (!l.trim()) { blanks++; continue; }
            if (!/^[ \t]+\S/.test(l)) break;
            pieces.push([blanks ? "\n".repeat(blanks) : " ", k + 1], [l.trim(), k + 1]); blanks = 0; j = k;
          }
        }
      }
      // A decoded value is text, never a comment: break "<!--" so the scanner's generic comment mask cannot erase it (the zero-width joiner is dropped from the visible stream).
      for (const [t, ln] of pieces) m.push(dec(t).replace(/<!--/g, "<\u2060!--"), ln);
      m.push("\n\n", pieces.length ? pieces[pieces.length - 1][1] : i + 1);
      i = Math.max(i, j);
    }
  }
  for (let i = end > 0 ? end + 1 : 0; i < lines.length; i++) m.push(dec(lines[i]) + (i < lines.length - 1 ? "\n" : ""), i + 1);
  return m;
}

let outErr = null; // a failed write to standard output (the reader closed the pipe, a descriptor not open for writing): reported once, after every path, with exit 2
try { // a usage error ends the run through UsageExit: the exit code is set, never process.exit(), so every byte already written reaches a pipe
const args = process.argv.slice(2), files = []; let channel = null, channelGiven = false, json = false, stdin = false, allowExempt = false, codeOnly = false;
// Errors (exit 2) are also JSON on stdout when --json is given: { result: "ERROR", files, fail, warn, omitted, findings, errors: [{ file?, message }] }. The one-line message always goes to stderr too.
const wantJson = args.slice(0, args.includes("--") ? args.indexOf("--") : args.length).includes("--json");
// JSON.stringify escapes C0 itself but writes DEL and C1 as they are; they can only sit inside strings, so they are escaped on the finished text.
const toJson = (o) => JSON.stringify(o, null, 2).replace(/[\x7f-\x9f]/g, (c) => "\\u00" + c.charCodeAt(0).toString(16));
// Written in full before the process exits: a pipe may take the text in several pieces, and exiting early would cut the JSON short.
// A failed write (the reader closed the pipe, a descriptor not open for writing) is remembered: the run then ends with exit 2 and one line on stderr, never 0.
const writeAll = (s) => { if (!outErr) outErr = writeStdout(s); };
const usageFail = (msg) => { if (msg) console.error(printable(msg)); if (wantJson) writeAll(toJson({ result: "ERROR", files: 0, fail: 0, warn: 0, omitted: 0, findings: [], errors: [{ message: msg || "usage error" }] }) + "\n"); usage(); };
let optionsEnded = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (optionsEnded || !a.startsWith("--")) { files.push(a); continue; }
  if (a === "--") { optionsEnded = true; continue; }
  const eq = a.indexOf("="), name = eq < 0 ? a : a.slice(0, eq); // --channel=email as well as --channel email
  if (name === "--channel") {
    if (channelGiven) usageFail("--channel given more than once");
    channelGiven = true;
    const v = eq < 0 ? args[++i] : a.slice(eq + 1);
    channel = v === undefined ? v : v.toLowerCase();
    if (!CHANNELS.includes(channel)) usageFail(channel === undefined ? "missing channel after --channel" : `unknown channel: ${v}`);
  }
  else if (eq >= 0) usageFail(`unknown option: ${a}`);
  else if (a === "--json") json = true;
  else if (a === "--stdin") stdin = true;
  else if (a === "--allow-exempt") allowExempt = true;
  else if (a === "--code-only") codeOnly = true; // a submission that is only a code block: do not scan the fenced body as copy
  else usageFail(`unknown option: ${a}`);
}
if (files.includes("-")) usageFail("`-` is not a file path: use --stdin to read standard input (a file named - is passed as ./-)");
if (files.includes("")) usageFail("an empty string is not a file path");
if (!files.length && !stdin) usageFail("no input: give a file path or --stdin");

class InputError extends Error {}
const bail = (msg) => { throw new InputError(msg); };
const errors = []; // inputs that could not be scanned: { file, message }
const inputs = [], seen = new Set();
const canon = (f) => { try { const s = statSync(f); if (s.ino) return `${s.dev}:${s.ino}`; } catch { /* below */ } try { return realpathSync(f); } catch { return resolve(f); } }; // a symlink, a hard link, a case variant on a case-insensitive disk and the file itself are the same input
for (const f of files) { // a repeated input is skipped with a note (exit 2, INCOMPLETE); every other input is still scanned
  const c = canon(f); if (seen.has(c)) { const message = `duplicate input (the same file twice): ${f}`; errors.push({ file: f, message }); continue; } seen.add(c);
  const r = readText(f); if (r.error) errors.push({ file: f, message: r.error }); else inputs.push({ file: f, raw: r.text }); }
if (stdin) { const r = readText(null); if (r.error) errors.push({ file: "<stdin>", message: r.error }); else inputs.push({ file: "<stdin>", raw: r.text }); }
for (const x of inputs) x.raw = x.raw.replace(/\r\n?/g, "\n"); // one line-ending convention for markers, conversion and source mapping

const findings = [], keep = new Set(); // keep: findings that stay in the report when their input exits 2
const invisibleFindings = (file, src) => invisibleHits(src).map((h) => ({ file, level: h.level, line: lineNumber(src, h.i), rule: "text-invisible", what: h.what, why: `invisible character in the text${h.level === "WARN" ? " (odd space or soft hyphen)" : ""}; node strip-invisible.mjs removes it (text tell invisible)` }));
const scanOne = (input) => {
  const { file, raw: raw0 } = input;
  if (!raw0.trim()) { for (const f of invisibleFindings(file, raw0)) findings.push(f); bail(`empty input: ${file}`); } // odd spaces are whitespace to trim(); they are still reported
  // An input whose every non-blank character is an invisible one has no visible text in any format or channel: it is refused like an empty one, and the invisible-character findings stay in the report. The cheap test first skips every input that holds a visible character.
  if (!HAS_VISIBLE.test(raw0)) {
    let rest = "", p = 0; for (const h of invisibleHits(raw0)) { rest += raw0.slice(p, h.i); p = h.i + String.fromCodePoint(h.cp).length; } rest += raw0.slice(p);
    if (!rest.trim()) { for (const f of invisibleFindings(file, raw0)) findings.push(f); bail(`empty input: only invisible characters: ${file}`); }
  }
  let ext = extname(file).toLowerCase(); if (ext === ".markdown") ext = ".md"; // .markdown is Markdown
  // Markers are audited on the raw source, before any format conversion, so conversion can never hide one.
  const mdIn = ![".srt", ".vtt", ".ass", ".html", ".htm"].includes(ext) && !NO_MD.includes(channel || "article"); // a marker inside Markdown code is literal
  const st = seeThrough(raw0), view = st.text; // structure is read with invisible characters at the start of a line ignored; they are still reported below
  const lit = [".html", ".htm"].includes(ext) ? htmlCommentStarts(view) : null; // HTML: a directive is recognized only at the start of a real comment token (not in an attribute value, text or a larger comment)
  const { markers, spans, unmatched, malformed } = findMarkers(view, mdIn, lit);
  { const problem = markerProblem({ unmatched, malformed }, file); if (problem) { for (const f of invisibleFindings(file, raw0)) findings.push(f); bail(problem); } } // no exemption is approved, so the whole source is scanned for invisible characters before the input is refused
  for (const mk of markers.filter((x) => x.kind === "off")) findings.push({ file, level: allowExempt ? "WARN" : "FAIL", line: mk.line, rule: "text-exempt", what: "no-ai-writing exemption block", why: allowExempt ? "allowed only in docs that quote tells; a reviewer treats it in copy as a send-back" : "exemption markers are not allowed in copy (docs that quote tells pass --allow-exempt)" });
  const raw = applyExempt(view, mdIn, lit);
  // invisible Unicode is counted on the source, before any normalization strips it (only an approved exemption block is skipped).
  for (const f of invisibleFindings(file, maskSource(blankSpans(raw0, st, spans), ext, channel || "article"))) findings.push(f); // a loop, not push(...): millions of findings would overflow the argument limit
  // Plain text has no comment syntax: the comment text is published, so it is scanned. That holds for .txt and every other plain extension (.eml, .log, ...), and for standard input or a file with no extension in a plain-text channel. A .md file, and standard input in a Markdown channel, are Markdown: a comment is hidden there.
  const keepComments = ![".md", ".html", ".htm", ".srt", ".vtt", ".ass"].includes(ext) && (ext !== "" || NO_MD.includes(channel || "article"));
  let text = raw, o = { noMarkers: true, codeOnly, keepComments }, ch = channel || "article", phrases = false, htmlNoCopy = false, defsOnly = false, noVisible = false;
  if ([".srt", ".vtt", ".ass"].includes(ext)) { const m = fromSubs(raw, ext); text = m.text; o = { lineAt: (i) => m.lineAt(i), noMarkers: true, codeOnly }; phrases = true; ch = channel || "script"; }
  else if ([".html", ".htm"].includes(ext)) { const m = fromHtml(raw); text = m.text; htmlNoCopy = !m.hasCopy; o = { lineAt: (i) => m.lineAt(i), noMarkers: true, codeOnly, html: true, headings: new Set(m.headings), alts: m.alts, attr: { text: m.attr.text, lineAt: (i) => m.attr.lineAt(i) } }; }
  else if (ext === ".md") { const m = fromMarkdown(raw, !NO_MD.includes(ch)); text = m.text; o = { lineAt: (i) => m.lineAt(i), noMarkers: true, codeOnly }; }
  // A markdown-rendering channel needs every code fence closed: an unclosed one would hide the rest of the copy.
  if (!o.html && !phrases && !NO_MD.includes(ch)) {
    const fl = unclosedFence(text); // the shared tokenizer handles comments, code spans and CRLF rows
    if (fl) { bail(`unclosed code fence: ${file}:${o.lineAt ? o.lineAt(text.split("\n").slice(0, fl - 1).join("\n").length + (fl > 1 ? 1 : 0)) : fl}`); }
  }
  // a submission with nothing left after conversion and comment removal has no copy to check (an approved exemption-only doc and a --code-only submission are the exceptions).
  // Such an input exits 2, but the scan still runs below: destination findings (a tracking link) and raw invisible characters are kept in the report.
  let emptyMsg = null;
  if (!codeOnly && !markers.length) {
    let rest = text; if (o.html || keepComments) rest = o.html ? "x" : text; else { const tk0 = mdTokenize(text, { code: false }), cut = (rs) => maskRanges(text, rs.sort((a, b) => a.s - b.s).map((c) => [c.s, c.e]), (x) => " ".repeat(x.length)), efs = tk0.fences.filter((f) => emptyFence(text, f)); rest = cut([...tk0.comments]); if (rest.trim() && !phrases && !NO_MD.includes(ch) && !cut([...tk0.comments, ...tk0.defs]).trim()) { rest = ""; defsOnly = true; } else if (rest.trim() && !phrases && !NO_MD.includes(ch) && !emptyBlocks(maskRanges(cut([...tk0.comments, ...tk0.tags, ...efs]), tk0.del, () => " ").replace(INVISIBLE_FILL, "")).replace(/\[[ \t]*\]\((?:[^()\s]|\([^()]*\))*(?:[ \t]+(?:"[^"]*"|'[^']*'))?[ \t]*\)/g, "").replace(/^[ \t>]*[-*_][-*_ \t]*$/gm, (l) => l.replace(/[^-*_]/g, "").length >= 3 ? "" : l).replace(/\p{Cf}/gu, "").trim()) noVisible = true; } // an image, a line break, bare tags, a horizontal rule or a link with an empty label publish no text // in a rendering channel a definition row publishes nothing; its destination is still checked before exit 2
    if (!HAS_VISIBLE.test(rest) && !defsOnly) emptyMsg = `empty input after comment removal: ${file}`;
  }
  // --code-only is valid only when the whole submission is code (closed fences or indented blocks) with nothing but whitespace outside it.
  if (codeOnly && (o.html || phrases || NO_MD.includes(ch))) { bail(`--code-only accepts only complete Markdown code blocks in a Markdown-rendering channel (not HTML, subtitle files or ${NO_MD.join("/")}): ${file}`); }
  // the shape is judged on the full submission, before exemption spans are applied: an exemption block outside code is prose around the code (markers inside parsed code were never markers), even with --allow-exempt.
  if (codeOnly && markers.length) { bail(`--code-only needs the whole submission to be code (a closed fence or an indented block, nothing else; an exemption block is not code): ${file}`); }
  if (codeOnly) {
    const tk = mdTokenize(text), code = [...tk.fences, ...(keepComments ? [] : tk.indented)].sort((a, b) => a.s - b.s); let p = 0, outside = "";
    for (const c of code) { outside += text.slice(p, c.s); p = Math.max(p, c.e); }
    outside += text.slice(p);
    if (!code.length || outside.trim() || tk.fences.some((f) => !f.closed)) { bail(`--code-only needs the whole submission to be code (a closed fence or, in Markdown, an indented block; nothing else): ${file}`); }
  }
  const found = scanProse(text, ch, phrases, o).sort((a, b) => a.line - b.line);
  if (htmlNoCopy && !codeOnly && !markers.length) emptyMsg = `empty input: no visible copy after HTML conversion: ${file}`;
  if (defsOnly) emptyMsg = `empty input after comment and link definition removal: ${file}`;
  if (noVisible) emptyMsg = `empty input: no visible text after Markdown conversion: ${file}`;
  for (const f of found) { const g = { file, ...f }; findings.push(g); if (emptyMsg) keep.add(g); }
  if (emptyMsg) bail(emptyMsg);
  input.text = text; input.html = !!o.html; input.lineAt = o.lineAt; input.keepComments = keepComments;
};
const scanned = [];
for (const input of inputs) {
  const before = findings.length;
  try { scanOne(input); scanned.push(input); }
  catch (e) { if (e instanceof RangeError && /call stack/i.test(e.message)) e = new InputError(`${input.file}: too deeply nested to scan`); if (!(e instanceof InputError)) throw e; const kept = findings.slice(before).filter((f) => f.rule === "text-invisible" || keep.has(f)); findings.length = before; for (const f of kept) findings.push(f); errors.push({ file: input.file, message: e.message }); }
}
if ((channel || "article") === "listing") findings.push(...scanBatch(scanned.map((x) => ({ file: x.file, text: x.text, html: x.html, lineAt: x.lineAt, keepComments: x.keepComments })), "listing"));

const fail = findings.filter((f) => f.level === "FAIL").length, warn = findings.length - fail;
// Findings printed are capped at MAX_PER_FILE per file and MAX_PER_RUN per run; the summary counts above stay true and one line says how many were left out.
const MAX_PER_FILE = 1000, MAX_PER_RUN = 5000, perFile = new Map(); let omitted = 0;
const shown = [];
for (const { density, silent, ...f } of findings) {
  const n = perFile.get(f.file) || 0; perFile.set(f.file, n + 1);
  if (n < MAX_PER_FILE && shown.length < MAX_PER_RUN) shown.push(f); else omitted++;
}
const fmt = (x) => printable(`${x.level}  ${x.file}:${x.line}  ${x.rule}  "${x.what}"  (${x.why})`) + "\n";
const omitLine = () => omitted ? `... ${omitted} more findings not shown (limit ${MAX_PER_FILE} per file, ${MAX_PER_RUN} per run); the counts below include them\n` : "";
for (const e of errors) console.error(printable(e.message));
// The report is written as one string and the exit code is set, never process.exit(): a pipe may still hold unread output, and exiting would cut it (and the summary line) off.
let code;
if (errors.length) { // every readable input was scanned above; an input that could not be scanned makes the run incomplete (exit 2)
  code = 2;
  if (json) writeAll(toJson({ result: "ERROR", files: scanned.length, fail, warn, omitted, findings: shown, errors }) + "\n");
  else writeAll(shown.map(fmt).join("") + omitLine() + `NO-AI-WRITING: INCOMPLETE  (${scanned.length} files scanned, ${fail} fail, ${warn} warn, ${errors.length} not scanned)\n`);
} else {
  code = fail ? 1 : 0;
  if (json) writeAll(toJson({ result: fail ? "FAIL" : "PASS", files: scanned.length, fail, warn, omitted, findings: shown }) + "\n");
  else writeAll(shown.map(fmt).join("") + omitLine() + `NO-AI-WRITING: ${fail ? "FAIL" : "PASS"}  (${scanned.length} files, ${fail} fail, ${warn} warn)\n`);
}
process.exitCode = code;
} catch (e) { if (!(e instanceof UsageExit)) throw e; process.exitCode = 2; }
if (outErr) { console.error(`cannot write to standard output: ${outErr}`); process.exitCode = 2; }

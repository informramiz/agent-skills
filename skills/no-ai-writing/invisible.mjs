// Invisible Unicode: characters a reader cannot see, counted on the SOURCE before any normalization strips them. Code and comments are scanned too.
// Shared by check.mjs (reports them as text-invisible) and strip-invisible.mjs (removes them). Same level in every channel.
// FAIL: U+200B, U+2060, U+2061-2064, U+206A-206F, U+180E (outside Mongolian text), U+FFF9-FFFB, U+034F (outside Hebrew/Arabic/Syriac/Thaana text), U+2800 (outside Braille), U+115F/U+1160/U+3164/U+FFA0 (unless a Hangul character that is not one of these four fillers is next to it, direction marks skipped), U+FEFF in the decoded text (the file's own leading byte order mark is consumed by the decoder first), bidi controls U+202A-202E and U+2066-2069, U+200E/U+200F/U+061C, U+17B4/U+17B5, U+FFFC, C0 and C1 control characters except tab, newline and carriage return (U+0085 and DEL included), tag characters outside a valid
//   emoji tag sequence, U+200D outside an emoji ZWJ sequence (or between letters of a joining script), U+200C outside Arabic/Persian/Urdu/Indic letters.
// not reported: U+200E/U+200F/U+061C when, on its own line and skipping spaces, punctuation, digits and other direction marks, the nearest letter before it and the nearest letter after it are one RTL (Arabic, Hebrew, Syriac, Thaana) and one not, or only one side has a letter on the line and it is RTL (the end or start of an RTL line), because removing it moves punctuation on screen; the same marks directly between an RTL letter and a digit or punctuation mark (spaces skipped); U+180E between two Mongolian letters (U+1820-U+18AA); U+200B between two letters/marks of Thai, Lao, Khmer or Myanmar;
//   a tag run is exempt only as the England, Scotland or Wales flag (gbeng, gbsct, gbwls).
// WARN: U+00AD soft hyphen, odd spaces U+2000-200A, U+205F, U+3000.
// Ignored: U+00A0, U+202F, the file's own leading byte order mark (removed by the decoder), variation selectors.
const NAMES = { 0x200b: "zero width space", 0x2060: "word joiner", 0x180e: "Mongolian vowel separator", 0xfeff: "byte order mark / zero width no-break space", 0x200e: "left-to-right mark", 0x200f: "right-to-left mark", 0x200d: "zero width joiner", 0x200c: "zero width non-joiner", 0xad: "soft hyphen", 0x34f: "combining grapheme joiner", 0x115f: "Hangul choseong filler", 0x1160: "Hangul jungseong filler", 0x3164: "Hangul filler", 0xffa0: "halfwidth Hangul filler", 0x2800: "Braille blank", 0x61c: "Arabic letter mark", 0x17b4: "Khmer vowel inherent AQ", 0x17b5: "Khmer vowel inherent AA", 0xfffc: "object replacement character", 0x85: "next line control", 0x205f: "medium mathematical space", 0x3000: "ideographic space" };
const name = (cp) => NAMES[cp] || (cp >= 0x202a && cp <= 0x202e ? "bidi embedding/override control" : cp >= 0x2066 && cp <= 0x2069 ? "bidi isolate control" : cp >= 0x2061 && cp <= 0x2064 ? "invisible math operator" : cp >= 0x206a && cp <= 0x206f ? "deprecated format control" : cp >= 0xfff9 && cp <= 0xfffb ? "interlinear annotation control" : cp >= 0xe0000 && cp <= 0xe007f ? "tag character" : cp >= 0x2000 && cp <= 0x200a ? "odd space" : cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) ? "control character" : "invisible character");

const PICT = /\p{Extended_Pictographic}/u, MODIFIER = /[\u{1F3FB}-\u{1F3FF}\ufe0f\u20e3]/u;
// Scripts whose words legitimately carry ZWNJ and ZWJ.
const JOINING = /[\p{scx=Arabic}\p{scx=Syriac}\p{scx=Thaana}\p{scx=Devanagari}\p{scx=Bengali}\p{scx=Gurmukhi}\p{scx=Gujarati}\p{scx=Oriya}\p{scx=Tamil}\p{scx=Telugu}\p{scx=Kannada}\p{scx=Malayalam}\p{scx=Sinhala}]/u;

const LINE_END = /^[\n\r\u2028\u2029]$/, DIGIT_PUNCT = /[\p{N}\p{P}]/u;
const LETTER = /\p{L}/u, MONGOLIAN = (cp) => cp >= 0x1820 && cp <= 0x18aa;
const RTL = /[\p{scx=Arabic}\p{scx=Hebrew}\p{scx=Syriac}\p{scx=Thaana}]/u;
const SEA = [/\p{scx=Thai}/u, /\p{scx=Lao}/u, /\p{scx=Khmer}/u, /\p{scx=Myanmar}/u], LM = /[\p{L}\p{M}]/u;
const HANGUL = /\p{scx=Hangul}/u, BRAILLE = /[\u2801-\u28ff]/u;
const FLAGS = new Set(["gbeng", "gbsct", "gbwls"]);

// Returns [{ i, cp, level, what }] for the characters in `s` (i = UTF-16 index). Masked ranges must already be blanked by the caller.
export function invisibleHits(s) {
  const cps = [...s].map((ch, k) => ({ ch, cp: ch.codePointAt(0) })); // code points; positions are recomputed below
  let pos = 0; for (const c of cps) { c.i = pos; pos += c.ch.length; }
  const hits = [], flag = (c, level) => hits.push({ i: c.i, cp: c.cp, level, what: `U+${c.cp.toString(16).toUpperCase().padStart(4, "0")} ${name(c.cp)}` });
  const prevBase = (k) => { let j = side(k, -1) ? pD[k] : -1; while (j >= 0 && MODIFIER.test(cps[j].ch)) j = pD[j]; return j >= 0 ? cps[j] : null; }; // the character before k, skipping direction marks and emoji modifiers
  // A valid emoji tag sequence is a black flag, tag letters U+E0020-E007E and the cancel tag U+E007F (the England flag): the whole run is exempt.
  const okTag = new Set();
  for (let k = 0; k < cps.length; k++) if (cps[k].cp === 0x1f3f4) { let j = k + 1; while (j < cps.length && cps[j].cp >= 0xe0020 && cps[j].cp <= 0xe007e) j++; if (j > k + 1 && cps[j]?.cp === 0xe007f && j - k - 1 >= 2 && j - k - 1 <= 6 && FLAGS.has(cps.slice(k + 1, j).map((x) => String.fromCharCode(x.cp - 0xe0000)).join(""))) for (let t = k + 1; t <= j; t++) okTag.add(t); }
  // A direction mark between RTL text and Latin text, digits or punctuation (nearest non-space neighbour on each side) is real multilingual layout.
  // Direction marks are skipped when looking at a neighbour: a mark is judged by the text around the whole run of marks, so removing one mark never changes how another is judged.
  const isDir = (ch) => ch === "\u200E" || ch === "\u200F" || ch === "\u061C";
  // The nearest neighbour is read from tables built once (on the first lookup), so a long run of marks or spaces costs nothing per mark.
  let pD = null, nD, pS, nS; // previous/next index that is not a direction mark (D), and that is neither a mark nor whitespace (S)
  const buildSides = () => {
    const n = cps.length; pD = new Int32Array(n); nD = new Int32Array(n); pS = new Int32Array(n); nS = new Int32Array(n);
    // A line boundary ends the lookup: the nearest non-space neighbour is never on another line.
    let d = -1, s = -1; for (let k = 0; k < n; k++) { pD[k] = d; pS[k] = s; const ch = cps[k].ch; if (LINE_END.test(ch)) s = -1; if (!isDir(ch)) { d = k; if (!/\s/.test(ch)) s = k; } }
    d = -1; s = -1; for (let k = n - 1; k >= 0; k--) { nD[k] = d; nS[k] = s; const ch = cps[k].ch; if (LINE_END.test(ch)) s = -1; if (!isDir(ch)) { d = k; if (!/\s/.test(ch)) s = k; } }
  };
  const side = (k, d) => { if (!pD) buildSides(); const j = d < 0 ? pD[k] : nD[k]; return j >= 0 ? cps[j] : undefined; };
  const near = (k, d) => { if (!pD) buildSides(); const j = d < 0 ? pS[k] : nS[k]; return j >= 0 ? cps[j].ch : undefined; };
  // "Beside Hangul": the next character on either side (direction marks skipped) is Hangul and is not itself one of the four fillers U+115F, U+1160, U+3164, U+FFA0.
  const FILLERS = new Set([0x115f, 0x1160, 0x3164, 0xffa0]);
  const hangulSide = (k, d) => { const x = side(k, d); return !!x && HANGUL.test(x.ch) && !FILLERS.has(x.cp); };
  // The nearest letter before and after a mark on its own line, found in one pass each (spaces, punctuation, digits and other direction marks are skipped); built on the first mark only.
  let prevL = null, nextL = null;
  const buildLetters = () => {
    const n = cps.length; prevL = new Int32Array(n); nextL = new Int32Array(n);
    let last = -1; for (let k = 0; k < n; k++) { prevL[k] = last; const ch = cps[k].ch; if (LINE_END.test(ch)) last = -1; else if (LETTER.test(ch)) last = k; }
    last = -1; for (let k = n - 1; k >= 0; k--) { nextL[k] = last; const ch = cps[k].ch; if (LINE_END.test(ch)) last = -1; else if (LETTER.test(ch)) last = k; }
  };
  // Kept when those two letters are one RTL and one not, or when only one side has a letter on the line and it is RTL (the trailing or leading mark of RTL text: dropping it moves the closing punctuation on screen).
  const strongBoundary = (k) => {
    if (!prevL) buildLetters();
    const a = prevL[k] >= 0 ? RTL.test(cps[prevL[k]].ch) : null, b = nextL[k] >= 0 ? RTL.test(cps[nextL[k]].ch) : null;
    if (a === null && b === null) return false;
    return a === null ? b : b === null ? a : a !== b;
  };
  // The fallback is only the documented case: an RTL letter on one side and a digit or punctuation mark on the other (spaces skipped, same line).
  const rtlBoundary = (k) => { if (strongBoundary(k)) return true; const a = near(k, -1), b = near(k, 1); if (!a || !b) return false; return (RTL.test(a) && DIGIT_PUNCT.test(b)) || (RTL.test(b) && DIGIT_PUNCT.test(a)); };
  for (let k = 0; k < cps.length; k++) {
    const c = cps[k], cp = c.cp;
    if (cp === 0x200e || cp === 0x200f || cp === 0x61c) { if (!rtlBoundary(k)) flag(c, "FAIL"); }
    else if (cp === 0x200b && side(k, -1) && side(k, 1) && LM.test(side(k, -1).ch) && LM.test(side(k, 1).ch) && SEA.some((r) => r.test(side(k, -1).ch) && r.test(side(k, 1).ch))) continue;
    else if (cp === 0x180e && side(k, -1) && side(k, 1) && MONGOLIAN(side(k, -1).cp) && MONGOLIAN(side(k, 1).cp)) continue; // between Mongolian letters it shapes the final vowel
    else if (cp === 0x200b || cp === 0x2060 || cp === 0x180e || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069)) flag(c, "FAIL");
    else if (cp === 0x34f) { const a = near(k, -1), b = near(k, 1); if (!((a && RTL.test(a)) || (b && RTL.test(b)))) flag(c, "FAIL"); } // a grapheme joiner between marks of Hebrew, Arabic, Syriac or Thaana text is real; anywhere else it is invisible
    else if (cp === 0x2800) { if (!((side(k, -1) && BRAILLE.test(side(k, -1).ch)) || (side(k, 1) && BRAILLE.test(side(k, 1).ch)))) flag(c, "FAIL"); } // a blank cell inside Braille text is real
    else if (FILLERS.has(cp)) { if (!(hangulSide(k, -1) || hangulSide(k, 1))) flag(c, "FAIL"); } // a Hangul filler beside other (non-filler) Hangul is real Korean text; alone, or next to another filler, it is invisible
    else if (cp === 0x17b4 || cp === 0x17b5 || cp === 0xfffc || (cp < 0x20 && cp !== 9 && cp !== 10 && cp !== 13) || (cp >= 0x7f && cp <= 0x9f) || (cp >= 0x2061 && cp <= 0x2065) || (cp >= 0x206a && cp <= 0x206f) || (cp >= 0xfff0 && cp <= 0xfffb) || (cp >= 0x1bca0 && cp <= 0x1bca3) || (cp >= 0x1d173 && cp <= 0x1d17a)) flag(c, "FAIL");
    else if (cp === 0xfeff) flag(c, "FAIL"); // the decoder has already consumed the file's own byte order mark, so any U+FEFF left in the text is a finding
    else if (cp >= 0xe0000 && cp <= 0xe007f) { if (!okTag.has(k)) flag(c, "FAIL"); }
    else if (cp === 0x200d) {
      const p = prevBase(k), n = side(k, 1);
      const emoji = p && n && PICT.test(p.ch) && PICT.test(n.ch);
      const script = (p && JOINING.test(p.ch)) || (n && JOINING.test(n.ch));
      if (!emoji && !script) flag(c, "FAIL");
    }
    else if (cp === 0x200c) { const p = side(k, -1), n = side(k, 1); if (!((p && JOINING.test(p.ch)) || (n && JOINING.test(n.ch)))) flag(c, "FAIL"); }
    else if (cp === 0xad || (cp >= 0x2000 && cp <= 0x200a) || cp === 0x205f || cp === 0x3000) flag(c, "WARN");
  }
  return hits;
}

// Invisible and bidi characters are findings wherever they sit: in prose, code fences, inline code, comments, <script>/<style>, <pre>/<code> and code-like .txt lines
// (a hidden bidi override in a code sample is the "Trojan Source" attack). Only an approved exemption block, blanked by the caller, is skipped.
export function maskSource(raw) { return raw; }

// Odd spaces, NEL, a vertical tab, a form feed and U+001C-001F separate words: the strip tool turns each into one plain space; every other hit is deleted.
export const SPACED = (cp) => (cp >= 0x2000 && cp <= 0x200a) || cp === 0x205f || cp === 0x3000 || cp === 0x85 || cp === 0x0b || cp === 0x0c || (cp >= 0x1c && cp <= 0x1f);

// Structure (markers, fences, front matter, headings, lists) is read on the text with invisible characters ignored where they lead a line.
// A hit that sits at the start of its line, behind nothing but spaces, tabs and other hits, is dropped from the structural copy (an odd space becomes a plain space, as the strip tool writes it).
// The hit itself is still reported and still stripped; only the reading of the line changes. Returns { text, toRaw }: toRaw(v, end) maps an offset of the copy back to the source
// (a span start sits before the dropped characters of its row, a span end after them). Without such a hit the text is returned as given.
const LEAD_RANGES = [[0x1, 0x8], [0xb, 0xc], [0xe, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180e, 0x180e], [0x2000, 0x200f], [0x202a, 0x202e], [0x205f, 0x206f], [0x2800, 0x2800], [0x3000, 0x3000], [0x3164, 0x3164], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff0, 0xfffc], [0x1bca0, 0x1bca3], [0x1d173, 0x1d17a], [0xe0000, 0xe007f]]; // a superset of what invisibleHits can report
const hexCp = (n) => "\\" + "u{" + n.toString(16) + "}";
const LEAD_CANDIDATE = new RegExp("^[ \t]*[" + LEAD_RANGES.map(([a, b]) => hexCp(a) + (b > a ? "-" + hexCp(b) : "")).join("") + "]", "mu");
export function seeThrough(text) {
  if (!LEAD_CANDIDATE.test(text)) return { text, toRaw: (v) => v };
  const WS = /[ \t]*/y, lead = []; // lead: the hits that lead their line, with text after them on that line
  let ls = 0, nl = text.indexOf("\n"), okEnd = -1, pend = [], lineOf = -1; // okEnd: the offset up to which the current line holds only spaces, tabs and hits; the line breaks are walked once, so a long line costs nothing extra
  if (nl < 0) nl = Infinity;
  const flush = () => { if (pend.length && okEnd < text.length && text[okEnd] !== "\n") for (const x of pend) lead.push(x); pend = []; }; // a line of nothing but blanks and hits has no structure to hide
  for (const h of invisibleHits(text)) {
    while (nl < h.i) { ls = nl + 1; nl = text.indexOf("\n", ls); if (nl < 0) nl = Infinity; }
    if (ls !== lineOf) { flush(); lineOf = ls; WS.lastIndex = ls; WS.exec(text); okEnd = WS.lastIndex; } // first hit on this line: the prefix must be blank up to it
    if (h.i !== okEnd) continue; // something else leads the line before this hit
    pend.push(h);
    WS.lastIndex = h.i + String.fromCodePoint(h.cp).length; WS.exec(text); okEnd = WS.lastIndex; // blanks after a hit extend the prefix
  }
  flush();
  const parts = [], cuts = []; let p = 0, deleted = 0;
  for (const h of lead) {
    const len = String.fromCodePoint(h.cp).length;
    parts.push(text.slice(p, h.i)); p = h.i + len;
    if (SPACED(h.cp)) parts.push(" "); else { cuts.push([h.i - deleted, len]); deleted += len; }
  }
  if (!lead.length) return { text, toRaw: (v) => v };
  parts.push(text.slice(p));
  // cuts: [offset in the copy where characters were dropped, how many]; cumulative sums map a copy offset back to the source
  const cum = []; let sum = 0; for (const [, n] of cuts) { sum += n; cum.push(sum); }
  const toRaw = (v, end) => { let lo = 0, hi = cuts.length - 1, k = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (end ? cuts[mid][0] <= v : cuts[mid][0] < v) { k = mid; lo = mid + 1; } else hi = mid - 1; } return v + (k >= 0 ? cum[k] : 0); };
  return { text: parts.join(""), toRaw };
}
// The source with the spans found on its structural copy (see seeThrough) blanked, newlines kept: what is left to scan for invisible characters.
export function blankSpans(raw, st, spans) {
  if (!spans.length) return raw;
  const parts = []; let p = 0;
  for (const [a, b] of spans) { const ra = st.toRaw(a, false), rb = st.toRaw(b, true); parts.push(raw.slice(p, ra), raw.slice(ra, rb).replace(/[^\n]/g, " ")); p = rb; }
  return parts.join("") + raw.slice(p);
}

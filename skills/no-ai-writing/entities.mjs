// HTML character references for check.mjs: a compact table of the HTML5 named references that matter for prose (every named whitespace and
// punctuation reference, the whole Latin-1 set, the common typographic, currency, arrow, math and Greek ones), plus the decoder with the HTML text and
// attribute rules (WHATWG HTML, "named character reference state"). Node built-ins only.
//
// The table is derived from the WHATWG HTML Standard (https://html.spec.whatwg.org/). Portions of the Standard incorporated into source code are
// licensed under the BSD 3-Clause License:
//
// Copyright © WHATWG (Apple, Google, Mozilla, Microsoft).
//
// Redistribution and use in source and binary forms, with or without modification, are permitted provided that the following conditions are met:
//
// 1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following disclaimer.
//
// 2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following disclaimer in the
//    documentation and/or other materials provided with the distribution.
//
// 3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote products derived from this
//    software without specific prior written permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
// THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
// CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
// PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF
// LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF THIS
// SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

// Latin-1 (U+00A0 to U+00FF), in code point order. All of these are also recognised without the closing semicolon (the HTML legacy set).
const LATIN1 = "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml".split(" ");

export const ENTITIES = {
  ...Object.fromEntries(LATIN1.map((n, i) => [n, String.fromCharCode(0xa0 + i)])),
  // ASCII punctuation and whitespace
  Tab: "\t", NewLine: "\n", excl: "!", quot: '"', QUOT: '"', num: "#", dollar: "$", percnt: "%", amp: "&", AMP: "&", apos: "'", lpar: "(", rpar: ")", ast: "*", midast: "*", plus: "+", comma: ",", period: ".", sol: "/", colon: ":", semi: ";", lt: "<", LT: "<", equals: "=", gt: ">", GT: ">", quest: "?", commat: "@",
  lsqb: "[", lbrack: "[", bsol: "\\", rsqb: "]", rbrack: "]", Hat: "^", lowbar: "_", UnderBar: "_", grave: "`", DiacriticalGrave: "`", lcub: "{", lbrace: "{", verbar: "|", vert: "|", VerticalLine: "|", rcub: "}", rbrace: "}",
  COPY: "©", REG: "®", circledR: "®", copysr: "℗", centerdot: "·", CenterDot: "·", die: "¨", Dot: "¨", DoubleDot: "¨", strns: "¯", pm: "±", PlusMinus: "±", div: "÷", half: "½", Cedilla: "¸", DiacriticalAcute: "´", angst: "Å",
  // spaces, joiners, marks
  ensp: "\u2002", emsp: "\u2003", emsp13: "\u2004", emsp14: "\u2005", numsp: "\u2007", puncsp: "\u2008", thinsp: "\u2009", ThinSpace: "\u2009", hairsp: "\u200a", VeryThinSpace: "\u200a", ZeroWidthSpace: "\u200B", NegativeVeryThinSpace: "\u200B", NegativeThinSpace: "\u200B", NegativeMediumSpace: "\u200B", NegativeThickSpace: "\u200B", zwnj: "\u200C", zwj: "\u200D", lrm: "\u200E", rlm: "\u200F", MediumSpace: "\u205f", NoBreak: "\u2060", ApplyFunction: "\u2061", af: "\u2061", InvisibleTimes: "\u2062", it: "\u2062", InvisibleComma: "\u2063", ic: "\u2063",
  // dashes, quotes, bullets, typographic marks
  hyphen: "‐", dash: "‐", ndash: "–", mdash: "—", horbar: "―", Verbar: "‖", Vert: "‖", lsquo: "‘", OpenCurlyQuote: "‘", rsquo: "’", rsquor: "’", CloseCurlyQuote: "’", sbquo: "‚", lsquor: "‚", ldquo: "“", OpenCurlyDoubleQuote: "“", rdquo: "”", rdquor: "”", CloseCurlyDoubleQuote: "”", bdquo: "„", ldquor: "„", dagger: "†", Dagger: "‡", ddagger: "‡", bull: "•", bullet: "•", nldr: "‥", hellip: "…", mldr: "…", permil: "‰", pertenk: "‱", prime: "′", Prime: "″", tprime: "‴", bprime: "‵", backprime: "‵", lsaquo: "‹", rsaquo: "›", oline: "‾", OverBar: "‾", caret: "⁁", hybull: "⁃", frasl: "⁄", bsemi: "⁏", qprime: "⁗", incare: "℅", numero: "№", trade: "™", TRADE: "™", ohm: "Ω", mho: "℧",
  // currency
  euro: "€",
  // Latin Extended and spacing modifiers
  OElig: "Œ", oelig: "œ", Scaron: "Š", scaron: "š", Yuml: "Ÿ", fnof: "ƒ", circ: "ˆ", tilde: "˜", DiacriticalTilde: "˜", Amacr: "Ā", amacr: "ā", Emacr: "Ē", emacr: "ē", Imacr: "Ī", imacr: "ī", Omacr: "Ō", omacr: "ō", Umacr: "Ū", umacr: "ū", Lstrok: "Ł", lstrok: "ł", Zcaron: "Ž", zcaron: "ž", Ccaron: "Č", ccaron: "č", Ecaron: "Ě", ecaron: "ě", Rcaron: "Ř", rcaron: "ř", Gbreve: "Ğ", gbreve: "ğ", Idot: "İ", imath: "ı", inodot: "ı", Sacute: "Ś", sacute: "ś", Cacute: "Ć", cacute: "ć", Nacute: "Ń", nacute: "ń", Zacute: "Ź", zacute: "ź", Zdot: "Ż", zdot: "ż", Aogon: "Ą", aogon: "ą", Eogon: "Ę", eogon: "ę",
  // arrows, math, symbols
  larr: "←", leftarrow: "←", uarr: "↑", uparrow: "↑", rarr: "→", rightarrow: "→", darr: "↓", downarrow: "↓", harr: "↔", leftrightarrow: "↔", lArr: "⇐", uArr: "⇑", rArr: "⇒", dArr: "⇓", hArr: "⇔", crarr: "↵", forall: "∀", part: "∂", exist: "∃", empty: "∅", nabla: "∇", isin: "∈", notin: "∉", ni: "∋", prod: "∏", sum: "∑", minus: "−", mnplus: "∓", lowast: "∗", radic: "√", Sqrt: "√", prop: "∝", infin: "∞", ang: "∠", and: "∧", or: "∨", cap: "∩", cup: "∪", int: "∫", there4: "∴", therefore: "∴", sim: "∼", cong: "≅", asymp: "≈", ap: "≈", approx: "≈", ne: "≠", NotEqual: "≠", equiv: "≡", le: "≤", leq: "≤", ge: "≥", geq: "≥", sub: "⊂", sup: "⊃", nsub: "⊄", sube: "⊆", supe: "⊇", oplus: "⊕", otimes: "⊗", perp: "⊥", sdot: "⋅", lceil: "⌈", rceil: "⌉", lfloor: "⌊", rfloor: "⌋", lang: "⟨", rang: "⟩", loz: "◊", spades: "♠", clubs: "♣", hearts: "♥", diams: "♦", check: "✓", checkmark: "✓", cross: "✗", star: "☆", starf: "★", bigstar: "★", phone: "☎", female: "♀", male: "♂", sung: "♪", flat: "♭", natural: "♮", sharp: "♯", malt: "✠", sext: "✶", boxh: "─", boxv: "│", block: "█", blk14: "░", blk12: "▒", blk34: "▓", squ: "□", square: "□", squf: "▪", utri: "▵", dtri: "▿", ltri: "◃", rtri: "▹", cir: "○", bigcirc: "◯", ell: "ℓ", weierp: "℘", image: "ℑ", real: "ℜ", alefsym: "ℵ", aleph: "ℵ",
  // Greek
  Alpha: "Α", Beta: "Β", Gamma: "Γ", Delta: "Δ", Epsilon: "Ε", Zeta: "Ζ", Eta: "Η", Theta: "Θ", Iota: "Ι", Kappa: "Κ", Lambda: "Λ", Mu: "Μ", Nu: "Ν", Xi: "Ξ", Omicron: "Ο", Pi: "Π", Rho: "Ρ", Sigma: "Σ", Tau: "Τ", Upsilon: "Υ", Phi: "Φ", Chi: "Χ", Psi: "Ψ", Omega: "Ω", alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", zeta: "ζ", eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", omicron: "ο", pi: "π", rho: "ρ", sigmaf: "ς", sigma: "σ", tau: "τ", upsilon: "υ", phi: "φ", chi: "χ", psi: "ψ", omega: "ω", thetasym: "ϑ", upsih: "ϒ", piv: "ϖ",
};

// Names HTML5 also accepts without the closing semicolon: the Latin-1 set and amp, lt, gt, quot (and their upper-case forms COPY, REG, AMP, LT, GT, QUOT).
const LEGACY = new Set([...LATIN1, "amp", "lt", "gt", "quot", "AMP", "LT", "GT", "QUOT", "COPY", "REG"]);
const LEGACY_BY_LENGTH = [...LEGACY].sort((a, b) => b.length - a.length);

const scalar = (n) => {
  if (!Number.isInteger(n) || n <= 0 || n > 0x10ffff || (n >= 0xd800 && n <= 0xdfff)) return null;
  return String.fromCodePoint(n);
};
// Whitespace results render as one space in HTML text, so tab, newline, form feed and carriage return become a space (the same words, whichever way they were written).
const ws = (c) => (/^[\t\n\f\r]$/.test(c) ? " " : c);

// Decode character references in `s`. attr: the text is an attribute value (a legacy name with no semicolon, followed by "=" or a letter or digit, stays literal).
export function decode(s, attr = false) {
  return s.replace(/&(?:#[xX]([0-9a-fA-F]+);?|#([0-9]+);?|([a-zA-Z][a-zA-Z0-9]*)(;?))/g, (e, hx, dc, nm, semi, off) => {
    if (hx != null) return ws(scalar(parseInt(hx, 16)) ?? e);
    if (dc != null) return ws(scalar(parseInt(dc, 10)) ?? e);
    if (Object.hasOwn(ENTITIES, nm) && (semi || LEGACY.has(nm))) return attr && !semi && s[off + e.length] === "=" ? e : ws(ENTITIES[nm]);
    const p = attr ? null : LEGACY_BY_LENGTH.find((l) => nm.startsWith(l)); // text only: "&ampfoo" is "&foo" and "&notit;" is "¬it;"
    if (p) return ws(ENTITIES[p]) + nm.slice(p.length) + semi;
    return e;
  });
}

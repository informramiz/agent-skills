#!/usr/bin/env node
// ai-look-check: flags the "AI default look" (warm cream grounds, clay accents, violet gradients, generic fonts, stock layouts and copy).
// Usage:
//   node check.mjs <file|dir>...        scan source files and images
//   node check.mjs --url <https://...>  scan a live page (HTML + its stylesheets)
//   node check.mjs <video.mp4> [--every <seconds>]  sample frames (needs ffmpeg; --every 0.1 to 1000000, at most 3 decimals; at most 10000 frames, more is INCOMPLETE); subtitle files (.ass/.srt/.vtt) scan as text
//   --text <file|dir> (alias --script)  scan a narration script, article or message for stock AI phrasing: prose rules only, no palette, font or layout checks
//   --allow <name,...>  accept named fonts (generic-font / serif-display WARNs) and the word "violet" (generic-violet) as deliberate choices
//   --channel <name>    wording limits for --text: article (default), docs, script, caption, listing, email, ticket
//   env CHROME_PATH     Chrome/Chromium binary for --url (otherwise the usual install paths are tried)
//   --json   machine-readable output      --waivers <file>  path globs to skip (third-party logos only)
// Exit: 0 PASS, 1 FAIL, 2 INCOMPLETE (nothing analysed, or an input or part of a video could not be scanned; FAILs are still listed) or usage error. No dependencies (Node 20+). Images need macOS `sips` or ImageMagick 7 (`magick`).
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawnSync as spawnRaw } from "node:child_process";
import { fileURLToPath } from "node:url";
import { scanProse, CHANNELS } from "./text-tells.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const ban = JSON.parse(fs.readFileSync(path.join(here, "banlist.json"), "utf8"));

const TEXT_EXT = new Set([".css", ".scss", ".sass", ".less", ".html", ".htm", ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx",
  ".vue", ".svelte", ".astro", ".svg", ".json", ".xml", ".kt", ".kts", ".swift", ".dart", ".php", ".py", ".md", ".mdx", ".yml", ".yaml", ".toml", ".ass", ".ssa", ".srt", ".vtt", ".ttml", ".fcpxml", ".drp", ".edl"]);
const CSSISH = new Set([".css", ".scss", ".sass", ".less", ".html", ".htm", ".svg", ".vue", ".svelte", ".astro"]);
const IMG_EXT = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const VID_EXT = new Set([".mp4", ".mov", ".m4v", ".webm", ".mkv"]);
const SKIP_DIR = new Set(["node_modules", ".git", "dist", "build", ".next", ".nuxt", ".output", "coverage", ".gradle", "Pods", "DerivedData", ".wrangler", ".turbo", "vendor"]);
const SKIP_FILE = /^(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|.*\.map)$/; // matched against a file's name during a directory walk only

// ---------- color math (sRGB -> OKLCH) ----------
const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
// linear sRGB to OKLab, from Björn Ottosson's reference (public domain): https://bottosson.github.io/posts/oklab/
function oklab([r, g, b]) {
  const R = lin(r), G = lin(g), B = lin(b);
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function oklch(rgb) {
  const [L, a, b] = oklab(rgb);
  let H = (Math.atan2(b, a) * 180) / Math.PI; if (H < 0) H += 360;
  return { L, C: Math.hypot(a, b), H, lab: [L, a, b] };
}
const hexToRgb = (h) => { h = h.replace("#", ""); if (h.length === 3 || h.length === 4) h = [...h].map((x) => x + x).join(""); return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)); };
const rgbToHex = (rgb) => "#" + rgb.map((x) => Math.round(x).toString(16).padStart(2, "0")).join("");
function hslToRgb(h, s, l) {
  s /= 100; l /= 100; const k = (n) => (n + h / 30) % 12; const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}
const anchors = Object.entries(ban.anchors).filter(([k]) => k.startsWith("#")).map(([hex, name]) => ({ hex, name, lab: oklab(hexToRgb(hex)) }));
const inR = (v, [a, b]) => v >= a && v <= b;
/** A finding that says the page sits on a cream or warm-gray ground: a warm value inside a background declaration, or a rendered warm ground (text colours, clay, peach and warm near-black do not). */
const isGround = (f) => f.level === "FAIL" && (f.rule === "painted-warm-ground" || f.ground === true);
/** True when a CSS value holds a warm cream / warm-gray colour (hex, rgb(), hsl(), oklch(), or a bare "r g b" / "h s% l%" triplet). */
function warmValue(v) {
  const warm = (rgb) => { const j = judge(rgb); return !!j && (j.ground || j.rule === "cream-ground" || j.rule === "warm-gray"); };
  for (const m of v.matchAll(/#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/g)) if (warm(hexToRgb(m[1].length === 8 ? m[1].slice(0, 6) : m[1]))) return true;
  for (const m of v.matchAll(new RegExp(RE_RGB.source, "gi"))) if (warm(rgbOf(m))) return true;
  for (const m of v.matchAll(/^\s*(\d{1,3})[ ,]+(\d{1,3})[ ,]+(\d{1,3})\s*$/g)) { const n = m.slice(1).map(Number); if (n.every((x) => x < 256) && warm(n)) return true; }
  for (const m of v.matchAll(/hsla?\(\s*(-?[\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%|^\s*(-?[\d.]+)(?:deg)?[ ,]+([\d.]+)%[ ,]+([\d.]+)%/gi)) { const n = m.slice(1).filter((x) => x !== undefined).map(Number); if (warm(hslToRgb(((n[0] % 360) + 360) % 360, n[1], n[2]))) return true; }
  for (const m of v.matchAll(/oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+(-?[\d.]+)/gi)) { const c = { L: m[2] ? +m[1] / 100 : +m[1], C: +m[3], H: ((+m[4] % 360) + 360) % 360 }; if (ban.bands.some((b) => (b.id === "cream-ground" || b.id === "warm-gray") && inR(c.L, b.L) && inR(c.C, b.C) && inR(c.H, b.H))) return true; }
  return false;
}
// Comments blanked, offsets kept. `<!-->` and `<!--->` are complete empty comments and `--!>` closes a comment (WHATWG).
const CSS_ONLY = new Set([".css", ".scss", ".sass", ".less"]), MARKUP = new Set([".html", ".htm", ".vue", ".svelte", ".astro", ".svg", ".xml", ".md", ".mdx"]);
const blankAll = (c) => c.replace(/[^\n]/g, " ");
const BLOCK = /\/\*[\s\S]*?(?:\*\/|$)/g;
// Per file type: CSS types lose block comments; markup types lose HTML comments (not inside script, textarea and the other raw-text elements), and block comments only inside style elements and style attributes; every other type (JS, TS, Kotlin, ...) loses block comments outside quoted strings and template literals, so a glob string like "./*.css" does not hide the rest of the file.
function blankComments(raw, ext = ".html") {
  if (CSS_ONLY.has(ext)) return raw.replace(BLOCK, blankAll);
  if (MARKUP.has(ext)) {
    let t = raw; for (const [s, e] of htmlScan(raw).comments) t = t.slice(0, s) + blankAll(t.slice(s, e)) + t.slice(e);
    return t.replace(/<style\b[^>]*>[\s\S]*?(?:<\/style|$)|\bstyle\s*=\s*(?:"[^"]*"|'[^']*')/gi, (seg) => seg.replace(BLOCK, blankAll));
  }
  return raw.replace(/"(?:[^"\\\n]|\\.)*"?|`(?:[^`\\]|\\[\s\S])*`?|'(?:[^'\\\n]|\\.)*'?|\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)/g, (c) => (c.startsWith("/*") ? blankAll(c) : c));
}
/** indexOf with a memo, for scans that only move forward: once a character is known to be absent after a position, later searches from further on answer at once (keeps unclosed-bracket input linear). */
function finder(text) {
  const memo = new Map();
  return (ch, from) => {
    const m = memo.get(ch);
    if (m && m.from <= from && (m.at < 0 || m.at >= from)) return m.at;
    const at = text.indexOf(ch, from); memo.set(ch, { from, at }); return at;
  };
}
/** Spans of `text` (comments already blanked) inside a background declaration. A property counts by its full name: `--background` and `--card-background` are custom properties, not background declarations. The value runs to `;`, `}` or a bare quote (the end of a style attribute); quoted strings and balanced parentheses inside it (`url(...)`, `image-set(...)`, `linear-gradient(...)`) are part of the value. Every search moves forward only, so the work stays linear on unclosed input. */
function bgSpans(text) {
  const spans = [], find = finder(text), n = text.length;
  const skipQuoted = (i) => { const e = find(text[i], i + 1); return e < 0 ? n : e + 1; }; // a quote that never closes runs to the end
  // Value of one declaration from i: returns the end index.
  const value = (i) => {
    while (i < n) {
      const c = text[i];
      if (c === ";" || c === "}" || c === '"' || c === "'") return i;
      if (c === "(") { // balanced parentheses, with quoted strings inside
        let depth = 1, j = i + 1;
        while (j < n && depth) { const d = text[j]; if (d === '"' || d === "'") j = skipQuoted(j); else { if (d === "(") depth++; else if (d === ")") depth--; j++; } }
        i = j; continue;
      }
      i++;
    }
    return i;
  };
  const head = /(?<![\w-])(?:background(?:-?color|-?image)?|bgcolor)["']?\s*[:=]\s*["']?/gi; let m;
  while ((m = head.exec(text))) { const s = m.index, e = value(m.index + m[0].length); spans.push([s, e]); head.lastIndex = Math.max(head.lastIndex, e); }
  // Bounded patterns that stop at the next "[" or "<", so they stay linear on unclosed input.
  for (const x of text.matchAll(/\bbg-\[[^\][\n]{0,500}\]/g)) spans.push([x.index, x.index + x[0].length]);
  for (const x of text.matchAll(/<rect\b[^<>]{0,2000}>/gi)) if (/\bwidth\s*=\s*["']?100%/i.test(x[0])) spans.push([x.index, x.index + x[0].length]);
  return spans;
}
/** Mask over `raw`: 1 where a character sits inside a background declaration (background, background-color, background-image, bgcolor, bg-[...], a full-width SVG rect, and custom properties that a background declaration reads via var() and that hold a warm colour; comments ignored). `shared` lists the other sources of the same URL scan: a background declaration in any of them makes the custom property a background. */
function bgMask(raw, shared = [], ext = ".html") {
  const text = blankComments(raw, ext), spans = bgSpans(text);
  const names = new Set(); for (const t of [text, ...shared.map((x) => blankComments(x.text, x.ext))]) for (const [s, e] of t === text ? spans : bgSpans(t)) for (const m of t.slice(s, e).matchAll(/var\(\s*(--[\w-]+)/gi)) names.add(m[1]);
  // A custom property is a background only when a background declaration reads it via var(--name) and its value is a warm cream / warm-gray colour.
  // Chains are followed: `--surface: var(--cream)` read by a background makes --cream a background too, until no new name appears.
  // One pass indexes every declaration by name, so the chain costs the length of the text however many properties it has.
  const decls = new Map(); for (const m of text.matchAll(/(?<![\w-])(--[\w-]+)\s*:([^;}]*)/g)) { if (!decls.has(m[1])) decls.set(m[1], []); decls.get(m[1]).push(m); }
  const done = new Set(), queue = [...names]; let qi = 0;
  for (let n; (n = queue[qi++]) !== undefined;) {
    if (done.has(n)) continue; done.add(n);
    for (const m of decls.get(n) || []) {
      if (warmValue(m[2])) spans.push([m.index, m.index + m[0].length]);
      for (const v of m[2].matchAll(/var\(\s*(--[\w-]+)/gi)) if (!done.has(v[1])) queue.push(v[1]);
    }
  }
  const mask = new Uint8Array(text.length); for (const [s, e] of spans) mask.fill(1, s, e);
  return mask;
}

/** Returns null (allowed) or { rule, why }. */
export function judge(rgb) {
  const c = oklch(rgb);
  for (const a of anchors) {
    const d = Math.hypot(c.lab[0] - a.lab[0], c.lab[1] - a.lab[1], c.lab[2] - a.lab[2]) * 100;
    // Near-blacks differ from neutral black by less than the eye sees: only the exact hex counts there.
    if (a.lab[0] < 0.3 ? d < 0.01 : d <= ban.anchorTolerance) return { rule: "default-palette", why: `${a.name} ${a.hex}`, ground: /cream|gray|oat/.test(a.name) };
  }
  for (const b of ban.bands) if (inR(c.L, b.L) && inR(c.C, b.C) && inR(c.H, b.H)) return { rule: b.id, why: b.why };
  return null;
}

// ---------- text scanning ----------
const RE_HEX = /(^|[^&\w])#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_-])/g;
const RE_0X = /\b0x(?:[0-9a-fA-F]{2})?([0-9a-fA-F]{6})\b/g;
const RE_ASS = /&H(?:[0-9a-fA-F]{2})?([0-9a-fA-F]{2})([0-9a-fA-F]{2})([0-9a-fA-F]{2})&?/g; // &HAABBGGRR
// CSS function names are case-insensitive: RGB(...) is rgb(...).
// Channels are integers, decimals or percentages: rgb(244 241 234), rgb(95.7% 94.5% 91.8%), rgb(244.5, 241, 234).
const RE_RGB = /rgba?\(\s*(\d*\.?\d+)(%?)[\s,]+(\d*\.?\d+)(%?)[\s,]+(\d*\.?\d+)(%?)/gi;
/** [r, g, b] (0-255) from a RE_RGB match; a percentage is a share of 255, values past the range are clamped. */
const rgbOf = (m) => [1, 3, 5].map((i) => Math.max(0, Math.min(255, m[i + 1] ? +m[i] * 2.55 : +m[i])));
const RE_HSL = /hsla?\(\s*(-?[\d.]+)(?:deg)?[\s,]+([\d.]+)%[\s,]+([\d.]+)%/gi;
// Tailwind / shadcn style custom properties: `--bg: 244 241 234` and `--bg: 40 20% 95%`.
const RE_VAR_RGB = /(?<![\w-])--[\w-]+\s*:\s*(\d{1,3})[ ,]+(\d{1,3})[ ,]+(\d{1,3})\s*(?=[;}"'!]|$)/g;
const RE_VAR_HSL = /(?<![\w-])--[\w-]+\s*:\s*(-?[\d.]+)(?:deg)?[ ,]+([\d.]+)%[ ,]+([\d.]+)%/g;
const RE_OKLCH = /oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+(-?[\d.]+)/gi;
const reSerif = ban.serifDisplay.map((s) => new RegExp(s, "i"));
const reGeneric = ban.fontsGeneric.map((s) => new RegExp(s, "i"));
const GV = ban.genericViolet;
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return { h: 0, s: 0, l: l * 100 };
  const s = d / (1 - Math.abs(2 * l - 1));
  const h = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: ((h * 60) + 360) % 360, s: s * 100, l: l * 100 };
}
/** True for an AI-default violet: hue 250-290, saturation over 40%, mid lightness. */
export const isViolet = (rgb) => { const c = rgbToHsl(rgb); return c.h >= GV.hue[0] && c.h <= GV.hue[1] && c.s > GV.satOver && c.l >= GV.light[0] && c.l <= GV.light[1]; };
const WINDOW = 4000, STRIDE = 3000;
const RE_FONT_CTX = /(^Style:|next\/font|Fontname|\\fn|font-family|fontFamily|font:|(?<![\w-])--[\w-]*font[\w-]*|family=|FontFamily|\.font\(|@font-face|fonts\.googleapis)/i;

// opts.textOnly: prose rules only. opts.defer: leave serif findings to the caller (a URL scan settles them once for the page and its stylesheets).
function scanText(text, label, ext, out, opts = {}) {
  if (MARKUP.has(ext) && !opts.textOnly) text = decodeMarkup(text); // a browser reads background:&#35;f4f1ea as #f4f1ea
  const SUBS = new Set([".srt", ".vtt", ".ass", ".ssa"]);
  // Subtitle files read as the script channel, except under --text with an explicit --channel.
  const channel = SUBS.has(ext) && !(opts.textOnly && out.channelSet) ? "script" : out.channel;
  if (opts.textOnly || SUBS.has(ext)) for (const f of scanProse(text.replace(/\r(?!\n)/g, "\n"), channel, SUBS.has(ext) && !opts.textOnly)) out.push({ level: f.level, at: `${label}:${f.line}`, rule: f.rule, what: f.what, why: f.why });
  if (opts.textOnly) return;
  const start = out.length;
  const lines = text.split(/\r\n|\r|\n/); // a lone CR is a line break too
  const seenFont = new Set();
  // Minified CSS is one huge line: cut it at rule ends, and cut any piece still over WINDOW characters into overlapping windows, so nothing is skipped and regexes stay fast.
  // Each row is [text, line index, offset, lim]: a match counts in the row where it starts, below lim (windows overlap by WINDOW - STRIDE characters, so any literal that short is whole in at least one window and is reported once).
  const rows = [], mask = bgMask(text, opts.shared, ext); let pos = 0;
  const addRow = (part, i, o) => { for (let s = 0; ; s += STRIDE) { const last = s + WINDOW >= part.length; rows.push([part.slice(s, s + WINDOW), i, o + s, last ? Infinity : STRIDE]); if (last) break; } };
  lines.forEach((line, i) => {
    const at0 = pos; pos += line.length + (text.startsWith("\r\n", pos + line.length) ? 2 : 1);
    if (line.length <= WINDOW) rows.push([line, i, at0, Infinity]); else { let o = at0; for (const part of line.split(/(?<=[};])/)) { addRow(part, i, o); o += part.length; } }
  });
  rows.forEach(([line, i, off, lim]) => {
    const at = `${label}:${i + 1}`;
    // k = offset of the colour literal in the line; a warm value only counts as a ground inside a background declaration.
    const hit = (rgb, raw, k) => { if (k >= lim) return; const j = judge(rgb), bg = mask[off + k] === 1; if (j) out.push({ level: "FAIL", at, rule: j.rule, what: raw, why: j.why, ground: bg && (j.ground || j.rule === "cream-ground" || j.rule === "warm-gray") }); else if (isViolet(rgb) && !out.allow.includes("violet")) out.push({ level: "WARN", at, rule: "generic-violet", what: raw, why: "violet / indigo-violet accent, gradient or glow: the AI-default colour; pass --allow violet if it is a deliberate choice" }); };
    let m;
    RE_HEX.lastIndex = 0;
    while ((m = RE_HEX.exec(line))) {
      const h = m[2];
      if (h.length <= 4 && !CSSISH.has(ext)) continue;
      // Android colour resources are #AARRGGBB, everything else (CSS, SVG, ...) is #RRGGBBAA.
      hit(hexToRgb(h.length === 8 ? (ext === ".xml" ? h.slice(2) : h.slice(0, 6)) : h), "#" + h, m.index + m[1].length);
    }
    if (ext === ".kt" || ext === ".kts" || ext === ".swift" || ext === ".dart" || ext === ".xml") {
      RE_0X.lastIndex = 0; while ((m = RE_0X.exec(line))) hit(hexToRgb(m[1]), m[0], m.index);
    }
    if (ext === ".ass" || ext === ".ssa") { RE_ASS.lastIndex = 0; while ((m = RE_ASS.exec(line))) hit([parseInt(m[3], 16), parseInt(m[2], 16), parseInt(m[1], 16)], m[0], m.index); }
    RE_RGB.lastIndex = 0; while ((m = RE_RGB.exec(line))) hit(rgbOf(m), m[0] + ")", m.index);
    RE_HSL.lastIndex = 0; while ((m = RE_HSL.exec(line))) hit(hslToRgb(((+m[1] % 360) + 360) % 360, +m[2], +m[3]), m[0] + ")", m.index);
    RE_VAR_RGB.lastIndex = 0; while ((m = RE_VAR_RGB.exec(line))) if (+m[1] < 256 && +m[2] < 256 && +m[3] < 256) hit([+m[1], +m[2], +m[3]], m[0], m.index);
    RE_VAR_HSL.lastIndex = 0; while ((m = RE_VAR_HSL.exec(line))) hit(hslToRgb(((+m[1] % 360) + 360) % 360, +m[2], +m[3]), m[0], m.index);
    RE_OKLCH.lastIndex = 0;
    while ((m = RE_OKLCH.exec(line))) {
      if (m.index >= lim) continue;
      const c = { L: m[2] ? +m[1] / 100 : +m[1], C: +m[3], H: ((+m[4] % 360) + 360) % 360 };
      for (const b of ban.bands) if (inR(c.L, b.L) && inR(c.C, b.C) && inR(c.H, b.H)) out.push({ level: "FAIL", at, rule: b.id, what: m[0] + ")", why: b.why, ground: (b.id === "cream-ground" || b.id === "warm-gray") && mask[off + m.index] === 1 });
    }
    if (RE_FONT_CTX.test(line)) {
      // Font names in a Google Fonts URL are written Space+Grotesk or Open%20Sans: read them as words.
      const names = line.replace(/%20|\+/g, " ");
      for (const re of reGeneric) { const f = names.match(re); if (f && f.index < lim) { const name = f[0]; if (!allowed(out, name)) out.push({ level: "WARN", at, rule: "generic-font", what: name, why: "AI-default face; pass --allow <font> if it is a deliberate choice" }); } }
      for (const re of reSerif) { const f = names.match(re); if (f && f.index < lim) { const name = f[0]; if (!allowed(out, name)) seenFont.add(name.toLowerCase() + "\u0000" + at); } }
    }
    if (ext !== ".md" && ext !== ".mdx") for (const g of ban.glyphs) { const k = line.indexOf(g); if (k >= 0 && k < lim) out.push({ level: "FAIL", at, rule: "spark-glyph", what: g, why: "spark / asterisk-burst motif (the AI-assistant mark family)" }); }
    if (CSSISH.has(ext)) layoutLine(line, at, out, lim);
  });
  if (CSSISH.has(ext)) layoutFile(text, label, out);
  for (const s of seenFont) { const [f, at] = s.split("\u0000"); out.serif.push({ at, what: f }); }
  if (!opts.defer) settleSerif(out, start);
}
/** A serif display face is a FAIL only when the same file / URL scan (out[start..]) has a cream or warm-gray ground; otherwise a WARN. */
function settleSerif(out, start) {
  const warm = out.slice(start).some(isGround);
  for (const s of out.serif.splice(0)) out.push({ level: warm ? "FAIL" : "WARN", at: s.at, rule: "serif-display", what: s.what, why: warm ? "editorial serif together with a warm ground = the AI default look" : "editorial serif: fine if chosen on purpose; pass --allow <font> to accept it" });
}

// ---------- image scanning ----------
/** 24/32-bit BMP -> [r,g,b] pixels, or null when the header, dimensions, pixel offset or padded pixel data are invalid. */
function readBmp(file) {
  const b = fs.readFileSync(file);
  if (b.length < 30 || b[0] !== 0x42 || b[1] !== 0x4d) return null;
  const dib = b.readUInt32LE(14);
  if (![40, 52, 56, 108, 124].includes(dib) || 14 + dib > b.length) return null; // BITMAPINFOHEADER family only; the 12-byte core header has a different layout
  const comp = b.readUInt32LE(30);
  if (comp !== 0 && comp !== 3) return null; // uncompressed (BI_RGB) or BI_BITFIELDS only
  const off = b.readUInt32LE(10), w = b.readInt32LE(18), h = Math.abs(b.readInt32LE(22)), bpp = b.readUInt16LE(28);
  if (bpp !== 24 && bpp !== 32) return null;
  if (w < 1 || h < 1 || w > 16384 || h > 16384 || off < 14 + dib || off > b.length) return null;
  const step = bpp / 8, row = Math.floor((bpp * w + 31) / 32) * 4, px = [];
  if (off + row * h > b.length) return null; // pixel data shorter than the header declares
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const p = off + y * row + x * step; px.push([b[p + 2], b[p + 1], b[p]]); }
  return px;
}
/** One decimal, rounded down: 29.97% prints as 29.9%, never 30.0% while the verdict is below the 30% line. */
const pc = (v) => (Math.floor(v * 1000) / 10).toFixed(1) + "%";
/** Pixel shares in the banned families, and whether the warm area is flat (drawn) or textured (photo/footage). */
export function analyze(px) {
  const n = px.length, count = {}, Ls = []; let violet = 0;
  for (const p of px) { if (isViolet(p)) violet++; { const k = bandOf(p); if (!k) continue; count[k] = (count[k] || 0) + 1; if (k === "cream-ground" || k === "warm-gray") Ls.push(oklch(p).L); } }
  // Integer pixel counts, divided once: summing 1/n per pixel drifts (2880 of 96000 would read 2.9%).
  const cream = ((count["cream-ground"] || 0) + (count["warm-gray"] || 0)) / n, clay = ((count.clay || 0) + (count.peach || 0)) / n;
  const mean = Ls.reduce((a, b) => a + b, 0) / (Ls.length || 1), sd = Math.sqrt(Ls.reduce((a, b) => a + (b - mean) ** 2, 0) / (Ls.length || 1));
  return { cream, clay, violet: violet / n, flat: sd < 0.03, what: `cream/warm-gray ${pc(cream)}, clay/peach ${pc(clay)} of pixels` };
}
/** Private temp dir; returns { dir } or { err } so callers can say "temp dir not writable". */
const LIVE_TMP = new Set(); // temp dirs not yet removed: the signal handlers below clear them
function tmpDir() { try { const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-look-check-")); LIVE_TMP.add(dir); return { dir }; } catch (e) { return { err: `temp dir not writable (${os.tmpdir()}): ${e.code || e.message}` }; } }
const dropTmp = (t) => { LIVE_TMP.delete(t.dir); fs.rmSync(t.dir, { recursive: true, force: true }); };
// Ctrl-C (SIGINT), kill (SIGTERM) and hang-up (SIGHUP) leave no temp files behind. The tools run with spawnSync, which blocks this process's own
// handlers, so a terminal's Ctrl-C (sent to the whole process group) is caught from the child's exit signal; the handlers cover the rest.
const SIGNAL_EXIT = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 };
const cleanExit = (sig) => { for (const d of LIVE_TMP) fs.rmSync(d, { recursive: true, force: true }); process.exit(SIGNAL_EXIT[sig]); };
for (const sig of Object.keys(SIGNAL_EXIT)) process.on(sig, () => cleanExit(sig));
const spawnSync = (...a) => { const r = spawnRaw(...a); if (SIGNAL_EXIT[r.signal]) cleanExit(r.signal); return r; };
/** Runs a tool with an argument array (no shell). Returns { ok } or { missing } (not installed) or { fail } (ran and failed). */
function run(bin, args, opt = {}) {
  try { execFileSync(bin, args, { stdio: ["ignore", "ignore", opt.stderr ? "pipe" : "ignore"], ...opt }); return { ok: true }; }
  catch (e) { if (SIGNAL_EXIT[e.signal] && !e.killed) cleanExit(e.signal); const msg = opt.stderr ? String(e.stderr || "").trim().split("\n").pop().replace(/^\[[^\]]*\]\s*/, "").slice(0, 120) : ""; return e.code === "ENOENT" ? { missing: true } : { fail: (e.killed ? "timed out" : `exit ${e.status ?? e.code ?? "?"}`) + (msg ? `: ${msg}` : "") }; }
}
/** Image -> 64x64 (or w x h) BMP at `bmp`. Tries sips, then ImageMagick. Returns null or a diagnostic string. */
function toBmp(file, bmp, w, h) {
  const abs = path.resolve(file); // absolute: a name starting with "-" is never read as an option
  if (!fs.existsSync(abs)) return `file not found: ${abs}`;
  // sips: any stderr text or a non-zero exit is a failure. sips decodes a damaged file without saying so, so when ImageMagick is installed it also reads the file with -regard-warnings (below): a damaged image is never analysed.
  const sp = spawnSync("sips", ["-s", "format", "bmp", "-z", String(h), String(w), abs, "--out", bmp], { encoding: "utf8", stdio: ["ignore", "ignore", "pipe"] });
  const a = sp.error ? (sp.error.code === "ENOENT" ? { missing: true } : { fail: sp.error.code || sp.error.message }) : sp.status !== 0 || (sp.stderr || "").trim() ? { fail: `exit ${sp.status}${sp.stderr?.trim() ? ": " + sp.stderr.trim().split("\n").pop().slice(0, 120) : ""}` } : { ok: true };
  if (a.ok) { try { const bpp = fs.readFileSync(bmp).readUInt16LE(28); if (bpp === 24 || bpp === 32) a.verified = true; else { a.ok = false; a.fail = `wrote a ${bpp}-bit BMP`; } } catch { a.ok = false; a.fail = "wrote no BMP"; } }
  // ImageMagick reads "[n]" in a name as a frame selector, so a bracketed name is only safe with an explicit "[0]" after the (existing) absolute path.
  // -regard-warnings: a decoder warning (corrupt data, premature end) fails the conversion instead of giving a partly decoded image.
  // magick can print a decoder warning and still exit 0 (damaged JPEG), so any text on stderr counts as a failure too.
  const mg = (...args) => {
    const r = spawnSync("magick", ["-regard-warnings", ...args], { encoding: "utf8", stdio: ["ignore", "ignore", "pipe"] });
    if (r.error) return r.error.code === "ENOENT" ? { missing: true } : { fail: r.error.code || r.error.message };
    const msg = (r.stderr || "").trim().split("\n").pop().slice(0, 120);
    return r.status === 0 && !msg ? { ok: true } : { fail: `exit ${r.status ?? "?"}${msg ? ": " + msg : ""}` };
  };
  if (a.verified) { const v = mg(abs + "[0]", "null:"); if (v.ok || v.missing || /delegate|not authorized|policy|unrecognized image format/i.test(v.fail)) return null; return `conversion failed (damaged image: magick ${v.fail})`; }
  const b = mg(abs + "[0]", "-resize", `${w}x${h}!`, "-alpha", "remove", "-type", "TrueColor", "BMP3:" + bmp); if (b.ok) return null;
  if (a.missing && b.missing) return "neither sips nor magick (ImageMagick) is installed";
  return `conversion failed (${a.missing ? "sips not installed" : "sips " + a.fail}; ${b.missing ? "magick not installed" : "magick " + b.fail})`;
}
/** PNG: true when the chunk walk reaches an IEND chunk (bytes after it do not matter). */
function pngEnded(b) {
  for (let p = 8; p + 12 <= b.length; p += 12 + b.readUInt32BE(p)) if (b.toString("latin1", p + 4, p + 8) === "IEND") return true;
  return false;
}
/** JPEG: true when an EOI marker (FFD9) follows the scan data. Segments are skipped by their length; inside scan data FF00 (stuffing) and the restart markers are not markers. */
function jpegEnded(b) {
  const n = b.length; let p = 2;
  while (p + 1 < n) {
    if (b[p] !== 0xff) { p++; continue; }
    const m = b[p + 1];
    if (m === 0xd9) return true;
    if (m === 0xff) { p++; continue; }
    if (m === 0 || m === 0x01 || (m >= 0xd0 && m <= 0xd8)) { p += 2; continue; }
    if (p + 4 > n) return false;
    p += 2 + b.readUInt16BE(p + 2);
  }
  return false;
}
/** GIF: true when the block walk reaches the trailer (3B). */
function gifEnded(b) {
  const n = b.length; if (n < 13) return false;
  const subs = (p) => { while (p < n) { const l = b[p]; p += 1 + l; if (!l) return p; } return n + 1; }; // data sub-blocks up to the 0 terminator
  let p = 13 + (b[10] & 0x80 ? 3 * (2 << (b[10] & 7)) : 0);
  while (p < n) {
    const t = b[p];
    if (t === 0x3b) return true;
    if (t === 0x21) p = subs(p + 2);
    else if (t === 0x2c) { if (p + 10 >= n) return false; const f = b[p + 9]; p = subs(p + 10 + (f & 0x80 ? 3 * (2 << (f & 7)) : 0) + 1); }
    else return false;
  }
  return false;
}
/** null when the container ends cleanly (or is not a format checked here), else a description of the cut: PNG needs an IEND chunk, JPEG FFD9, GIF the 3B trailer, WebP a RIFF size that fits the file. Bytes after the end marker are fine. */
function truncation(file) {
  let b; try { b = fs.readFileSync(file); } catch { return null; } // unreadable: the converter reports it
  const n = b.length;
  if (n >= 8 && b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return pngEnded(b) ? null : "PNG without its IEND chunk";
  if (n >= 3 && b[0] === 0xff && b[1] === 0xd8) return jpegEnded(b) ? null : "JPEG without its end marker";
  if (n >= 6 && /^GIF8[79]a$/.test(b.subarray(0, 6).toString("latin1"))) return gifEnded(b) ? null : "GIF without its trailer";
  if (n >= 12 && b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP") return n >= b.readUInt32LE(4) + 8 ? null : "WebP shorter than its RIFF size";
  return null;
}
function scanImage(file, label, out) {
  const t = tmpDir(), note = (why) => out.push({ level: "WARN", at: label, rule: "image-not-checked", what: "", why: `${why}; check this image by eye against the ban list` }) && false;
  if (t.err) return note(t.err);
  try {
    const cut = truncation(file); if (cut) return note(`truncated image (${cut}); the visible part is not the whole image`);
    const err = toBmp(file, path.join(t.dir, "i.bmp"), 64, 64); if (err) return note(err);
    const px = readBmp(path.join(t.dir, "i.bmp")); if (!px) return note("conversion failed (not a 24 or 32 bit BMP)");
    const { cream, clay, what } = analyze(px);
    if (cream >= 0.3) out.push({ level: "FAIL", at: label, rule: "image-cream-ground", what, why: "image sits on a warm cream / paper ground" });
    else if (clay >= 0.04 && cream >= 0.1) out.push({ level: "FAIL", at: label, rule: "image-clay-on-cream", what, why: "clay accent on a cream ground" });
    else if (clay >= 0.08 || cream >= 0.15) out.push({ level: "WARN", at: label, rule: "image-check-by-eye", what, why: "warm tones present; fine if it is a photo (skin, wood), a fail if it is drawn colour" });
    return true;
  } catch (e) { return note(`conversion failed (${e.message})`); }
  finally { dropTmp(t); }
}
const EVERY_MIN = 0.1, EVERY_MAX = 1_000_000; // --every bounds in seconds; at most 3 decimals (millisecond timestamps)
const validEvery = (x) => Number.isFinite(x) && x >= EVERY_MIN && x <= EVERY_MAX; // the 3-decimal limit is checked on the raw argument
const MAX_FRAMES = 10000; // at most this many frames are analysed per video
// Video: sample frames with ffmpeg. A flat warm frame is a drawn card (title, end card, lower-third plate) and fails;
// a textured warm frame is probably footage (walls, skin, wood) and is listed for a look by eye.
const DAMAGED = /partial file|Invalid data|moov atom not found|truncat|ended prematurely/i; // ffmpeg / ffprobe wording for a cut-off or invalid file
function scanVideo(file, label, out, every) {
  const t = tmpDir(), note = (why) => out.push({ level: "WARN", at: label, rule: "video-not-checked", what: "", why: `${why}; check the video by eye against the ban list` }) && false;
  if (t.err) return note(t.err);
  const abs = path.resolve(file), ts = (sec) => { const ms = Math.round(sec * 1000), w = Math.floor(ms / 1000), f = String(ms % 1000).padStart(3, "0").replace(/0+$/, ""); return `${String(Math.floor(w / 60)).padStart(2, "0")}:${String(w % 60).padStart(2, "0")}${f ? "." + f : ""}`; }; // mm:ss, with the fraction (.1, .25, .005) only when the time has one, exact to the millisecond
  try {
    if (!fs.existsSync(abs)) return note(`file not found: ${abs}`);
    let dur = 0, damaged = false; // damaged: ffprobe or ffmpeg said the file is cut off or invalid
    const probe = spawnSync("ffprobe", ["-v", "warning", "-show_entries", "format=duration", "-of", "csv=p=0", abs], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); // ffprobe missing: ffmpeg below decides
    if (!probe.error) { dur = parseFloat(probe.stdout) || 0; if (DAMAGED.test(probe.stderr || "")) damaged = true; }
    const step = every || Math.round(Math.max(1, dur / 90) * 1000) / 1000; // whole milliseconds, so the timestamps below are exact
    const grab = (vf, ...more) => { // -xerror: a decode error makes ffmpeg exit non-zero instead of silently skipping the rest
      const r = spawnSync("ffmpeg", ["-v", "warning", "-nostdin", "-xerror", "-i", abs, "-vf", vf, "-frames:v", String(MAX_FRAMES + 1), ...more, "-pix_fmt", "bgr24", path.join(t.dir, "f%05d.bmp")], { encoding: "utf8", stdio: ["ignore", "ignore", "pipe"], maxBuffer: 64e6 });
      if (r.error) return r.error.code === "ENOENT" ? { missing: true } : { fail: r.error.code || r.error.message };
      if (DAMAGED.test(r.stderr || "")) damaged = true;
      const msg = (r.stderr || "").trim().split("\n").pop().replace(/^\[[^\]]*\]\s*/, "").slice(0, 120);
      return r.status === 0 ? { ok: true } : { fail: `exit ${r.status ?? "?"}` + (msg ? `: ${msg}` : "") };
    };
    // Clip shorter than --every: take the first frame, at t=0. Otherwise round=up makes frame k the first one at or after k*step, so each frame sits at the time it is reported for.
    let r = dur > 0 && dur < step ? grab("scale=64:64", "-frames:v", "1") : grab(`fps=1/${step.toFixed(3)}:round=up,scale=64:64`);
    if (r.missing) return note("ffmpeg is not installed");
    // Unknown duration and --every longer than the clip: fps can emit nothing, so take the first frame instead and the clip is still checked.
    if (r.ok && !fs.readdirSync(t.dir).length) r = grab("scale=64:64", "-frames:v", "1");
    let frames = fs.readdirSync(t.dir).sort(); const fail = [], warn = [];
    if (frames.length > MAX_FRAMES) { // ffmpeg was told to stop one frame past the cap: more samples were wanted than are analysed
      frames = frames.slice(0, MAX_FRAMES);
      complain(out, `${label}: more than ${MAX_FRAMES} frames at --every ${every || step}; only the first ${MAX_FRAMES} were analysed, the rest of the video was not checked (use a larger --every)`);
    }
    if (r.fail && !frames.length) return note(`conversion failed (ffmpeg ${r.fail}; unreadable or unsupported video)`);
    if (r.fail) complain(out, `${label}: ffmpeg stopped part-way (${r.fail}); ffmpeg wrote ${frames.length} frame(s) before it stopped; the rest of the video was not decoded`);
    const seen = [], unread = []; // timestamps of the frames analysed / names of the frames that could not be read
    frames.forEach((f, i) => {
      let px; try { px = readBmp(path.join(t.dir, f)); } catch { px = null; }
      if (!px) return void unread.push(f);
      const a = analyze(px), tm = ts(i * step); seen.push(tm);
      if ((a.cream >= 0.3 && a.flat) || (a.clay >= 0.04 && a.cream >= 0.1 && a.flat)) fail.push(tm);
      else if (a.cream >= 0.3 || a.clay >= 0.08) warn.push(tm);
    });
    const done = seen.length;
    if (unread.length && done) complain(out, `${label}: ${unread.length} of ${frames.length} extracted frame(s) could not be read (${unread.slice(0, 3).join(" ")}${unread.length > 3 ? " ..." : ""}); the findings cover the ${done} frame(s) that were read`);
    const list = (a) => a.slice(0, 12).join(" ") + (a.length > 12 ? ` ... ${a.length - 12} more` : "");
    if (fail.length) out.push({ level: "FAIL", at: label, rule: "video-warm-card", what: `${fail.length}/${done} sampled frames at ${list(fail)}`, why: "flat warm cream / clay frame: a drawn card, plate or background" });
    if (warn.length) out.push({ level: "WARN", at: label, rule: "video-check-by-eye", what: `${warn.length}/${done} sampled frames at ${list(warn)}`, why: "warm frames with texture: fine if it is footage, a fail if it is a grade, overlay or drawn background" });
    if (!done) return note(frames.length ? "conversion failed (no frame could be read)" : "conversion failed (ffmpeg produced no frames)");
    // A video cut at a container boundary decodes without an error. Two signals make it INCOMPLETE: a warning from ffprobe or ffmpeg about a cut-off or invalid file, and a decoded length well short of the duration the file declares
    // (a full decode of every stream with output discarded; short by more than 1 s or 5%, whichever is smaller).
    if (!r.fail) {
      if (damaged) complain(out, `${label}: ffmpeg or ffprobe reported a cut-off or invalid file; the rest of the video was not decoded`);
      else if (dur > 0) {
        const full = spawnSync("ffmpeg", ["-v", "warning", "-nostdin", "-i", abs, "-sn", "-dn", "-f", "null", "-progress", "pipe:1", "-"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64e6 });
        const us = [...(full.stdout || "").matchAll(/^out_time_us=(\d+)/gm)].pop(), got = us ? Number(us[1]) / 1e6 : NaN;
        if (DAMAGED.test(full.stderr || "")) complain(out, `${label}: ffmpeg or ffprobe reported a cut-off or invalid file; the rest of the video was not decoded`);
        else if (Number.isFinite(got) && dur - got > Math.min(1, dur * 0.05)) complain(out, `${label}: only ${got.toFixed(1)} s of the ${dur.toFixed(1)} s the file declares could be decoded; the rest of the video was not checked`);
      }
    }
    out.video.push({ input: label, frames: done, at: seen });
    return true;
  } catch (e) { return note(`conversion failed (${e.message})`); }
  finally { dropTmp(t); }
}
/** Colour family of one pixel by the banlist OKLCH bands (cream-ground, warm-gray, clay, peach ...), or null. */
function bandOf(rgb) { const c = oklch(rgb); return ban.bands.find((b) => inR(c.L, b.L) && inR(c.C, b.C) && inR(c.H, b.H))?.id ?? null; }

// ---------- walking ----------
// Glob: `*` stays inside one folder, `**` crosses folders, `?` is one character other than `/`; everything else is literal.
function globToRe(g) { return new RegExp("^" + g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\?/g, "\u0001").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*").replace(/\u0001/g, "[^/]") + "$"); }
/** Source text from file bytes: UTF-16 (LE or BE) is decoded when the file starts with its byte order mark, a UTF-8 mark is dropped. */
function decodeText(b) {
  if (b[0] === 0xff && b[1] === 0xfe) return b.subarray(2, 2 + ((b.length - 2) & ~1)).toString("utf16le");
  if (b[0] === 0xfe && b[1] === 0xff) return Buffer.from(b.subarray(2, 2 + ((b.length - 2) & ~1))).swap16().toString("utf16le");
  return b.subarray(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf ? 3 : 0).toString("utf8");
}
const complain = (out, msg) => { out.problems++; console.error(msg); };
/** Regular files and directories only. Explicit targets may be symlinks; symlinked descendants are skipped. */
function walk(p, waived, out, o = {}) {
  let st;
  try { st = fs.statSync(p); } catch (e) { return complain(out, `cannot scan ${p}: ${e.code === "ENOENT" ? "not found" : e.code || e.message}`); }
  if (st.isDirectory()) {
    let names; try { names = fs.readdirSync(p, { withFileTypes: true }); } catch (e) { return complain(out, `cannot scan ${p}: ${e.code || e.message}`); }
    for (const e of names) { if (e.isSymbolicLink() || (e.isDirectory() && SKIP_DIR.has(e.name))) continue; walk(p.replace(/\/+$/, "") + "/" + e.name, waived, out, { textOnly: o.textOnly, inner: true }); }
    return;
  }
  if (!st.isFile()) { // a FIFO, socket or device inside a directory is skipped silently unless its name has a supported extension; one named on the command line is always reported
    if (o.inner && ![IMG_EXT, VID_EXT, TEXT_EXT].some((s) => s.has(path.extname(p).toLowerCase()))) return;
    return complain(out, `cannot scan ${p}: not a regular file or directory`);
  }
  const ext = path.extname(p).toLowerCase();
  // Order: type check first (a named input of the wrong type is an error, waived or not), then the directory-walk exclusions, then waivers.
  const media = IMG_EXT.has(ext) || VID_EXT.has(ext);
  if (o.textOnly ? media : !(media || TEXT_EXT.has(ext))) { if (!o.inner) complain(out, o.textOnly ? `skipped ${p}: --text reads text files, not media` : `skipped ${p}: unsupported type`); return; }
  if (o.inner && SKIP_FILE.test(path.basename(p))) return; // directory walks only: a file named on the command line is not dropped here
  if (waived.some((re) => re.test(p.split(path.sep).join("/")))) { out.waived.push(p); return; } // only a file that would have been scanned counts as waived
  if (o.textOnly) {
    if (st.size >= 5_000_000) return complain(out, `skipped ${p}: 5 MB or larger`);
    try { scanText(decodeText(fs.readFileSync(p)), p, ext, out, { textOnly: true }); out.files++; } catch (e) { complain(out, `cannot read ${p}: ${e.code || e.message}`); }
    return;
  }
  // An image or video counts as analysed only when at least one image or frame was read; otherwise it is an input error.
  if (IMG_EXT.has(ext)) { if (scanImage(p, p, out)) out.files++; else out.problems++; }
  else if (VID_EXT.has(ext)) { if (scanVideo(p, p, out, out.every)) out.files++; else out.problems++; }
  else if (TEXT_EXT.has(ext)) {
    // A supported source file that is too large is a coverage gap even inside a directory: report it (INCOMPLETE).
    if (st.size >= 5_000_000) return complain(out, `skipped ${p}: 5 MB or larger`);
    try { scanText(decodeText(fs.readFileSync(p)), p, ext, out); out.files++; } catch (e) { complain(out, `cannot read ${p}: ${e.code || e.message}`); }
  }
}
const FETCH_MS = 15000, MAX_BYTES = 5_000_000, MAX_SHEETS = 50;
/** Fetches one resource. http(s): 15 s per attempt, up to 3 attempts (network errors and 5xx are retried, 4xx is not), first 5 MB kept; `file:` only when allowFile. Returns { text, url, capped }. */
async function get(u, allowFile) {
  if (u.startsWith("file:")) {
    if (!allowFile) throw new Error(`refused ${u}: a page fetched over http(s) may not read local files`);
    const fd = fs.openSync(fileURLToPath(u), fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0)); // O_NONBLOCK: opening a FIFO must not hang
    try {
      const st = fs.fstatSync(fd); if (!st.isFile()) throw new Error(`${u} is not a regular file`);
      const buf = Buffer.alloc(Math.min(st.size, MAX_BYTES)); let n = 0;
      while (n < buf.length) { const k = fs.readSync(fd, buf, n, buf.length - n, n); if (!k) break; n += k; }
      return { text: decodeText(buf.subarray(0, n)), url: u, capped: st.size > MAX_BYTES };
    } finally { fs.closeSync(fd); }
  }
  let last;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0 ai-look-check" }, redirect: "follow", signal: AbortSignal.timeout(FETCH_MS) });
      if (!r.ok) { if (r.status < 500) { const e = new Error(`${u} -> ${r.status}`); e.final = true; throw e; } throw new Error(`${u} -> ${r.status}`); }
      const chunks = []; let n = 0, capped = false;
      for await (const c of r.body ?? []) { chunks.push(c); n += c.length; if (n > MAX_BYTES) { capped = true; break; } }
      return { text: decodeText(Buffer.concat(chunks).subarray(0, MAX_BYTES)), url: r.url || u, capped };
    } catch (e) { last = e; if (e.final || i === 2) break; await new Promise((ok) => setTimeout(ok, 1500)); }
  }
  throw new Error(`could not fetch ${u}: ${last.name === "TimeoutError" ? `no answer in ${FETCH_MS / 1000} s` : last.cause?.code || last.message}`);
}
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", sol: "/", colon: ":", period: ".", num: "#", equals: "=", quest: "?", comma: ",", semi: ";", lpar: "(", rpar: ")", lsqb: "[", rsqb: "]", commat: "@", percnt: "%", plus: "+", excl: "!", dollar: "$", copy: "\u00a9", reg: "\u00ae", Tab: "\t", NewLine: "\n", hyphen: "-", dash: "-", lowbar: "_" };
/** Character references in an attribute value: numeric (&#115; &#x73;) and the named ones in ENT. */
const decode = (s) => s.replace(/&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|([A-Za-z][A-Za-z0-9]*));?/g, (e, d, h, nm) => {
  if (nm) return e.endsWith(";") && Object.hasOwn(ENT, nm) ? ENT[nm] : e;
  const cp = d ? +d : parseInt(h, 16); try { return String.fromCodePoint(cp); } catch { return e; }
});
/** Markup text with character references decoded only inside start tags (attribute values), so entity-written colours are read; comments and text are untouched, and a reference that decodes to a line break is left alone so line numbers hold. */
const decodeAttr = (s) => s.replace(/&(?:#\d{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]*);?/g, (e) => { const r = decode(e); return /[\r\n]/.test(r) || /[\u2028\u2029]/.test(r) ? e : r; });
const RAW_TEXT = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript"]);
const decodeMarkup = (s) => {
  const re = /<!--[\s\S]*?(?:-->|$)|<[A-Za-z](?:"[^"]*"|'[^']*'|[^>"'])*>?/g; let out = "", last = 0, m; // the contents of script, style and the other raw-text elements are text: a "<" there is not a tag, nothing in it is decoded
  while ((m = re.exec(s))) {
    out += s.slice(last, m.index) + (m[0].startsWith("<!--") ? m[0] : decodeAttr(m[0])); last = re.lastIndex;
    const name = /^<([A-Za-z][^\t\n\f\r />]*)/.exec(m[0])?.[1].toLowerCase();
    if (name && RAW_TEXT.has(name) && m[0].endsWith(">")) {
      const c = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, "gi"); c.lastIndex = last; const e = c.exec(s), end = e ? e.index : s.length;
      out += s.slice(last, end); last = re.lastIndex = end;
    }
  }
  return out + s.slice(last);
};
/** Minimal HTML tokenizer: the <link> and <base> start tags (with attributes) that are real elements, i.e. not inside comments or the contents of script, style, template, textarea and the other raw-text elements; also the [start, end) spans of the real comments (a "<!--" inside a raw-text element is text). */
const htmlTags = (html) => htmlScan(html).tags;
function htmlScan(html) {
  const tags = [], comments = [], RAW = new Set(["script", "style", "textarea", "title", "xmp", "iframe", "noembed", "noframes", "noscript"]), n = html.length;
  let i = 0, depth = 0; // depth: <template> nesting; links inside any template are inert
  while (i < n) {
    const lt = html.indexOf("<", i); if (lt < 0) break;
    if (html.startsWith("<!--", lt)) { // <!--> and <!---> are complete empty comments; a comment ends at "-->" or "--!>"
      if (html.startsWith(">", lt + 4)) i = lt + 5; else if (html.startsWith("->", lt + 4)) i = lt + 6;
      else { const re = /--!?>/g; re.lastIndex = lt + 4; const e = re.exec(html); i = e ? e.index + e[0].length : n; }
      comments.push([lt, i]); continue;
    }
    const m = /^<(\/?)([a-zA-Z][^\t\n\f\r />]*)/.exec(html.slice(lt, lt + 100));
    if (!m) { i = /^<[!?]/.test(html.slice(lt, lt + 2)) ? (html.indexOf(">", lt) + 1 || n) : lt + 1; continue; }
    let p = lt + m[0].length; const attrs = {};
    for (;;) {
      while (p < n && /[\t\n\f\r /]/.test(html[p])) p++; // HTML whitespace only: tab, LF, FF, CR, space
      if (p >= n) break; if (html[p] === ">") { p++; break; }
      let q = p; while (q < n && !/[\t\n\f\r />=]/.test(html[q])) q++;
      if (q === p) { p++; continue; }
      const name = html.slice(p, q).toLowerCase(); p = q;
      while (p < n && /[\t\n\f\r ]/.test(html[p])) p++;
      let val = "";
      if (html[p] === "=") {
        p++; while (p < n && /[\t\n\f\r ]/.test(html[p])) p++;
        if (html[p] === '"' || html[p] === "'") { const e = html.indexOf(html[p], p + 1); val = html.slice(p + 1, e < 0 ? n : e); p = e < 0 ? n : e + 1; }
        else { q = p; while (q < n && !/[\t\n\f\r >]/.test(html[q])) q++; val = html.slice(p, q); p = q; }
      }
      attrs[name] ??= val;
    }
    i = p;
    const tag = m[2].toLowerCase();
    if (m[1]) { if (tag === "template" && depth) depth--; continue; }
    if (tag === "plaintext") break; // everything after a <plaintext> start tag is text (WHATWG tokenizer): no link or base follows
    if (tag === "template") depth++;
    else if (tag === "link" || tag === "base") { if (!depth) tags.push({ tag, attrs }); }
    else if (RAW.has(tag)) { const re = new RegExp(`</${tag}(?=[\\t\\n\\f\\r />])`, "gi"); re.lastIndex = p; const e = re.exec(html); i = e ? e.index : n; }
  }
  return { tags, comments };
}
/** Strips leading and trailing C0 controls and spaces (U+0000 to U+0020), as the URL parser does; other whitespace such as U+00A0 stays. */
function trimUrl(s) { let a = 0, b = s.length; while (a < b && s.charCodeAt(a) <= 32) a++; while (b > a && s.charCodeAt(b - 1) <= 32) b--; return s.slice(a, b); }
/** Real <link rel~=stylesheet href> elements, resolved against the first valid <base href> (itself resolved against the final response URL). */
function stylesheetLinks(html, page, out) {
  const tags = htmlTags(html), links = new Set(); let base = page;
  for (const t of tags) if (t.tag === "base" && trimUrl(t.attrs.href ?? "")) { try { base = new URL(trimUrl(decode(t.attrs.href)), page).href; break; } catch { /* not valid: try the next <base> */ } }
  for (const { tag, attrs: a } of tags) {
    if (tag !== "link" || !decode(a.rel || "").toLowerCase().split(/[\t\n\f\r ]+/).includes("stylesheet")) continue;
    try { const h = trimUrl(decode(a.href ?? "")); if (!h) throw new Error("no href"); const u = new URL(h, base); u.hash = ""; links.add(u.href); }
    catch (e) { out.push({ level: "WARN", at: page, rule: "not-fetched", what: a.href || "", why: `invalid stylesheet link (${e.message})` }); }
  }
  return [...links];
}
/**
 * CSS tokenizer (CSS Syntax Level 3, section 4) reduced to what finding `@import` needs. Yields {t, v?}: ws, string, url, func, at, ident, num,
 * cdo, cdc, one-character punctuation ("(" ")" "[" "]" "{" "}" ";") and "delim". Comments are dropped. Strings keep escapes decoded; a string that
 * meets a newline is a bad string, an unclosed one ends at the end of input. `url(` followed by a quote is a "func" token (the string follows);
 * otherwise the whole `url(...)` is one "url" token, "bad" when it holds a quote, `(`, a control character or stray whitespace.
 */
function* cssTokens(css) {
  const n = css.length, c = (k) => (k < n ? css.charCodeAt(k) : -1);
  const nl = (x) => x === 10 || x === 13 || x === 12, ws = (x) => x === 32 || x === 9 || nl(x), digit = (x) => x >= 48 && x <= 57;
  const hex = (x) => digit(x) || (x >= 65 && x <= 70) || (x >= 97 && x <= 102);
  const nameStart = (x) => (x >= 65 && x <= 90) || (x >= 97 && x <= 122) || x === 95 || x >= 128, nameChar = (x) => nameStart(x) || digit(x) || x === 45;
  const esc = (k) => c(k) === 92 && !nl(c(k + 1)); // a valid escape starts at k: a backslash not followed by a newline (end of input counts as valid)
  /** Consumes the escape whose backslash is just before k; returns [text, next index]. */
  const escape = (k) => {
    if (k >= n) return ["�", k];
    if (hex(c(k))) {
      let e = k; while (e < k + 6 && hex(c(e))) e++;
      const v = parseInt(css.slice(k, e), 16); if (ws(c(e))) e += c(e) === 13 && c(e + 1) === 10 ? 2 : 1;
      return [v === 0 || (v >= 0xd800 && v <= 0xdfff) || v > 0x10ffff ? "�" : String.fromCodePoint(v), e];
    }
    const cp = css.codePointAt(k); return [String.fromCodePoint(cp), k + (cp > 0xffff ? 2 : 1)];
  };
  const ident = (k) => { let s = ""; for (;;) { if (nameChar(c(k))) s += css[k++]; else if (esc(k)) { const [t, e] = escape(k + 1); s += t; k = e; } else return [s, k]; } };
  const startsIdent = (k) => nameStart(c(k)) || esc(k) || (c(k) === 45 && (nameStart(c(k + 1)) || c(k + 1) === 45 || esc(k + 1)));
  const startsNumber = (k) => { if (c(k) === 43 || c(k) === 45) k++; if (c(k) === 46) k++; return digit(c(k)); };
  const string = (k, q) => { // k is just after the opening quote
    let s = "";
    for (;;) {
      const x = c(k);
      if (x === -1 || x === q) return [{ t: "string", v: s }, x === -1 ? k : k + 1];
      if (nl(x)) return [{ t: "string", v: s, bad: true }, k];
      if (x === 92) {
        if (k + 1 >= n) return [{ t: "string", v: s }, n];
        if (nl(c(k + 1))) { k += c(k + 1) === 13 && c(k + 2) === 10 ? 3 : 2; continue; } // backslash-newline continues the string
        const [t, e] = escape(k + 1); s += t; k = e; continue;
      }
      s += css[k++];
    }
  };
  const urlToken = (k) => { // k is just after `url(` and its leading whitespace
    let s = "", bad = false;
    for (;;) {
      const x = c(k);
      if (x === -1 || x === 41) return [{ t: "url", v: s, bad }, x === -1 ? k : k + 1];
      if (ws(x)) { while (ws(c(k))) k++; if (c(k) !== 41 && c(k) !== -1) bad = true; continue; }
      if (x === 34 || x === 39 || x === 40 || x <= 8 || x === 11 || (x >= 14 && x <= 31) || x === 127) { bad = true; k++; continue; }
      if (x === 92) { if (!esc(k)) { bad = true; k++; continue; } const [t, e] = escape(k + 1); if (!bad) s += t; k = e; continue; }
      if (!bad) s += css[k];
      k++;
    }
  };
  for (let i = 0; i < n;) {
    const x = c(i);
    if (x === 47 && c(i + 1) === 42) { const e = css.indexOf("*/", i + 2); i = e < 0 ? n : e + 2; continue; }
    if (ws(x)) { while (ws(c(i))) i++; yield { t: "ws" }; continue; }
    if (x === 34 || x === 39) { const [t, e] = string(i + 1, x); yield t; i = e; continue; }
    if (x === 60 && css.startsWith("<!--", i)) { i += 4; yield { t: "cdo" }; continue; }
    if (x === 45 && css.startsWith("-->", i)) { i += 3; yield { t: "cdc" }; continue; }
    if (startsNumber(i)) { // number, dimension or percentage as one token, so a unit such as `1url` is not read as a function
      let k = i; if (c(k) === 43 || c(k) === 45) k++; while (digit(c(k))) k++;
      if (c(k) === 46 && digit(c(k + 1))) { k++; while (digit(c(k))) k++; }
      if ((c(k) === 69 || c(k) === 101) && (digit(c(k + 1)) || ((c(k + 1) === 43 || c(k + 1) === 45) && digit(c(k + 2))))) { k += 2; while (digit(c(k))) k++; }
      if (startsIdent(k)) k = ident(k)[1]; else if (c(k) === 37) k++;
      i = k; yield { t: "num" }; continue;
    }
    if (x === 64 && startsIdent(i + 1)) { const [v, e] = ident(i + 1); i = e; yield { t: "at", v }; continue; }
    if (startsIdent(i)) {
      const [v, e] = ident(i); i = e;
      if (c(i) !== 40) { yield { t: "ident", v }; continue; }
      i++;
      if (v.toLowerCase() !== "url") { yield { t: "func", v }; continue; }
      let q = i; while (ws(c(q))) q++;
      if (c(q) === 34 || c(q) === 39) { yield { t: "func", v }; i = q; continue; } // url( "x" ): a function token, the string follows
      const [t, e2] = urlToken(q); yield t; i = e2; continue;
    }
    i++;
    yield "()[]{};".includes(css[i - 1]) ? { t: css[i - 1] } : { t: "delim" };
  }
}
/**
 * URLs named by the `@import` rules a browser honours in a stylesheet. Cascade Level 5 (section 2.2): an `@import` is valid only before every other
 * rule, ignoring `@charset` and `@layer` statements. The walk reads leading rules at the top level and stops at the first style rule, block
 * at-rule (`@media`, `@font-face`, `@layer x {}`) or other at-rule (`@namespace`, `@property`, unknown ones). An `@import` inside a `{}` block is
 * never reached. What follows the URL (`layer`, `layer(x)`, `supports(...)`, a media list) is consumed but not used: it decides whether the
 * browser applies the sheet, not whether it is fetched, so the sheet is still read. An `@import` with a bad string or url, no URL, or a `{}`
 * block is invalid and skipped; `<!--` and `-->` at the top level are ignored, as in CSS.
 */
export function importSpecs(css) {
  const it = cssTokens(css), specs = [], next = () => { const r = it.next(); return r.done ? { t: "eof" } : r.value; };
  const closer = { "(": ")", "[": "]", "{": "}", func: ")" };
  /** Reads one at-rule after its keyword: the first three significant prelude tokens, and whether it ended in a `{}` block. */
  const readAtRule = () => {
    const head = [], stack = []; let block = false;
    for (;;) {
      const t = next();
      if (t.t === "eof") return { head, block };
      if (!stack.length) { if (t.t === ";") return { head, block }; if (t.t === "{") block = true; }
      if (t.t !== "ws" && head.length < 3) head.push(t);
      if (t.t === "(" || t.t === "[" || t.t === "{" || t.t === "func") stack.push(closer[t.t]);
      else if (stack.length && t.t === stack[stack.length - 1]) { stack.pop(); if (!stack.length && block) return { head, block }; }
    }
  };
  const urlOf = ([a, b, d]) => !a ? undefined : a.t === "string" || a.t === "url" ? (a.bad ? undefined : a.v)
    : a.t === "func" && a.v.toLowerCase() === "url" && b?.t === "string" && !b.bad && (!d || d.t === ")") ? b.v : undefined;
  for (;;) {
    const t = next();
    if (t.t === "ws" || t.t === "cdo" || t.t === "cdc") continue;
    if (t.t !== "at") break;
    const name = t.v.toLowerCase(), r = readAtRule();
    if (name === "import") { const u = r.block ? undefined : urlOf(r.head); if (u !== undefined && trimUrl(u)) specs.push(u); }
    else if (!(name === "charset" || (name === "layer" && !r.block))) break;
  }
  return specs;
}
async function scanUrl(url, out) {
  const local = url.startsWith("file:"), start = out.length;
  const page = await get(url, local); out.files++;
  if (page.capped) out.push({ level: "WARN", at: url, rule: "size-capped", what: "", why: `page larger than ${MAX_BYTES / 1e6} MB: only the first ${MAX_BYTES / 1e6} MB was read` });
  const links = stylesheetLinks(page.text, page.url, out), sheets = [];
  // A stylesheet that cannot be read, or that lies past the 50-link limit, is a coverage gap: the scan is INCOMPLETE (exit 2).
  // Stylesheets pulled in by `@import` in a fetched sheet are followed too and count toward the same limit.
  const queue = [...links], seen = new Set(links); let tried = 0, over = 0;
  while (queue.length) {
    const u = queue.shift();
    if (tried >= MAX_SHEETS) { over++; continue; }
    tried++;
    try {
      const css = await get(u, local); sheets.push({ u, text: css.text }); out.files++;
      if (css.capped) out.push({ level: "WARN", at: u, rule: "size-capped", what: "", why: `stylesheet larger than ${MAX_BYTES / 1e6} MB: only the first ${MAX_BYTES / 1e6} MB was read` });
      for (const spec of importSpecs(css.text)) {
        try { const t = new URL(trimUrl(spec), css.url || u); t.hash = ""; if (!seen.has(t.href)) { seen.add(t.href); queue.push(t.href); } }
        catch (e) { out.problems++; out.push({ level: "WARN", at: u, rule: "not-fetched", what: spec, why: `invalid @import (${e.message})` }); }
      }
    }
    catch (e) { out.problems++; out.push({ level: "WARN", at: u, rule: "not-fetched", what: "", why: String(e.message) }); }
  }
  if (over) { out.problems++; out.push({ level: "WARN", at: url, rule: "not-fetched", what: "", why: `${over} more stylesheet links not read (limit ${MAX_SHEETS})` }); }
  // Page and stylesheets are scanned together: a custom property defined in one and used as a background in another counts.
  scanText(page.text, url, ".html", out, { defer: true, shared: sheets.map((x) => ({ text: x.text, ext: ".css" })) });
  sheets.forEach((x, i) => scanText(x.text, x.u, ".css", out, { defer: true, shared: [{ text: page.text, ext: ".html" }, ...sheets.filter((_, j) => j !== i).map((y) => ({ text: y.text, ext: ".css" }))] }));
  // A live page is judged by what it paints. Colours that are only defined in the CSS (status tints, unused tokens,
  // syntax themes) are downgraded to WARN when the screenshot's aggregate pixel shares are under 3% warm ground (cream + warm gray)
  // or under 1% clay (clay + peach). Every default-palette finding, near-anchor matches included, and every glyph stays FAIL.
  const r = renderShares(page.url.startsWith("file:") ? page.url : url);
  if (r.why) out.push({ level: "WARN", at: url, rule: "not-rendered", what: "", why: `${r.why}; CSS values judged strictly without a rendered check` });
  else {
    const fl = (v) => Math.floor(v * 1000) / 1000; // rounded down, like the findings
    out.render.push({ url, warmGround: fl(r.cream), clay: fl(r.clay), violet: fl(r.violet) });
    if (r.violet > GV.paintedOver && !out.allow.includes("violet")) out.push({ level: "WARN", at: url, rule: "generic-violet", what: `${(r.violet * 100).toFixed(1)}% of painted pixels`, why: "violet / indigo-violet is painted on the rendered page: the AI-default colour; pass --allow violet if it is a deliberate choice" });
    const warm = new Set(["cream-ground", "warm-gray"]), hot = new Set(["clay", "peach"]);
    if (r.cream >= 0.3) out.push({ level: "FAIL", at: url, rule: "painted-warm-ground", what: r.what, why: "the rendered page sits on a warm cream / warm gray ground" });
    for (let i = start; i < out.length; i++) {
      const e = out[i]; if (e.level !== "FAIL") continue;
      if (warm.has(e.rule) && r.cream < 0.03) { e.level = "WARN"; e.why += "; downgraded: warm ground is under 3% of the rendered pixels (top 2400 px, light scheme)"; }
      else if (hot.has(e.rule) && r.clay < 0.01) { e.level = "WARN"; e.why += "; downgraded: clay/peach is under 1% of the rendered pixels (top 2400 px, light scheme)"; }
    }
  }
  settleSerif(out, start);
}
const CHROME = [process.env.CHROME_PATH, "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/snap/bin/chromium",
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe", "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
  "google-chrome", "chromium"].filter(Boolean);

// ---------- layout and copy tells (markup only; every hit is a WARN) ----------
const L = Object.fromEntries(Object.entries(ban.layout).filter(([k]) => !k.startsWith("_") && k !== "genericCtaMin").map(([k, v]) => [k, new RegExp(v, "gi")]));
const allowed = (out, name) => out.allow.includes(name.toLowerCase());
const LAYOUT_WHY = {
  mostPopular: "pricing tier badged 'Most popular' (the three-tier raised-middle-card pattern)",
  logoStrip: "'Trusted by' logo strip under the hero",
  fadeUp: "fade-up-on-scroll animation, the default motion on every section",
  iconTile: "icon in a rounded tinted tile above a feature title (the icon-tile grid)",
  leftBar: "thin coloured bar down the left edge of a card",
  stockHeadline: "stock headline that names no category or buyer",
};
/** Text with every <...> replaced by `rep`, like replace(/<[^>]*>/g, rep) but linear when a "<" has no ">" after it. */
function stripTags(s, rep) {
  let o = "", i = 0;
  for (;;) { const a = s.indexOf("<", i); if (a < 0) break; const b = s.indexOf(">", a + 1); if (b < 0) break; o += s.slice(i, a) + rep; i = b + 1; }
  return o + s.slice(i);
}
/** Text with every <script>...</script> and <style>...</style> block blanked, like replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ") but linear when a block never closes. */
function stripRaw(s) {
  const low = s.toLowerCase(), re = /<(script|style)/gi, closed = {}; let o = "", i = 0, m;
  while ((m = re.exec(s))) {
    const tag = m[1].toLowerCase(); if (closed[tag] === false) continue; // no closing tag after an earlier start: none after this one
    const e = low.indexOf("</" + tag + ">", m.index + m[0].length); if (e < 0) { closed[tag] = false; continue; }
    o += s.slice(i, m.index) + " "; i = re.lastIndex = e + tag.length + 3;
  }
  return o + s.slice(i);
}
function layoutLine(line, at, out, lim = Infinity) {
  const text = stripTags(line, " ");
  for (const k of Object.keys(LAYOUT_WHY)) { const src = k === "mostPopular" || k === "logoStrip" || k === "stockHeadline" ? text : line; L[k].lastIndex = 0; const m = L[k].exec(src); if (m && m.index < lim) out.push({ level: "WARN", at, rule: `layout-${k}`, what: m[0], why: LAYOUT_WHY[k] }); }
}
function layoutFile(text, label, out) {
  // Count visible 'Get started' style button labels and centred two-button heroes per file.
  const visible = stripTags(stripRaw(text), "\n");
  L.genericCta.lastIndex = 0;
  const n = (visible.match(L.genericCta) || []).length;
  if (n >= ban.layout.genericCtaMin) out.push({ level: "WARN", at: label, rule: "layout-genericCta", what: `${n} 'Get started' style labels`, why: "'Get started' on every button: a verb plus a specific object says more" });
  // Default section stack: hero, features, testimonials, FAQ, CTA band, in that order.
  const order = ["hero", "feature", "testimonial", "faq", "cta"]; let at = -1, hits = 0;
  for (const m of text.matchAll(/<(?:section|div|header)\b[^>]*(?:id|class)="([^"]*)"/gi)) { const i = order.findIndex((o) => m[1].toLowerCase().includes(o)); if (i > at) { at = i; hits++; } }
  if (hits >= 4) out.push({ level: "WARN", at: label, rule: "layout-section-stack", what: `${hits} of hero, features, testimonials, FAQ, CTA in that order`, why: "the default page stack every AI site builder produces" });
  if (/text-align\s*:\s*center/i.test(text) && /<h1\b/i.test(text) && (text.match(/<(a|button)\b[^>]*class="[^"]*\b(btn|button)[^"]*"/gi) || []).length >= 2 && /btn-?(outline|secondary|ghost)|button-?(outline|secondary|ghost)/i.test(text)) out.push({ level: "WARN", at: label, rule: "layout-centred-hero", what: "centred h1 with a filled and an outline button", why: "centred hero with two buttons (filled and outline)" });
}
/** Screenshot of one 1440x2400 viewport, sampled at 240x400. Returns pixel shares, or { why } when it could not run. */
function renderShares(url) {
  const t = tmpDir(); if (t.err) return { why: t.err };
  const png = path.join(t.dir, "p.png"), bmp = path.join(t.dir, "p.bmp");
  try {
    let found = false, failed = "";
    for (const bin of CHROME) {
      const r = run(bin, ["--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run", "--blink-settings=preferredColorScheme=1",`--user-data-dir=${path.join(t.dir, "prof")}`, "--window-size=1440,2400", "--virtual-time-budget=6000", `--screenshot=${png}`, url], { timeout: 45000 });
      if (r.missing) continue; found = true;
      if (fs.existsSync(png)) break; failed = r.fail || "no screenshot written";
    }
    if (!found) return { why: "Chrome not available (set CHROME_PATH)" };
    if (!fs.existsSync(png)) return { why: `Chrome ran but the screenshot failed (${failed})` };
    const err = toBmp(png, bmp, 240, 400); if (err) return { why: `screenshot could not be sampled: ${err}` };
    const px = readBmp(bmp); return px ? analyze(px) : { why: "screenshot could not be sampled: not a 24 or 32 bit BMP" };
  } catch (e) { return { why: `rendered check failed (${e.message})` }; }
  finally { dropTmp(t); }
}
// ---------- main ----------
const MAX_GROUPS = 200; // text report: at most this many finding groups per level (FAIL, WARN); the verdict and counts always cover all of them
const tenths =(f) => (Math.round(f * 1000) / 10).toFixed(1) + "%"; // f was already rounded down to 0.001
const USAGE = "usage: check.mjs <file|dir>... | --url <url> | --text <file|dir> [--channel name] [--allow a,b] [--every seconds] [--waivers file] [--json]";
const usage = (msg) => { console.error(`${msg}\n${USAGE}`); process.exit(2); };
async function main() {
  const args = process.argv.slice(2); const out = []; out.allow = []; out.channel = "article"; out.every = 0; out.serif = []; out.waived = []; out.files = 0; out.problems = 0; out.video = []; out.render = [];
  let json = false, waived = [], targets = [], urls = [];
  const val = (i) => { if (i + 1 >= args.length || args[i + 1].startsWith("--") || !args[i + 1].trim()) usage(`${args[i]} needs a value`); return args[i + 1]; };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "--json") json = true;
    else if (a === "--url") { const v = val(i++); let u; try { u = new URL(v); } catch { usage(`--url needs an http(s):// or file:// URL, got: ${v}`); } if (!["http:", "https:", "file:"].includes(u.protocol)) usage(`--url needs an http(s):// or file:// URL, got: ${v}`); urls.push(u.href); }
    else if (a === "--script" || a === "--text") targets.push({ p: val(i++), textOnly: true });
    else if (a === "--channel") { out.channel = val(i++); out.channelSet = true; if (!CHANNELS.includes(out.channel)) usage(`--channel must be one of: ${CHANNELS.join(", ")}`); }
    else if (a === "--allow") out.allow.push(...val(i++).toLowerCase().split(",").map((s) => s.trim()).filter(Boolean));
    else if (a === "--every") { const v = val(i++); out.every = /^\d+(\.\d{1,3})?$/.test(v) ? Number(v) : NaN; if (!validEvery(out.every)) usage(`--every needs a number of seconds from ${EVERY_MIN} to ${EVERY_MAX} with at most 3 decimals, got: ${v}`); }
    else if (a === "--waivers") { const f = val(i++); try { waived = JSON.parse(fs.readFileSync(f, "utf8")).map((w) => globToRe(w.path)); } catch (e) { usage(`--waivers: cannot read a JSON list of {"path": glob} from ${f} (${e.code || e.message})`); } }
    else if (a.startsWith("-") && a.length > 1) usage(`unknown option: ${a}`);
    else targets.push({ p: a });
  }
  if (!targets.length && !urls.length) usage("nothing to scan");
  for (const t of targets) walk(t.p, waived, out, { textOnly: t.textOnly });
  for (const u of urls) { try { await scanUrl(u, out); } catch (e) { complain(out, e.message); } }
  // Findings are always printed. Exit 2 when nothing was analysed or any input could not be scanned (waived inputs do not count as analysed).
  const incomplete = !out.files || out.problems > 0;
  const fails = out.filter((f) => f.level === "FAIL"), warns = out.filter((f) => f.level === "WARN");
  const verdict = incomplete ? "INCOMPLETE" : fails.length ? "FAIL" : "PASS"; // an incomplete scan outranks FAIL; the FAIL lines are still printed
  if (incomplete) console.error(out.files ? `${out.problems} input(s) could not be scanned` : "nothing was analysed: no readable input of a supported type");
  if (json) { console.log(JSON.stringify({ verdict, incomplete, files: out.files, problems: out.problems, fails, warns, waived: out.waived, video: out.video, render: out.render }, null, 2)); }
  else {
    console.log(`AI-LOOK-CHECK: ${verdict}  (${out.files} files, ${fails.length} fail, ${warns.length} warn, ${out.waived.length} waived)`);
    for (const v of out.video) console.log(`video ${v.input}: ${v.frames} frames analysed at ${v.at.slice(0, 12).join(" ")}${v.at.length > 12 ? " ..." : ""}`);
    for (const r of out.render) console.log(`rendered ${r.url}: warm ground ${tenths(r.warmGround)}, clay/peach ${tenths(r.clay)}, violet ${tenths(r.violet)} of pixels`);
    const group = (list) => { const g = new Map(); for (const f of list) { const k = `${f.rule}\u0000${String(f.what).toLowerCase()}\u0000${f.why}`; if (!g.has(k)) g.set(k, []); g.get(k).push(f.at); } return g; };
    for (const [lvl, list] of [["FAIL", fails], ["WARN", warns]]) for (const [gi, [k, ats]] of [...group(list)].entries()) {
      if (gi >= MAX_GROUPS) { if (gi === MAX_GROUPS) console.log(`... ${group(list).size - MAX_GROUPS} more ${lvl} groups not listed (--json lists every finding)`); continue; }
      const [rule, what, why] = k.split("\u0000");
      console.log(`${lvl} ${rule}  ${what}  (${why})  x${ats.length}`); for (const a of ats.slice(0, 4)) console.log(`     ${a}`); if (ats.length > 4) console.log(`     ... ${ats.length - 4} more`);
    }
  }
  process.exitCode = incomplete ? 2 : fails.length ? 1 : 0; // not process.exit(): piped stdout must drain first
}
// realpath: the skill folder may be reached through a symlink.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) main().catch((e) => { console.error(e.message); process.exit(2); });

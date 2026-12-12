#!/usr/bin/env node
// Removes the invisible-Unicode classes check.mjs reports (text-invisible FAIL and WARN), keeping the exempt ones: emoji ZWJ and the England/Scotland/Wales tag
// flags, ZWNJ in Arabic/Persian/Urdu/Indic words, direction marks between RTL and Latin text or at the end or start of an RTL line, ZWSP inside Thai/Lao/Khmer/Myanmar words, NBSP, the file's own leading BOM (a second one is removed),
// variation selectors. Code, comments and <pre>/<code> are cleaned like prose: an invisible character is removed wherever it sits.
// Odd spaces (U+2000-200A, U+205F, U+3000), NEL, a vertical tab, a form feed and U+001C-001F become one plain space, so two words never fuse; every other hit is deleted. Line endings are kept exactly.
// An approved exemption block (<!-- no-ai-writing: off --> ... on) is left as it is, as check.mjs skips it. A file is written to a temporary file in the same folder and renamed, so a failed write never leaves it cut short.
// Usage: node strip-invisible.mjs <in> [out] [--channel <name>]   Writes to <out> or stdout; prints the count to stderr.
// The input must be strict UTF-8 text of at most 5 MB (no NUL byte, no UTF-16/32 byte order mark, no invalid bytes); anything else is refused and nothing is written (exit 2).
// <out> is overwritten if it exists. When nothing is removed, the original bytes are copied unchanged, and an <out> that is the input itself is not rewritten at all.
// The strip is repeated until a pass removes nothing, so check.mjs reports no invisible character on the output.
// A symlink as <out> is refused (exit 2) unless it points at the input file. So is an <out> that exists and is not a regular file (a named pipe, a device, a folder).
// An existing <out> that is read-only or has more than one hard link is refused (exit 2): the rename would rewrite it or leave the other links holding the old text.
// A malformed or unmatched exemption marker is refused with the checker's message and exit 2 (no exemption is approved without a matching "on"); markers in HTML count only inside real comments, as in check.mjs.
import { writeFileSync, lstatSync, statSync, realpathSync, renameSync, unlinkSync, chmodSync, accessSync, constants } from "node:fs";
import { extname, join, dirname } from "node:path";
import { randomBytes } from "node:crypto";
import { invisibleHits, maskSource, seeThrough, blankSpans, SPACED } from "./invisible.mjs";
import { CHANNELS, NO_MD, findMarkers, markerProblem } from "./tells.mjs";
import { htmlCommentStarts } from "./html.mjs";
import { readBytesAndText, printable, writeStdout } from "./readtext.mjs";

const USAGE = `usage: node strip-invisible.mjs <in> [out] [--channel ${CHANNELS.join("|")}] [--]`;
class Die extends Error {} // thrown by die(); the message is printed and the exit code set once, at the end, so the process ends on its own after its output is drained
const die = (msg, withUsage = false) => { const e = new Die(msg); e.withUsage = withUsage; throw e; }; // msg may hold a user-given path or name: it is printed with control characters escaped, so it stays one line; the usage text follows it when asked
try {
const args = process.argv.slice(2), files = []; let channel = "article", ended = false, channelGiven = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (ended || !a.startsWith("--")) { files.push(a); continue; }
  if (a === "--") { ended = true; continue; }
  const eq = a.indexOf("="), name = eq < 0 ? a : a.slice(0, eq);
  if (name !== "--channel") die(`unknown option: ${a}`, true);
  if (channelGiven) die("--channel given more than once", true);
  channelGiven = true;
  const v = eq < 0 ? args[++i] : a.slice(eq + 1); channel = v === undefined ? v : v.toLowerCase();
  if (!CHANNELS.includes(channel)) die(channel === undefined ? "missing channel" : `unknown channel: ${v}`, true);
}
if (!files.length) die("no input: give an input file path", true);
if (files.length > 2) die("too many file arguments (an input and an optional output)", true);
if (files[0] === "-") die("`-` is not a file path (a file named - is passed as ./-)", true);
if (files[1] === "-") die("`-` is not a file path: omit the output path to write to standard output (a file named - is passed as ./-)", true);
if (files.includes("")) die("an empty string is not a file path", true);
const [inPath, outPath] = files;

const r = readBytesAndText(inPath); // the text is read exactly as check.mjs reads it: a leading UTF-8 byte order mark is not part of the string, so markers and offsets agree
if (r.error) die(r.error);
const BOM = Buffer.from([0xef, 0xbb, 0xbf]), hadBom = r.bytes.subarray(0, 3).equals(BOM); // a rewrite puts the file's own BOM back
const ext = extname(inPath).toLowerCase() === ".markdown" ? ".md" : extname(inPath).toLowerCase();
const mdIn = ![".srt", ".vtt", ".ass", ".html", ".htm"].includes(ext) && !NO_MD.includes(channel);
// One pass over `raw`. Positions are read on the same line-ending convention as check.mjs (CRLF and lone CR read as LF); `at` maps each normalized offset back to the original source.
// An approved exemption block (<!-- no-ai-writing: off --> ... on) is left alone, exactly as check.mjs skips it: it is quoted sample text.
const pass = (raw) => {
  let norm = "", at = [];
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === "\r") { at.push(i); norm += "\n"; if (raw[i + 1] === "\n") i++; }
    else { at.push(i); norm += raw[i]; }
  }
  at.push(raw.length);
  const st = seeThrough(norm); // structure is read with invisible characters at the start of a line ignored, as in check.mjs: stripping never changes how the file's structure is read
  const lit = [".html", ".htm"].includes(ext) ? htmlCommentStarts(st.text) : null; // HTML: only a real comment token can open a marker, as in check.mjs
  const fm = findMarkers(st.text, mdIn, lit), problem = markerProblem(fm, inPath); // a malformed or unmatched marker approves no exemption: refused with the checker's message and exit code
  if (problem) die(problem);
  const hits = invisibleHits(maskSource(blankSpans(norm, st, fm.spans), ext, channel));
  let out = "", p = 0;
  for (const h of hits) {
    const s = at[h.i], e = at[h.i + String.fromCodePoint(h.cp).length];
    out += raw.slice(p, s) + (SPACED(h.cp) ? " " : ""); p = e;
  }
  return { out: out + raw.slice(p), count: hits.length };
};
// Removing a character can change what its neighbours are, so the pass is repeated until one removes nothing: the output then has no finding left for check.mjs to report.
// Each pass removes at least one character, and the neighbour rules in invisible.mjs ignore direction marks, so real input settles in two or three passes; the cap only stops a pathological one.
const MAX_PASSES = 20;
let text = r.text, total = 0;
for (let n = 0; ; n++) {
  const res = pass(text);
  if (!res.count) break;
  if (n === MAX_PASSES) die("strip-invisible: the text did not settle after " + MAX_PASSES + " passes; nothing was written");
  text = res.out; total += res.count;
}
const bytes = total ? Buffer.concat([hadBom ? BOM : Buffer.alloc(0), Buffer.from(text, "utf8")]) : r.bytes; // nothing removed: the exact input bytes

let outErr = null; // a failed write to standard output (the reader closed the pipe, a descriptor not open for writing) ends the run with exit 2, never 0
if (outPath) try { // any filesystem error while checking or writing <out> (a file used as a folder, a loop of links) is one line and exit 2
  let same = false, link = false, target = outPath, mode = null; // mode: the permission bits the output gets; null means a new file with the default (0666 minus the umask)
  if (statSync(inPath).isFile()) mode = statSync(inPath).mode & 0o777; // a regular input: the output keeps its permission bits (a 0600 file stays 0600), whatever the umask or an older output had
  try { link = lstatSync(outPath).isSymbolicLink(); } catch { /* the output does not exist yet */ }
  try { const a = statSync(outPath), b = statSync(inPath); same = realpathSync(outPath) === realpathSync(inPath) || (!!a.ino && a.ino === b.ino && a.dev === b.dev); } catch { /* the output does not exist yet */ } // the same file by symlink, hard link or a case variant on a case-insensitive disk
  if (link && !same) die(`refusing to write through a symlink: ${outPath}`);
  try { if (!statSync(outPath).isFile()) die(`refusing to replace a file that is not a regular file (named pipe, device, folder): ${outPath}`); } catch (e) { if (e.code !== "ENOENT") throw e; } // a FIFO is never swapped for a regular file
  if (same) target = realpathSync.native(outPath);
  if (!(same && !total)) { // an output that is the input and has nothing to remove is left untouched
    try { const t = statSync(target); if (t.nlink > 1) die(`refusing to replace a file with more than one hard link: ${outPath}`); accessSync(target, constants.W_OK); } catch (e) { if (e.code === "EACCES" || e.code === "EPERM" || e.code === "EROFS") die(`refusing to replace a file that is not writable: ${outPath}`); if (e.code !== "ENOENT") throw e; } // a rename would rewrite a read-only file and leave other links holding the old content
    // Written to a temporary file in the same folder and renamed over the target, so a failed write (a full disk) never leaves a cut-off file behind.
    const tmp = join(dirname(target), `.siv-${process.pid}-${randomBytes(4).toString("hex")}.tmp`); // short, so it fits the 255-byte name limit whatever the target is called
    if (mode === null) { try { mode = statSync(target).mode & 0o777; } catch (e) { if (e.code !== "ENOENT") throw e; } } // not a regular input (a pipe, a device): an existing output keeps its own bits
    try { writeFileSync(tmp, bytes, { flag: "wx", mode: mode ?? 0o666 }); if (mode !== null) chmodSync(tmp, mode); renameSync(tmp, target); }
    catch (e) { try { unlinkSync(tmp); } catch { /* nothing was created */ } die(`cannot write ${outPath}: ${e.code || e.message}`); }
  }
} catch (e) { if (e instanceof Die) throw e; die(`cannot write ${outPath}: ${e.code || e.message}`); }
else outErr = writeStdout(bytes);
if (outErr) { console.error(`strip-invisible: cannot write to standard output: ${outErr}`); process.exitCode = 2; }
else console.error(`strip-invisible: removed ${total} invisible character${total === 1 ? "" : "s"}`);
} catch (e) { if (!(e instanceof Die)) throw e; console.error([e.message && printable(e.message), e.withUsage && USAGE].filter(Boolean).join("\n")); process.exitCode = 2; }

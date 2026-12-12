// Strict text input for check.mjs and strip-invisible.mjs. A file (or stdin) is text only when it is valid UTF-8: no NUL byte, no UTF-16 or UTF-32 byte order mark,
// no invalid sequence. A UTF-8 byte order mark is accepted. One input may be at most MAX_BYTES (5 MB), read in chunks so an oversized or endless input is refused early.
// Every failure comes back as { error } with a short message; nothing here throws.
import { openSync, readSync, closeSync, statSync, fstatSync, writeSync, constants } from "node:fs";

export const MAX_BYTES = 5 * 1024 * 1024;
const CHUNK = 64 * 1024;

function readFd(fd, label) {
  const chunks = []; let total = 0; const buf = Buffer.allocUnsafe(CHUNK);
  for (;;) {
    let n;
    try { n = readSync(fd, buf, 0, CHUNK, null); }
    catch (e) {
      if (e.code === "EOF") break;
      if (e.code === "EAGAIN") { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20); continue; } // a non-blocking pipe with no data yet
      return { error: `cannot read ${label}: ${e.code || e.message}` };
    }
    if (!n) break;
    total += n;
    if (total > MAX_BYTES) return { error: `input too large (limit ${MAX_BYTES / 1024 / 1024} MB): ${label}` };
    chunks.push(Buffer.from(buf.subarray(0, n)));
  }
  return { bytes: Buffer.concat(chunks, total) };
}

// Text taken from a scanned file (or a file name) before it is printed: C0, DEL and C1 control characters become \xNN, so copy cannot clear or rewrite the terminal.
export const printable = (s) => String(s).replace(/[\x00-\x1f\x7f-\x9f]/g, (c) => "\\x" + c.charCodeAt(0).toString(16).padStart(2, "0"));

// Writes all of `data` to standard output, synchronously, so every byte has left the process before it exits. Returns null, or the error code of the first failed write (EPIPE: the reader went away; EBADF: not open for writing).
export function writeStdout(data) {
  const b = Buffer.isBuffer(data) ? data : Buffer.from(data);
  for (let o = 0; o < b.length;) {
    try { o += writeSync(1, b, o); }
    catch (e) { if (e.code === "EAGAIN") { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5); continue; } return e.code || e.message; } // EAGAIN: a non-blocking pipe that is full
  }
  return null;
}

// Decodes bytes as strict UTF-8. keepBom: leave a leading U+FEFF in the string (strip-invisible, so a rewrite keeps the file's own bytes).
export function decodeText(bytes, label, { keepBom = false } = {}) {
  const b = bytes;
  const why = (r) => ({ error: `unreadable: not UTF-8 text (${r}): ${label}` });
  if ((b[0] === 0xff && b[1] === 0xfe) || (b[0] === 0xfe && b[1] === 0xff) || (b[0] === 0 && b[1] === 0 && b[2] === 0xfe && b[3] === 0xff)) return why("UTF-16 or UTF-32 byte order mark");
  if (b.includes(0)) return why("NUL byte");
  try { return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: keepBom }).decode(b) }; }
  catch { return why("invalid UTF-8"); }
}

// A named pipe, socket, device or folder is refused before it is opened (opening a named pipe would block); /dev/stdin and /dev/fd/N are the caller's own open streams and are read as given. A path that cannot be examined falls through to the open, which reports why.
function notRegular(path) {
  if (path === "/dev/stdin" || /^\/dev\/fd\/\d+$/.test(path)) return null; // the caller's own stream, already open
  try { if (!statSync(path).isFile()) return { error: `not a regular file (named pipe, socket, device or folder): ${path}` }; } catch { /* the open reports it */ }
  return null;
}

const isStream = (path) => path === "/dev/stdin" || /^\/dev\/fd\/\d+$/.test(path);
// Opens a named path without blocking and checks the descriptor that was opened (not the path again), so a path swapped for a pipe after the first check cannot block the open or be read. Returns { fd } or { error }.
function openRegular(path, label) {
  let fd; try { fd = openSync(path, isStream(path) ? "r" : constants.O_RDONLY | constants.O_NONBLOCK); } catch (e) { return { error: `cannot read ${label}: ${e.code || e.message}` }; }
  if (!isStream(path)) { let ok = false; try { ok = fstatSync(fd).isFile(); } catch { /* treated as not a file */ } if (!ok) { closeSync(fd); return { error: `not a regular file (named pipe, socket, device or folder): ${label}` }; } }
  return { fd };
}

// path: a file path, or null for standard input. Returns { text } or { error }.
export function readText(path, opts) {
  const label = path === null ? "<stdin>" : path;
  let fd, own = false;
  if (path === null) fd = 0;
  else { const bad = notRegular(path); if (bad) return bad; const o = openRegular(path, label); if (o.error) return o; fd = o.fd; own = true; }
  let r;
  try { r = readFd(fd, label); } finally { if (own) closeSync(fd); }
  if (r.error) return r;
  return decodeText(r.bytes, label, opts);
}

// Same, but returns the raw bytes too (strip-invisible compares bytes to decide whether anything changed).
export function readBytesAndText(path, opts) {
  const label = path;
  const bad = notRegular(path); if (bad) return bad;
  const o = openRegular(path, label); if (o.error) return o; const fd = o.fd;
  let r; try { r = readFd(fd, label); } finally { closeSync(fd); }
  if (r.error) return r;
  const d = decodeText(r.bytes, label, opts);
  return d.error ? d : { ...d, bytes: r.bytes };
}

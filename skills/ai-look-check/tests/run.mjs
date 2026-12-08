#!/usr/bin/env node
// Regression tests for check.mjs. Only node:test and node:assert; run with `node tests/run.mjs` (Node 20+).
// Images need macOS sips or ImageMagick, video tests need ffmpeg (with libx264) and ffprobe, URL tests need nothing extra (Chrome is optional there): a missing tool skips that test with a message.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import zlib from "node:zlib";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { importSpecs } from "../check.mjs";

const here = path.dirname(fileURLToPath(import.meta.url)), skill = path.join(here, ".."), CHECK = path.join(skill, "check.mjs");
const fx = (n) => path.join(here, "fixtures", n), ex = (n) => path.join(skill, "examples", n);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ai-look-check-tests-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

const have = (bin, args = ["-version"]) => !spawnSync(bin, args, { stdio: "ignore" }).error;
const canImage = have("sips", ["--version"]) || have("magick"), canVideo = have("ffmpeg") && have("ffprobe");
const canX264 = canVideo && /--enable-libx264/.test(spawnSync("ffmpeg", ["-version"], { encoding: "utf8" }).stdout || "");
const needImage = canImage ? false : "needs macOS sips or ImageMagick (neither found)", needVideo = canX264 ? false : "needs ffmpeg and ffprobe with libx264 (not found)";

/** check.mjs as a child process (async, so a local server in this process can answer it). */
const check = (args, env = {}) => new Promise((resolve) => {
  const p = spawn(process.execPath, [CHECK, ...args], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], timeout: 120000 }); // a hung scan is killed after 2 minutes and fails its test
  let out = "", err = "";
  p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
  p.on("close", (code) => resolve({ code, out, err, all: out + err }));
});
const json = (r) => JSON.parse(r.out);

/** Solid-colour PNG written without any tool. */
const solidPng = (file, hex, size = 64) => rowsPng(file, () => hex, size);
/** PNG written without any tool: rowHex(y) gives the colour of row y. */
function rowsPng(file, rowHex, size = 64) {
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => { const t = Buffer.from(type), len = Buffer.alloc(4), c = Buffer.alloc(4); len.writeUInt32BE(data.length); c.writeUInt32BE(crc(Buffer.concat([t, data]))); return Buffer.concat([len, t, data, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  const rows = Array.from({ length: size }, (_, y) => Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => rgb(rowHex(y))).flat())]));
  fs.writeFileSync(file, Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", zlib.deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))]));
  return file;
}

/** Local 127.0.0.1 server: routes maps a path to a fixture file (or { html } for a literal body); any other .css path gets a tiny stylesheet, except paths containing "missing" (404). Every request path is logged. */
async function serve(routes) {
  const hits = [], srv = http.createServer((q, s) => {
    const p = new URL(q.url, "http://x").pathname; hits.push(p);
    if (routes[p]?.status) { s.writeHead(routes[p].status); return s.end(); }
    if (routes[p]) { s.writeHead(200, { "content-type": p.endsWith(".css") ? "text/css" : "text/html" }); return s.end(routes[p].html ?? fs.readFileSync(fx(routes[p]))); }
    if (p.endsWith(".css") && !p.includes("missing")) { s.writeHead(200, { "content-type": "text/css" }); return s.end("p{color:#222}"); }
    s.writeHead(404); s.end();
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  return { hits, url: (p) => `http://127.0.0.1:${srv.address().port}${p}`, close: () => new Promise((ok) => { srv.closeAllConnections?.(); srv.close(ok); }) };
}
const serif = (r) => json(r).fails.concat(json(r).warns).filter((f) => f.rule === "serif-display").map((f) => f.level);

// ---------- basic examples ----------
test("examples/bad.html fails (exit 1)", async () => {
  const r = await check([ex("bad.html")]); assert.equal(r.code, 1); assert.match(r.out, /^AI-LOOK-CHECK: FAIL/);
});
test("examples/good.html passes (exit 0)", async () => {
  const r = await check([ex("good.html")]); assert.equal(r.code, 0); assert.match(r.out, /^AI-LOOK-CHECK: PASS/);
});

// ---------- exit 2 when coverage is incomplete ----------
test("good.html + /dev/null is INCOMPLETE (exit 2)", async () => {
  const r = await check([ex("good.html"), "/dev/null"]); assert.equal(r.code, 2); assert.match(r.out, /^AI-LOOK-CHECK: INCOMPLETE/);
});
test("all inputs waived is INCOMPLETE (exit 2)", async () => {
  const w = path.join(tmp, "waive.json"); fs.writeFileSync(w, JSON.stringify([{ path: "**/*.html" }]));
  const r = await check(["--waivers", w, ex("bad.html"), ex("good.html")]); assert.equal(r.code, 2); assert.match(r.out, /INCOMPLETE  \(0 files/);
});
test("image with an unwritable TMPDIR is INCOMPLETE (exit 2)", { skip: needImage || (process.getuid?.() === 0 && "root can write to a read-only dir") }, async () => {
  const ro = path.join(tmp, "ro"); fs.mkdirSync(ro); fs.chmodSync(ro, 0o500);
  try { const r = await check([solidPng(path.join(tmp, "cream-ro.png"), "#faf9f5")], { TMPDIR: ro }); assert.equal(r.code, 2); assert.match(r.out, /INCOMPLETE/); assert.match(r.out, /temp dir not writable/); }
  finally { fs.chmodSync(ro, 0o700); }
});

// ---------- serif display needs a warm ground ----------
test("Fraunces with a cream text colour only: serif WARN", async () => {
  const r = await check(["--json", fx("fraunces-text.css")]); assert.deepEqual(serif(r), ["WARN"]);
});
test("Fraunces with a cream background: serif FAIL", async () => {
  const r = await check(["--json", fx("fraunces-bg.css")]); assert.deepEqual(serif(r), ["FAIL"]);
});

// ---------- background evidence for the serif upgrade ----------
test("custom property that no background reads: serif WARN", async () => {
  const r = await check(["--json", fx("serif-var-unused.css")]); assert.deepEqual(serif(r), ["WARN"]);
  assert.ok(json(r).fails.some((f) => f.rule === "default-palette"), "the palette finding for the colour stays");
});
test("background inside a CSS comment: serif WARN", async () => {
  const r = await check(["--json", fx("serif-comment-bg.css")]); assert.deepEqual(serif(r), ["WARN"]);
});
test("background inside an HTML comment: serif WARN", async () => {
  const r = await check(["--json", fx("serif-html-comment-bg.html")]); assert.deepEqual(serif(r), ["WARN"]);
});
test("background: var(--bg) with a warm --bg: serif FAIL", async () => {
  const r = await check(["--json", fx("serif-var-bg.css")]); assert.deepEqual(serif(r), ["FAIL"]);
});

// ---------- rendered pixels by colour family ----------
test("#141413 image: no warm ground, no serif upgrade", { skip: needImage }, async () => {
  const r = await check([solidPng(path.join(tmp, "ink.png"), "#141413")]); assert.doesNotMatch(r.out, /image-cream-ground/); assert.match(r.out, /^AI-LOOK-CHECK: PASS/); assert.equal(r.code, 0);
  // Same colour as a rendered page: Chrome paints it, the page must not count as a warm ground and Fraunces stays a WARN.
  const page = path.join(tmp, "ink.html"); fs.writeFileSync(page, "<!doctype html><html style='background:#141413;font-family:Fraunces'><body><p>x</p></body></html>");
  const u = await check(["--json", "--url", "file://" + page]); assert.deepEqual(serif(u), ["WARN"]); assert.ok(!json(u).fails.some((f) => f.rule === "painted-warm-ground"));
  if (json(u).render[0]) assert.equal(json(u).render[0].warmGround, 0, "near-black is not warm ground");
});
test("#faf9f5 image still counts as warm ground", { skip: needImage }, async () => {
  const r = await check([solidPng(path.join(tmp, "cream.png"), "#faf9f5")]); assert.equal(r.code, 1); assert.match(r.out, /image-cream-ground  cream\/warm-gray 100\.0%/);
});

// ---------- partial scans ----------
test("truncated mp4: findings from readable frames, decoder error, INCOMPLETE (exit 2)", { skip: needVideo }, async () => {
  // Real partial decode: a noisy cream clip, then its bytes cut in half with node. ffmpeg -xerror then exits non-zero after writing the first frames.
  const full = path.join(tmp, "full.mp4"), cut = path.join(tmp, "cut.mp4");
  const g = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0xfaf9f5:s=320x180:r=10:d=20,noise=alls=40:allf=t", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "10", "-movflags", "+faststart", full]);
  assert.equal(g.status, 0, "ffmpeg could not make the test clip");
  const b = fs.readFileSync(full); fs.writeFileSync(cut, b.subarray(0, Math.floor(b.length / 2)));
  const r = await check(["--every", "2", cut]);
  assert.equal(r.code, 2); assert.match(r.out, /^AI-LOOK-CHECK: INCOMPLETE/); assert.match(r.err, /ffmpeg stopped part-way/); assert.match(r.out, /frames analysed/);
  const j = await check(["--json", "--every", "2", cut]); assert.equal(json(j).verdict, "INCOMPLETE"); assert.ok(json(j).video[0].frames >= 1);
});
test("FAILs are listed under INCOMPLETE: bad.html + /dev/null (exit 2)", async () => {
  const r = await check([ex("bad.html"), "/dev/null"]); assert.equal(r.code, 2); assert.match(r.out, /^AI-LOOK-CHECK: INCOMPLETE/); assert.match(r.out, /\nFAIL /);
  const j = await check(["--json", ex("bad.html"), "/dev/null"]); assert.equal(json(j).verdict, "INCOMPLETE"); assert.ok(json(j).fails.length > 0);
});

// ---------- stylesheet discovery (local server) ----------
test("<template> with a </template> string in a script: inert.css is not fetched", async () => {
  const s = await serve({ "/": "page-template.html" });
  try { const r = await check(["--url", s.url("/")]); assert.ok(s.hits.includes("/real.css"), `real.css fetched, got ${s.hits}`); assert.ok(!s.hits.includes("/inert.css"), `inert.css fetched: ${s.hits}`); assert.equal(r.code, 0); } finally { await s.close(); }
});
test('rel="style&#115;heet" and a mixed-case token list are fetched', async () => {
  const s = await serve({ "/": "page-entity.html" });
  try { await check(["--url", s.url("/")]); assert.ok(s.hits.includes("/real.css")); assert.ok(s.hits.includes("/real2.css")); } finally { await s.close(); }
});
test("<base href> is honoured; links in comment, script, template, textarea are not fetched", async () => {
  const s = await serve({ "/": "page-base.html" });
  try {
    await check(["--url", s.url("/")]);
    assert.ok(s.hits.includes("/sub/real.css"), `got ${s.hits}`);
    for (const f of ["comment", "fake-script", "fake-template", "fake-textarea"]) assert.ok(!s.hits.some((h) => h.includes(f)), `${f} fetched: ${s.hits}`);
  } finally { await s.close(); }
});
test("remote page with a file: stylesheet link: refused, never read, INCOMPLETE", async () => {
  const s = await serve({ "/": "page-file-link.html" });
  try { const r = await check(["--json", "--url", s.url("/")]); assert.ok(json(r).warns.some((w) => w.rule === "not-fetched" && /refused file:/.test(w.why))); assert.equal(r.code, 2); } finally { await s.close(); }
});
test("<plaintext>: nothing after the start tag is a stylesheet link", async () => {
  const s = await serve({ "/": "page-plaintext.html" });
  try { const r = await check(["--url", s.url("/")]); assert.ok(s.hits.includes("/real.css")); assert.ok(!s.hits.includes("/inert.css"), `inert.css fetched: ${s.hits}`); assert.equal(r.code, 0); } finally { await s.close(); }
});

// ---------- URL coverage gaps ----------
test("linked stylesheet that returns 404: INCOMPLETE (exit 2), the other stylesheet is still read", async () => {
  const s = await serve({ "/": "page-missing-css.html" });
  try { const r = await check(["--json", "--url", s.url("/")]); assert.equal(r.code, 2); assert.equal(json(r).verdict, "INCOMPLETE"); assert.ok(json(r).warns.some((w) => w.rule === "not-fetched" && /missing\.css/.test(w.at))); assert.ok(s.hits.includes("/real.css")); } finally { await s.close(); }
});
test("more than 50 stylesheet links: only 50 are read and the scan is INCOMPLETE (exit 2)", async () => {
  const html = "<!doctype html><title>t</title>" + Array.from({ length: 51 }, (_, i) => `<link rel=stylesheet href=s${i}.css>`).join("");
  const s = await serve({ "/": { html } });
  try { const r = await check(["--json", "--url", s.url("/")]); assert.equal(r.code, 2); assert.ok(json(r).warns.some((w) => /1 more stylesheet links not read \(limit 50\)/.test(w.why))); assert.equal(json(r).files, 51, "the page plus 50 stylesheets"); } finally { await s.close(); }
});

// ---------- file: URLs ----------
test("uppercase FILE:// URL is scanned as a local file", async () => {
  const r = await check(["--json", "--url", "FILE://" + ex("good.html")]); assert.equal(r.code, 0); assert.equal(json(r).verdict, "PASS"); assert.equal(json(r).files, 1);
});
test("file:///dev/null is rejected as not a regular file (exit 2)", { skip: process.platform === "win32" }, async () => {
  const r = await check(["--json", "--url", "file:///dev/null"]); assert.equal(r.code, 2); assert.equal(json(r).verdict, "INCOMPLETE"); assert.equal(json(r).files, 0); assert.match(r.err, /not a regular file/);
});

// ---------- custom properties named like background ----------
test("--background and --card-background custom properties are not background declarations: serif WARN", async () => {
  for (const [name, css] of [["bg-prop", ":root{--background:#faf9f5}\nh1{font-family:Fraunces}"], ["card-bg-prop", ":root{--card-background:#faf9f5}\nh1{font-family:Fraunces}"]]) {
    const f = path.join(tmp, name + ".css"); fs.writeFileSync(f, css); assert.deepEqual(serif(await check(["--json", f])), ["WARN"], name);
  }
  const f = path.join(tmp, "card-bg-used.css"); fs.writeFileSync(f, ":root{--card-background:#faf9f5}\n.c{background:var(--card-background)}\nh1{font-family:Fraunces}");
  assert.deepEqual(serif(await check(["--json", f])), ["FAIL"], "used by a background declaration it does count");
});
test("URL scan: a token defined in the page and used as a background in a linked stylesheet: serif FAIL", async () => {
  const s = await serve({ "/": "page-cross-var.html", "/cross.css": "cross.css" });
  try { const r = await check(["--json", "--url", s.url("/")]); assert.ok(s.hits.includes("/cross.css")); assert.deepEqual(serif(r), ["FAIL"]); } finally { await s.close(); }
});

// ---------- video with an unreadable frame ----------
test("video with one unreadable frame: findings and counts come from the frames read, INCOMPLETE (exit 2)", { skip: process.platform === "win32" && "needs a script as the ffmpeg stand-in" }, async () => {
  // Stand-in ffmpeg that writes three BMPs: a flat #faf9f5 frame, a malformed one, another flat #faf9f5 frame.
  const bin = path.join(tmp, "shim"); fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "ffmpeg"), `#!${process.execPath}
const fs = require("node:fs"), out = process.argv[process.argv.length - 1];
const bmp = () => { const b = Buffer.alloc(54 + 64 * 64 * 3); b.write("BM"); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(64, 18); b.writeInt32LE(64, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); for (let i = 54; i < b.length; i += 3) { b[i] = 0xf5; b[i + 1] = 0xf9; b[i + 2] = 0xfa; } return b; };
fs.writeFileSync(out.replace("%05d", "00001"), bmp()); fs.writeFileSync(out.replace("%05d", "00002"), Buffer.from("BM-not-a-bitmap")); fs.writeFileSync(out.replace("%05d", "00003"), bmp());
`);
  fs.chmodSync(path.join(bin, "ffmpeg"), 0o755);
  const clip = path.join(tmp, "clip.mp4"); fs.writeFileSync(clip, "x");
  const env = { PATH: bin + path.delimiter + process.env.PATH };
  const r = await check(["--every", "2", clip], env);
  assert.equal(r.code, 2); assert.match(r.out, /^AI-LOOK-CHECK: INCOMPLETE/); assert.match(r.err, /1 of 3 extracted frame\(s\) could not be read/);
  assert.match(r.out, /FAIL video-warm-card  2\/2 sampled frames at 00:00 00:04/); assert.match(r.out, /video .*: 2 frames analysed at 00:00 00:04/);
  const j = json(await check(["--json", "--every", "2", clip], env)); assert.equal(j.verdict, "INCOMPLETE"); assert.equal(j.video[0].frames, 2); assert.deepEqual(j.video[0].at, ["00:00", "00:04"]);
});

// ---------- piped output, malformed frames, decoder-error wording ----------
test("--json output over 64 KB through a pipe is complete, valid JSON", async () => {
  const r = await check(["--json", ...Array(100).fill(ex("bad.html"))]);
  assert.ok(r.out.length > 65536, `expected more than 64 KB, got ${r.out.length}`);
  assert.ok(json(r).fails.length > 0); assert.equal(r.code, 1);
});

/** Stand-in ffmpeg that writes the listed frames ("ok" = flat #faf9f5, "nopix" = header only, "badoff" = pixel offset past the end, "junk"), then exits with `exit`. */
function shimFfmpeg(name, frames, exit = 0) {
  const bin = path.join(tmp, name); fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "ffmpeg"), `#!${process.execPath}
const fs = require("node:fs"), out = process.argv[process.argv.length - 1];
const hdr = (n, off) => { const b = Buffer.alloc(n); b.write("BM"); b.writeUInt32LE(off, 10); b.writeUInt32LE(40, 14); b.writeInt32LE(64, 18); b.writeInt32LE(64, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); return b; };
const make = { ok: () => { const b = hdr(54 + 64 * 64 * 3, 54); for (let i = 54; i < b.length; i += 3) { b[i] = 0xf5; b[i + 1] = 0xf9; b[i + 2] = 0xfa; } return b; }, nopix: () => hdr(54, 54), badoff: () => hdr(54 + 64 * 64 * 3, 99999), overlap: () => hdr(54 + 64 * 64 * 3, 26), junk: () => Buffer.from("BM-not-a-bitmap") };
${JSON.stringify(frames)}.forEach((k, i) => fs.writeFileSync(out.replace("%05d", String(i + 1).padStart(5, "0")), make[k]()));
process.exit(${exit});
`);
  fs.chmodSync(path.join(bin, "ffmpeg"), 0o755);
  const clip = path.join(tmp, name + ".mp4"); fs.writeFileSync(clip, "x");
  return { clip, env: { PATH: bin + path.delimiter + process.env.PATH } };
}
const noShim = process.platform === "win32" && "needs a script as the ffmpeg stand-in";
test("BMP frame with a header but no pixel data is unreadable: INCOMPLETE with the exact readable count", { skip: noShim }, async () => {
  const { clip, env } = shimFfmpeg("nopix", ["ok", "nopix", "ok"]);
  const r = await check(["--json", "--every", "2", clip], env), j = json(r);
  assert.equal(r.code, 2); assert.equal(j.verdict, "INCOMPLETE"); assert.equal(j.video[0].frames, 2); assert.deepEqual(j.video[0].at, ["00:00", "00:04"]);
  assert.match(r.err, /1 of 3 extracted frame\(s\) could not be read/); assert.match(j.fails[0].what, /^2\/2 sampled frames/);
});
test("BMP frame with a pixel offset past the end is unreadable: INCOMPLETE with the exact readable count", { skip: noShim }, async () => {
  const { clip, env } = shimFfmpeg("badoff", ["ok", "badoff"]);
  const r = await check(["--json", "--every", "2", clip], env), j = json(r);
  assert.equal(r.code, 2); assert.equal(j.verdict, "INCOMPLETE"); assert.equal(j.video[0].frames, 1); assert.match(r.err, /1 of 2 extracted frame\(s\) could not be read/);
});
test("BMP frame whose pixel offset overlaps a 40-byte DIB header is unreadable: INCOMPLETE with the exact readable count", { skip: noShim }, async () => {
  const { clip, env } = shimFfmpeg("overlap", ["ok", "overlap"]);
  const r = await check(["--json", "--every", "2", clip], env), j = json(r);
  assert.equal(r.code, 2); assert.equal(j.verdict, "INCOMPLETE"); assert.equal(j.video[0].frames, 1); assert.match(r.err, /1 of 2 extracted frame\(s\) could not be read/);
});
test("--allow matches the whole font name: --allow in does not suppress Inter", async () => {
  const r = await check(["--json", "--allow", "in", ex("bad.html")]); assert.ok(json(r).warns.some((w) => w.rule === "generic-font" && /inter/i.test(w.what)));
  const ok = await check(["--json", "--allow", "inter", ex("bad.html")]); assert.ok(!json(ok).warns.some((w) => w.rule === "generic-font" && /^inter$/i.test(w.what)));
});
test("a supported source file of 5 MB or more inside a directory is reported: INCOMPLETE (exit 2)", async () => {
  const dir = fs.mkdtempSync(path.join(tmp, "big-")); fs.copyFileSync(ex("good.html"), path.join(dir, "good.html"));
  fs.writeFileSync(path.join(dir, "big.html"), "<p>" + "a".repeat(5_000_000) + "</p>"); fs.writeFileSync(path.join(dir, "notes.bin"), "x");
  const r = await check(["--json", dir]);
  assert.equal(r.code, 2); assert.match(r.err, /big\.html: 5 MB or larger/); assert.doesNotMatch(r.err, /notes\.bin/); assert.equal(json(r).files, 1);
});
test("ffmpeg decoder error reports frames written, not frames analysed", { skip: noShim }, async () => {
  const { clip, env } = shimFfmpeg("err", ["ok", "junk"], 1);
  const r = await check(["--json", "--every", "2", clip], env), j = json(r);
  assert.match(r.err, /ffmpeg wrote 2 frame\(s\) before it stopped/); assert.doesNotMatch(r.err, /were analysed/);
  assert.equal(r.code, 2); assert.equal(j.video[0].frames, 1); assert.match(r.err, /1 of 2 extracted frame\(s\) could not be read/);
});
test("background: url(\"...\") #faf9f5 reads the whole value: serif FAIL (quotes and ; inside url, style attribute)", async () => {
  const cases = {
    "double.css": 'body{font-family:Fraunces;background: url("hero.png") #faf9f5}',
    "single.css": "body{font-family:Fraunces;background: url('hero.png') #faf9f5}",
    "semicolon.css": 'body{font-family:Fraunces;background: url("a;b.png") #faf9f5}',
    "unquoted.css": "body{font-family:Fraunces;background: url(data:image/png;base64,AAAA) #faf9f5}",
    "attr.html": `<div style="font-family:Fraunces;background:url('a;b.png') #faf9f5">x</div>`,
    "attr-double-inner.html": `<div style='font-family:Fraunces;background:url("a.png") #faf9f5'>x</div>`,
  };
  for (const [name, body] of Object.entries(cases)) { const f = path.join(tmp, "bg-" + name); fs.writeFileSync(f, body); assert.deepEqual(serif(await check(["--json", f])), ["FAIL"], name); }
  const edge = path.join(tmp, "bg-edge.html"); // the style attribute ends at its quote: a later attribute is not a background
  fs.writeFileSync(edge, `<div style="font-family:Fraunces;background:url('a.png') #fff" data-x="#faf9f5">x</div>`);
  assert.deepEqual(serif(await check(["--json", edge])), ["WARN"]);
});
test("lockfile and source-map exclusions apply to directory walks only; a named file bypasses them", async () => {
  const dir = fs.mkdtempSync(path.join(tmp, "lock-")); fs.copyFileSync(ex("good.html"), path.join(dir, "good.html"));
  for (const n of ["package-lock.json", "pnpm-lock.yaml"]) fs.writeFileSync(path.join(dir, n), '{"c":"#d97757"}');
  fs.writeFileSync(path.join(dir, "my-package-lock.json"), '{"c":"#d97757"}');
  const walked = json(await check(["--json", dir]));
  assert.equal(walked.files, 2); assert.equal(walked.fails.filter((f) => f.rule === "default-palette").length, 1); // good.html + my-package-lock.json
  const one = await check(["--json", path.join(dir, "package-lock.json")]), j = json(one);
  assert.equal(j.files, 1); assert.equal(one.code, 1); assert.ok(j.fails.some((f) => f.rule === "default-palette"));
  assert.equal(json(await check(["--json", path.join(dir, "pnpm-lock.yaml")])).files, 1);
});

// ---------- long lines, colour function case, font names in URLs ----------
const write = (name, body) => { const f = path.join(tmp, name); fs.writeFileSync(f, body); return f; };
const failsOf = (r, rule) => json(r).fails.filter((f) => f.rule === rule);
test("long single-line input is scanned to the end: a ground after 4000+ characters still fails", async () => {
  const cases = {
    "min.html": "<p>x</p>".repeat(1500) + '<body style="background:#faf9f5">',
    "min.svg": '<svg><path d="' + "M0 0L1 1".repeat(1000) + '"/><rect width="100%" height="100%" fill="#faf9f5"/></svg>',
    "uri.css": "a{background-image:url(data:image/png," + "x".repeat(4500) + ") , #faf9f5}",
  };
  for (const [name, body] of Object.entries(cases)) { const r = await check(["--json", write(name, body)]); assert.equal(r.code, 1, name); assert.equal(failsOf(r, "default-palette").length, 1, name); }
});
test("a literal anywhere in a long line is reported exactly once, also across window edges", async () => {
  for (const k of [0, 2990, 2996, 3000, 3003, 3999, 4000, 6500, 11990]) {
    const body = "x ".repeat(6500).slice(0, k) + " #faf9f5 " + "x ".repeat(6500);
    const r = await check(["--json", write("edge.html", body)]); assert.equal(failsOf(r, "default-palette").length, 1, `offset ${k}`);
  }
  const many = Array.from({ length: 900 }, (_, i) => (i % 100 === 0 ? "#d97757" : "xxxxx")).join(" ");
  assert.equal(failsOf(await check(["--json", write("many.html", many)]), "default-palette").length, 9);
});
test("colour function names are case-insensitive: RGB(), HSL(), OKLCH()", async () => {
  for (const [name, v] of [["rgb", "RGB(250,249,245)"], ["rgba", "RGBa(250 249 245 / 1)"], ["hsl", "HSL(48,33%,97%)"], ["oklch", "OKLCH(0.97 0.01 90)"]]) {
    const r = await check(["--json", write(`case-${name}.css`, `a{background:${v}}`)]); assert.equal(r.code, 1, v);
  }
  assert.deepEqual(serif(await check(["--json", write("case-bg.css", "body{font-family:Fraunces;background:RGB(250,249,245)}")])), ["FAIL"], "also as a background value");
});
test("Google Fonts URL names (Space+Grotesk, Open%20Sans, DM+Serif+Display) and next/font imports are matched", async () => {
  const gf = (families) => `<link href="https://fonts.googleapis.com/css2?${families}" rel=stylesheet>`;
  const generic = (r) => json(r).warns.filter((x) => x.rule === "generic-font").map((x) => x.what.toLowerCase());
  const r = await check(["--json", write("gf.html", gf("family=Space+Grotesk&family=Open+Sans&family=Open%20Sans"))]);
  for (const n of ["space grotesk", "open sans"]) assert.ok(generic(r).includes(n), `${n} in ${generic(r)}`);
  assert.ok(generic(await check(["--json", write("gf2.html", gf("family=Plus+Jakarta+Sans"))])).includes("plus jakarta sans"));
  for (const fam of ["DM+Serif+Display", "Source+Serif+4"]) assert.deepEqual(serif(await check(["--json", write("gf-serif.html", gf("family=" + fam))])), ["WARN"], fam);
  assert.deepEqual(generic(await check(["--json", "--allow", "space grotesk", write("gf-allow.html", gf("family=Space+Grotesk"))])), []);
  assert.ok(generic(await check(["--json", write("nf.tsx", "import { Inter } from 'next/font/google';")])).includes("inter"));
});

// ---------- comments, backgrounds, Android colours, empty bodies ----------
test("<!-->, <!---> and --!> end a comment: the stylesheet after them is fetched; a real comment still hides its link", async () => {
  const link = (n) => `<link rel="stylesheet" href="/${n}.css">`;
  const s = await serve({ "/a": { html: `<!--> ${link("empty1")}` }, "/b": { html: `<!---> ${link("empty2")}` }, "/c": { html: `<!-- x --!> ${link("bang")}` }, "/d": { html: `<!-- ${link("hidden")} --> ${link("shown")}` } });
  try {
    // files = the page plus the stylesheets the checker itself fetched (Chrome's render pass also requests links, so the server log cannot tell).
    for (const p of ["/a", "/b", "/c", "/d"]) assert.equal(json(await check(["--json", "--url", s.url(p)])).files, 2, `${p}: the stylesheet after the comment is read, and only that one`);
  } finally { await s.close(); }
});
test("serif on a warm ground through image-set() and through a chain of custom properties: FAIL", async () => {
  const cases = {
    "imageset.css": 'body{background:image-set("a.png" 1x, "b.png" 2x) #faf9f5;font-family:Fraunces}',
    "chain.css": ":root{--cream:#faf9f5;--surface:var(--cream)}body{background:var(--surface);font-family:Fraunces}",
    "chain3.css": ":root{--a:#faf9f5;--b:var(--a);--c:var(--b)}body{background:var(--c);font-family:Fraunces}",
  };
  for (const [name, body] of Object.entries(cases)) assert.deepEqual(serif(await check(["--json", write(name, body)])), ["FAIL"], name);
  assert.deepEqual(serif(await check(["--json", write("chain-unused.css", ":root{--cream:#faf9f5;--surface:var(--cream)}body{font-family:Fraunces}")])), ["WARN"], "a chain no background reads stays a WARN");
});
test("Android <color> in .xml is #AARRGGBB: #FFFAF9F5 is the cream #FAF9F5", async () => {
  const x = (v) => `<resources><color name="bg">${v}</color></resources>`;
  for (const v of ["#FFFAF9F5", "#FAF9F5", "#80FAF9F5"]) assert.equal((await check(["--json", write("c.xml", x(v))])).code, 1, v);
  assert.equal((await check(["--json", write("neutral.xml", x("#FF336699"))])).code, 0, "a non-warm colour passes");
  assert.equal((await check(["--json", write("c8.css", "a{background:#faf9f5ff}")])).code, 1, "in CSS the last pair is the alpha");
});
test("a stylesheet answered with 204 (no body) is read as empty, not a script error", async () => {
  const s = await serve({ "/": { html: '<link rel="stylesheet" href="/empty.css">' }, "/empty.css": { status: 204 } });
  try {
    const r = await check(["--json", "--url", s.url("/")]);
    assert.doesNotMatch(r.all, /asyncIterator|Cannot read properties/); assert.ok(!json(r).warns.some((w) => w.rule === "not-fetched"), r.all);
    assert.equal(json(r).files, 2); assert.ok(s.hits.includes("/empty.css"));
  } finally { await s.close(); }
});

// ---------- video longer-step, serif word boundaries, adversarial input ----------
test("--every longer than the clip still checks the first frame", { skip: needVideo }, async () => {
  const clip = path.join(tmp, "short-cream.mp4");
  const g = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0xfaf9f5:s=320x180:r=10:d=3", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip]); assert.equal(g.status, 0, "ffmpeg could not make the test clip");
  for (const every of ["100", "3", "2.5"]) {
    const r = await check(["--json", "--every", every, clip]), j = json(r);
    assert.equal(j.video[0]?.frames >= 1, true, `--every ${every}: ${r.all}`); assert.equal(r.code, 1, `--every ${every}`); assert.ok(j.fails.some((f) => f.rule === "video-warm-card"));
  }
  assert.deepEqual(json(await check(["--json", "--every", "100", clip])).video[0].at, ["00:00"]);
});
test("clip shorter than --every: the cream opening frame at 00:00 is the one analysed", { skip: needVideo }, async () => {
  const clip = path.join(tmp, "short-opening.mp4");
  const g = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=320x180:r=10:d=1.5,drawbox=x=0:y=0:w=iw:h=ih:t=fill:c=0xfaf9f5:enable='lt(t,0.5)'", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip]); assert.equal(g.status, 0, "ffmpeg could not make the test clip");
  const r = await check(["--json", "--every", "2", clip]), j = json(r);
  assert.equal(r.code, 1, r.all); assert.equal(j.video[0].frames, 1); assert.deepEqual(j.video[0].at, ["00:00"]);
  assert.ok(j.fails.some((f) => f.rule === "video-warm-card" && /1\/1 sampled frames at 00:00$/.test(f.what)), r.all);
});
// Each case: a black clip with a one-frame cream window at every expected sample time. A frame taken at any other time is black, so
// the finding list (cream frames only) and the reported timestamps must both equal the expected times.
test("sampled frames sit at the times they are reported for (--every above, at and below the duration, fractional, default, end of clip)", { skip: needVideo }, async () => {
  const fmt = (s) => { const w = Math.floor(s + 1e-9), f = Math.round((s - w) * 100) / 100; return `${String(Math.floor(w / 60)).padStart(2, "0")}:${String(w % 60).padStart(2, "0")}${f ? String(f).slice(1) : ""}`; };
  const cases = [ // [duration s, --every or null for the default, sample times s]
    [2, 3, [0]], [1.5, 2, [0]], [2, 2, [0]], [2, 1, [0, 1]], [2, 0.5, [0, 0.5, 1, 1.5]], [4, 1.5, [0, 1.5, 3]], [4, 3.9, [0, 3.9]], [4, 1, [0, 1, 2, 3]], [3.5, 1, [0, 1, 2, 3]],
    [135, null, Array.from({ length: 90 }, (_, k) => k * 1.5)], // default step max(1, 135/90) = 1.5
  ];
  for (const [dur, every, times] of cases) {
    const boxes = times.map((s) => `drawbox=x=0:y=0:w=iw:h=ih:t=fill:c=0xfaf9f5:enable='between(t,${(s - 0.01).toFixed(2)},${(s + 0.05).toFixed(2)})'`).join(",");
    const clip = path.join(tmp, `sweep-${dur}-${every}.mp4`);
    const g = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=black:s=64x64:r=10:d=${dur},${boxes}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", clip], { maxBuffer: 64e6 }); assert.equal(g.status, 0, "ffmpeg could not make the test clip");
    const r = await check(["--json", ...(every === null ? [] : ["--every", String(every)]), clip]), j = json(r), want = times.map(fmt), label = `dur ${dur} every ${every}: `;
    assert.deepEqual(j.video[0].at, want, label + r.all); assert.equal(j.video[0].frames, times.length, label + "frame count");
    const warm = j.fails.find((f) => f.rule === "video-warm-card"); assert.ok(warm, label + r.all);
    assert.ok(warm.what.startsWith(`${times.length}/${times.length} sampled frames at ${want[0]}`), label + warm.what); // every sampled frame is a cream one: none landed between windows
    if (times.length <= 12) assert.equal(warm.what, `${times.length}/${times.length} sampled frames at ${want.join(" ")}`, label);
  }
});
test("serif names match whole words: Colorado and color:crimson are not serif fonts; Lora, Charter, Crimson Text are", async () => {
  const serifNames = async (css) => { const j = json(await check(["--json", write("w.css", css)])); return j.warns.concat(j.fails).filter((f) => f.rule === "serif-display").map((f) => f.what.toLowerCase()); };
  assert.deepEqual(await serifNames("a{font-family: Colorado}"), []);
  assert.deepEqual(await serifNames('<p style="font-family:Arial;color:crimson">x</p>'), []);
  assert.deepEqual(await serifNames("a{font-family:Arial;border-color:crimson;background:crimson}"), []);
  assert.deepEqual(await serifNames("a{font-family: Lora}"), ["lora"]);
  assert.deepEqual(await serifNames("a{font-family: 'Crimson Text', serif}"), ["crimson"]);
  assert.deepEqual(await serifNames("a{font-family: Charter, serif}"), ["charter"]);
  assert.deepEqual(await serifNames("a{font-family: Charterhouse}"), []);
});
test("adversarial 5 MB inputs finish quickly (unclosed url( and <script )", async () => {
  for (const [name, unit] of [["open-url.css", "a{background:url("], ["open-script.html", "<script "], ["open-rect.svg", "<rect width=100% "], ["open-bg.html", "bg-["]]) {
    const f = write(name, unit.repeat(Math.floor(4_990_000 / unit.length)));
    const t = Date.now(), r = await check([f]); const ms = Date.now() - t;
    assert.ok(r.code === 0 || r.code === 1, `${name}: exit ${r.code}`); assert.ok(ms < 5000, `${name} took ${ms} ms`);
  }
});

// ---------- text scan speed, entity colours, comment markers inside strings, var() case, truncated images ----------
test("--text on a 5 MB file with a match on every line finishes in under 5 s, with correct line numbers", async () => {
  const unit = "wow!! ok\n", f = write("big.md", unit.repeat(Math.floor(4_990_000 / unit.length)));
  const t = Date.now(), r = await check(["--json", "--text", f]); const ms = Date.now() - t;
  assert.ok(r.code === 1 || r.code === 0, `exit ${r.code}`); assert.ok(ms < 5000, `took ${ms} ms`);
  const hype = json(r).fails.find((x) => x.rule === "text-77"); assert.ok(hype && hype.at.endsWith(":1"), "first match on line 1");
  const small = json(await check(["--json", "--text", write("lines.md", "a\nwow!! b\n\nwow!! c\n")])).fails.filter((x) => x.rule === "text-77").map((x) => x.at.split(":").pop());
  assert.deepEqual(small, ["2", "4"]);
});
test("an HTML-entity colour in an attribute is read: background:&#35;f4f1ea is cream", async () => {
  for (const v of ["&#35;f4f1ea", "&#x23;f4f1ea", "&num;f4f1ea"]) {
    const r = await check(["--json", write("ent.html", `<style>font-family:Fraunces</style><body style="background:${v}">`)]);
    assert.equal(r.code, 1, v); assert.ok(json(r).fails.some((f) => f.rule === "cream-ground"), v); assert.deepEqual(serif(r), ["FAIL"], v);
  }
});
test("entity colours in bgcolor and style attributes are read; entities in text and comments change nothing", async () => {
  for (const v of ["&#35;", "&#x23;", "&num;"]) for (const a of [`bgcolor="${v}f4f1ea"`, `style="background:${v}f4f1ea"`]) {
    const r = await check(["--json", write("ent2.html", `<style>font-family:Fraunces</style><body ${a}>`)]);
    assert.equal(r.code, 1, a); assert.ok(json(r).fails.some((f) => f.rule === "cream-ground"), a);
  }
  const text = await check(["--json", write("ent4.html", `<style>font-family:Fraunces</style><body><p>background:&#35;f4f1ea</p>`)]);
  assert.ok(!json(text).fails.some((f) => f.rule === "cream-ground"), "text entity not decoded");
  const c = await check(["--json", write("ent5.html", `<style>font-family:Fraunces</style><!-- background:&#35;f4f1ea --><body>`)]);
  assert.ok(!json(c).fails.some((f) => f.rule === "cream-ground"), "comment entity not decoded");
});
test("entities inside script and style contents are not decoded, even after a '<' that looks like a tag", async () => {
  const bodies = {
    js: `<style>font-family:Fraunces</style><script>if (a<b) { x = 1 } /* background:&#35;f4f1ea */ if (y>2) {}</script><body>`,
    css: `<style>font-family:Fraunces; /* a<b */ .x { background:&#35;f4f1ea } /* c>d */</style><body>`,
  };
  for (const [k, b] of Object.entries(bodies)) {
    const r = await check(["--json", write(`rawent-${k}.html`, b)]);
    assert.ok(!json(r).fails.some((f) => f.rule === "cream-ground"), `${k}: entity in raw text decoded`);
  }
});
test("a CSS @import URL is requested as written: ?label=&copy; is not entity-decoded", async () => {
  const hits = [], srv = http.createServer((q, s) => {
    hits.push(q.url);
    if (q.url === "/") { s.writeHead(200, { "content-type": "text/html" }); return s.end(`<!doctype html><title>x</title><link rel=stylesheet href=/main.css>`); }
    if (q.url === "/main.css") { s.writeHead(200, { "content-type": "text/css" }); return s.end(`@import "/theme.css?label=&copy;";`); }
    if (q.url === "/theme.css?label=&copy;") { s.writeHead(200, { "content-type": "text/css" }); return s.end("body{font-family:Fraunces;background:#faf9f5}"); }
    s.writeHead(404); s.end();
  });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  try {
    const r = await check(["--json", "--url", `http://127.0.0.1:${srv.address().port}/`]);
    assert.ok(hits.includes("/theme.css?label=&copy;"), `requested ${hits}`); assert.ok(!hits.some((h) => h.includes("%C2%A9")), `decoded: ${hits}`);
    assert.equal(r.code, 1, r.all); assert.equal(json(r).verdict, "FAIL");
  } finally { srv.closeAllConnections?.(); await new Promise((ok) => srv.close(ok)); }
});
test("a block-comment or HTML-comment marker inside a JS string does not hide a later background", async () => {
  const run = async (name, body) => serif(await check(["--json", write(name, body)]));
  assert.deepEqual(await run("glob.tsx", 'const g=["./*.css"]; const f="font-family:Fraunces"; <div className="bg-[#f4f1ea]"/>'), ["FAIL"]);
  assert.deepEqual(await run("cdo.tsx", 'const a="<!--"; const f="font-family:Fraunces"; <div className="bg-[#f4f1ea]"/>'), ["FAIL"]);
  assert.deepEqual(await run("real.tsx", '/* <div className="bg-[#f4f1ea]"/> */ const f="font-family:Fraunces";'), ["WARN"], "a real comment still hides its background");
  assert.deepEqual(await run("style-comment.html", "<style>/* background:#f4f1ea */ a{font-family:Fraunces}</style>"), ["WARN"], "a CSS comment in a style element still hides its background");
});
test("VAR(--bg) in upper or mixed case is followed like var()", async () => {
  for (const fn of ["VAR", "Var", "var"]) assert.deepEqual(serif(await check(["--json", write("u3.css", `font-family:Fraunces;:root{--bg:#f4f1ea}body{background:${fn}(--bg)}`)])), ["FAIL"], fn);
});
test("a truncated image is not analysed: image-not-checked, INCOMPLETE (exit 2)", async () => {
  const full = solidPng(path.join(tmp, "full.png"), "#faf9f5", 200), bytes = fs.readFileSync(full);
  const cases = {
    "trunc.png": bytes.subarray(0, bytes.length >> 1),
    "trunc.jpg": Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from("JFIF\0"), Buffer.alloc(200, 7)]),
    "trunc.gif": Buffer.concat([Buffer.from("GIF89a"), Buffer.from([1, 0, 1, 0, 0x80, 0, 0]), Buffer.alloc(40, 1)]),
    "trunc.webp": Buffer.concat([Buffer.from("RIFF"), Buffer.from([0xe8, 3, 0, 0]), Buffer.from("WEBPVP8 "), Buffer.alloc(40, 2)]),
  };
  for (const [name, buf] of Object.entries(cases)) {
    const f = path.join(tmp, name); fs.writeFileSync(f, buf);
    const r = await check(["--json", f]); assert.equal(r.code, 2, `${name}: ${r.all}`);
    const w = json(r).warns.find((x) => x.rule === "image-not-checked"); assert.match(w?.why ?? "", /truncated image/, name);
  }
});
test("image share is printed with one decimal and floored: 29.6% is a WARN, 31.2% a FAIL", { skip: needImage }, async () => {
  const rows = (n) => (y) => (y < n ? "#faf9f5" : "#336699");
  const warn = await check([rowsPng(path.join(tmp, "r19.png"), rows(19))]);
  assert.equal(warn.code, 0, warn.all); assert.match(warn.out, /image-check-by-eye  cream\/warm-gray 29\.6%/); assert.doesNotMatch(warn.out, /\b30(\.0)?%/);
  const fail = await check([rowsPng(path.join(tmp, "r20.png"), rows(20))]);
  assert.equal(fail.code, 1, fail.all); assert.match(fail.out, /image-cream-ground  cream\/warm-gray 31\.2%/);
});

// ---------- stylesheet links: HTML whitespace, fragments ----------
const NB = String.fromCharCode(0xa0), EMSP = String.fromCharCode(0x2003), IDSP = String.fromCharCode(0x3000), VT = String.fromCharCode(0x0b);
const pageDir = (name, links, sheets) => {
  const d = path.join(tmp, name); fs.mkdirSync(d, { recursive: true }); for (const s of sheets) fs.writeFileSync(path.join(d, s), "p{color:#222}");
  const p = path.join(d, "index.html"); fs.writeFileSync(p, `<!doctype html><title>x</title>${links}<p>hi</p>`); return "file://" + p;
};
test("only HTML whitespace splits tokens: NBSP, em space, ideographic space and VT do not make a stylesheet link", async () => {
  const links = [`<link rel="stylesheet${NB}" href=n1.css>`, `<link rel="stylesheet${EMSP}" href=n2.css>`, `<link rel="stylesheet${IDSP}" href=n3.css>`, `<link rel="stylesheet${VT}" href=n4.css>`,
    `<link${NB}rel=stylesheet href=n5.css>`, `<link rel=stylesheet href="${NB}n6.css">`].join("\n");
  const r = await check(["--json", "--url", pageDir("ws-neg", links, ["n1.css", "n2.css", "n3.css", "n4.css", "n5.css", "n6.css"])]);
  assert.equal(json(r).files, 1, r.all);
  const pos = [`<link rel="stylesheet " href=p1.css>`, `<link rel="\tstylesheet\n" href=p2.css>`, `<link rel=stylesheet href=" p3.css ">`, `<link rel=stylesheet href="p4.css\n">`].join("\n");
  assert.equal(json(await check(["--json", "--url", pageDir("ws-pos", pos, ["p1.css", "p2.css", "p3.css", "p4.css"])])).files, 5, "ASCII whitespace still works");
});
test("the same stylesheet linked with different fragments is fetched and counted once", async () => {
  const r = await check(["--json", "--url", pageDir("frag", `<link rel=stylesheet href=a.css><link rel=stylesheet href=a.css#x><link rel=stylesheet href="a.css#y">`, ["a.css"])]);
  assert.equal(json(r).files, 2, r.all);
});

// ---------- --every strictness, non-regular files inside a directory ----------
test("--every takes plain decimal seconds: 0x10, 0b11, 0o7 are usage errors; 2.5 and 3 are fine", async () => {
  for (const v of ["0x10", "0b11", "0o7", "1_0", "Infinity"]) { const r = await check(["--every", v, ex("good.html")]); assert.equal(r.code, 2, v); assert.match(r.err, /--every needs a number of seconds/, v); }
  for (const v of ["2.5", "3"]) assert.equal((await check(["--every", v, ex("good.html")])).code, 0, v);
});
const canFifo = process.platform !== "win32" && have("mkfifo", ["--help"]) ;
test("a FIFO inside a directory is skipped silently unless it has a supported extension; a named FIFO is INCOMPLETE", { skip: canFifo ? false : "needs mkfifo" }, async () => {
  const d = path.join(tmp, "fifo-dir"); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, "a.css"), "p{color:#222}");
  assert.equal(spawnSync("mkfifo", [path.join(d, "pipe")]).status, 0);
  const ok = await check([d]); assert.equal(ok.code, 0, ok.all); assert.doesNotMatch(ok.all, /cannot scan/);
  const txt = await check(["--text", d]); assert.doesNotMatch(txt.all, /cannot scan/, "--text walk skips it too");
  const named = await check([path.join(d, "pipe")]); assert.equal(named.code, 2, named.all); assert.match(named.err, /not a regular file/);
  assert.equal(spawnSync("mkfifo", [path.join(d, "pipe.css")]).status, 0);
  const ext = await check([d]); assert.equal(ext.code, 2, ext.all); assert.match(ext.err, /pipe\.css: not a regular file/);
});

// ---------- custom properties, comments and strings, imports, channels, waiver paths, ffprobe noise ----------
const put = (name, body) => { const f = path.join(tmp, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); return f; };
test("custom properties are followed past 50 names (no silent cap)", async () => {
  const toks = Array.from({ length: 52 }, (_, i) => `--u${i + 1}:#fff;`).join(""), vars = Array.from({ length: 52 }, (_, i) => `var(--u${i + 1})`).join(",");
  const f = put("cap/many.css", `:root{${toks}--warm:#faf9f5}body{font-family:Fraunces;background:linear-gradient(${vars},var(--warm))}`);
  assert.deepEqual(serif(await check(["--json", f])), ["FAIL"]);
});
test("a \"<!--\" inside <script> or <textarea> hides nothing after it", async () => {
  const style = "<style>body{font-family:Fraunces;background:#faf9f5}</style>";
  for (const [n, head] of [["script", `<script>var s = "<!--";</script>`], ["textarea", `<textarea><!--</textarea>`]]) assert.deepEqual(serif(await check(["--json", put(`cmt/${n}.html`, head + style)])), ["FAIL"], n);
  assert.deepEqual(serif(await check(["--json", put("cmt/real.html", "<!--" + style + "-->")])), ["WARN"], "a real comment still hides its background");
});
test("a JS template literal containing /* hides nothing after it", async () => {
  const f = put("tpl/bt.js", "const g = `./*.css`;\nconst s = `body{font-family:Fraunces;background:#faf9f5}`;\n");
  assert.deepEqual(serif(await check(["--json", f])), ["FAIL"]);
});
test("--url follows @import in a fetched stylesheet; a failed or surplus import is INCOMPLETE", async () => {
  const d = path.join(tmp, "imp"); fs.mkdirSync(path.join(d, "sub"), { recursive: true });
  const w = (n, body) => fs.writeFileSync(path.join(d, n), body);
  w("main.css", `/* @import url(ghost.css); */\n@import url(imp.css);\n@import "sub/deep.css" screen;`);
  w("sub/deep.css", "@import 'deeper.css';"); w("sub/deeper.css", "i{color:#222}");
  w("imp.css", "body{font-family:Fraunces;background:#faf9f5}");
  w("index.html", `<!doctype html><title>x</title><link rel=stylesheet href=main.css><p>hi</p>`);
  const ok = json(await check(["--json", "--url", "file://" + path.join(d, "index.html")]));
  assert.equal(ok.files, 5, "page, main, imp, deep, deeper");
  assert.ok([...ok.fails, ...ok.warns].some((f) => /imp\.css:\d+$/.test(f.at) && f.rule === "serif-display"), "imp.css was read");
  w("bad.css", "@import url(missing-import.css);"); w("bad.html", `<!doctype html><title>x</title><link rel=stylesheet href=bad.css>`);
  const bad = await check(["--json", "--url", "file://" + path.join(d, "bad.html")]);
  assert.equal(bad.code, 2, bad.all); assert.ok(json(bad).warns.some((f) => f.rule === "not-fetched" && /missing-import\.css/.test(f.at)));
  const many = Array.from({ length: 50 }, (_, i) => { w(`m${i}.css`, "p{color:#222}"); return `@import url(m${i}.css);`; }).join("");
  w("lim.css", many); w("lim.html", `<!doctype html><title>x</title><link rel=stylesheet href=lim.css>`);
  const lim = await check(["--json", "--url", "file://" + path.join(d, "lim.html")]);
  assert.equal(lim.code, 2, lim.all); assert.ok(json(lim).warns.some((f) => /1 more stylesheet links not read \(limit 50\)/.test(f.why)));
});
test("--channel applies to subtitle files under --text; without it they read as script", async () => {
  const srt = put("chan/s.srt", "1\n00:00:01,000 --> 00:00:03,000\nThe studio boasts a view.\n"), md = put("chan/s.md", "The studio boasts a view.\n");
  assert.equal((await check(["--text", srt, "--channel", "listing"])).code, 1);
  assert.equal((await check(["--text", md, "--channel", "listing"])).code, 1);
  const plain = await check(["--text", srt]); assert.equal(plain.code, 0, plain.all); assert.match(plain.out, /WARN text-23b/);
  const ord = await check([srt, "--channel", "listing"]); assert.equal(ord.code, 0, "an ordinary subtitle target stays on the script channel");
});
test("--waivers sees ./ for directory arguments", async () => {
  const w = put("wv/w.json", JSON.stringify([{ path: "./wv/**" }]));
  put("wv/big/a.css", "p{color:#222}");
  const r = spawnSync(process.execPath, [CHECK, "--json", "--waivers", w, "./wv/big"], { cwd: tmp, encoding: "utf8" });
  assert.equal(JSON.parse(r.stdout).waived.length, 1, r.stdout + r.stderr);
});
test("an unreadable video does not leak ffprobe stderr", { skip: needVideo }, async () => {
  put("junkvid/e.mp4", "not a video at all");
  const r = await check([path.join(tmp, "junkvid")]); assert.equal(r.code, 2, r.all); assert.doesNotMatch(r.err, /moov atom|Invalid data|ffprobe/i, r.err);
});

// ---------- encodings, image ends, damaged images, cut videos, imports, small rules ----------
const utf16 = (s, be = false) => { const le = Buffer.from(s, "utf16le"); return Buffer.concat([Buffer.from(be ? [0xfe, 0xff] : [0xff, 0xfe]), be ? Buffer.from(le).swap16() : le]); };
const putBytes = (name, bytes) => { const f = path.join(tmp, name); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, bytes); return f; };
test("UTF-16 source with a byte order mark (LE and BE) is decoded, not read as garbage", async () => {
  for (const [n, be] of [["le", false], ["be", true]]) {
    const css = await check(["--json", putBytes(`u16/${n}.css`, utf16("body{background:#f4f1ea;font-family:Fraunces}", be))]);
    assert.equal(css.code, 1, css.all); assert.ok(json(css).fails.some((f) => f.rule === "cream-ground"), n);
    const md = await check(["--text", putBytes(`u16/${n}.md`, utf16("Let's dive in. This is a game-changer. Let's dive in.\n", be))]);
    assert.equal(md.code, 1, md.all);
  }
});
test("a UTF-8 byte order mark is dropped and the file is scanned", async () => {
  const r = await check(["--json", putBytes("u8/bom.css", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("body{background:#f4f1ea}")]))]);
  assert.equal(r.code, 1, r.all); assert.ok(json(r).fails.some((f) => f.rule === "cream-ground" && f.at.endsWith(":1")));
});
test("valid PNG, JPEG and GIF with trailing bytes after the end marker are analysed, not reported cut off", { skip: needImage }, async () => {
  const junk = Buffer.from("trailing bytes after the end marker\n");
  const png = solidPng(path.join(tmp, "trail.png"), "#2255aa"); fs.appendFileSync(png, junk);
  const files = [png];
  if (have("magick")) for (const ext of ["jpg", "gif"]) { const f = path.join(tmp, `trail.${ext}`); assert.equal(spawnSync("magick", ["-size", "64x64", "xc:#2255aa", f]).status, 0); fs.appendFileSync(f, junk); files.push(f); }
  for (const f of files) { const r = await check([f]); assert.equal(r.code, 0, f + "\n" + r.all); assert.doesNotMatch(r.all, /truncated|without its/); }
});
test("a PNG, JPEG and GIF that really are cut off are still INCOMPLETE", { skip: needImage || !have("magick") }, async () => {
  for (const ext of ["png", "jpg", "gif"]) {
    const f = path.join(tmp, `whole.${ext}`); assert.equal(spawnSync("magick", ["-size", "200x200", "plasma:fractal", f]).status, 0);
    const b = fs.readFileSync(f), cut = putBytes(`cutimg/cut.${ext}`, b.subarray(0, Math.floor(b.length * 0.9)));
    const r = await check([cut]); assert.equal(r.code, 2, ext + r.all); assert.match(r.out, /truncated image/);
  }
});
test("damaged images that partly decode are INCOMPLETE (image-not-checked), not analysed", { skip: !have("magick") }, async () => {
  for (const [ext, from, to] of [["jpg", 0.3, 0.7], ["png", 0.4, 0.6]]) {
    const f = path.join(tmp, `noisy.${ext}`); assert.equal(spawnSync("magick", ["-size", "400x400", "xc:#f4f1ea", "-attenuate", "0.3", "+noise", "Random", "-colorspace", "sRGB", f]).status, 0); // noisy, so the file is mostly entropy-coded data
    const ok = await check([f]); assert.notEqual(ok.code, 2, "the intact image is analysed\n" + ok.all);
    const whole = fs.readFileSync(f), a = Math.floor(whole.length * from), z = Math.floor(whole.length * to);
    // the middle is damaged and the end marker is intact: a JPEG loses the middle bytes (the decoder runs out of scan data), a PNG has them zeroed (CRC error)
    const b = ext === "jpg" ? Buffer.concat([whole.subarray(0, a), whole.subarray(z)]) : Buffer.from(whole).fill(0, a, z);
    const r = await check(["--json", putBytes(`dmg/bad.${ext}`, b)]); assert.equal(r.code, 2, ext + r.all);
    assert.ok(json(r).warns.some((w) => w.rule === "image-not-checked"), ext);
  }
});
test("a video cut at a container boundary is INCOMPLETE; the intact video passes", { skip: needVideo }, async () => {
  const whole = path.join(tmp, "whole.mkv");
  assert.equal(spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc=d=10:s=160x120:r=10", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-g", "10", whole]).status, 0);
  const ok = await check([whole]); assert.equal(ok.code, 0, ok.all);
  const b = fs.readFileSync(whole), r = await check([putBytes("cutvid/cut.mkv", b.subarray(0, Math.floor(b.length * 0.6)))]);
  assert.equal(r.code, 2, r.all); assert.match(r.err, /cut-off or invalid|could be decoded/);
});
test("@import with no whitespace before the quote is followed in a fetched stylesheet", async () => {
  const d = path.join(tmp, "imp-nows"); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "a.css"), `@import"b.css";@import'c.css';@import url("d.css");`);
  for (const n of ["b", "c", "d"]) fs.writeFileSync(path.join(d, `${n}.css`), "p{color:#222}");
  fs.writeFileSync(path.join(d, "index.html"), `<!doctype html><title>x</title><link rel=stylesheet href=a.css>`);
  const r = await check(["--json", "--url", "file://" + path.join(d, "index.html")]); assert.equal(json(r).files, 5, r.all);
});
test("@import text inside a CSS string or url() is not a rule; a leading @import is still followed", async () => {
  const d = path.join(tmp, "imp-str"); fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, "a.css"), `@import "real.css";\n.x{content:"@import '/nope.css'"}\n.y{content:'@import "/nope3.css"'}\n.z{background:url(@import)}`);
  fs.writeFileSync(path.join(d, "real.css"), "p{color:#222}");
  fs.writeFileSync(path.join(d, "index.html"), `<!doctype html><title>x</title><link rel=stylesheet href=a.css>`);
  const r = await check(["--json", "--url", "file://" + path.join(d, "index.html")]); assert.equal(r.code, 0, r.all); assert.equal(json(r).files, 3, r.all);
});
test("importSpecs: each @import form yields its URL; blocks, comments, strings and late imports yield none", () => {
  const cases = [
    // [name, css, expected URLs]
    ["bare string", `@import "a.css";`, ["a.css"]],
    ["single-quoted string", `@import 'a.css';`, ["a.css"]],
    ["no space before quote", `@import"a.css";`, ["a.css"]],
    ["url unquoted", `@import url(a.css);`, ["a.css"]],
    ["url double-quoted", `@import url("a.css");`, ["a.css"]],
    ["url single-quoted", `@import url('a.css');`, ["a.css"]],
    ["url with spaces around a quoted string", `@import url( "a.css" );`, ["a.css"]],
    ["url with spaces around an unquoted value", `@import url(  a.css  );`, ["a.css"]],
    ["URL( upper case", `@import URL(a.css);`, ["a.css"]],
    ["@IMPORT upper case", `@IMPORT "a.css";`, ["a.css"]],
    ["@ImPoRt mixed case", `@ImPoRt "a.css";`, ["a.css"]],
    ["escaped letter in the keyword", `@\\69mport "a.css";`, ["a.css"]],
    ["six-digit escape: the space after it is part of the escape", `@\\000069 mport "a.css";`, ["a.css"]],
    ["comment between keyword and string", `@import /* theme */ "/theme.css?label=&copy;";`, ["/theme.css?label=&copy;"]],
    ["comment with no space around it", `@import/**/"a.css";`, ["a.css"]],
    ["comment before the semicolon", `@import "a.css"/* x */;`, ["a.css"]],
    ["comment before the keyword", `/* @import "no.css"; */ @import "a.css";`, ["a.css"]],
    ["comment-like text inside a string", `@import "/a.css?x=/*y*/z";`, ["/a.css?x=/*y*/z"]],
    ["comment-like text inside url()", `@import url(/a.css?x=/*y*/z);`, ["/a.css?x=/*y*/z"]],
    ["comment-like text inside a quoted url()", `@import url("/a.css?x=/*y*/z");`, ["/a.css?x=/*y*/z"]],
    ["semicolon and brace inside a string", `@import "a;b{c}.css";`, ["a;b{c}.css"]],
    ["escaped quote inside a string", `@import "a\\"b.css";`, ['a"b.css']],
    ["escaped hex in a string", `@import "a\\2e css";`, ["a.css"]],
    ["backslash-newline continues a string", `@import "a\\\nb.css";`, ["ab.css"]],
    ["escaped paren in an unquoted url", `@import url(a\\)b.css);`, ["a)b.css"]],
    ["trailing layer", `@import "a.css" layer;`, ["a.css"]],
    ["trailing layer(name)", `@import url(a.css) layer(base.x);`, ["a.css"]],
    ["trailing supports()", `@import "a.css" supports(display: grid) screen;`, ["a.css"]],
    ["supports() with a nested function and a semicolon-free list", `@import "a.css" layer(x) supports(not (display: grid)) screen and (min-width: 1px), print;`, ["a.css"]],
    ["media list", `@import url(a.css) screen, print and (orientation: landscape);`, ["a.css"]],
    ["several imports", `@charset "utf-8";\n@import "a.css";\n@layer base, theme;\n@import url(b.css) screen;\n@import 'c.css'`, ["a.css", "b.css", "c.css"]],
    ["no semicolon at the end of the file", `@import "a.css"`, ["a.css"]],
    ["<!-- and --> before the rules", `<!-- @import "a.css"; -->`, ["a.css"]],
    // negatives
    ["inside a style rule block", `a{ @import "no.css"; }`, []],
    ["inside an @media block", `@media screen{ @import "no.css"; }`, []],
    ["inside a nested block", `@media screen{ a{ @import "no.css"; } }`, []],
    ["inside a block, then a late one", `a{}\n@import "no.css";`, []],
    ["inside a comment", `/* @import "no.css"; */`, []],
    ["inside an unclosed comment", `@import "a.css"; /* @import "no.css";`, ["a.css"]],
    ["inside a string", `a{content:"@import 'no.css';"}`, []],
    ["inside a string in an at-rule prelude", `@namespace "@import 'no.css';"; @import "late.css";`, []],
    ["inside a url()", `a{background:url(@import "no.css")}`, []],
    ["after a style rule", `a{color:red}\n@import "late.css";`, []],
    ["after @namespace", `@namespace svg url(http://www.w3.org/2000/svg);\n@import "late.css";`, []],
    ["after @layer with a block", `@layer base { a{color:red} }\n@import "late.css";`, []],
    ["after @font-face", `@font-face{font-family:x}\n@import "late.css";`, []],
    ["unclosed string ends at the newline: that import is invalid, the next one still counts", `@import "a.css\n;@import "b.css";`, ["b.css"]],
    ["unclosed string at the end of the file", `@import "a.css`, ["a.css"]],
    ["bad url (stray whitespace)", `@import url(a b.css);`, []],
    ["bad url (quote inside)", `@import url(a"b.css);`, []],
    ["no URL", `@import screen;`, []],
    ["empty URL", `@import "";`, []],
    ["@import with a block", `@import "a.css" { }`, []],
    ["keyword not an @import", `@importx "a.css";`, []],
    ["escape-split keyword that is not import", `@\\69mportant "a.css";`, []],
  ];
  const bad = [];
  for (const [name, css, want] of cases) { const got = importSpecs(css); if (JSON.stringify(got) !== JSON.stringify(want)) bad.push(`${name}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); }
  assert.deepEqual(bad, []);
});
test("importSpecs: a 5 MB stylesheet of repeated imports is read in linear time", () => {
  const t = Date.now(), r = importSpecs('@import "a.css";'.repeat(300000));
  assert.equal(r.length, 300000); assert.ok(Date.now() - t < 5000);
});
test("waived count covers only files that would have been scanned", async () => {
  const d = path.join(tmp, "waive-count"); for (const n of ["a.css", "x.map", "yarn.lock", "n.bin"]) putBytes(`waive-count/${n}`, "p{color:#222}");
  const w = put("waive-count.json", JSON.stringify([{ path: "**/*.map" }, { path: "**/yarn.lock" }, { path: "**/*.bin" }]));
  const r = json(await check(["--json", "--waivers", w, d])); assert.equal(r.waived.length, 0); assert.equal(r.files, 1);
  put("waive-count2/skip.css", "p{color:#222}"); const w2 = put("waive-count2.json", JSON.stringify([{ path: "**/skip.css" }]));
  assert.equal(json(await check(["--json", "--waivers", w2, path.join(tmp, "waive-count2"), ex("good.html")])).waived.length, 1);
});
test("waiver glob: ? is one character other than /, and a leading ? is not a regex error", async () => {
  put("wq/a.css", "p{color:#222}"); put("wq/ab.css", "p{color:#222}"); put("wq/a/b.css", "p{color:#222}");
  const waiver = (g) => put("wq-" + Buffer.from(g).toString("hex") + ".json", JSON.stringify([{ path: g }]));
  const a = json(await check(["--json", "--waivers", waiver("**/a?.css"), path.join(tmp, "wq")])); assert.deepEqual(a.waived.map((p) => path.basename(p)), ["ab.css"]);
  const b = await check(["--json", "--waivers", waiver("?.css"), path.join(tmp, "wq")]); assert.notEqual(b.code, 2, b.all); assert.doesNotMatch(b.err, /Invalid regular expression/);
  const c = json(await check(["--json", "--waivers", waiver("**/a?b.css"), path.join(tmp, "wq")])); assert.equal(c.waived.length, 0, "? never matches /");
});
test("--text on a subtitle file runs the count rules like any other text", async () => {
  const body = "Hello — world — and — more\n";
  assert.equal((await check(["--text", put("sub/c.txt", body), "--channel", "caption"])).code, 1);
  const r = await check(["--text", put("sub/c.srt", `1\n00:00:01,000 --> 00:00:03,000\n${body}`), "--channel", "caption"]); assert.equal(r.code, 1, r.all);
});
test("rgb() in percentage and decimal forms is read like the integer form", async () => {
  for (const v of ["rgb(95.7% 94.5% 91.8%)", "rgb(244.4 241.2 234.1)", "rgba(95.7%, 94.5%, 91.8%, .5)", "rgb(244 241 234 / 50%)"]) {
    const r = await check(["--json", put("rgb/p.css", `body{background:${v}}`)]); assert.equal(r.code, 1, v + r.all); assert.ok(json(r).fails.some((f) => f.rule === "cream-ground" || f.rule === "default-palette"), v);
  }
  const hsl = await check(["--json", put("rgb/h.css", "body{background:hsl(40.5 20.5% 95.2%)}")]); assert.equal(hsl.code, 1, hsl.all);
  assert.equal((await check([put("rgb/ok.css", "body{background:rgb(10% 20% 30%)}")])).code, 0);
});
test("a file with CR-only line endings reports the right line number", async () => {
  const r = json(await check(["--json", putBytes("cr/a.css", "a{}\rb{}\rb{background:#f4f1ea}")]));
  assert.ok(r.fails.some((f) => f.rule === "cream-ground" && f.at.endsWith("a.css:3")), JSON.stringify(r.fails));
});
test("the rendered line and the finding round down the same way", async () => {
  const r = await check(["--url", "file://" + ex("bad.html")]);
  const line = r.out.match(/rendered .*warm ground (\d+\.\d)%/), fnd = r.out.match(/painted-warm-ground  cream\/warm-gray (\d+\.\d)%/);
  if (!line || !fnd) return; // no Chrome here: nothing was rendered
  assert.equal(line[1], fnd[1], r.out);
});
test("rendered share: exactly 3.0% warm ground and 1.0% clay are counted as integers, so neither is downgraded", async () => {
  const { analyze } = await import(path.join(skill, "check.mjs"));
  const n = 96000, white = [255, 255, 255];
  const warm = Array.from({ length: n }, (_, i) => (i < 2880 ? [0xf4, 0xf1, 0xea] : white));
  const a = analyze(warm); assert.equal(a.cream, 0.03); assert.ok(!(a.cream < 0.03)); assert.match(a.what, /cream\/warm-gray 3\.0%/);
  const hot = Array.from({ length: n }, (_, i) => (i < 960 ? [0xd9, 0x77, 0x57] : white));
  const b = analyze(hot); assert.equal(b.clay, 0.01); assert.ok(!(b.clay < 0.01)); assert.match(b.what, /clay\/peach 1\.0%/);
});
test("pathological 1 MB inputs finish in under 2 s", async () => {
  const MB = 1024 * 1024, cases = [
    ["dash.css", "-".repeat(MB), []], ["brackets.css", "[".repeat(MB), []], ["blank.css", "\n".repeat(MB), []],
    ["blank.txt", "\n".repeat(MB), ["--text"]], ["brackets.txt", "[".repeat(MB), ["--text", "--channel", "email"]],
    ["blank.srt", "\n".repeat(MB), []], ["your.txt", "[your".repeat(MB / 5), ["--text", "--channel", "email"]], ["todo.txt", "[TODO".repeat(MB / 5), ["--text"]],
  ];
  for (const [name, body, args] of cases) {
    const f = put("perf/" + name, body), t = Date.now(), r = await check(args[0] === "--text" ? ["--text", f, ...args.slice(1)] : [...args, f]);
    assert.ok(Date.now() - t < 2000, `${name} took ${Date.now() - t} ms`); assert.ok(r.code === 0 || r.code === 1, `${name}: ${r.all.slice(0, 200)}`);
  }
});
test("amber #f0ac54 and error red #bf4d43 are allowed status colours", async () => {
  const r = await check([put("status/s.css", "a{color:#f0ac54}b{color:#bf4d43}")]); assert.equal(r.code, 0, r.all);
});

// ---------- order of checks: type validity, then directory exclusions, then waivers ----------
const waiverFile = (name, globs) => put(name, JSON.stringify(globs.map((g) => ({ path: g }))));
const TELL5 = "In the realm of design, this is a game-changer.";
test("a waiver never hides an unsupported named file", async () => {
  const lock = putBytes("wo/example.lock", "x"), w = waiverFile("wo/w1.json", ["**/*.lock"]);
  const r = await check(["--waivers", w, ex("good.html"), lock]);
  assert.equal(r.code, 2, r.all); assert.match(r.out, /INCOMPLETE/); assert.match(r.err, /unsupported type/);
});
test("a waiver never hides a named image or video under --text", async () => {
  const png = putBytes("wo/pic.png", "x"), vid = putBytes("wo/clip.mp4", "x"), ok = put("wo/a.txt", "plain words here"), w = waiverFile("wo/w2.json", ["**/*.png", "**/*.mp4"]);
  const r = await check(["--waivers", w, "--text", ok, "--text", png, "--text", vid]);
  assert.equal(r.code, 2, r.all); assert.equal((r.err.match(/reads text files, not media/g) || []).length, 2);
});
test("a waiver still skips a supported named file and counts it", async () => {
  const w = waiverFile("wo/w3.json", ["**/skip.css"]);
  const r = json(await check(["--json", "--waivers", w, put("wo/skip.css", "p{color:#222}"), ex("good.html")]));
  assert.equal(r.waived.length, 1); assert.equal(r.files, 1);
});
test("a file named like an excluded folder is scanned as a file under --text", async () => {
  for (const n of ["build", "dist", "node_modules"]) put("named-dir/" + n, TELL5);
  const r = json(await check(["--json", "--text", path.join(tmp, "named-dir")]));
  assert.equal(r.files, 3); assert.ok(r.fails.some((f) => f.rule === "text-5"), JSON.stringify(r.fails));
});
test("a folder named build is still skipped in a directory walk", async () => {
  put("skipdir/build/a.txt", TELL5); put("skipdir/ok.txt", "plain words here");
  const r = json(await check(["--json", "--text", path.join(tmp, "skipdir")])); assert.equal(r.files, 1); assert.equal(r.fails.length, 0);
});
test("without --text a file named build has no supported type and is skipped silently in a walk", async () => {
  put("normal-walk/ok.css", "a{color:#222}"); putBytes("normal-walk/build", "x");
  const r = await check(["--json", path.join(tmp, "normal-walk")]); assert.equal(r.code, 0, r.all); assert.equal(json(r).files, 1);
});

// ---------- bounds: --every, frame cap, temp files, finding groups, custom-property chains ----------
test("--every outside 0.1 .. 1000000 s or with more than 3 decimals is a usage error (exit 2)", async () => {
  for (const v of ["0.005", "0.09", "0.0001", "1.2345", "0", "-1", "NaN", "Infinity", "1e-3", "1e7", "1e400", "0.1234", "0.1250000001", "1e-1", "0.1 ", " 0.1", "+1", "0x10", "1_000", ".5", "1.", "1e6"]) {
    const r = await check(["--every", v, ex("good.html")]);
    assert.equal(r.code, 2, `${v}: ${r.all}`); assert.match(r.err, /--every needs a number of seconds from 0\.1 to 1000000 with at most 3 decimals/, v); assert.match(r.err, /usage:/, v);
  }
  for (const v of ["", " "]) { const r = await check(["--every", v, ex("good.html")]); assert.equal(r.code, 2, JSON.stringify(v)); assert.match(r.err, /--every needs a value/); }
  for (const v of ["0.1", "0.25", "0.125", "1.5", "2", "1000000"]) assert.equal((await check(["--every", v, ex("good.html")])).code, 0, v);
});
test("timestamps carry exactly the precision --every needs: 0.1, 0.25 and 1.5 give distinct, correct times", { skip: needVideo }, async () => {
  const fmt = (s) => { const ms = Math.round(s * 1000), w = Math.floor(ms / 1000), f = String(ms % 1000).padStart(3, "0").replace(/0+$/, ""); return `${String(Math.floor(w / 60)).padStart(2, "0")}:${String(w % 60).padStart(2, "0")}${f ? "." + f : ""}`; };
  const cases = [[0.5, "0.1", [0, 0.1, 0.2, 0.3, 0.4], 20], [1, "0.25", [0, 0.25, 0.5, 0.75], 20], [4, "1.5", [0, 1.5, 3], 20], [0.5, "0.125", [0, 0.125, 0.25, 0.375], 8]]; // [clip s, --every, sample times s, clip fps]
  for (const [dur, every, times, rate] of cases) {
    const boxes = times.map((s) => `drawbox=x=0:y=0:w=iw:h=ih:t=fill:c=0xfaf9f5:enable='between(t,${(s - 0.01).toFixed(3)},${(s + 0.03).toFixed(3)})'`).join(",");
    const clip = path.join(tmp, `prec-${every}.mp4`);
    const g = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", `color=c=black:s=64x64:r=${rate}:d=${dur},${boxes}`, "-c:v", "libx264", "-pix_fmt", "yuv420p", clip], { maxBuffer: 64e6 }); assert.equal(g.status, 0, "ffmpeg could not make the test clip");
    const r = await check(["--json", "--every", every, clip]), j = json(r), want = times.map(fmt);
    assert.deepEqual(j.video[0].at, want, `--every ${every}: ${r.all}`); assert.equal(new Set(j.video[0].at).size, want.length, `--every ${every}: distinct`);
    assert.ok(j.fails.find((f) => f.rule === "video-warm-card")?.what.startsWith(`${want.length}/${want.length} sampled frames`), `--every ${every}: every sample is a cream frame`);
  }
});
test("frame cap: --every 0.1 on a 1001 s clip analyses 10000 frames and is INCOMPLETE", { skip: needVideo }, async () => {
  const clip = path.join(tmp, "cap-1001s.mp4");
  const g = spawnSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=black:s=16x16:r=1:d=1001", "-c:v", "libx264", "-pix_fmt", "yuv420p", clip], { maxBuffer: 64e6 }); assert.equal(g.status, 0);
  const r = await check(["--json", "--every", "0.1", clip]), j = json(r);
  assert.equal(r.code, 2, r.all.slice(0, 500)); assert.equal(j.video[0].frames, 10000); assert.equal(j.video[0].at.at(-1), "16:39.9"); assert.match(r.err, /more than 10000 frames.*larger --every/);
});
test("Ctrl-C during a video scan leaves no temp directory behind", { skip: needVideo }, async () => {
  const bin = path.join(tmp, "slow-shim"), tdir = path.join(tmp, "sig-tmp"); fs.mkdirSync(bin, { recursive: true }); fs.mkdirSync(tdir, { recursive: true });
  fs.writeFileSync(path.join(bin, "ffmpeg"), `#!${process.execPath}\nrequire("node:fs").writeFileSync(process.argv[process.argv.length - 1].replace("%05d", "00001"), "x"); setTimeout(() => {}, 30000);\n`); fs.chmodSync(path.join(bin, "ffmpeg"), 0o755);
  const clip = path.join(tmp, "sig.mp4"); fs.writeFileSync(clip, "x");
  const p = spawn(process.execPath, [CHECK, clip], { env: { ...process.env, TMPDIR: tdir, PATH: bin + path.delimiter + process.env.PATH }, stdio: "ignore", detached: true });
  const done = new Promise((ok) => p.on("close", (code, sig) => ok({ code, sig })));
  for (let i = 0; i < 100 && !fs.readdirSync(tdir).some((n) => fs.existsSync(path.join(tdir, n, "f00001.bmp"))); i++) await new Promise((ok) => setTimeout(ok, 100));
  assert.ok(fs.readdirSync(tdir).length, "the scan did not reach ffmpeg");
  process.kill(-p.pid, "SIGINT"); // the whole process group, as a terminal's Ctrl-C does
  const end = await done; assert.equal(end.code, 130, JSON.stringify(end)); assert.deepEqual(fs.readdirSync(tdir), []);
});
test("the text report lists at most 200 finding groups per level; --json lists all, and the verdict and counts cover all", async () => {
  let css = ""; for (let r = 240; r < 256; r++) for (let g = 236; g < 252; g++) for (let b = 220; b < 240; b += 2) css += `.a{color:#${[r, g, b].map((x) => x.toString(16)).join("")}}\n`; // 1700+ distinct cream shades, one finding group each
  const g = put("many.css", css);
  const r = await check([g]), j = json(await check(["--json", g]));
  const groups = (r.out.match(/^(FAIL|WARN) /gm) || []).length;
  assert.ok(j.fails.length + j.warns.length > 400, `fixture too small: ${j.fails.length} fail, ${j.warns.length} warn`); assert.equal(j.fails.length, 1719);
  assert.equal(groups, 200, `${groups} groups printed`); assert.match(r.out, new RegExp(`\\(1 files, ${j.fails.length} fail, ${j.warns.length} warn`)); assert.match(r.out, /more (FAIL|WARN) groups not listed/);
});
test("fetch body size: a 20 MB response is cut at 5 MB with a size-capped WARN; the scan still finishes", async () => {
  const srv = http.createServer((q, s) => { s.writeHead(200, { "content-type": "text/css" }); s.end("p{color:#222}\n".repeat(1_500_000)); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok));
  try {
    const page = put("fetch-cap/p.html", `<!doctype html><title>x</title><link rel=stylesheet href=http://127.0.0.1:${srv.address().port}/endless.css>`);
    const t0 = Date.now(), r = await check(["--json", "--url", "file://" + page]), j = json(r);
    assert.ok(Date.now() - t0 < 30000); assert.ok(j.warns.some((w) => w.rule === "size-capped" && /stylesheet larger than 5 MB/.test(w.why)), r.all.slice(0, 400));
  } finally { srv.closeAllConnections?.(); await new Promise((ok) => srv.close(ok)); }
});
test("@import chains and cycles: a 60-deep chain stops at the 50-sheet limit (INCOMPLETE); a cycle is fetched once and ends", async () => {
  const d = path.join(tmp, "imp-chain"); fs.mkdirSync(d, { recursive: true });
  for (let i = 0; i < 60; i++) fs.writeFileSync(path.join(d, `c${i}.css`), `@import url(c${i + 1}.css);p{color:#222}`);
  fs.writeFileSync(path.join(d, "chain.html"), `<!doctype html><title>x</title><link rel=stylesheet href=c0.css>`);
  const chain = await check(["--json", "--url", "file://" + path.join(d, "chain.html")]);
  assert.equal(chain.code, 2, chain.all.slice(0, 300)); assert.equal(json(chain).files, 51, "page plus 50 sheets");
  fs.writeFileSync(path.join(d, "a.css"), "@import url(b.css);p{color:#222}"); fs.writeFileSync(path.join(d, "b.css"), "@import url(a.css);p{color:#222}");
  fs.writeFileSync(path.join(d, "cycle.html"), `<!doctype html><title>x</title><link rel=stylesheet href=a.css>`);
  const cyc = await check(["--json", "--url", "file://" + path.join(d, "cycle.html")]);
  assert.equal(cyc.code, 0, cyc.all.slice(0, 300)); assert.equal(json(cyc).files, 3);
});
test("a chain of 100000 custom properties is resolved in linear time", async () => {
  const n = 100000; let s = ":root{--v0:#faf9f5;"; for (let i = 1; i < n; i++) s += `--v${i}:var(--v${i - 1});`; s += `}body{background:var(--v${n - 1});font-family:Fraunces}`;
  const t = Date.now(), r = await check(["--json", put("chain-long.css", s)]); const ms = Date.now() - t;
  assert.ok(r.code === 1, r.all.slice(0, 300)); assert.ok(ms < 5000, `took ${ms} ms`);
});

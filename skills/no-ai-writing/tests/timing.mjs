#!/usr/bin/env node
// Worst-case timing. Run: node tests/timing.mjs [rule|scan|cli]   (no argument: all three). Exit 1 if any single case takes more than LIMIT_MS.
// Builds adversarial inputs of about 200 KB: each rule's own example sentences repeated, the same with the last required piece missing, long runs of the
// characters the patterns care about, and a long hashtag row that fails at its last character. Three layers:
//   rule: every pattern of every rule (including the per-channel and attribute patterns) alone on every input
//   scan: the whole scanner in every channel
//   cli:  check.mjs on a real file of each format
// A case runs in a child process, so a pattern that hangs is killed, reported and skipped.
import { spawn, spawnSync } from "node:child_process";
import { writeFileSync, writeSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TELLS, CHANNELS, scanProse } from "../tells.mjs";
import { FORMS } from "../forms.mjs";

const SIZE = 200_000, LIMIT_MS = 1000, KILL_MS = 6000;
const fill = (unit, tail = "") => unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE) + tail;

const RUNS = [" ", "\t", "\n", " \n", "a", "A", "1", ".", ",", ":", ";", "!", "?", "-", "—", "_", "*", "#", "`", "[", "]", "(", ")", "<", ">", "\"", "'", "“", "‘", "’", "/", "\\", "&", "=", "|", "~", "+", "@", "$", "{", "}", "🚀", "\u200B", " ", "é", "𝐚"];
const UNITS = ["a ", "A ", "1 ", "a. ", "a.", "a, ", "a-", "a_", "#a ", "# ", " #a", "\t#a", "a? ", "a! ", "[a](", "[a] ", "[a", "[insert a ", "[source: a ", "<a ", "<a b=\"", "<!--", "**a", "**a** ", "_a", "_a ", "*a ", "?utm_source=", "&x=", "?a&", "http://a ", "https://a/", "said: \"", ": \"", "\"a ", "'a ", "“a ", "from aaaa to bbbb ", "> ", "> a\n", "- ", "- a\n", "- **a:** b\n", "1. ", "1.\n", "[a]: x\n", "```\n", "` ", "| ", "\n\n", "a\n", "a\n\n", ".  ", "no a, ", "the ", "not a b. ", "it's not just ", "What ", "Would you ", "Mr. ", "1.5 ", "Sure, ", "here's a ", "here is the a about ", "whether you're ", "if you value ", "Instagram: 🚀 ", "[a](http://x.co/?utm_source=chatgpt.com) ", "<a href=\"?utm_source=chatgpt.com\">a</a> ", "<i title=\"x\">turn1search1</i> ", "Maria said: \"one.\" ", "\"Two words.\"\n— Name\n", "<br>", "<h1>", "<h1>a</h1>", "a\n===\n", "# a b c\n", "{a", "a_ ", "_,", "&amp;", "<!-- no-ai-writing: off -->\n<!-- no-ai-writing: on -->\n"];
const generic = () => [
  ...RUNS.map((c) => [`run ${JSON.stringify(c)}`, fill(c)]),
  ...RUNS.map((c) => [`a + run ${JSON.stringify(c)} + y`, fill(c, "y").replace(/^/, "a")]),
  ...UNITS.map((u) => [`unit ${JSON.stringify(u)}`, fill(u, "y")]),
  ["hashtag row ending in a word", "#a ".repeat(68267) + "y"],
];
const triggers = (s) => {
  const words = s.split(" "), cut = words.slice(0, -1).join(" ") || s.slice(0, -1), two = words.slice(0, 2).join(" ");
  return [
    ["repeated", fill(s + " ")], ["repeated lines", fill(s + "\n")], ["repeated, no space", fill(s)],
    ["last word missing", fill(cut + " ", "y")], ["last character missing", fill(s.slice(0, -1), "y")],
    ["first words repeated", fill(two + " ", "y")], ["first words, then letters", two + " " + fill("a")], ["first words, then spaces", two + fill(" ", "y")],
    ["first words, then words", two + " " + fill("a ", "y")], ["all but the last word, then words", cut + " " + fill("a ", "y")],
  ].map(([n, t]) => [`${n}: ${JSON.stringify(s.slice(0, 40))}`, t]);
};
const forms = new Map();
for (const [id, , , sentences] of FORMS) forms.set(id, [...(forms.get(id) || []), ...sentences]);
const patternsOf = (t) => {
  const seen = new Map();
  for (const [k, re] of [["re", t.re], ["head", t.head], ["reAttr", t.reAttr], ...Object.entries(t.chRe || {})]) if (re && !seen.has(re.source + "/" + re.flags)) seen.set(re.source + "/" + re.flags, [k, re]);
  return [...seen.values()];
};

// Each layer is a list of cases { group, name, run }. Inputs are built lazily, so a child can skip to any index cheaply.
function layer(kind, dir) {
  const cases = [], once = (f) => { let v; return () => (v ??= f()); };
  const gen = once(generic);
  const add = (group, list, name, run) => list().forEach((_, k) => cases.push({ group, get name() { return `${name} | ${list()[k][0]}`; }, run: () => run(list()[k][1]) }));
  const lazyList = (n, build) => { const f = once(build); return () => { const l = f(); if (l.length !== n) throw new Error("case count"); return l; }; };
  const nGen = RUNS.length * 2 + UNITS.length + 1;
  if (kind === "rule") for (const t of TELLS) for (const [key, re] of patternsOf(t)) {
    const run = (text) => { let n = 0; for (const _ of text.matchAll(re)) if (++n > SIZE) break; };
    const group = `rule ${t.id} ${key}`;
    for (const s of forms.get(t.id) || []) add(group, lazyList(10, () => triggers(s)), group, run);
    add(group, lazyList(nGen, gen), group, run);
  }
  if (kind === "scan") for (const ch of CHANNELS) {
    const run = (text) => scanProse(text, ch);
    add(`scan ${ch}`, lazyList(nGen, gen), `scan ${ch}`, run);
    for (const t of TELLS) { const s = forms.get(t.id)?.[0]; if (s) add(`scan ${ch} ${t.id}`, lazyList(2, () => triggers(s).filter((_, k) => k === 1 || k === 3)), `scan ${ch} ${t.id}`, run); }
  }
  if (kind === "cli") {
    const check = join(dirname(fileURLToPath(import.meta.url)), "..", "check.mjs");
    const wraps = {
      txt: (x) => x, md: (x) => x, html: (x) => x,
      "folded.md": (x) => "---\ntitle: >\n  " + x.replace(/\n/g, "\n  ") + "\n---\nBody.\n", "quoted.md": (x) => "---\ntitle: \"" + x.replace(/\n/g, "\n  ") + "\n---\nBody.\n", srt: (x) => "1\n00:00:01,000 --> 00:00:02,000\n" + x, ass: (x) => "Dialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,," + x, vtt: (x) => "WEBVTT\n\n00:01.000 --> 00:02.000\n" + x,
    };
    for (const [ext, wrap] of Object.entries(wraps)) add(`cli ${ext}`, lazyList(nGen, gen), `check.mjs .${ext}`, (text) => {
      const f = join(dir, `case.${ext}`); writeFileSync(f, wrap(text));
      spawnSync(process.execPath, [check, f, "--channel", ext === "txt" ? "caption" : "article"], { stdio: "ignore", timeout: KILL_MS - 500 });
    });
    // Structural shapes: input whose cost depends on how earlier text is rescanned (line counting per attribute, end-tag searches, multi-line values).
    const rep = (u) => u.repeat(Math.ceil(SIZE / u.length)).slice(0, SIZE);
    const shapes = {
      "html srcset with line-broken candidates": [".html", () => `<img srcset="${"a,\n".repeat(66000)}" alt="Meter">`],
      "html tag with many src attributes on their own lines": [".html", () => "<img " + rep('src="x"\n') + ">y"],
      "html tag with many alt attributes on their own lines": [".html", () => "<img " + rep('alt="x"\n') + ">y"],
      "html tag with many srcset attributes": [".html", () => "<img " + rep('srcset="a,\nb"\n') + ">y"],
      "html tag with many href attributes": [".html", () => "<a " + rep('href="x"\n') + ">y</a>"],
      "html meta tag with many content attributes": [".html", () => "<meta " + rep('content="x"\n') + 'name="description">y'],
      "html end tags that match no open element": [".html", () => rep("<b>") + rep("</i>")],
      "html end tags below a deep stack": [".html", () => rep("<div>") + rep("</span></div>")],
      "html block start tags below a deep stack": [".html", () => "<p><td>" + rep("<div>") + "y"],
      "html list items below a deep stack": [".html", () => rep("<b>") + rep("<li>")],
      "html 200 KB unquoted alt value": [".html", () => "<img alt=" + "x".repeat(SIZE) + ">y"],
      "html 200 KB unquoted href value": [".html", () => "<a href=https://example.org/" + "x".repeat(SIZE) + ">y</a>"],
      "toml multi-line string": [".md", () => '+++\ntitle = """\n' + rep("line one\n") + '"""\n+++\nBody text.\n'],
      "toml multi-line string with a trailing backslash on every row": [".md", () => '+++\ntitle = """\n' + rep("line \\\n") + '"""\n+++\nBody text.\n'],
      "toml many keys": [".md", () => "+++\n" + rep('title = "x"\n') + "+++\nBody text.\n"],
      "zero width space at the start of every row": [".md", () => rep(String.fromCodePoint(0x200b) + "word\n")],
      "one row of zero width spaces then a word": [".md", () => String.fromCodePoint(0x200b).repeat(SIZE) + "word\n"],
      "emoji at the start of every row": [".md", () => rep("📍 pier\n")],
      "image-only paragraphs on every row": [".md", () => rep("![](a.png)\n\n")],
    };
    // Shapes whose cost grew with the square of the line length: a run of blanks that a pattern retried at every position, and an open element rescanned for every later tag. Each runs at 200 KB and at 1 MB.
    const sized = (n) => ({
      "spaces inside an html line": [".html", () => "<p>a" + " ".repeat(n - 20) + "x\n</p>"],
      "spaces in a front matter title": [".md", () => "---\ntitle: a" + " ".repeat(n - 30) + "b\n---\nbody\n"],
      "spaces in a heading": [".md", () => "# Title" + " ".repeat(n) + "x\n"],
      "spaces before closing hashes in a heading": [".md", () => "# Title" + " ".repeat(n) + "x ##\n"],
      "spaces in a front matter title before a comment mark": [".md", () => "---\ntitle: a" + " ".repeat(n - 30) + "#b\n---\nbody\n"],
      "unclosed spans then list items": [".html", () => "<p>hi</p>" + "<span>".repeat(Math.floor(n * 0.4 / 6)) + "<li></li>".repeat(Math.floor(n * 0.275 / 9))],
      "open list item, open spans, then list items": [".html", () => "<ul><li>" + "<span>".repeat(Math.floor(n / 12)) + "<li>x".repeat(Math.floor(n / 10))],
      "open item and list, many inline elements, then closed list items": [".html", () => "<li><ul>" + "<b>".repeat(Math.floor(n / 6)) + "<li></li>".repeat(Math.floor(n / 18)) + "ok words"],
      "open paragraph, many inline elements, then paragraphs": [".html", () => "<p>" + "<b>".repeat(Math.floor(n / 6)) + "<p>".repeat(Math.floor(n / 6)) + "ok words"],
      "open definition, many inline elements, then terms and definitions": [".html", () => "<dl><dd>" + "<b>".repeat(Math.floor(n / 6)) + "<dt></dt><dd></dd>".repeat(Math.floor(n / 36)) + "ok words"],
      "open option, many inline elements, then options and groups": [".html", () => "<select><optgroup><option>" + "<b>".repeat(Math.floor(n / 6)) + "<option></option><optgroup>".repeat(Math.floor(n / 54)) + "ok words"],
      "open cell, many inline elements, then rows and cells": [".html", () => "<table><tr><td>" + "<b>".repeat(Math.floor(n / 6)) + "<tr><td></td>".repeat(Math.floor(n / 26)) + "ok words"],
      "nested svg elements, then end tags that match no open element": [".html", () => { const k = Math.floor(n / 15); return "<svg>" + "<g>".repeat(k) + "</never>".repeat(k) + "</g>".repeat(k) + "</svg><p>Boat.</p>"; }],
      "ass format line with many fields, then many dialogue rows": [".ass", () => { const k = Math.floor(n / 18); return "[Events]\nFormat: " + "X,".repeat(k) + "Text\n" + "Dialogue: Boat.\n".repeat(k); }],
      "open ruby text, many inline elements, then ruby text": [".html", () => "<ruby><rb>a<rt>" + "<b>".repeat(Math.floor(n / 6)) + "<rb>a<rt></rt>".repeat(Math.floor(n / 28)) + "ok words"],
    });
    for (const [label, n, limit] of [["200 KB", SIZE, LIMIT_MS], ["1 MB", 1_000_000, 5000]]) for (const [name, [ext, build]] of Object.entries(sized(n))) cases.push({ group: `cli shape ${label} ${name}`, name: `check.mjs shape | ${label} ${name}`, limit, run: () => {
      const f = join(dir, `shape${ext}`); writeFileSync(f, build());
      spawnSync(process.execPath, [check, f, "--json"], { stdio: "ignore", timeout: KILL_MS - 500 });
    } });
    for (const [name, [ext, build]] of Object.entries(shapes)) cases.push({ group: `cli shape ${name}`, name: `check.mjs shape | ${name}`, run: () => {
      const f = join(dir, `shape${ext}`); writeFileSync(f, build());
      spawnSync(process.execPath, [check, f, "--json"], { stdio: "ignore", timeout: KILL_MS - 500 });
    } });
  }
  return cases;
}

const argv = process.argv.slice(2);
if (argv[0] === "--child") {
  const [, kind, from, dir, skipped] = argv, skip = new Set(JSON.parse(skipped));
  const cases = layer(kind, dir), slow = new Map();
  for (let i = +from; i < cases.length; i++) {
    const c = cases[i]; if (skip.has(c.group)) continue;
    c.name; // build the input before the clock starts
    writeSync(1, `S ${i}\n`);
    const t0 = process.hrtime.bigint(); c.run(); const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    writeSync(1, `D ${i} ${ms.toFixed(0)}\n`);
  }
  writeSync(1, `E ${cases.length}\n`);
} else {
  const kinds = argv.length ? argv : ["rule", "scan", "cli"];
  const dir = mkdtempSync(join(tmpdir(), "timing-"));
  let bad = 0;
  for (const kind of kinds) {
    const cases = layer(kind, dir), failures = [], times = [], skip = new Set(), perGroup = new Map();
    let from = 0, done = false, count = 0;
    const record = (i, ms) => {
      count++; times.push([ms, i]);
      if (ms <= (cases[i].limit ?? LIMIT_MS)) return;
      failures.push([i, ms]); const g = cases[i].group, n = (perGroup.get(g) || 0) + 1; perGroup.set(g, n);
      console.log(`SLOW ${ms === KILL_MS ? ">" : ""}${ms} ms  ${cases[i].name}`);
      if (n >= 2) skip.add(g); // two slow cases name the pattern; its other cases would only repeat it
    };
    while (!done) {
      await new Promise((resolve) => {
        const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--child", kind, String(from), dir, JSON.stringify([...skip])], { stdio: ["ignore", "pipe", "inherit"] });
        let buf = "", current = -1, timer = null, killed = false;
        const arm = () => { clearTimeout(timer); timer = setTimeout(() => { killed = true; child.kill("SIGKILL"); }, KILL_MS); };
        arm();
        child.stdout.on("data", (d) => {
          buf += d; const rows = buf.split("\n"); buf = rows.pop();
          for (const r of rows) {
            const [tag, i, ms] = r.split(" ");
            if (tag === "S") { current = +i; arm(); } else if (tag === "D") { record(+i, +ms); current = -1; arm(); } else if (tag === "E") done = true;
          }
        });
        child.on("close", () => {
          clearTimeout(timer);
          if (!done) {
            if (current < 0) { console.log(`ERROR  the ${kind} child stopped outside a case`); bad++; done = true; }
            else { record(current, KILL_MS); from = current + 1; if (!killed) { console.log(`ERROR  case crashed: ${cases[current].name}`); bad++; } }
          }
          resolve();
        });
      });
    }
    times.sort((a, b) => b[0] - a[0]);
    console.log(`${kind}: ${count} cases, ${failures.length} over ${LIMIT_MS} ms; slowest:`);
    for (const [ms, i] of times.slice(0, 5)) console.log(`  ${ms} ms  ${cases[i].name}`);
    bad += failures.length;
  }
  rmSync(dir, { recursive: true, force: true });
  console.log(bad ? `TIMING FAIL  (${bad} problems)` : "TIMING PASS");
  process.exitCode = bad ? 1 : 0;
}

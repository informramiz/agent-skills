# no-ai-writing

A text gate for the signs of machine-written writing. It scans copy for stock phrases, chatbot residue, "not X, it's Y" patterns, tool traces, placeholders, invisible characters and similar tells, prints each finding with its line, and exits 0, 1 or 2. It exists so copy is judged on its quality, not on signs that a machine wrote it.

A PASS means the checker found zero FAIL findings; WARNs may still be present and need an answer. It does not make weak copy good, and it is not proof that no machine was involved. A person still decides, using the questions in `by-eye.md`.

It ships as an Agent Skill (`SKILL.md`) and as plain Node scripts. English text only.

**How it differs from ai-look-check:** ai-look-check is the visual check (palettes, fonts, layouts, images, video frames) with a smaller text pass. no-ai-writing is the full text gate: 9 channels, 167 rules, invisible-character handling and a by-eye review.

## Use it when

- you write or edit articles, docs, video scripts, captions, social posts, store listings, video titles and descriptions, emails or ticket comments, and want a check before you publish;
- you review someone else's copy;
- an agent writes text for you and you want a gate it has to pass before it reports done.

## Install

**Claude Code plugin:**

```
claude plugin marketplace add informramiz/agent-skills
claude plugin install no-ai-writing@informramiz-skills
```

**Manual copy** (Claude Code):

```
git clone https://github.com/informramiz/agent-skills
mkdir -p ~/.claude/skills
cp -r agent-skills/skills/no-ai-writing ~/.claude/skills/
```

**Codex:** `mkdir -p ~/.agents/skills` and copy the same folder into `~/.agents/skills/` (or `.agents/skills/` inside a project).

**Plain Node**, 22 or later (tested on 22, 24 and 26), no `npm install`, from this folder:

```
node check.mjs article.md
node check.mjs email.txt --channel email
cat reply.txt | node check.mjs --stdin --channel ticket
```

## Usage

```
node check.mjs <file>... [--channel <name>] [--json] [--stdin] [--allow-exempt] [--code-only] [--]
node strip-invisible.mjs <in> [out] [--channel <name>] [--]
```

Channels: `article` (default), `docs`, `script`, `caption`, `social`, `listing`, `video-meta`, `email`, `ticket`. A rule can be stricter in one channel than in another (a dash is fine in an article and a FAIL in a caption). `.srt`, `.vtt` and `.ass` files default to `script`.

`--channel=email` works as well as `--channel email`, and the channel name is not case-sensitive. `--` ends the options, so a file name may start with dashes.

Arguments: a path of `-`, an empty-string path and a repeated `--channel` are refused with exit 2, a one-line message and the usage line. Use `--stdin` to read standard input, omit the output path to write to standard output, and pass a file really named `-` as `./-`. A failed write to standard output (a closed pipe, a descriptor not open for writing) ends either script with exit 2 and one line on stderr.

Input: each file (or stdin) must be UTF-8 text of at most 5 MB. A NUL byte, a UTF-16 or UTF-32 byte order mark, invalid UTF-8 or a larger input is reported as unreadable and the run exits 2; a UTF-8 byte order mark is fine. A named pipe, socket, device or folder given as a file is refused at once with a one-line error (exit 2); use `--stdin` to read a pipe. The one exception is `/dev/stdin` and `/dev/fd/N`, which are read as the caller's own open stream. A named path is opened without blocking and the opened descriptor is checked, so a path swapped for a pipe after the first check is refused too. Every readable input is still scanned and reported before the run exits.

Flags:

- `--json` prints one JSON object (`result`, `files`, `fail`, `warn`, `omitted`, `findings`) instead of text. When an input cannot be scanned, or the command line is wrong, `result` is `ERROR` and an `errors` list is added. An entry for an input has `file` and `message`; a usage error has only `message`, and then `files`, `fail`, `warn` and `omitted` are all 0. The message also goes to stderr (after a usage error, followed by the usage line).
- `--stdin` reads the text from a pipe; use it with `--channel`.
- `--allow-exempt` is for documents that quote tells on purpose and wrap them in `<!-- no-ai-writing: off -->` / `<!-- no-ai-writing: on -->` lines. Without the flag each pair is a FAIL (`text-exempt`); with it, a WARN.
- `--code-only` declares that the submission is only Markdown code blocks.

### A FAIL (`examples/fail-article.md`, exit 1)

Output of a real run; the quoted phrases are the tells it found.

<!-- no-ai-writing: off -->
```
$ node check.mjs examples/fail-article.md
FAIL  examples/fail-article.md:1  text-7  "in today's fast-paced"  (stock opener or hype (text tell 7))
FAIL  examples/fail-article.md:1  text-8  "let's dive in"  (throat-clearing (text tell 8))
FAIL  examples/fail-article.md:1  text-density  "2 distinct stock phrases in 54 words"  (each is only a warning, together they read as machine-written (limit 1))
FAIL  examples/fail-article.md:3  text-5  "game-changer"  (abstract-noun cliche (text tell 5))
FAIL  examples/fail-article.md:3  text-13  "it's not just a loaf; it's"  (not X, it's Y (text tell 13))
WARN  examples/fail-article.md:3  text-1c  "delves into"  (delve into (a literal use is possible) (text tell 1c))
WARN  examples/fail-article.md:3  text-3  "pivotal"  (AI adjective set (text tell 3))
WARN  examples/fail-article.md:3  text-3  "vibrant"  (AI adjective set (text tell 3))
FAIL  examples/fail-article.md:5  text-7  "whether you're a beginner or a"  (stock opener or hype (text tell 7))
NO-AI-WRITING: FAIL  (1 files, 6 fail, 3 warn)
```
<!-- no-ai-writing: on -->

### A PASS (`examples/pass-article.md`, exit 0)

```
$ node check.mjs examples/pass-article.md
NO-AI-WRITING: PASS  (1 files, 0 fail, 0 warn)
```

### Invisible characters (`examples/zero-width.txt`)

The checker reports zero-width characters, invisible operators and fillers, bidi controls, control characters (ESC, U+0085 and the rest of C0 and C1, except tab and line breaks), odd spaces and soft hyphens with their code point and line. It reports them everywhere, including code fences, inline code, HTML comments, `<script>`, `<style>`, `<pre>` and `<code>`, because a hidden bidi control in a code sample is a known attack. Only an approved exemption block is skipped. A direction mark (U+200E, U+200F, U+061C) is not reported and is kept when, on its own line and skipping spaces, punctuation, digits and other direction marks, the nearest letter before it and the nearest letter after it are one RTL (Arabic, Hebrew, Syriac, Thaana) and one not, or when only one side has a letter on the line and it is RTL (the end or start of an RTL line). A mark directly between an RTL letter and a digit or punctuation mark is kept too. Removing these moves punctuation on screen. U+180E between two Mongolian letters (U+1820 to U+18AA) is kept as well, because it shapes the final vowel. `strip-invisible.mjs` removes the rest.

```
$ node check.mjs examples/zero-width.txt
FAIL  examples/zero-width.txt:2  text-invisible  "U+200B zero width space"  (invisible character in the text; node strip-invisible.mjs removes it (text tell invisible))
WARN  examples/zero-width.txt:2  text-invisible  "U+00AD soft hyphen"  (invisible character in the text (odd space or soft hyphen); node strip-invisible.mjs removes it (text tell invisible))
WARN  examples/zero-width.txt:2  text-invisible  "U+2003 odd space"  (invisible character in the text (odd space or soft hyphen); node strip-invisible.mjs removes it (text tell invisible))
NO-AI-WRITING: FAIL  (1 files, 1 fail, 2 warn)

$ node strip-invisible.mjs examples/zero-width.txt clean.txt
strip-invisible: removed 3 invisible characters

$ node check.mjs clean.txt
NO-AI-WRITING: PASS  (1 files, 0 fail, 0 warn)
```

## Exit codes

| Code | Meaning |
|---|---|
| 0 | PASS: no FAIL findings (WARNs may be present) |
| 1 | FAIL: at least one FAIL finding |
| 2 | Not scanned: a usage error or unknown option, the same file twice, unreadable or non-UTF-8 input, input over 5 MB, empty input (also a file with only comments, only link definitions, an HTML file with no visible copy, or an HTML, Markdown or subtitle file whose only text is invisible characters), an unclosed code fence in a channel that renders Markdown, an unmatched or malformed `no-ai-writing` marker, `--code-only` on anything but a complete code block, or a failed write to standard output (a pipe whose reader has gone, or a descriptor that cannot be written). An input whose visible text is empty after stripping exits 2 (nothing to scan) but keeps its destination findings (such as tracking links) and raw invisible-character findings in the report. A Markdown file with only an image whose alt text is empty, or only an empty heading, list item, quote, code block or table, also exits 2. Alt text counts as copy, so a file with only an image that has alt text is scanned and can pass (exit 0). Other readable inputs are still scanned, the last text line is `NO-AI-WRITING: INCOMPLETE  (...)`, and with `--json` the errors are in the JSON too |

In a channel that does not render Markdown (`email`, `caption`, `social` and the other plain-text channels), an unclosed fence is not an exit 2 case: the fence marker is a `text-53` finding and the run exits 1.

The report is written before the process exits, so `| tail -1` and a slow reader always get the summary line. Output is capped at 1000 findings per file and 5000 per run. Past that, one line says `... N more findings not shown`, and the summary still counts every finding, so the exit code is unchanged. With `--json`, `findings` holds the shown ones and `omitted` holds the number left out (0 when nothing was cut).

`strip-invisible.mjs` exits 0 on success and 2 on a usage, read or write error (a failed write to standard output included), including a file-system error on `out` or on the input path (for example `out` inside a path that goes through a file, a missing or unreadable input, a folder, a name that is too long, a loop of links), which prints one line. It refuses input that is not UTF-8 text (nothing is written), copies the original bytes unchanged when it removes nothing, and does not rewrite a file when `out` is the input and nothing was removed (a hard link or a case variant of the input counts as the input). An odd space, a vertical tab, a form feed and the separators U+001C to U+001F become one plain space, an approved exemption block is left as it is (a malformed or unmatched marker is refused with exit 2 and the checker's message, so no exemption is approved without a matching `on`; in HTML only a real comment counts as a marker, as in the checker), and a write goes through a temporary file and a rename, so a failed write cannot cut the file short; because the file is replaced, extended attributes and ACLs on an existing `out` (in place too) are not kept, only its permission bits. When the input is a regular file, the output has the same permission bits (a `0600` file stays `0600`, whatever the umask, in place too). When the input is not a regular file (a pipe such as `/dev/stdin`), an existing `out` keeps its own permission bits and a new `out` gets `0666` minus the umask (`0644` under umask 022). It overwrites an existing regular `out` (subject to the refusals listed here), and it refuses an `out` that is a symlink unless the link points at the input. It also refuses an `out` that exists and is not a regular file (a named pipe, a device, a folder), so a pipe is never replaced.

## Levels and density

A FAIL is sent back. A WARN is answered in one line or fixed, and counts toward `text-density`: distinct WARN phrases per 1,000 words turn into a FAIL. Zero-tolerance rules (chatbot residue such as a "Sure! Here is ..." opener or a refusal, AI self-reference, tool traces, placeholders such as `[citation needed]`, a bare `TODO` line or dummy filler text, source-reading residue) fail on a single hit. `BAN-LIST.md` lists every rule with its level, channel overrides, exemptions and source.

Three rules are style choices, not signs of machine writing: the em-dash FAIL in captions, ticket comments, social posts and email subject lines (rule 19), the limit of two emoji per caption or social post (`r2-emoji3`), and sentence-case headings (rule 51, a WARN). To relax one, wrap the text in an exemption block and pass `--allow-exempt`, or edit the rule in `tells.mjs` and its row in `BAN-LIST.md`.

## Tests

`tests/run.mjs` runs everything with plain Node, no packages: `node tests/run.mjs` from this folder (6 to 10 minutes in the recorded runs on Node 22, 24 and 26). It checks the rule list, runs every fixture, the one-sentence rule tests, the CLI cases in `tests/cli-cases.mjs`, the invisible-character fixtures and the examples (exit codes, finding counts and the strip result; not the exact quoted text or line of each finding), and runs this skill's own docs through the gate. It exits 0 when everything passes and 1 otherwise. The JavaScript source writes every invisible or bidi character as a `\u` escape, and a test checks that; only these files hold the raw characters, because they are input: the invisible-character fixtures in `tests/fixtures/invisible/`, `examples/zero-width.txt` (a zero-width space, a soft hyphen and an em space, shown under Invisible characters above), and two ordinary fixtures whose emoji carry the joining characters real emoji use (`tests/fixtures/good/biscuits.txt` has a zero-width joiner, U+200D; `tests/fixtures/bad/typical2-photo-caption.txt` has a variation selector, U+FE0F). Two of the fixtures, `bad-202E-bidi-override.txt` and `bad-2066-bidi-isolate.txt`, hold bidi controls on purpose, so GitHub may show a hidden-Unicode warning on those two files.

`tests/timing.mjs` is the worst-case timing check, run on its own: `node tests/timing.mjs` (10 to 14 minutes in the recorded runs), or `node tests/timing.mjs rule`, `scan` or `cli` for one layer. It builds inputs of about 200 KB for every pattern of every rule (each rule's example sentences repeated, the same with the last piece missing, and long runs of each character the patterns use), then runs the whole scanner in every channel and `check.mjs` on a file of each format and on structural shapes (line-broken `srcset` values, tags with thousands of attributes, end tags that match no open element, deeply nested SVG followed by unmatched end tags, multi-line TOML strings). Cases run one after another in a child process (each `check.mjs` case is its own process); one that takes more than 1 second fails (5 seconds for the 1 MB structural shapes), and when one hangs the child is killed after 6 seconds, the case is reported and the run continues with the next. It ends with `TIMING PASS` or `TIMING FAIL`. In the last recorded runs it passed on Node 22 and Node 26 (see `TEST-RESULTS.txt`).

Last recorded run, 2026-12-13, final line: `TEST PASS  (1658 checks passed, 0 problems; 2351 fixture, doc and example runs; 167 rules)`. That run covered 616 bad, 365 good, 2 over-corrected and 52 invisible-character fixtures, and 3,453 CLI cases. It passed on Node 22, 24 and 26. The full command and counts are in `TEST-RESULTS.txt`.

## Limits

- English only.
- `strip-invisible.mjs` refuses (exit 2) to overwrite an existing output file that is read-only or has more than one hard link.
- Stripping never changes how a file's structure is read: both scripts read markers, code fences and front matter with invisible characters at the start of a line ignored, and still report or remove those characters.
- Run time grows in step with input size. The figures below are measurements of the shapes tried, not a bound for every input. Measured on one machine at the 5 MB limit: ordinary prose takes about 3 seconds, a file of the same tell phrase repeated 3 to 4 seconds, a file of exemption marker pairs about 2 seconds, and the densest repetitive shapes tried (one heading, list row or definition per line) up to 13 seconds. A 200 KB file takes about 1 second or less whatever it holds (slowest recorded case 774 ms, on Node 22 on a loaded machine; the slowest single rule takes 247 ms on Node 22 and 45 ms on Node 26; see `tests/timing.mjs` under Tests).
- Markdown backslash escapes (`Let\'s dive in`, `game\-changer`), an HTML comment inside a phrase (`di<!-- x -->ve`) and a hard line break inside a phrase (two trailing spaces, or a trailing `\`, then the newline) are read as written, so a wording rule can miss a phrase split that way. Remove them from exported text (Google Docs, Notion) before checking.
- Not covered: copy reused across sibling pages, sentence-length and vocabulary statistics (no burstiness score), statistical watermarks and file metadata (EXIF, XMP, C2PA, document properties), and invisible characters written as entities (`&#8203;`), which are not decoded before the invisible check.
- Character references such as `&#39;` are decoded for the wording rules in HTML and in Markdown for channels that render it. In plain text files and in channels that do not render Markdown they are shown as written, so they are not decoded.
- In plain text an HTML comment is ordinary text and is scanned: a `.txt` file, any other plain extension (`.eml`, `.log`), and standard input or a file with no extension in a plain-text channel (`email`, `caption`, `social`, `listing`, `script`, `video-meta`). In a `.md` file, in standard input in a Markdown channel and in HTML it is hidden, as it is when published. A `.txt` file has no indented code: an indented paragraph is scanned.
- To stay linear on very long input, two checks look only at a bounded stretch: a tracking key is judged against at most 500 characters of the link before it, and the reporting clause after a quote against at most 1,000 characters. A longer link or clause is judged on the nearest part only.
- In HTML, only visible text, image alt text, headings and the page description (`meta name="description"`, `og:description`, `twitter:description`) are scanned. Other attribute text such as `title=` and `aria-label` is not. Text inside an element with the `hidden` attribute or inside a `<template>` is not scanned, because a reader is never shown it; its link destinations and invisible characters still are. Text in `<script>`, `<style>` and `<iframe>` is skipped too. Text in `aria-hidden` elements, `<noscript>` and a closed `<details>` is scanned: a sighted reader can see it or open it. Text hidden by CSS is not detected. In SVG and MathML, content that is never drawn where it stands (`defs`, `symbol`, `clipPath`, `mask`, `pattern`, `marker`, gradients, `filter`, `metadata`, MathML `annotation`) is not read as copy; SVG `title` and `desc` are. SVG `<use>` references are not followed, so text that only appears through a `<use>` of a `<symbol>` is not checked. When an attribute appears twice on a tag, only the first is read, as browsers do.
- A Unicode hyphen (U+2010, U+2011) or an en dash between two letters is read as a hyphen for the wording rules; other dash and space lookalikes are not folded.
- Invisible characters: U+2028, U+2029, U+202F and U+1680 are not reported (visible or ordinary spacing), and a few characters are kept where real text uses them (Braille blank in Braille, the four Hangul fillers U+115F, U+1160, U+3164 and U+FFA0 when a Hangul character that is not itself one of the four is next to them, a grapheme joiner in Hebrew or Arabic text).
- When standard output is already closed as the script starts (`>&-`), Node reopens it on `/dev/null`: the output is discarded and the exit code is that of the scan. Redirect to a file or pipe to read it.
- Subtitles: in `.ass`, the Text field is found from the `[Events]` `Format:` line (a `Format:` in another section is ignored; with none, the usual ten-field layout is assumed), and Text takes the rest of the row, commas included. `.ssa` files are not parsed as subtitles: they are read as plain text, header and field names included. A cue timing line with no blank line before it starts a new cue; in `.srt` a bare number just before it is read as the cue number, while in `.vtt` that line stays dialogue, as WebVTT parses it.
- Titles and proper names are judged by eye: the scanner exempts only attributed quotes (attribution outside the quoted words), so a shop whose name contains a watched phrase is still reported and answered in one line.
- Some tells are only in `by-eye.md`. The fixtures marked by-eye pass the scanner by design.
- The scanner targets honest drafts, not deliberate evasion.
- Some false positives are accepted, for example a terminal "I hope this helps" is a FAIL even in a human email.

## Credits and license

Sources are in [CREDITS.md](CREDITS.md). MIT, see [LICENSE](LICENSE).

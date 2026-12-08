# ai-look-check

A small checker for the "AI default look": the palette, fonts, page layout and copy that AI site builders and coding agents produce when nobody chooses otherwise. It scans source files, images, video frames, live URLs and text. It exits 0 for a complete scan with no FAILs, 1 for a complete scan with FAILs, and 2 when the scan is incomplete.

It ships as an Agent Skill (`SKILL.md`) and as a plain Node script.

## Install

**Claude Code plugin:**

```
claude plugin marketplace add informramiz/agent-skills
claude plugin install ai-look-check@informramiz-skills
```

**Manual copy** (Claude Code):

```
git clone https://github.com/informramiz/agent-skills
mkdir -p ~/.claude/skills
cp -r agent-skills/skills/ai-look-check ~/.claude/skills/
```

**Codex:** `mkdir -p ~/.agents/skills` and copy the same folder into `~/.agents/skills/` (or `.agents/skills/` inside a project).

**Plain Node 20+**, no `npm install`, from this folder:

```
node check.mjs path/to/site/
node check.mjs --url https://example.com
node check.mjs --text article.md
```

`--url` also needs Chrome or Chromium (set `CHROME_PATH`, or it tries the usual install paths) plus macOS `sips` or ImageMagick 7 (`magick`) for the rendered pixel check. Images need `sips` or ImageMagick 7 (`magick`); video needs `ffmpeg`.

## Example output

Run from this folder. `...` marks output left out here.

```
$ node check.mjs examples/
AI-LOOK-CHECK: FAIL  (3 files, 11 fail, 17 warn, 0 waived)
FAIL default-palette  #faf9f5  (warm cream ground #faf9f5)  x1
     examples/bad.html:8
...
FAIL default-palette  #d97757  (clay accent #d97757)  x1
     examples/bad.html:8
...
FAIL spark-glyph  ✦  (spark / asterisk-burst motif (the AI-assistant mark family))  x1
     examples/bad.html:22
FAIL serif-display  fraunces  (editorial serif together with a warm ground = the AI default look)  x2
     examples/bad.html:6
     examples/bad.html:10
...
WARN generic-font  inter  (AI-default face; pass --allow <font> if it is a deliberate choice)  x2
     examples/bad.html:6
     examples/bad.html:9
...

$ node check.mjs --text examples/sample.md
AI-LOOK-CHECK: FAIL  (1 files, 6 fail, 4 warn, 0 waived)
FAIL text-5  game-changer  (abstract-noun cliche (text tell 5))  x1
     examples/sample.md:3
...
FAIL text-8  let's dive in  (throat-clearing (text tell 8))  x1
     examples/sample.md:5
...
FAIL text-density  4 distinct stock phrases in 38 words  (each is only a warning, together they read as machine-written (limit 2))  x1
     examples/sample.md:1
WARN text-3  seamlessly  (AI adjective set (text tell 3))  x1
     examples/sample.md:3
...
```

`examples/good.html` passes: `node check.mjs examples/good.html` prints `AI-LOOK-CHECK: PASS  (1 files, 0 fail, 0 warn, 0 waived)`.

## What it checks

- **FAIL:** warm cream grounds, warm grays, clay and terracotta accents, peach tints (OKLCH bands plus exact hex anchors), spark and asterisk glyphs, a serif display face on a warm ground, a painted warm ground on a live page, and the strong text tells.
- **WARN:** generic AI fonts (Inter, Poppins, Space Grotesk and so on), violet gradients and glows, a serif display face with no cream or warm-gray ground in the same file or URL scan, and the layout patterns: centred hero with two buttons, "Trusted by" strip, icon-tile grid, "Most popular" pricing badge, fade-up on everything, the hero-features-testimonials-FAQ-CTA stack, "Get started" everywhere.
- **Images** (`.png .jpg .jpeg .webp .gif`, downscaled to 64 x 64 with `sips` or ImageMagick 7 (`magick`)): FAIL when 30% or more of the pixels are cream or warm gray (`image-cream-ground`), or 4% or more are clay or peach with 10% or more cream (`image-clay-on-cream`). WARN (`image-check-by-eye`) at 8% or more clay or peach, or 15% or more cream: fine for a photo, a fail for drawn colour. An image that cannot be converted, or whose file is cut off (see Exit codes), is a WARN (`image-not-checked`) and the scan is INCOMPLETE. Shares are printed with one decimal, rounded down, so `29.6%` is never shown as `30%` while the verdict is a WARN.
- **Video** (`.mp4 .mov .m4v .webm .mkv`, needs `ffmpeg`): one frame every `--every` seconds, by default the duration divided by 90 and at least 1 second (without `ffprobe` the duration is unknown, so 1 second); when `--every` is longer than the clip, the first frame is taken, so a short clip is still checked. `--every` is at least 0.1 second with at most 3 decimals (smaller, finer or non-numeric values are a usage error, exit 2), and at most 1,000,000. At most 10,000 frames are analysed per video: when `--every` asks for more (for example `--every 0.1` on a clip longer than 1,000 seconds), the first 10,000 are analysed, the scan is INCOMPLETE (exit 2) and the message suggests a larger `--every`. Frames sit at 0, N, 2N ... seconds and are reported as `mm:ss` with just the decimals `--every` needs (`00:01.5`, `00:00.25`, `00:00.1`). Each frame is downscaled to 64 x 64. A flat frame with 30% or more cream or warm gray, or 4% or more clay or peach with 10% or more cream, is a FAIL (`video-warm-card`: a drawn card or plate). Any other frame with 30% or more cream or warm gray, or 8% or more clay or peach, is a WARN (`video-check-by-eye`: probably footage, a fail if it is a grade or overlay).
- **Serif scope:** a serif display font is a FAIL only when the same file (or the same URL scan, page plus stylesheets) also has a cream or warm-gray value in a background (`background`, `background-color`, `background-image`, `<body bgcolor>`, a `bg-[...]` class, a full-width SVG `<rect>`, or a custom property used as a background), or a rendered warm ground. A warm text colour, a clay accent or a warm near-black does not count, and a hit in another target does not upgrade it.
- **Live URL (`--url`, may be repeated and mixed with paths):** the HTML and its linked stylesheets are fetched (redirects followed; 15 seconds per attempt, up to 3 attempts with network errors and 5xx retried and 4xx not; the first 5 MB of each resource are analysed) and checked like source files. Only real `<link rel="stylesheet">` elements count: tags, attributes and the `rel` list are split on HTML whitespace only (tab, LF, FF, CR, space), so a non-breaking space or other Unicode space does not make a link, and an `href` is trimmed only of control characters and spaces, as a browser does; the same stylesheet linked with different `#fragments` is fetched once; links inside scripts, comments, templates, textareas and the other raw-text elements (`style`, `title`, `xmp`, `iframe`, `noembed`, `noframes`, `noscript`), and anything after a `<plaintext>` start tag, are ignored, and the first valid `<base href>` is honoured. `@import` rules in a fetched stylesheet are followed (relative to that stylesheet) when they come before every other rule, as a browser requires (only `@charset` and `@layer` statements may precede them), and count toward the same limit: at most 50 stylesheets, linked and imported together, are read; further ones are not fetched. An `@import` inside a `<style>` block of the page is not followed. Page and stylesheets are scanned together, so a custom property defined in one and used as a background in another counts. `file://` URLs (any letter case) must point to a regular file.

  **Coverage gaps.** These make the scan INCOMPLETE (exit 2): a stylesheet or `@import` that cannot be fetched (404, network error, timeout), a stylesheet link or import past the 50-stylesheet limit, a `file:` stylesheet link on a page fetched over http(s) (refused), and a `file://` page or stylesheet that is not a regular file. Warning-only by design (verdict unchanged, a WARN is listed): a stylesheet link with no usable href (nothing a browser would load), a resource cut at 5 MB (the first 5 MB is analysed), and the missing rendered check (no Chrome or Chromium, no `sips` or ImageMagick 7 (`magick`), or the screenshot failed), where the CSS values are judged strictly without it. Layout checks inspect the fetched markup, not the DOM after scripts run. Chrome or Chromium (45 seconds per binary tried) then renders one 1440 x 2400 px viewport with the light colour scheme, and pixel-colour checks run on that screenshot, which needs macOS `sips` or ImageMagick 7 (`magick`) to downscale. The screenshot is a FAIL (`painted-warm-ground`) when 30% or more of it is cream or warm gray, and a WARN (`generic-violet`) when more than 1% is violet. A band-based colour finding from the CSS is downgraded from FAIL to WARN when the screenshot's aggregate pixel shares are under 3% warm ground (or under 1% clay or peach for clay and peach findings); this is not a per-element check. Every `default-palette` finding stays FAIL, near-anchor matches included.
- **Text (`--text`, alias `--script`):** only the prose rules run on these inputs, never palette, font or layout checks. A directory given to `--text` has each file in it read as text, whatever its extension, except images, videos, the directory exclusions below, waived files, and files of 5,000,000 bytes or more (INCOMPLETE). A named image or video is an error (INCOMPLETE). Subtitle files (`.srt .vtt .ass .ssa`) given as ordinary targets also get the prose rules (channel `script`) plus the colour checks. Under `--text` a subtitle file reads as `script` unless `--channel` is given, which then applies to it, and the count rules run on it as on any other text (as an ordinary target a subtitle file gets the phrase rules only). Ordinary wording rules mask recognised quotes, code and URLs. Raw rules (for example tool traces, placeholders, unicode bold, emoji, markdown in channels that do not render it) still inspect quotes and URLs; code is masked for them too. Some single phrases FAIL at once. Enough distinct eligible WARNs turn into a FAIL: 5 per 1,000 words, at least 3 (`DENSITY` in `text-tells.mjs`).

Full list with reasons: `BAN-LIST.md`. Options:

- `--allow <name,...>` accepts fonts (for `generic-font` and `serif-display`) and the word `violet` that you chose on purpose. It has no effect on other rules.
- `--channel <name>` sets the wording limits for `--text`: `article` (default), `docs`, `script`, `caption`, `listing`, `email`, `ticket`. It also applies to subtitle files given to `--text` (which default to `script`); a subtitle file given as an ordinary target always reads as `script`.
- `--json` prints one JSON object (`verdict`, `incomplete`, `files`, `problems`, `fails`, `warns`, `waived`, `video`, `render`) instead of the text report.
- `--every <seconds>` sets the video sampling interval: plain decimal seconds (e.g. 0.25), at most 3 decimals; no exponent or sign. From 0.1 to 1,000,000. Anything else (`1e1`, `.5`, `1.`, `0x10`, `NaN`, `Infinity`, values below 0.1 or with more decimals) is a usage error.
- **Limits that grow with input.** Per video: 10,000 frames (above). Per `--url` scan: 50 stylesheets (linked and imported together; `@import` chains and cycles included) and the first 5 MB of each resource. Text report: at most 200 finding groups per level (FAIL, WARN), then a line saying how many more were not listed; the verdict and counts always cover every finding, and `--json` lists them all. Temp files live in one private folder per image, video or rendered page and are removed on success, on error and on Ctrl-C. A signal sent to the node process alone (not its process group) is handled once the running ffmpeg, sips or Chrome call returns.
- `--waivers <file>` takes a JSON list such as `[{"path": "**/*.html"}]` and skips files whose path matches a glob (`*` stays inside one folder, `**` crosses folders, `?` is one character other than `/`). The glob is matched against the path as written on the command line, or the directory argument joined to the file name, with `/` separators, so `**/*.html` matches `site/a.html` but not a bare `a.html`. Waived files are counted under `waived`, not analysed. A waiver is applied last (see the order below), so it never hides an input error: a named file of an unsupported type, or a named image or video under `--text`, is INCOMPLETE even when a waiver matches it, and a file the directory exclusions already skip is not counted as waived. Meant for third-party logos and similar files you cannot change.
- `CHROME_PATH` (environment) names the Chrome or Chromium binary for `--url`.

## Exit codes

PASS 0, FAIL 1, INCOMPLETE or usage error 2. An incomplete scan reads `AI-LOOK-CHECK: INCOMPLETE (...)` (JSON `"verdict":"INCOMPLETE"`) even when it found FAILs: they are still listed under it, and the exit code stays 2. Every option that takes a value must have one, and an unknown option is a usage error.

The scan is INCOMPLETE when nothing was analysed (an all-waived scan, only `/dev/null`, an image whose conversion failed), or when any input, or part of a video (ffmpeg stopped on a decode error), could not be scanned: a path that is missing, unreadable or not a regular file or directory, a named file of an unsupported type, a supported text file of 5,000,000 bytes or more (also inside a directory), a temp dir that is not writable, or a missing `sips` and ImageMagick 7 `magick` (for an image), an image file that is cut off (a PNG without its `IEND` chunk, a JPEG without `FFD9` after its scan data, a GIF without its `3B` trailer, a WebP shorter than its RIFF size; bytes after a valid end marker are ignored), an image the decoder reports as damaged (any ImageMagick warning or error, so a partly decoded image is never analysed; with `sips` alone, and no `magick` installed, such damage is not detected), a video that is cut off (ffmpeg or ffprobe reports a partial, truncated or invalid file, or the decoded length is shorter than the duration the file declares by more than 1 second or 5%, whichever is smaller; the check decodes the whole file a second time with its output discarded), or a missing `ffmpeg` (for a video). A missing Chrome or screenshot tool on a `--url` scan is only a WARN (see above). An image or video counts only after at least one image or frame was analysed.

## Which files are scanned

- **Source types** (without `--text`, any other file named on the command line is INCOMPLETE as "unsupported type"): `.css .scss .sass .less .html .htm .js .jsx .mjs .cjs .ts .tsx .vue .svelte .astro .svg .json .xml .kt .kts .swift .dart .php .py .md .mdx .yml .yaml .toml .ass .ssa .srt .vtt .ttml .fcpxml .drp .edl`, plus the image and video types above. Short hex colours (`#abc`) count only in `.css .scss .sass .less .html .htm .svg .vue .svelte .astro`; spark glyphs are not flagged in `.md` and `.mdx`. An 8-digit hex colour is read as `#RRGGBBAA`, except in `.xml` where it is Android's `#AARRGGBB`. Colour function names (`rgb()`, `hsl()`, `oklch()`) and `var()` are read in any letter case. In markup types (`.html .htm .vue .svelte .astro .svg .xml .md .mdx`) numeric and common named character references are decoded before the colour scan only inside start-tag attribute values, so `<div style="background:&#35;f4f1ea">` reads as `#f4f1ea`; text, comments, `<style>` and `<script>` contents, and CSS `@import` URLs are not decoded, as in a browser. Comments are ignored when deciding what is a background: block comments in CSS types, HTML comments and block comments inside `<style>` and `style=""` in markup types, and block comments outside quoted strings in every other type (a string such as `"./*.css"` or `"<!--"` hides nothing). A colour written inside a comment is still reported by the colour rules. Font names written as `Space+Grotesk` or `Open%20Sans` in a Google Fonts URL, and `next/font` imports, are checked like `font-family` values.
- **Directory scans** read regular files and subfolders only, never follow symlinks found inside the directory, and skip silently:
  - a FIFO, socket or device without a supported extension (one named like a supported file, such as `pipe.css`, is INCOMPLETE, and so is one named directly on the command line);
  - folders named `node_modules .git dist build .next .nuxt .output coverage .gradle Pods DerivedData .wrangler .turbo vendor` (a regular file with one of these names is not a folder and is scanned like any other file);
  - files named exactly `package-lock.json`, `pnpm-lock.yaml` or `yarn.lock`, and files whose name ends in `.map`;
  - files of a type not listed above (except under `--text`).
- These exclusions apply only while walking a directory. A file or folder named directly on the command line bypasses them: `node check.mjs package-lock.json` scans it, and so does `node check.mjs node_modules`; it must still pass the input checks and the waiver rules (see the order below). A symlink named directly is followed. (`yarn.lock` and `.map` files are not a supported type, so naming one is INCOMPLETE.)
- **Order of checks for each path**, so no later step can hide an earlier error: (1) the path must exist and be a regular file or directory, else INCOMPLETE; (2) in a directory, symlinks and folders with an excluded name are dropped; (3) the file's type must fit the mode (supported source, image or video; under `--text` anything except image and video): a named file that does not fit is INCOMPLETE, one found inside a directory is skipped silently; (4) in a directory, lockfiles and `.map` files are dropped; (5) a matching waiver skips the file and counts it under `waived`; (6) the 5,000,000-byte limit and the scan itself.

## Tests

`node tests/run.mjs` (Node 20+, only `node:test`). Image tests need macOS `sips` or ImageMagick 7 (`magick`). Video tests need `ffmpeg`, `ffprobe` and an FFmpeg build with `libx264`. A missing tool skips its tests.

## Limits

- It is a heuristic, not a verdict. A PASS means none of the listed tells were found, not that the design is good. A FAIL means the listed pattern is present, not that a person would call the page AI-made.
- Source files are read as UTF-8, or as UTF-16 (LE or BE) when the file starts with a byte order mark; UTF-16 without one is not recognised.
- Anything that looks like a hex colour is read as one, including anchors, ids and selectors such as `href="#fed"` or `#faf9f5 { ... }`.
- An animated GIF is checked on its first frame only.
- A full-width SVG `<rect>` is found only when no attribute value contains a `>`; a rect written like `<rect data-x="a>b" width="100%" ...>` may be missed.
- Colour is judged from values it can read. The source scan checks recognised colour literals (hex, rgb, hsl, oklch), including those inside gradients. Images inside CSS and canvas drawing are not analysed, and what is actually painted needs the rendered check on `--url`.
- Sass and Less variables (`$cream`, `@cream`) are not followed: a background that reads one is not seen as warm. Only CSS custom properties are followed.
- In a source scan (files and directories) `@import` is not followed; only a `--url` scan follows `@import` in the stylesheets it fetches.
- The rendered check uses one viewport and aggregate pixel shares. It needs Chrome plus `sips` or ImageMagick 7 (`magick`); without them the CSS values are judged strictly and a WARN says so.
- The layout rules are string patterns on the fetched markup. They miss frameworks that generate the markup at runtime and they can match legitimate uses.
- A page fetched over http(s) never makes the checker read a local file through its stylesheet links. Only a `file://` page given on the command line may read local files.
- Motion, transitions, illustration style, real photography and voice need a person; `SKILL.md` lists the questions.
- The text rules match English phrasing and drift as models change.

## Files

`check.mjs` the checker, `text-tells.mjs` the wording rules, `banlist.json` the values, `BAN-LIST.md` the reasons, `text-by-eye.md` the 25 text questions, `examples/` a failing page, a passing page and a short text sample, `tests/` the regression tests, `TEST-RESULTS.txt` the recorded runs.

`CREDITS.md` lists the sources it learned from. MIT licensed, see `LICENSE` at the repo root.

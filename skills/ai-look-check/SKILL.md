---
name: ai-look-check
description: >-
  Checks websites, app UI, images, video frames and text for the "AI default look": warm cream grounds, warm grays, clay or terracotta accents, peach tints, serif headings on cream, spark glyphs, generic AI fonts, violet gradients, the stock landing-page layout and machine-sounding copy. Run it at the end of any design, front-end or writing task, before calling it done, and when reviewing someone else's design. Needs Node 20+; live URLs also need Chrome or Chromium plus sips or ImageMagick 7 (magick); video needs ffmpeg.
---

# ai-look-check

A heuristic that flags the look AI site builders and coding agents produce by default. The values it uses are in `banlist.json`; the reasoning for each group is in `BAN-LIST.md`.

## When to run

At the end of any task that creates or changes something visual or written, before reporting done. Also before approving someone else's design.

## Commands

The skill folder is the directory this SKILL.md is in. Targets are paths in the user's project (or URLs), not paths inside the skill folder. Run from the project root:

```
node "<skill folder>/check.mjs" src/ styles.css           # source: CSS, HTML, TS/JS, SVG, Kotlin, Swift, XML and more (list in README.md)
node "<skill folder>/check.mjs" covers/                   # png, jpg, jpeg, webp, gif (needs macOS sips or ImageMagick 7 `magick`)
node "<skill folder>/check.mjs" --url https://example.com # live page: HTML, its stylesheets, and a rendered check in headless Chrome
node "<skill folder>/check.mjs" clip.mp4 [--every 2]      # video frames (needs ffmpeg); .srt .vtt .ass .ssa also get the prose rules
node "<skill folder>/check.mjs" --text post.md [--channel article]   # wording only; channels: article docs script caption listing email ticket
node "<skill folder>/check.mjs" <targets> --allow "inter,violet"     # accept named fonts, or violet, as deliberate choices
node "<skill folder>/check.mjs" <targets> --json          # machine-readable
node "<skill folder>/check.mjs" <targets> --waivers w.json # skip files matching [{"path": "**/*.svg"}] globs (third-party logos only)
```

Directory scans skip `node_modules`, `.git`, `dist`, `build` and similar folders, lockfiles, `.map` files and FIFOs or sockets without a supported extension; a file named directly bypasses the directory exclusions, but still must pass the input checks and the waiver rules. Full list in `README.md`.

Exit code: 0 = complete scan with no FAILs, 1 = complete scan with FAILs, 2 = incomplete (or a usage error). A scan with an unreadable input, a named file of an unsupported type, a supported text file of 5,000,000 bytes or more (also inside a directory), a cut-off image file, a partial video decode, or an INCOMPLETE URL condition listed below says `AI-LOOK-CHECK: INCOMPLETE` even if it found FAILs; those are still listed under it. An image or video counts only once at least one image or frame was analysed. Every option that takes a value must have one; unknown options are errors. `--url` finds Chrome through the `CHROME_PATH` environment variable or the usual install paths. `file://` URLs work, and only a `file://` page given on the command line may read local files.

`--url` details:
- The rendered check needs Chrome plus macOS `sips` or ImageMagick 7 (`magick`). Without them the CSS is judged strictly and a WARN says so.
- Layout checks inspect the fetched markup, not the page after scripts run.
- Chrome adds pixel-colour checks on one 1440 x 2400 px viewport (light colour scheme). Colours found only in the CSS drop from FAIL to WARN using aggregate pixel shares of that screenshot (under 3% warm ground, under 1% clay or peach), not per element.
- The source scan reads recognised colour literals, including those inside gradients; what is actually painted needs the rendered scan.
- Every `default-palette` finding stays FAIL, near-anchor matches included.
- Fetches allow 15 s per attempt, up to 3 attempts; the first 5 MB of each resource are analysed.
- Only real `<link rel="stylesheet">` elements are fetched (split on HTML whitespace only, so a non-breaking space makes no link; one stylesheet linked with several `#fragments` is fetched once; not ones inside scripts, comments, templates, textareas or other raw-text elements such as `noscript`, nor anything after a `<plaintext>` tag), resolved against the first valid `<base href>`. At most 50 stylesheets are read.
- `@import` rules in a fetched stylesheet are followed (when they come before other rules, as in a browser) and count toward the 50-stylesheet limit (an `@import` inside a `<style>` block is not followed).
- INCOMPLETE (exit 2): a stylesheet or `@import` that cannot be fetched, a link past the 50-stylesheet limit, a `file:` stylesheet link on an http(s) page (refused), a `file://` target that is not a regular file.
- WARN only, verdict unchanged: a stylesheet link with no usable href, a resource cut at 5 MB, and the missing rendered check (no Chrome, no `sips`/ImageMagick 7, or a failed screenshot: CSS values are then judged strictly).
- The page and its stylesheets are scanned together: a custom property defined in one and used as a background in another counts.

`--allow` accepts named fonts (`generic-font`, `serif-display`) and `violet` only.

## Reading the result

- **FAIL**: fix it by changing the design. Moving a hex a few steps to slip past a band is not a fix; if the page still reads as cream, warm gray or terracotta to the eye, it still fails. Replace with a neutral or cool ground and an accent you chose.
- **WARN**: answer each one. Either change it, or say why it is deliberate and, for a named font or `violet`, pass `--allow`. Other WARNs (a photo with skin tones, a layout pattern) cannot be allowed: explain them in the report. Several WARNs together are worse than one.
- On a live URL, band-based colour findings (not exact palette hexes) drop from FAIL to WARN when the rendered screenshot shows under 3% warm ground (or under 1% clay or peach). Every default-palette finding (near-anchor matches included) and every glyph stays FAIL.
- A serif display font is a FAIL only when the same file or URL scan also has a cream or warm-gray value in a background (a `background` declaration, `bgcolor`, `bg-[...]`, a full-width SVG rect) or a rendered warm ground. A warm text colour, a clay accent or a warm near-black does not count. Otherwise it is a WARN.
- Text (`--text` runs prose rules only, no palette, font or layout checks): ordinary wording rules mask recognised quotes, code and URLs, while raw rules (for example tool traces, placeholders, unicode bold, emoji, markdown in channels that do not render it) still inspect quotes and URLs. Some single phrases FAIL at once. Otherwise one stock phrase is a WARN, and enough distinct eligible WARNs together (5 per 1,000 words, at least 3) become a FAIL. Do not fix it by flattening everything into short even sentences; that is a tell too.

## By-eye questions (the script cannot see these)

Open the rendered result at full size. Any "yes" means rework.

1. Is the ground an off-white that reads warm, beige or papery?
2. Is the accent a muted orange-red (clay, terracotta, rust, coral)?
3. Is there a large serif headline, or a serif italic word for emphasis?
4. Are there small uppercase letter-spaced monospace labels above headings?
5. Is a spark, star-burst or asterisk used as logo, bullet or decoration?
6. Is the illustration flat hand-drawn blobs, hands or connected nodes in clay and black?
7. Are there cream cards on a cream page with hairline warm borders and no real elevation?
8. Is there a faint grid or dot pattern fading over the ground, or soft tints glowing from two corners?
9. Is there a thin coloured bar down the left edge of a card?
10. Is there a purple-blue gradient hero, or violet glow behind it?
11. Is it a centred headline with two buttons, a logo strip, then a grid of equal icon-tile cards?
12. Is it three pricing tiers with the middle one raised and badged?
13. Does every section fade up on scroll?
14. Does every card have a large radius and a soft shadow, or sit inside another card?
15. Does every heading carry a line icon or emoji?
16. Does every button say "Get started"?
17. Would a headline fit any product with the nouns swapped?
18. For a cover or thumbnail: pale ground, one centred line-art metaphor, a mono kicker, a small wordmark?
19. Would someone who looks at AI-built sites guess a tool made this? If you hesitate, it is a yes.

Video adds: identical fade-up entrances at equal delays, drifting gradient blobs, text typed out with a blinking cursor, a pulsing spark, a cream or sepia grade, a flat default voice.

For text, answer the 25 questions in `text-by-eye.md`. Any two "yes" sends the piece back.

## Report

Paste the checker's first line, the targets checked, and the answers to the WARNs:

```
ai-look-check: AI-LOOK-CHECK: PASS  (3 files, 0 fail, 1 warn, 0 waived)
targets: src/, https://example.com
by-eye: 19/19 no | warns: generic-font Inter, chosen for the product's brand
```

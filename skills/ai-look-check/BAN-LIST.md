# The AI default look: what the checker looks for

"AI default look" means what AI site builders and coding agents produce when nobody chooses otherwise. It is recognisable because the same palette, fonts and page structure repeat across thousands of sites. Machine-readable values are in `banlist.json`; this is the human version. Each group says why it reads as AI default.

## 1. Colours (machine-checked)

Each colour the checker recognises in CSS, HTML, SVG and app source (hex, `rgb()`, `hsl()`, `oklch()`, bare `R G B` custom properties) is converted to OKLCH and tested against these bands. The hex anchors in `banlist.json` fail on a near match (OKLab distance x100 of 0.6 or less); the warm near-blacks are the exception and must match exactly.

| Group | Why it reads as AI default | OKLCH band (L / C / H) | Typical values |
|---|---|---|---|
| Warm cream grounds | Off-white tinted yellow or beige ("paper", "parchment", "ivory", "oat") became the stock alternative to pure white. | L 0.86-1.0, C 0.0035-0.034, H 55-115 | `#faf9f5` `#f5f4ed` `#f0eee6` `#e8e6dc` `#e3dacc` |
| Warm grays | Borders, muted text and chips in a yellow-brown gray ramp go with the cream ground. | L 0.30-0.86, C 0.006-0.035, H 55-115 | `#dedcd1` `#d1cfc5` `#b0aea5` `#87867f` `#5e5d59` `#3d3d3a` |
| Warm near-blacks | Charcoal with a brown tint pairs with the same ramp. Only the exact values count; a neutral black is fine. | exact anchors | `#141413` `#1f1e1d` `#262624` `#30302e` |
| Clay, terracotta, burnt coral | One muted orange-red accent on cream is the most copied "warm and human" palette. | L 0.50-0.80, C 0.07-0.185, H 31-48 | `#d97757` `#c6613f` `#c46849` `#eb6834` |
| Peach and blush tints | Pale orange-pink badges and fills that accompany the clay accent. | L 0.80-0.93, C 0.03-0.08, H 25-70 | `#ebc9b7` `#ebcece` |
| Dusty secondary set | A desaturated sky, olive, mineral, heather, plum and fig set as a group. Exact anchors; a near match within the tolerance also fails. | exact anchors, near matches within 0.6 | `#6a9bcc` `#788c5d` `#629987` `#cbcadb` `#827dbd` `#c46686` |

Allowed: pure white, neutral or cool off-whites and grays, true orange, true red, amber, yellow and status colours (for example `#f0ac54` amber and `#bf4d43` error red). A colour fails when it matches an anchor above or falls inside one of the bands above.

Image and video frames are judged by pixel share: 30% or more cream or warm gray fails; clay on cream fails; warm tones that look photographic are listed for a look by eye.

## 2. Type

- **Generic AI faces (WARN `generic-font`).** They are the defaults of templates and generators, so they carry no identity: Inter, Geist (not Geist Mono), Roboto, Open Sans, Lato, Montserrat, Poppins, Space Grotesk, Plus Jakarta Sans, DM Sans, Outfit, Sora, Manrope, Satoshi, Nunito. Accept one with `--allow <font>` when it is a deliberate choice.
- **Serif headings on cream (FAIL `serif-display`).** A large editorial serif (Fraunces, Playfair, Cormorant, Crimson, Newsreader, Source Serif, DM Serif, Instrument Serif, Libre Baskerville, EB Garamond, Lora, Tiempos, Charter, Iowan) on a warm ground is the "literary" template. The same serif on a neutral ground is only a WARN.
- **By eye:** a large serif headline with one italic word for emphasis; small uppercase letter-spaced monospace labels above headings; monospace used as a "technical" costume.

## 3. Spark and asterisk glyphs (FAIL `spark-glyph`)

`✦ ✧ ✻ ✽ ✳ ❋ ✺ ✨` as logo, bullet or decoration. Why: they became the shorthand mark for "AI feature" and appear on every assistant-style product. Markdown files are not scanned for glyphs.

## 4. Violet gradients and glows (WARN `generic-violet`)

HSL hue 250-290, saturation over 40%, lightness 10-92, in an accent, gradient or glow. Why: the indigo-to-violet gradient hero is the single most common colour choice of AI-built landing pages. On `--url` it also counts painted pixels (over 1% of the page). Accept with `--allow violet`.

## 5. Layout and copy patterns (WARN `layout-*`, markup only)

Each is common because generators repeat the same page. A few can be right on a given page; several together read as a template. The checker does not measure layout: the Pattern column describes what the rule is after, and the rule fires on a class name or a piece of text that usually goes with it (given per row), so a page that builds the same layout under other names is not caught.

| Rule | Pattern | Why it reads as AI default |
|---|---|---|
| `layout-centred-hero` | Centred `<h1>` with two buttons, one filled and one outline. | The first screen of nearly every generated landing page. |
| `layout-logoStrip` | A "Trusted by" logo strip right under the hero. | Placeholder social proof that is filled in whether or not it is true. |
| `layout-iconTile` | The icon-tile feature grid (equal cards, each with an icon in a rounded tinted square). Matched by name patterns in the markup, in practice class names: `icon-tile`, `icon-box`, `icon-wrap`, `icon-badge`, `icon-circle` or `feature-icon`. | Generic feature list with no hierarchy between the features. |
| `layout-mostPopular` | The raised, badged middle pricing tier. Matched by visible text only: "Most popular", "Best value" or "Recommended plan". | Copied pricing table, whatever the product sells. |
| `layout-fadeUp` | Every section fading up on scroll. | One motion preset applied to everything, so nothing is emphasised. |
| `layout-section-stack` | Four or more of hero, features, testimonials, FAQ, CTA band, in that order. | The default page stack; the order is not chosen for the product. |
| `layout-genericCta` | "Get started" on three or more buttons. | A verb plus a specific object ("Order a 3-test kit") says more. |
| `layout-stockHeadline` | A headline that names no category or buyer ("Build the future of X"). | Could sit on any product's page. |
| `layout-leftBar` | A thin coloured bar down the left edge of a card. | A stock decoration for callouts and cards. |

Checked by eye only (see `SKILL.md`): large radius plus soft shadow on every card, cards inside cards, a line icon on every heading, emoji as icons, the stock admin dashboard (sidebar, four stat cards, chart, table), drifting gradient blobs behind the hero, a faint grid or dot pattern fading over the ground, flat hand-drawn blob illustration in clay and black.

## 6. Text tells (`text-tells.mjs`)

Run with `--text file [--channel name]`. Why they read as AI default: they are the habits of language-model prose: stock openers and closers, balanced "not X, it's Y" contrasts, inflated significance, padding and hedging, uniform sentence shape.

- **A FAIL in every channel** (self-reference is not checked inside quotes or code): AI self-reference ("as an AI"), placeholders left in ("[Insert link]"), AI tool traces in links (`utm_source=chatgpt.com`).
- **FAIL:** stock openers and closers ("in today's fast-paced world", "let's dive in", "in conclusion"), "it's not just X, it's Y", "no X, no Y, just Z", staged setups ("here's the thing", "the best part?"), a question answered straight after, "it's important to note", stacked hedges ("could potentially"), inflated significance ("plays a pivotal role"), chatbot residue ("great question", "I hope this helps"), peak AI words (delve, tapestry, testament to), marketing slogans ("say goodbye to", "unleash your").
- **WARN, and a FAIL when they pile up** (5 distinct per 1,000 words, at least 3): adjective and verb sets (robust, seamless, crucial, leverage, elevate), filler adverbs, "Additionally," openers, vague attribution ("experts say"), "serves as", hyphenated buzz pairs.
- **Counted, not matched:** em dashes, bold sprinkled through prose, bullets that all start with a bold label, lists in place of paragraphs, Title Case headings, three sentences opening with the same word, uniform sentence length, mixed quote styles.
- **By channel:** `article` (default), `docs`, `script`, `caption`, `listing`, `email`, `ticket`. Emoji and puffery are warnings in captions and listings; markdown is a fail where it does not render; headings fail in emails, tickets and captions.
- **Skipped** by the ordinary wording rules: direct quotes, blockquotes, code, URLs. The raw rules (for example tool traces, placeholders, unicode bold, emoji, markdown in channels that do not render it) still inspect quotes and URLs; code is masked for them too.
- Over-correcting is a tell too: no dashes at all and only short, even sentences reads as machine-written. The by-eye list is in `text-by-eye.md`.

## 7. Video and captions

`check.mjs video.mp4` samples frames with `ffmpeg`: a flat warm cream or clay frame is a drawn card and fails; a textured warm frame is listed for a look. `.ass .ssa .srt .vtt` files are scanned for colours, fonts and stock phrasing. Motion, transitions, the colour grade of real footage and the voice are by eye and ear only: identical slow fade-ups at equal delays, drifting gradient blobs, text typed out with a blinking cursor, a pulsing spark, a sepia or cream wash, a flat default text-to-speech voice.

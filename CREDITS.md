# Credits

All sources, by skill. **ai-look-check:** what it learned from, and what it took. No third-party code is copied in, with one exception: the linear sRGB to OKLab conversion follows Björn Ottosson's public-domain reference (below). The other checks, regexes and value lists were written for this skill from the sources below; where a rule group follows one source closely, that source is named next to it.

## Visual look (BAN-LIST.md, banlist.json, the by-eye questions)

- **OKLab** by Björn Ottosson (public domain): https://bottosson.github.io/posts/oklab/#converting-from-linear-srgb-to-oklab. The colour space all colour bands are measured in; `check.mjs` uses its reference conversion and coefficients.

- **Anthropic, "Improving frontend design through Skills"** (Nov 2025): https://claude.com/resources/articles/improving-frontend-design-through-skills. The idea that models fall back on safe defaults ("distributional convergence"), and its named defaults: Inter, Roboto, Open Sans, Lato and system fonts, Space Grotesk, purple gradients on white, predictable layouts. These are among our generic-font and violet checks.
- **Anthropic frontend-design skill** (Apache-2.0): https://github.com/anthropics/skills/tree/main/skills/frontend-design. AI-default tells and the "would someone guess this was generated?" self-critique, which shaped the by-eye questions.
- **Anthropic brand-guidelines skill**: https://github.com/anthropics/skills/tree/main/skills/brand-guidelines, plus the public CSS of claude.com and anthropic.com, read Dec 2026. The warm cream, warm gray, clay/terracotta and peach colour ranges and the serif-on-cream pairing were measured from these, because the look AI assistants often reproduce matches this palette.
- **impeccable** by Paul Bakaus (Apache-2.0): https://github.com/pbakaus/impeccable. Its anti-pattern list and its note that AI-generated interfaces cluster around a few looks: equal icon-card grids, gradient text, decorative glow. These informed the layout WARN checks.
- **taste-skill** by Leonxlnx (MIT): https://github.com/Leonxlnx/taste-skill. Its generic-font ban list and "no fade-in on every section" rule, folded into the font list and the fade-up check.
- **ibelick/skills** (MIT): https://github.com/ibelick/skills. "Never purple or multicolor gradients, never glow as the main affordance," which backs the violet/glow WARN.

## Text tells (text-tells.mjs, text-by-eye.md)

- **marketingskills** by Corey Haines (MIT): its copy blacklist, https://github.com/coreyhaines31/marketingskills/blob/main/skills/copywriting/references/ai-tells.md. Rules 66-79 in `text-tells.mjs` (marketing slogans, few-clicks claims, colon reveals, self-narration, tidy closers, fake vulnerability, weasel social proof, hype punctuation) follow its categories; the regexes are our own.

- **Wikipedia, "Signs of AI writing"**: https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing. The main catalogue of phrasing tells (stock vocabulary, "not X but Y", rule of three, puffery, placeholders and tool traces).
- **stop-slop** by Hardik Pandya: https://github.com/hardikpandya/stop-slop. A list of slop phrases, compared against ours.
- **humanizer** by blader: https://github.com/blader/humanizer. Rewrite patterns for machine-sounding prose, compared against ours.
- Research on AI-text markers, used for the over-used word list and the "it's not X, it's Y" tic:
  - https://arxiv.org/html/2406.07016v5
  - https://arxiv.org/html/2410.16107v2
  - https://arxiv.org/html/2501.15654v2
  - https://www.cmu.edu/news/stories/archives/2025/february/is-it-human-or-is-it-ai

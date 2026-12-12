# Credits

All sources, by skill: ai-look-check first, then no-ai-writing (further down).

# ai-look-check

What it learned from, and what it took. No third-party code is copied in, with one exception: the linear sRGB to OKLab conversion follows Björn Ottosson's public-domain reference (below). The other checks, regexes and value lists were written for this skill from the sources below; where a rule group follows one source closely, that source is named next to it.

## Visual look (BAN-LIST.md, banlist.json, the by-eye questions)

- OKLab by Björn Ottosson (public domain): https://bottosson.github.io/posts/oklab/#converting-from-linear-srgb-to-oklab. The colour space all colour bands are measured in; `check.mjs` uses its reference conversion and coefficients.

- Anthropic, "Improving frontend design through Skills" (Nov 2025): https://claude.com/resources/articles/improving-frontend-design-through-skills. The idea that models fall back on safe defaults ("distributional convergence"), and its named defaults: Inter, Roboto, Open Sans, Lato and system fonts, Space Grotesk, purple gradients on white, predictable layouts. These are among our generic-font and violet checks.
- Anthropic frontend-design skill (Apache-2.0): https://github.com/anthropics/skills/tree/main/skills/frontend-design. AI-default tells and the "would someone guess this was generated?" self-critique, which shaped the by-eye questions.
- Anthropic brand-guidelines skill: https://github.com/anthropics/skills/tree/main/skills/brand-guidelines, plus the public CSS of claude.com and anthropic.com, read Dec 2026. The warm cream, warm gray, clay/terracotta and peach colour ranges and the serif-on-cream pairing were measured from these, because the look AI assistants often reproduce matches this palette.
- impeccable by Paul Bakaus (Apache-2.0): https://github.com/pbakaus/impeccable. Its anti-pattern list and its note that AI-generated interfaces cluster around a few looks: equal icon-card grids, gradient text, decorative glow. These informed the layout WARN checks.
- taste-skill by Leonxlnx (MIT): https://github.com/Leonxlnx/taste-skill. Its generic-font ban list and "no fade-in on every section" rule, folded into the font list and the fade-up check.
- ibelick/skills (MIT): https://github.com/ibelick/skills. "Never purple or multicolor gradients, never glow as the main affordance," which backs the violet/glow WARN.

## Text tells (the smaller text pass in `skills/ai-look-check/text-tells.mjs` and `skills/ai-look-check/text-by-eye.md`)

- marketingskills by Corey Haines (MIT): its copy blacklist, https://github.com/coreyhaines31/marketingskills/blob/main/skills/copywriting/references/ai-tells.md. Rules 66-79 in `skills/ai-look-check/text-tells.mjs` (marketing slogans, few-clicks claims, colon reveals, self-narration, tidy closers, fake vulnerability, weasel social proof, hype punctuation) follow its categories; the regexes are our own.

- Wikipedia, "Signs of AI writing": https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing. The main catalogue of phrasing tells (stock vocabulary, "not X but Y", rule of three, puffery, placeholders and tool traces).
- stop-slop by Hardik Pandya: https://github.com/hardikpandya/stop-slop. A list of slop phrases, compared against ours.
- humanizer by blader: https://github.com/blader/humanizer. Rewrite patterns for machine-sounding prose, compared against ours.
- Research on AI-text markers, used for the over-used word list and the "it's not X, it's Y" tic:
  - https://arxiv.org/html/2406.07016v5
  - https://arxiv.org/html/2410.16107v2
  - https://arxiv.org/html/2501.15654v2
  - https://www.cmu.edu/news/stories/archives/2025/february/is-it-human-or-is-it-ai

---

# no-ai-writing

What it learned from, and what it took. Licences are as stated in each repository's LICENSE file, read on 2026-12-11. No third-party code is copied in (the character reference table in `entities.mjs` is derived data, see the last row), and no source text is copied except rule 71's three trigger phrases, taken word for word from marketingskills (MIT notice in the skill's CREDITS.md); the longer example sentences for that rule are our own adaptations. Per-rule sources are in the skill's [BAN-LIST.md](skills/no-ai-writing/BAN-LIST.md); the full list with notes is in [skills/no-ai-writing/CREDITS.md](skills/no-ai-writing/CREDITS.md).

| Source | Link | What we took |
|---|---|---|
| Wikipedia, "Signs of AI writing" (CC BY-SA) | https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing | The catalogue of phrasing tells, as rule categories. No wording copied. |
| humanizer, blader (MIT) | https://github.com/blader/humanizer | Patterns compared against ours; the idea for the arguing-with-no-one rule (an invented opponent, then a rebuttal). |
| stop-slop, Hardik Pandya (MIT) | https://github.com/hardikpandya/stop-slop | Phrase and structure lists, compared against ours. |
| marketingskills, Corey Haines (MIT) | https://github.com/coreyhaines31/marketingskills/blob/main/skills/copywriting/references/ai-tells.md | Categories for the marketing rules 66-80; the regexes are ours. Rule 71's three trigger phrases are its three examples word for word (file read 2026-12-13, latest commit on that path 211e93cf9823e52fb7d12075ab9e42ce1bb13ec1); our longer example sentences are our own adaptations; MIT notice in [skills/no-ai-writing/CREDITS.md](skills/no-ai-writing/CREDITS.md#licence-notices). |
| watermarks-remover, guillaumemeyer (MIT) | https://github.com/guillaumemeyer/watermarks-remover | The idea of invisible-Unicode classes to report and strip (`text-invisible`, `strip-invisible.mjs`). No code taken. |
| slop-score, sam-paech (MIT, with a separate licence for one bundled component) | https://github.com/sam-paech/slop-score | The idea of cross-sentence negation patterns. |
| vale-ai-tells, tbhb (MIT) | https://github.com/tbhb/vale-ai-tells | Consultant verbs, pseudo-clefts, mic-drop closers, shell nouns. |
| unsloppify, woerndl (MIT); voices, jdkato (MIT) | https://github.com/woerndl/unsloppify ; https://github.com/jdkato/voices | Rewrite rules and style packs, compared against ours. |
| anti-slop-writing, adewale (MIT) | https://github.com/adewale/anti-slop-writing | Parallel-sentence and hedged-symmetry patterns. |
| Kobak et al., Science Advances 2025 | https://arxiv.org/html/2406.07016v5 | The over-used word list. |
| Reinhart et al., PNAS 2025 | https://arxiv.org/html/2410.16107v2 | Participial clauses and nominalisations (read via the CMU summary). |
| Russell, Karpinska, Iyyer, ACL 2025 | https://arxiv.org/html/2501.15654v2 | What expert readers use to spot machine text; shaped the by-eye questions. |
| van Nuenen 2026 | https://arxiv.org/html/2604.22142 | The contraction, first-person and comma-chain rules. |
| Sun et al., ICML 2025 | https://arxiv.org/abs/2502.12150 | Per-model habits survive rewording. |
| Morgenstern 2026 | https://arxiv.org/html/2611.08704 | Per-channel rules: text that does not fit its setting. |
| Search Engine Land and PRSA reader study 2026 | https://searchengineland.com/ai-writing-tics-engagement-study-470051 | "Not only ... but also" and "Conclusion" headers. |
| Czuma, "Em-ergence of the em-dash" (arXiv preprint, 2026, about medRxiv preprints); McGill OSS | https://arxiv.org/abs/2606.29540 ; https://www.mcgill.ca/oss/article/critical-thinking-student-contributors-technology/why-did-llms-steal-our-em-dashes | The em-dash rate informs the general em-dash WARN. The channel-specific em-dash FAILs are editorial policy. |
| The Atlantic (via AI Weekly); TechCrunch | https://aiweekly.co/alerts/atlantic-ais-its-not-x-its-y-tic-proves-hardest-to-shake ; https://techcrunch.com/2025/11/20/the-best-guide-to-spotting-ai-writing-comes-from-wikipedia/ | The "it's not X, it's Y" tic; false ranges. Commentary, read via summaries. |
| Fortune 2026 | https://fortune.com/2026/10/06/ai-slop-marketing-ghostwriter-copy/ | Social and marketing tells. |
| Anthropic Claude system prompts (Fable 5.1) | https://platform.claude.com/docs/en/release-notes/system-prompts/claude-fable-5-1 | Words the vendor tells its model to avoid. |
| Reader-trust studies; AP standards | https://arxiv.org/html/2601.09620v1 ; https://www.niemanlab.org/2023/08/not-a-replacement-of-journalists-in-any-way-ap-clarifies-standards-around-generative-ai/ | Why undisclosed machine signs cost trust; read via summaries. |
| Trade posts (Trevor Lasn; Shopify community) | https://www.trevorlasn.com/blog/linkedin-is-drowning-in-ai-generated-content-slop ; https://community.shopify.com/t/how-do-you-keep-ai-written-product-copy-from-sounding-like-ai-plus-a-free-checker-i-built/661690 | Social and listing template heuristics (search summaries only). |
| Amazon product detail page rules | https://sellercentral.amazon.com/help/hub/reference/external/G202024200 | Promotional words in listing bullets; unconfirmed, so a WARN. |
| Google Search spam policies, scaled content abuse | https://developers.google.com/search/docs/essentials/spam-policies#scaled-content | Why reuse across many pages is a known limit; no text taken. |
| WHATWG HTML Standard | https://html.spec.whatwg.org/multipage/named-characters.html | Source of the named character reference table and decoding rules in `entities.mjs`. The table is derived from the WHATWG list, Copyright © WHATWG (Apple, Google, Mozilla, Microsoft), BSD 3-Clause for source code; the licence text is at the top of `entities.mjs`. |

claude-token-bench compares against microsoft/TokenEconomizer (MIT, https://github.com/microsoft/TokenEconomizer); nothing is vendored. See [its credits](skills/claude-token-bench/CREDITS.md).

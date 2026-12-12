# Credits: no-ai-writing

What this skill learned from, and what it took. No third-party code is copied in; the one derived table is the character reference list under Standards. The regexes, scanner, Markdown tokenizer and tests were written for this skill. No text from any source below is copied, with one exception: rule 71's three trigger phrases come word for word from marketingskills, while the longer example sentences for that rule are our own adaptations (see that entry and its licence notice at the end). Elsewhere, where a source is a catalogue of phrases, the rules are our own wording and patterns. The `BAN-LIST.md` Why column names the source behind each rule; "own rule" means we wrote it from our own testing with invented samples.

Licences below are as stated in each repository's LICENSE file, read on 2026-12-11.

## Pattern catalogues and rule ideas

- **Wikipedia, "Signs of AI writing"** (WikiProject AI Cleanup): https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing. The main catalogue of phrasing tells: stock vocabulary by model era, "not X but Y", rule of three, puffery, copula avoidance, vague attribution, chatbot residue, placeholders, tool traces, and the signs that do not work (so we do not trust perfect grammar or a single transition word on its own). The page text is CC BY-SA; we took the categories as ideas and copied none of its wording. A later revision (read December 2026) moved the em dash to "historical" and flagged comma chains; that is why dashes are not a zero-tolerance rule here.
- **humanizer** by blader (MIT): https://github.com/blader/humanizer. The 26 rewrite patterns, compared against our rules, and the weak-alone list (dashes, stacked qualifiers, passive). Its section on arguing with no one (an invented opponent or misconception, then a rebuttal) gave us the idea for the `r2-straw` and `r2-straw-w` rules. The regexes are ours.
- **stop-slop** by Hardik Pandya (MIT): https://github.com/hardikpandya/stop-slop. Its phrase and structure lists (throat-clearing openers, emphasis crutches, meta-commentary, binary contrasts, dramatic fragments), compared against ours.
<!-- no-ai-writing: off -->
- **marketingskills** by Corey Haines (MIT): https://github.com/coreyhaines31/marketingskills/blob/main/skills/copywriting/references/ai-tells.md. Its copy blacklist gave the categories for rules 66-80 (marketing slogans, few-clicks claims, colon reveals, self-narration, tidy closers, fake vulnerability, weasel social proof, hype punctuation). The regexes are our own. Rule 71 (self-narration) uses the three trigger phrases in the Example cell of its Self-narration row word for word ("Here's why this matters.", "This is where it gets interesting.", "The takeaway is simple."; the file as read on 2026-12-13, latest commit on that path 211e93cf9823e52fb7d12075ab9e42ce1bb13ec1). The longer example sentences in `forms.mjs` and under rule 71 in `BAN-LIST.md` ("The takeaway is simple: go early.", "Here's why this matters for the pier.") are our own adaptations that extend a phrase, as are the "that" and "it" variants of the first phrase in the pattern; its MIT notice is reproduced under Licence notices below.
<!-- no-ai-writing: on -->
- **slop-score** by sam-paech (MIT, with a separate licence for one bundled component): https://github.com/sam-paech/slop-score. The idea of cross-sentence negation patterns.
- **vale-ai-tells** by tbhb (MIT): https://github.com/tbhb/vale-ai-tells: consultant-style verbs, pseudo-clefts, mic-drop closers, shell nouns, false exclusivity.
- **unsloppify** by woerndl (MIT): https://github.com/woerndl/unsloppify, and **voices** by jdkato (MIT): https://github.com/jdkato/voices. Rewrite rules and Vale style packs, compared against ours.
- **anti-slop-writing** by adewale (MIT): https://github.com/adewale/anti-slop-writing. parallel same-same-different sentence triplets, hedged symmetry, the look-ahead pivot.
- **watermarks-remover** by guillaumemeyer (MIT): https://github.com/guillaumemeyer/watermarks-remover. The idea of classes of invisible Unicode characters (zero-width, bidi, tag characters, odd spaces) to report and strip, which became `text-invisible`, `invisible.mjs` and `strip-invisible.mjs`. No code taken.
- **Anthropic, Claude system prompts, release notes (Fable 5.1)**: https://platform.claude.com/docs/en/release-notes/system-prompts/claude-fable-5-1. The model is told to avoid words such as "genuinely", "honestly" and "straightforward"; we treat them as tells too.

## Research on AI-text markers

- Kobak et al., "Delving into LLM-assisted writing in biomedical publications through excess vocabulary" (Science Advances 2025): https://arxiv.org/html/2406.07016v5. The over-used word list ("delves" and others) and the finding that most excess words are verbs.
- Reinhart et al., "Do LLMs write like humans?" (PNAS 2025): https://arxiv.org/html/2410.16107v2, with the CMU summary https://www.cmu.edu/news/stories/archives/2025/february/is-it-human-or-is-it-ai. Participial clauses and nominalisations, for the `, highlighting ...` and related rules. We read the summary, not the whole paper.
- Russell, Karpinska and Iyyer, "People who frequently use ChatGPT for writing tasks are accurate and robust detectors of AI-generated text" (ACL 2025): https://arxiv.org/html/2501.15654v2. What expert readers actually use: vocabulary, "not only ... but also", exactly-three lists, formulaic optimistic conclusions; and the human signs that shaped `by-eye.md`.
- van Nuenen, "Voice Under Revision: Large Language Models and the Normalization of Personal Narrative" (arXiv preprint, 2026): https://arxiv.org/html/2604.22142. Machine rewrites have fewer contractions, less first person, more commas and a distanced look-back voice; this is the basis of the contraction, first-person and comma-chain rules.
- Sun et al., "Idiosyncrasies in Large Language Models" (ICML 2025): https://arxiv.org/abs/2502.12150. Per-model habits survive rewording; behind by-eye question 30.
- Morgenstern et al., "Contextuality and Contradictions: Exploring Real-World Identifications of AI-Generated Writing" (arXiv preprint, 2026): https://arxiv.org/html/2611.08704. Text that does not fit its setting reads as machine-written, which is why rules differ by channel.
- Przemysław Czuma, "Em-ergence of the em-dash: a population-level rise in em-dash frequency in medRxiv preprints at the dawn of the large-language-model era" (arXiv preprint, 2026, not peer reviewed; it studies a corpus of medRxiv preprints): https://arxiv.org/abs/2606.29540, and McGill OSS, "Why did LLMs steal our em dashes": https://www.mcgill.ca/oss/article/critical-thinking-student-contributors-technology/why-did-llms-steal-our-em-dashes. The em-dash rate informs the general em-dash WARN. The channel-specific em-dash FAILs (captions, ticket comments, social posts, email subject lines) are editorial policy, not a finding of the research.
- Search Engine Land and PRSA, 2026 reader study: https://searchengineland.com/ai-writing-tics-engagement-study-470051 and https://www.prsa.org/article/which-signs-of-ai-writing-disengage-people-most-APRIL26. "Not only ... but also" and "Conclusion" headers hurt engagement most.
- The Atlantic on the "It's not X, it's Y" tic, via https://aiweekly.co/alerts/atlantic-ais-its-not-x-its-y-tic-proves-hardest-to-shake. Commentary, not a study; the idea that this form is the most persistent.
- TechCrunch, 2025-11-20, on the Wikipedia guide: https://techcrunch.com/2025/11/20/the-best-guide-to-spotting-ai-writing-comes-from-wikipedia/ (read via a summary). "False ranges".
- Fortune, 2026-10-06 (opinion): https://fortune.com/2026/10/06/ai-slop-marketing-ghostwriter-copy/. Social and marketing tells: rhetorical-question openers, short declarative closers, repeated triads.
- Reader-trust studies, read through summaries only: https://ora.ox.ac.uk/objects/uuid:65830edf-2b12-41f6-98e3-5855de38dfdd, https://ideas.darden.virginia.edu/AI-disclosure-dilemma, https://arxiv.org/html/2601.09620v1. Why an undisclosed machine sign costs reader trust.
- AP generative-AI standards, via Nieman Lab: https://www.niemanlab.org/2023/08/not-a-replacement-of-journalists-in-any-way-ap-clarifies-standards-around-generative-ai/. Machine output as unvetted material.
- Trade posts, read through search summaries only (heuristics, not evidence): https://www.trevorlasn.com/blog/linkedin-is-drowning-in-ai-generated-content-slop and https://community.shopify.com/t/how-do-you-keep-ai-written-product-copy-from-sounding-like-ai-plus-a-free-checker-i-built/661690. Social and listing template tells.
- Amazon, product detail page rules: https://sellercentral.amazon.com/help/hub/reference/external/G202024200 (search snippet only; the official text was not confirmed). The idea that listing bullets leave out promotional words; the rule stays a WARN until confirmed.
- Google Search spam policies, scaled content abuse: https://developers.google.com/search/docs/essentials/spam-policies#scaled-content. Why copy reused across many pages is listed as a known limit; no text taken.

## Standards

- **WHATWG HTML Standard**, named character references: https://html.spec.whatwg.org/multipage/named-characters.html. `entities.mjs` holds a compact table derived from the WHATWG list of named character references (a subset of the names and their code points), and implements the decoding rules for text and attributes. Copyright © WHATWG (Apple, Google, Mozilla, Microsoft). Portions of the Standard incorporated into source code are licensed under the BSD 3-Clause License (https://html.spec.whatwg.org/multipage/acknowledgements.html#ipr); the notice and licence text are at the top of `entities.mjs`. No spec prose is copied.

## Not used

Figures we could not trace to a checked source ("71% of shoppers spot AI copy", other forum statistics, unconfirmed marketplace disclosure rules) are not in the rules or docs.

## Licence notices

### marketingskills (rule 71 trigger phrases)

```
MIT License

Copyright (c) 2025 Corey Haines

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

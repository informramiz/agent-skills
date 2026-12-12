# Ban list

Every tell `tells.mjs` checks, grouped. Rule names print as `text-<id>`. The Why column names the source of each rule; the Sources table at the end has the links.

**Levels.** FAIL = send back. WARN = answer it in the done note; counts toward density unless marked "no density". **Density:** distinct WARN phrases per 1,000 words turn into a FAIL at `max(3, ceil(4 x words / 1000))` (Wikipedia: many together is the signal). Pieces under 150 words with more than 3 distinct phrases per 100 words fail at 2. **Zero tolerance (Z):** one hit FAILs in every channel; no override, and the Z mark governs exemption handling (quoted text, URLs, code are still read), not severity: a rule's own row may downgrade named phrases (rule 46: `Absolutely!` and `would you like me to` are non-density WARNs in email and ticket). A WARN that the table lists as "channel X: FAIL" is only escalated there.

**Exemption block.** A doc that quotes tells wraps the quoted lines in `<!-- no-ai-writing: off -->` and `<!-- no-ai-writing: on -->` lines (each alone on its line). The scanner skips what sits between them. Each paired block emits one `text-exempt` at its opening `off` line. The finding is a FAIL by default and a WARN with `--allow-exempt`. An unmatched marker, or a marker comment that spans lines, exits 2. Markers are audited on the raw source before HTML conversion, so they cannot hide. Every table below is wrapped this way, so these docs are checked with `--allow-exempt`. Never use it in copy that publishes.

**Global exemptions** (every rule): text in quotation marks or blockquotes (direct quotes), only when attributed outside the quoted words (in channels that do not render markdown, a `>` line is literal copy: it is scanned and reported under 53, never exempt): (a) the text just before the quote ends with a speech verb and a colon (`said:`, `wrote:`, `says:`, `writes:`, `told us:`, `asked:`; same line, or the line before for a quote that starts its line), or (b) the line just after the quote or block starts with `— ` or `-- ` and a capitalised source (the source line must follow the block outside it: a `> — Source` line inside the block is not attribution). Words inside the quote never count as attribution, and a speech verb in an unrelated sentence does not either. Also skipped by the wording rules: parsed code spans and blocks (in channels that render markdown; elsewhere backticks and fences are copy and are text-53), URLs (any case of scheme) and HTML comments. Not exempt automatically: product, brand and proper names, and legal or required disclosure text. The CLI scans them as submitted, and the by-eye reviewer accounts for wording a platform requires. A quoted source who says "pivotal" is not a tell. Zero-tolerance rules (43, 46, 55, 56, 79 and the r2-70 family) always read inside quotes and URLs; 43, 55, 56 and 79 are also read inside code spans and fences (they scan the text as submitted, before code and URL masking). An unattributed quote is the writer's own copy and is scanned, and so is a submission that is only a quote plus its attribution (a lead-in such as `said:` or a `-- Source` line). The exemption needs prose of the writer's own outside the quotes and attribution: one sentence of four or more words, or two sentences of four words together, anywhere in the text (before, after or around the quote). With less, the quote is the submission and is scanned. Wording rules read the visible text: markdown emphasis, link syntax, blockquote markers, soft line breaks and runs of spaces do not split a phrase, and HTML link text stays inline. HTML href and src values are scanned by text-56 and the non-raw zero-tolerance rules, including text-46.

**Channels:** article (default), docs, script, caption, social, listing, video-meta, email, ticket. Markdown rule 53 applies where markdown does not render (email, listing, caption, social, script, video-meta). Headings (27) FAIL in email, ticket, caption, social, video-meta.

## Id mapping

<!-- no-ai-writing: off -->
| Id range | What it covers |
|---|---|
| 1-65 | the first pattern set (a letter such as `b` marks the softer half of a split pattern) |
| 66-80 | marketing tells, following the categories of the marketingskills ai-tells list; the regexes are our own |
| r2-66 ... r2-90 | the second pattern set, prefixed r2- so its numbers do not clash with 66-80 |
| r2-listing-hype, r2-listing-promo, r2-script-open | channel-specific rules that have no number |
<!-- no-ai-writing: on -->

## 1. Vocabulary and stock phrases

<!-- no-ai-writing: off -->
| Id | Example | Level and channel overrides | Why | Exemptions |
|---|---|---|---|---|
| 1 | delve / delves / delving deeper, delve into the world of / the intricacies, let's delve, testament to (except "testament to the dead", rule 1d) (past-tense "delved deeper" is a bare-delve WARN, 1b) | FAIL | Kobak 2025 (delves 28x), Russell 2025 | none; bare "tapestry" is no longer here, see r2-tapestry |
| 1c | delve into (a literal use is possible: "delved into my coat pocket") | WARN, no density weight | own rule | none |
| 1d | testament to the dead (a memorial can be literal; every other "testament to" stays FAIL in rule 1) | WARN, no density weight | own rule | none |
| 1b | bare delve, delves, delved, delving | WARN | own rule | none; a literal use ("delved under the sink") is possible |
| 2 | underscores, showcasing, highlights the importance | WARN | Wikipedia, Kobak 2025 | "underscore" in code text; a product showcase event |
| 3 | pivotal, crucial, vibrant, robust, seamless, nuanced | WARN | Wikipedia, Kobak 2025, Russell 2025 | "robust" with a stated measure (statistics); docs: individual WARNs stay, but no density FAIL (a setting named `robust`, a physical seam) |
| 4 | foster, garner, bolster, leverage, elevate, empower | WARN (a literal construction use is a plain non-density warning: `elevate` with a physical object and a lifting tool in one sentence, `bolster` with a support material such as cribbing in one clause) | Wikipedia | foster care; finance "leverage" |
| 5 | ever-evolving, the ever-changing landscape, in the realm of, game-changer, beacon of hope (and other abstract nouns) | FAIL | Wikipedia | literal landscape (photography) |
| 5c | in the world of (bare) | WARN, no density ("In the world of insurance, the shed counts..." names a domain; the longer stock forms stay FAIL under rules 1 and 8) | Wikipedia | a literal domain |
| 5b | interplay of / between, deeply rooted, focal point, cornerstone of, navigate the landscape, ever-changing (bare), in the landscape of, indelible mark, beacon of (a literal beacon) | WARN | Wikipedia | a literal cornerstone (a school's, a building's) |
| 6 | quietly, universally, dependable | WARN, no density | Wikipedia (2026 models) | high base rate in human text, so it never fails alone |
| 7 | In today's fast-paced / digital / modern / ever-evolving / ever-changing (whole word; "In today's Everest briefing" passes),  Whether you're a beginner or a pro, look no further | FAIL; in email and ticket the `whether` form inside a direct request question ending in `?` ("can you confirm / check / tell me / let me know whether you're a tenant or a landlord?") is a non-density WARN | Wikipedia, stop-slop | |
| 7b | in an era of / in an age of / in an era where (a literal period is possible: "in an age of volcanic eruptions") | WARN, no density | own rule | a literal historical period |
| 8 | Let's dive in, Before we dive in, Dive into the world of, Let's get right into it, In this video we dive into, In this guide we will, Without further ado | FAIL; docs WARN (`Let's dive in` followed by a count cue - `on three`, `on my count` - with a swimming or diving cue such as goggles, pool, diving board in the same or next two sentences is a non-density WARN; an unqualified invitation stays FAIL) | stop-slop | "deep dive" inside a quoted show name |
| 8b | Let's explore, deep dive, stay tuned | WARN | stop-slop | |
| 8c | bare "diving in", "diving deep" | WARN, no density (can be literal diving) | stop-slop | pools, quarries, dive logs |
| 9 | Let that sink in, Make no mistake (only at a sentence start with punctuation right after, "Make no mistake, ..."), Trust me, | FAIL | stop-slop | |
| 9w | make no mistake (any other position, "make no mistake about the date") | WARN, no density (a plain warning about a fact) | stop-slop, own rule | |
| 10 | truly, genuinely, incredibly, notably, ultimately | WARN | stop-slop, Kobak 2025, Anthropic system prompt | |
| 11 | Additionally, / Furthermore, / Moreover, at a sentence start | WARN, hidden: never shows alone, counts toward density; FAIL at 3+ per 1,000 words. Article: 1,000-word floor (3 hits in a short piece). Every other channel: 2+ hits and 3 per 1,000 at a 500-word floor | Wikipedia; weakened by Wikipedia 2026 revision (a lone transition proves nothing) | |
| 12 | notes that, explains that, emphasizes that | WARN | Russell 2025 | |
<!-- no-ai-writing: on -->

## 2. Sentence patterns

<!-- no-ai-writing: off -->
| Id | Example | Level and channel overrides | Why | Exemptions |
|---|---|---|---|---|
| 13 | It's not just a phone, it's a lifestyle | FAIL | Wikipedia, Russell 2025, Atlantic | direct quotes |
| 13b | not only X but also Y | FAIL (strengthened); docs WARN; listing, email, ticket WARN with no density weight (two clauses can be separate events) | SEL/PRSA study (hurts engagement most) | direct quotes; formal docs |
| 14 | X isn't the problem. Y is. | WARN | stop-slop | |
| 15 | should be seen as X rather than Y, does not by itself | WARN | Wikipedia | |
| 16 | No fluff, no filler, just results | FAIL; ticket WARN with no density weight (a factual incident report: "No heat, no water, just a red light on the meter") | Wikipedia | |
| 17 | fast, reliable, and affordable in most paragraphs | WARN (proxy: more than half the paragraphs hold a triad); no density | Wikipedia, Russell 2025 | real lists of specs; by eye is the main check |
| 18 | From beginners to experts, | WARN | Wikipedia, TechCrunch | numeric, date or place ranges |
| 20 | Here's the kicker, The best part? | FAIL; `Here's the thing` followed by a subject and a literal discovery verb (`I found`, `we picked up`, `she pulled out`) is a non-density WARN; `Here's the thing: ...` stays FAIL | stop-slop | "Here's the thing I found in the pocket of Nan's coat" |
| 20b | Here's how/what/why ...: | WARN | stop-slop | instructional "Here's how to install it:" |
| 21 | So what does this mean? It means | FAIL | stop-slop | |
| 22 | , highlighting its role / , ensuring a seamless | FAIL; WARN in a ticket (a plain maintenance note can carry one such clause); `, highlighting ...` stays FAIL unless the same sentence (before or after the comma; a period after an abbreviation such as Dr. or inside a decimal does not end it) names a writing instrument (marker, pencil, pen, highlighter, crayon) or a light (headlights, lamp, torch, beam, glow, sun): then a plain WARN in every channel (ticket included), never counted toward density | Wikipedia, Reinhart 2025 (2-5x) | |
| 22b | , reflecting / , ensuring / , marking | WARN | Wikipedia, Reinhart 2025 | |
| 23 | serves as a, stands as an | WARN | Wikipedia (copula avoidance); Wikipedia 2026 revision says use "is" | |
| 23b | boasts | WARN; listing FAIL | Wikipedia | |
| 24 | a paragraph that is only "Simple as that."; "Full stop." and "Game over." only as the last nonblank line (an opening or interior label, such as a game caption that starts "Game over.", is not a closer) | FAIL | humanizer, stop-slop | |
| 24b | a paragraph that is only "That's it." | WARN | humanizer | |
| 25 | In a world where, In a world full of | FAIL | humanizer | |
| 25c | At the end of the day | WARN | humanizer, SEL/PRSA study | ordinary in plain speech; it used to be a FAIL |
| 25b | At its core, The truth is, When it comes to | WARN | humanizer | |
| 26 | has sparked conversations about | WARN | Wikipedia | |
| 36 | three sentences in a row start with the same word | WARN, script check; no density | humanizer | recipe steps that all start with a verb |
| 37 | sentence-length spread under 4 words over 10+ sentences | WARN, script check; no density | Wikipedia (2026 models), Wikipedia 2026 revision | speech (script) is still checked |
| r2-66 | The update lands well; the logic holds; earns its place | WARN | vale-ai-tells | literal uses |
| r2-67 | straightforward | WARN | Anthropic system prompt, stop-slop | |
| r2-68 | is identified as, maintains a digital presence | WARN | Wikipedia 2026 revision | registries: "listed as discontinued by Apple" |
| r2-69 | should not be confused with | WARN; caption, listing, social FAIL | Wikipedia 2026 revision | |
| r2-70 | based on the provided text / passage / information / context, according to the given context (not "based on the provided invoice", "the text of the lease", "the passage of the bylaw") | FAIL, Z | Sun 2025 (Claude habit) | |
| r2-71 | more important than ever, the stakes have never been higher | FAIL | vale-ai-tells | |
| r2-72 | It isn't a phone. It's a camera. (past tense only with just / about / luck: "That wasn't a burglar. It was the cat." passes) | FAIL; docs and ticket WARN (a literal correction: "the bracket isn't a handle. It's a stop") | slop-score | direct quotes |
| r2-73 | What makes this work is (a candidate whose sentence ends in a question mark is a real question and is dropped; a period in a decimal number or after Dr, Mr, Mrs, Ms, Prof, St, Jr, Sr does not end the sentence) | WARN; FAIL at 2+ per piece | vale-ai-tells | |
| r2-74 | The result: / The problem? / The takeaway is simple: | FAIL | vale-ai-tells | a table caption or form label |
| r2-75 | That's the difference. / That changes everything. closing a paragraph (the phrase must end its paragraph: a blank line or the end of the text, not a soft-wrapped line) | FAIL; also WARN when over 2 paragraphs (and over 40%) end on a sentence under 6 words (not docs, not script) | vale-ai-tells, Fortune 2026 | |
| r2-76 | Same screen. Same keyboard. Different price. | FAIL; caption WARN, no density (a literal photo caption) | anti-slop-writing | |
| r2-77 | the only guide you'll ever need, what nobody tells you | FAIL; video-meta title line WARN; bare "the secret to" is a non-density WARN in article, docs, email and ticket | vale-ai-tells, trade posts | |
| r2-78 | Here are three reasons. It comes down to one thing. | WARN; FAIL at 2+ per piece; off when the headline promises the count ("7 ways ...") | vale-ai-tells | numbered listicles |
| r2-79 | Then everything changed. Plot twist: | FAIL | vale-ai-tells, Fortune 2026 | |
| r2-80 | Looking ahead, X is poised to play a pivotal role | FAIL | anti-slop-writing | |
| r2-81 | Each has its place. It depends on your needs. | WARN; article FAIL when the piece is a review, comparison or roundup (the reader came for a pick) | anti-slop-writing | |
| r2-82 | the first sentence is "Ever wondered why ...?" (a heading above it never hides it; "Have you ever tried ...?" is a WARN) | FAIL; email, ticket WARN | Fortune 2026 | other opening questions: by eye |
| r2-87 | Looking back, the experience proved | WARN | van Nuenen 2026 | |
<!-- no-ai-writing: on -->

## 3. Structure

<!-- no-ai-writing: off -->
| Id | Example | Level and channel overrides | Why | Exemptions |
|---|---|---|---|---|
| 27 | a heading in an email, ticket, caption, social post or video description | FAIL (a real `<h1>`-`<h6>` opening tag in Markdown counts; `<h2>` inside a quoted attribute value, such as `title="<h2>"`, is not a tag; `<h2>` in a Markdown link title, angle-bracket destination or reference definition is link metadata and does not count; an ATX heading inside a list item or blockquote counts; so does a Setext heading inside a blockquote, read after its `>` markers, when both rows share the quote depth; so does a Setext heading inside a list item, whose underline is indented to the item's content column; a row inside a quoted attribute value of an ordinary HTML tag, such as `<div title="a` + newline + `# Setup">`, is attribute text, never a heading) | Wikipedia, humanizer; style rule | |
| 28 | "- **Speed:** It's fast." on most bullets | FAIL at 3+ bullets when all of them are generic bold-header bullets, or at 4+ when 60%+ are; WARN otherwise; no density. A currency amount exempts any bullet; a digit or name exempts only short label-and-value fragments (under 8 words after the label, and not ending in . ! or ? once trailing inline markup is trimmed), never full sentences; a value that is wholly numeric or a number plus one unit word ("4811.", "30 seconds.", "3.", one optional final period, paired inline markup stripped) is a fact even with its period, while a value with prose keeps the exclusion; on an identity or location label (Owner, Contact, Office, Location, Author, Maintainer, Address, City, Team, Lead, Reviewer, Region, Site) a whole value of 1 to 3 capitalised name tokens ("- **Owner:** Asha") is also a fact; the check reads inline-code values in their source form ("- **Inlet:** `inlet-17.csv`" is a fact bullet like the plain filename) | Wikipedia | label-and-value fact lists ("- **Price:** $147.99") are data, not the tell |
| 29 | bold spans through prose, over 2 per 300 words | WARN; no density | Wikipedia, humanizer | |
| 30 | more than half the lines are list items (article, 12+ lines) | WARN; no density | Wikipedia | step-by-step setup guides |
| 31 | In conclusion, a "Conclusion" or "Key takeaways" heading, The future looks bright | FAIL (the closing heading label is compared without ATX markers and paired emphasis, so `## **Final verdict**` counts; a real `<h1>`-`<h6>` block in Markdown is a heading, compared by its rendered label, so `<h2>Final verdict</h2>` counts; link syntax is removed from the label, so `## Final [verdict](/rules)` counts; a tag-shaped string inside another tag's attribute value is not a heading; a heading inside a blockquote or list item counts, ATX or Setext, so `> ## Final verdict` as the closing heading fails) | Wikipedia, Russell 2025, SEL/PRSA study | |
| 31b | Overall, | WARN | Wikipedia | |
| 31c | a closing "Final verdict" heading | FAIL when the piece is not a review; WARN in a review | Wikipedia 2026 revision | |
| 32 | Despite these challenges, "Future outlook" heading | FAIL | Wikipedia | |
| 35 | The table below compares, This guide covers | WARN; docs off | humanizer, stop-slop | |
| 51 | Title Case heading (a style rule: sentence case) | WARN; no density. Known false positive: headings built from product names ("Notion vs Obsidian: Which Is Right for You?"); read the WARN, don't rewrite brand names to lowercase | Wikipedia, humanizer; weakened by Wikipedia 2026 revision | proper nouns, product names |
| 54 | curly and straight quotes in one text | WARN; no density | Wikipedia; weakened by Wikipedia 2026 revision | code |
| 80 | three bullets in a row open with the same word | WARN at the first bullet of the run; no density | marketingskills | a parts list that repeats a noun |
| r2-88 | "Awards and recognition", "Legacy and impact" heading | WARN | Wikipedia 2026 revision | |
| r2-89 | a closing "Agree?" / "Thoughts?" line (a trailing emoji still counts) | FAIL in social, caption; WARN elsewhere. Also WARN for broetry: social, 150+ words, 70%+ of paragraphs one sentence | Fortune 2026, trade posts | |
| r2-90 | one template across listings | WARN, no density, when one listing has 3+ bullets with the same two leading words or the same first word (a parts list repeats its material); FAIL when (batch of 4+) over 20% of listings open with the same five words | trade posts; also Google's scaled-content rule | |
<!-- no-ai-writing: on -->

By eye only (no mechanical test): 33 symmetric sections, 34 heading repeated as the first sentence, 42 over-explaining, 62 no first-hand detail, 63 homogeneous quotes, 64 elegant variation. Dropped: 49 lazy absolutes.

## 4. Padding and hedging

<!-- no-ai-writing: off -->
| Id | Example | Level and channel overrides | Why | Exemptions |
|---|---|---|---|---|
| 38 | It's important to note that, it's worth noting | FAIL; docs WARN; the `remember` and `noting` forms are a non-density WARN in email and ticket | Wikipedia; own rule | a plain pointer in a ticket |
| 38b | It is important to (other verbs) | WARN | Wikipedia | |
| 38c | It's important to mention / worth mentioning | WARN, no density (can be a concrete reminder in personal mail) | Wikipedia | |
| 39 | While specific details are limited, based on available information / sources, records / sources / data ... are not widely available | FAIL | Wikipedia | |
| 39c | a bare "not widely available" (replacement parts, stock) | WARN, no density weight | own rule | "Replacement valves are not widely available; I found a pair at Lyle's" |
| 39b | based on (the) available data (can name a real measurement) | WARN, no density weight | own rule | a sentence that names the measurement and the gap |
| 40 | could potentially, may possibly | FAIL for potentially and arguably; possibly and perhaps WARN; docs WARN; no density weight | humanizer | |
| 41 | generally speaking, a variety of factors | WARN | humanizer | |
| 43 | As an AI language model, as an AI assistant, as an AI, (bare, before punctuation or end of line), as of my last update | FAIL, Z (a list marker (`-`, `+`, `*`, `•`, `1.` or `1)`, then a space) before the phrase is a line start, on any line; the punctuation or line-end form needs a sentence or line start, a capital "As", or a first-person predicate right before it ("I work as"), or, mid-sentence, a comma, an opening parenthesis or an opening word ("Sure", "Well", "Honestly", ...) before the phrase and a first-person subject (I, I'm, I've, my, me) right after its closing comma ("Sure, as an AI language model, I cannot browse." fails; "It ships as an AI assistant, which you can turn off." passes); "The new service works as an AI assistant." is a role description and passes; "As an AI engineer, ..." and "As an AI model developer, ..." are not self-references (a phrase at a line end counts, also when it closes an inline code span, unless the next line starts lowercase, and only with the same context as the main form (a sentence or line start, a capital "As" after an opening quote, or a first-person predicate: "The new service works as an AI assistant" then a new line passes, "As an AI assistant" alone on a line fails); a lowercase first-person question opener - "how can I", "how may I", "what can I" - is a chatbot reply, not a wrapped sentence): the first-person identity form (also alone at a line end, read on the line-preserving stream: "I am an AI assistant" then "How can I help?" fails, while a lowercase next line is a wrapped sentence and passes) "I am an AI language model and cannot browse." / "I'm an AI assistant, so I can't browse." fails (an AI noun after I am/I'm, then punctuation, line end, or and/so/but/trained/built...; "He is an AI language model researcher." and "Our tool is an AI assistant for nurses." pass); the model-noun forms need a following comma, full stop, end of line, first-person "I"/"I'm", or a non-modal verb such as "is", "trained"; a modal ("as an AI assistant can render it") is third-person documentation and passes; a verb continuation ("is", "was", "trained", ...) needs a sentence start, a capital "As" right after an opening quote or backtick, a capital "As" mid-clause only when a comma and I/my/me follow the phrase (a title-case book title "Working As an AI Assistant" passes), or "work/act/serve as" before it, so "I checked the output, as an AI language model is likely to miss that error." passes) | Wikipedia | |
| 43b | I don't / do not have (access to) real-time (a person can say it: "I don't have real-time access to the freezer log") | WARN, no density | own rule | a human access limitation |
<!-- no-ai-writing: on -->

## 5. Tone

<!-- no-ai-writing: off -->
| Id | Example | Level and channel overrides | Why | Exemptions |
|---|---|---|---|---|
| 44 | nestled, breathtaking, world-class, unparalleled | FAIL; caption, listing, social WARN | Wikipedia | |
| 44b | in the heart of, must-have | WARN | Wikipedia | |
| 45 | plays a pivotal role, marks a key milestone, setting the stage for | FAIL | Wikipedia | |
| 46 | Great question! Certainly! I hope this helps, would you like me to | FAIL, Z; "great question" only as a whole reply at a sentence or line start ("Great question!", also when it follows a Markdown heading prefix: "## Great question!"), not a mention ("asked a great question about"); "would you like me to", standalone "Absolutely!" and "you're absolutely right" (a personal correction), and "Great question, Jo." or "Great question, Jo, I left ..." (a named reply; the comma form needs a personal pronoun next): email, ticket WARN with no density weight (a specific offer or a plain personal reply), FAIL elsewhere; "Great question" is also read at a physical line start and after a Markdown list marker (`- ` or `1. `), so a `Subject:` line above it does not hide it; in email and ticket "I hope this finds you well" followed by "after" or "apart from" (a specific event) is the same WARN, the standalone greeting stays FAIL; terminal "I hope this helps" (punctuated or not) is a FAIL in every channel, email and ticket included, even after a concrete sentence: a deliberate call. Writers delete the sentence; the false positive on a rare human email is accepted | Wikipedia, humanizer | |
| 46d | Sure! Here is ..., Sure, here is ..., Certainly! Here ..., Absolutely, here are ..., Of course! ..., Of course, here is ..., at the start of the text or of a line | FAIL, Z, every channel ("Sure", "Certainly" and "Absolutely" need "here is", "here are", "here's" or "here you go" after them; "Of course" needs the exclamation mark or ", here") | own rule | "Sure, the shop opens at nine.", "Of course the bus was late again." |
| 46e | Here is a short article about bread: (the opening line of the text introduces the answer: Here is or Here's, then a, an or the, a noun phrase, about, on or for, and a colon) | FAIL, Z (only the opening line; the same words mid-text are ordinary) | own rule | |
| 46f | I'm sorry, but I can't help with that. / I can't assist with that. at the start of a line, ending the sentence | FAIL, Z, every channel | own rule | "I'm sorry I missed your call yesterday." |
| 46c | I'd be happy to (alone) | WARN, no density (an ordinary personal commitment) | Anthropic system prompt | "I'd be happy to pick up Niko" |
| 46b | Let me know if you'd like, happy to help, feel free to ask | FAIL; email, ticket, docs WARN (normal human mail; a docs pointer to a channel) | Wikipedia, Morgenstern 2026 | |
| 47 | We apologize for any inconvenience, rest assured | WARN; ticket FAIL (must sound like a person) | Wikipedia | |
| 48 | The data tells us, speak for themselves | WARN | stop-slop | |
| 50 | Honestly, / To be honest, | WARN | stop-slop, Anthropic system prompt | |
| r2-86 | delightful, frustrating, a joy to, satisfying | WARN | van Nuenen 2026 | |
<!-- no-ai-writing: on -->

## 6. Formatting

<!-- no-ai-writing: off -->
| Id | Example | Level and channel overrides | Why | Exemptions |
|---|---|---|---|---|
| 19 | " — " as the all-purpose connector | WARN at 2+ dashes and over 1 per 150 words (counts toward density outside articles); FAIL for any em dash, spaced or not, in a caption, ticket comment or social post (only a final-line sign-off after copy is exempt), and for any em dash in an email subject line (a style rule, not an AI tell: it stays a FAIL, and the message says so). A line that is only a sign-off, "— " followed by a name of 1 to 3 capitalised words ("— Sam", "—Sam Lee"), is exempt in those channels; a dash mid-sentence still FAILs. The old paragraph-average FAIL is gone | Wikipedia, em-dash preprint, McGill OSS; weakened by Wikipedia 2026 revision, SEL/PRSA study | quotes; ranges with an en dash; a few dashes in a long piece are normal |
| 52 | an emoji used as a bullet or heading: a Markdown heading that starts with an emoji, a list item whose marker is followed by an emoji, or two or more consecutive lines that each start with an emoji; a single prose line that opens with an emoji is not reported | FAIL; caption, listing, social, video-meta WARN | Wikipedia, humanizer | A text status mark (✓ or ✗, then a space and Passed, Failed, Pass, Fail, OK, Done, Skipped or Missing) at line start is exempt in every channel; ✅ is not. |
| 52b | sparkle, rocket, bulb, fire, check, pointer emoji | FAIL; caption, listing, social, video-meta WARN | Wikipedia | |
| 53 | `**bold**`, `##`, `[text](url)` and inline `code` backticks in a channel that does not render markdown | FAIL (reported alongside any other rule that hits the same text; paired `*x*` / `_x_` emphasis opens after whitespace, start of text or punctuation, including an em dash, and closes before whitespace, end of text or punctuation; `2*3`, `file_name`, a path or a glob such as `lib/*.js` or `**/staging/**` are not emphasis; `**` with a digit or identifier on both sides is an exponent operator and neither opens nor closes bold, so `2**3 and 4**2` passes) | Wikipedia | |
| 55 | [Your Name], [Insert link], [paste link here] (also when soft-wrapped over two lines), an empty or placeholder `[Source: ]` / `[Source: insert credit.]`, INSERT_SOURCE_URL, 2025-XX-XX | FAIL, Z | Wikipedia | a bare `[Add]` button label (an `add` placeholder needs an operand: `[Add your name]`), `[[link: x]]` CMS shortcodes, `[text](url)` links, a completed credit such as `[Source: Dad's slide box, sleeve 4.]` |
| 55b | [citation needed], Lorem ipsum | FAIL, Z (not read inside code, so an HTML snippet in a tutorial is fine) | own rule | |
| 55c | a line that is only TODO or TBD, or starts with `TODO:` (upper case, at the start of a line or list item) | FAIL, Z (not read inside code) | own rule | "the TODO list app" in a sentence, lower-case "todo" |
| 56 | utm_source=chatgpt.com, oai_citation, bare turn1view2 (every explicit destination (inline, reference definition, autolink, HTML href) is matched as a whole value, so a trailing period inside it is part of the value; a bare URL is not; the utm_source and referrer values are read whole, to `&`, `#` or the URL end, so `utm_source=openai-workshop`, `openai+workshop`, `openai%20workshop` and `chatgpt.community` do not fire; `utm_source` must be an exact top-level query key (an apostrophe inside a value, `?x=O'Brien&utm_source=openai`, does not end the URL): the query is the text after the URL's first `?` and before any `#`, keys are split on `&`, so path text (`/archive&utm_source=openai`) and a second `?` inside another key's value (`?next=/a?utm_source=openai`) do not fire; it sits after `?` or `&` and before any `#` (a `?utm_source=openai` that follows a `#` fragment is not a query and does not fire, for bare URLs and explicit destinations; a real query parameter before the `#` still does), so `old-utm_source=openai` and `note=utm_source=openai` do not fire (and `referrer=grok.com` is a real query key too, so `?next=referrer=grok.com` does not); a trailing sentence period after a bare URL still does, but inside an explicit Markdown `(...)` or HTML attribute destination `openai.` is the whole value and does not fire) | FAIL, Z | Wikipedia | a Markdown link title (`[g](url "turn1view2")`), including a title that contains tag text such as `<a href='...?utm_source=openai'>` (an `<a>` inside another tag's attribute value is not a destination either); an anchor-shaped string or a tracking query inside any attribute value other than `href`, `src` or `srcset` (a `title` tooltip) is attribute text, not a URL; a trace in the destination still fails, and citation residue (`oai_citation`, `turn1view2`) is read raw even in a tooltip |
| 57 | data-driven, cutting-edge, best-in-class | WARN | humanizer | |
| 77 | !! or ?! | FAIL; in docs exactly two `!` attached to an integer are notation and pass when the same sentence names "double factorial" before or after it (after it, a comma may follow the marks: "Use 7!!, the double factorial of 7"; "Done!! with the double factorial" still fails because no integer precedes the marks) (three or more marks, or prose like "The board reads 9!!", still FAIL); in docs exactly two `?` are notation when the same sentence names them the "nullish coalescing operator" ("the nullish coalescing operator is ??"; "Does this work??" still FAILs) | marketingskills | |
| 77b | a single ! | WARN, no density; caption, social, email off | marketingskills | |
| 78 | unicode bold or italic letters | FAIL; in docs an isolated mathematical letter with optional Unicode sub/superscript digits, bounded by non-word characters (`(𝑥₁, 𝑦₂)`), passes; styled runs and letters glued to prose still fail | marketingskills | |
| 79 | [NEED: ...], [TODO], [TBD] | FAIL, Z (also read inside code) | marketingskills | |
<!-- no-ai-writing: on -->

## 7. Content

<!-- no-ai-writing: off -->
| Id | Example | Level and channel overrides | Why | Exemptions |
|---|---|---|---|---|
| 58 | Experts say, Studies show | WARN | Wikipedia, humanizer | the same sentence names and links the source |
| 59 | featured in multiple outlets, garnered attention | WARN | Wikipedia | |
| 60 | maintains a low profile | WARN | Wikipedia | |
| 61 | a 60+ word paragraph with no digit, name, date or place | WARN, script check; no density | Wikipedia, Russell 2025 | |
| 65 | Elara, Sarah Chen, Dr. Chen | WARN | Russell 2025 | real people |
<!-- no-ai-writing: on -->

## 8. Marketing

<!-- no-ai-writing: off -->
| Id | Example | Level and channel overrides | Why | Exemptions |
|---|---|---|---|---|
| 66 | Unleash your, Transform the way you, X, reimagined | FAIL | marketingskills | |
| 66b | Say goodbye to, say hello to | FAIL in listing, caption, social, video-meta; WARN (no density) elsewhere, and in every channel when a possessive and a kinship noun follow ("say hello to my sister"), or a capitalised name (optionally after Mr, Mrs, Ms, Mx, Dr or Prof) and "for me/us" ("say hello to Priya for me"), or a capitalised name then a sentence end and a He/She sentence ("Say hello to Miso. He stole a sausage.", also She or They), also with an "if"/"when" clause before the sentence end ("Say hello to Nora if you pass the allotments. She will be the one with the red flask."), or a capitalised name followed in the same sentence by "if ... him/her/them" or "when you see/meet/run into him/her/them", also at the end of the input ("Say hello to Ruth when you see her at the stall."; "Say hello to easier mornings." still fails), or a first-person action, or a third-person subject with a movement verb (came, went, ran, walked, drove, stopped), right before it that ends in "to" and a capitalised name after it ("I stopped at Bay 3 to say goodbye to Nora.", "Mum came to say goodbye to Élodie at the ferry."; a standalone "Say goodbye to high bills." still fails) | marketingskills; own rule | a literal farewell or introduction is ordinary prose |
| 67 | effortless, in just a few clicks, all-in-one | WARN | marketingskills | |
| 68 | paradigm, synergy, myriad, utilize, holistic, innovative, ecosystem | WARN | marketingskills | |
| 69 | deeply, significantly | WARN | marketingskills | |
| 70 | The secret: / The key: | WARN | marketingskills | |
| 71 | This is where it gets interesting. / The takeaway is simple: go early. / Here's why this matters for the pier. | FAIL | marketingskills | |
| 72 | You deserve better. Starts today. | WARN | marketingskills | |
| 73 | I'll be honest, we get it | WARN; email, caption, social FAIL | marketingskills | |
| 74 | Trusted by thousands | FAIL | marketingskills | proven with a named, sourced count |
| 75 | Our platform enables | WARN | marketingskills | |
| 76 | Think of it as, Imagine a world | WARN | marketingskills | |
| r2-listing-hype | Experience the ultimate / Discover the / Introducing your | FAIL, listing only | trade posts | |
| r2-listing-promo | best seller, #1, free shipping, limited time, guaranteed | WARN, listing only (the Amazon rule is unconfirmed against the platform's official text) | Amazon rules | |
<!-- no-ai-writing: on -->

## 8b. Friendly-copy recall

Phrases a careful human writer uses often stay WARN and count toward density. FAIL is for stock combinations and for the channel where the phrase is the tell.

<!-- no-ai-writing: off -->
| Id | Example | Level and channel overrides | Why | Exemptions |
|---|---|---|---|---|
| r2-gift | add a touch of charm, lovingly made, beautifully handcrafted | FAIL | own rule | |
| r2-gift2 | perfect gift for your loved ones, with care and attention to detail | FAIL | own rule | |
| r2-gift-w | handmade with love, beautifully made, attention to detail, perfect gift for her | WARN | own rule; sellers write these honestly | |
| r2-howto | follow these simple steps, by following these steps, you'll ensure | FAIL | own rule | |
| r2-howto-w | follow these steps, to get started, an extra layer of security, navigate to the X to access | WARN | own rule; common in real docs | |
| r2-cap | nature never fails to amaze, there's something truly special about | FAIL; caption, social, video-meta, listing | own rule | |
| r2-cap-magic | Golden hour magic followed by a sparkle emoji | FAIL; same channels | own rule | |
| r2-cap-w | there's something special about, dip below the horizon | WARN | own rule | |
| r2-hashtags | 4+ hashtags at the end of a line (Unicode letters, digits and marks count; one-letter tags too) | WARN; caption, social | own rule | |
| r2-filler | we hope this email finds you well, discover the difference, just for you, explore everything | FAIL | own rule | |
| r2-announce | I'm thrilled to announce, we're excited to share | WARN; social, email FAIL; `share` followed by a literal transport or seating object (a taxi, a ride, the driving, a bench) is a non-density WARN in every channel; the news form and `announce` stay FAIL | own rule | "I'm delighted to share a taxi with Jo" |
| r2-offer | don't miss out, we've got you covered | WARN; email, social, caption, listing, video-meta FAIL | own rule | |
| r2-whether | Whether you're looking to X or Y | WARN; email, script, video-meta, social, caption, listing FAIL (rule 7 already FAILs the "a X or a Y" form everywhere); in email and ticket a direct request question ("can you confirm / check / tell me / let me know / ask Tom whether you're taking the van or the trailer?"; `ask` plus a short recipient phrase) is a non-density WARN | own rule | |
| r2-social | Reflecting on this journey, Here are 3 key lessons | FAIL; social, caption | own rule | |
| r2-comments | Let me know in the comments | WARN (social, caption FAIL through r2-social) | own rule | |
| r2-contrarian | Most people think X. They're wrong. | FAIL | own rule | |
| r2-straw | arguing with no one: an unnamed straw opinion ("some might say / would argue", "you might think / be thinking / be wondering", "it's easy to think", "many people believe") and a rebuttal in the next sentence (But, However, In reality, Actually, That's a myth, They'd be wrong, It is not, It isn't, The truth is) | FAIL; docs WARN. "You might think of it as" is not a straw opinion | humanizer | "Some readers asked whether the case fits the S24. It does, with a 1 mm gap." |
| r2-straw-w | the straw opinion alone | WARN, every channel | own rule | "You might need a USB-C adapter for older Macs." |
| invisible | invisible Unicode read on the source before normalization: U+200B, U+2060, U+2061-2064 (invisible math operators), U+206A-206F (deprecated format controls), U+180E, U+3164 and U+FFA0 (Hangul fillers), U+FFF9-FFFB (interlinear annotation controls), U+FFFC, U+17B4 and U+17B5 (Khmer inherent vowels), U+FEFF in the decoded text (after the file's own BOM is consumed), bidi controls U+202A-202E and U+2066-2069, U+200E, U+200F and U+061C, U+034F (outside Hebrew, Arabic, Syriac and Thaana text), U+2800 (outside Braille), U+115F and U+1160 (outside Hangul), control characters (C0 and C1 except tab, newline and carriage return, so ESC, U+0085 and DEL are included), tag characters outside an England, Scotland or Wales flag sequence, U+200D outside an emoji ZWJ sequence or joining-script word, U+200C outside Arabic, Persian, Urdu and Indic letters (reported as `text-invisible`, one finding per character with its code point and line) | FAIL; soft hyphen U+00AD and odd spaces U+2000-200A, U+205F, U+3000 WARN; same level in every channel; code, comments, `<script>`, `<style>`, `<pre>` and `<code>` are scanned too, and only an approved exemption block is skipped; not reported: a direction mark (U+200E, U+200F, U+061C) between RTL text and Latin text, digits or punctuation, or at the end or start of a line of RTL text (removing it moves the closing punctuation on screen), U+200B inside Thai, Lao, Khmer and Myanmar words; NBSP, narrow NBSP, the file's own leading BOM (a second one is reported) and variation selectors are ignored; `strip-invisible.mjs` removes them | watermarks-remover | an emoji family, the England flag, Urdu with ZWNJ, `10 km` with a no-break space |
| r2-clerk | thank you for reaching out, please don't hesitate to, please allow 3-5 days, it appears that | WARN | own rule; human agents write these | |
| r2-clerk-f | I understand how frustrating, we're here to help | WARN; ticket, email FAIL | own rule | |
| r2-review | a stellar choice, delivers an immersive experience | FAIL | own rule | |
| r2-review-w | highly recommended, immersive experience, anyone seeking, top-tier | WARN | own rule | |
| r2-vocab | backbone of, is essential for, never be an afterthought, from a challenge into an opportunity, powerful workflow | WARN | own rule | |
| r2-caps | ALL-CAPS label on most bullets ("PREMIUM SOUND:", "ALL-DAY BATTERY:") | FAIL at 60%+ of 3+ bullets, any channel but docs (count rule, no density); a bullet whose whole value is a stock identifier ("STOCK NUMBER: 4128"), a pickup place ("PICKUP ONLY: Gate 3") or a bare money amount ("CASH PRICE: 25 dollars") is a fact and does not count; so does MODEL, SERIAL, SKU or PART NUMBER with one alphanumeric-hyphen token containing a digit ("MODEL: IC-M25", "SERIAL: 6300-A7"), one optional final period straight after the identifier ("SERIAL: AX8-701."); so does COLOR/COLOUR, MATERIAL or ORIGIN with a value of 1 to 3 plain words, Unicode letters included, one optional final period ("COLOUR: Navy blue", "ORIGIN: Côte d’Ivoire", "MATERIAL: Linen."), keyed to the label | own rule | docs "NOTE:" bullets |
| r2-list-fx | experience crystal-clear, brings your music to life, hassle-free experience, ergonomically designed, always here to help | WARN; listing FAIL | own rule | |
| r2-list-fx3 | perfect for Gym, Travel and Everyday (can be a concrete list of uses) | WARN; no density | own rule | |
| r2-list-fx2 | so you can stay, dedicated support team, immersive sound, crystal-clear audio, worry-free | WARN | own rule; careful sellers use these | |
| r2-cap2b | nothing beats (bare) | WARN; no density | own rule | |
| r2-cap2 | appreciate the little things, grateful for days like, tell us below, what's your perfect X?, "Sunday vibes", "X vibes only" | WARN; caption, social, video-meta FAIL | own rule | |
| r2-cap3 | slow down and appreciate, living my best life, life's little things | WARN | own rule | |
| r2-emoji3 | three or more emoji in one post (whole emoji sequences: a flag or a family counts once). One input is one post (blank lines do not reset the count); only a line that starts with a platform label and a colon (`Instagram:`, `Facebook:`, `Threads:`, `X:`, `TikTok:`, `LinkedIn:`, `Pinterest:`; the label must start the line; any other label, `Platform: Instagram` included, does not split) starts a new post, so a labelled multi-post caption file counts each post alone and every over-limit post gets its own finding (one per post) | FAIL; caption, social | style rule: at most 2 emoji | |
| r2-hashtags5 | 6 or more hashtags in a row, anywhere in a line (over Instagram's 5 cap) | FAIL; caption, social. Up to 5 SEO-chosen tags is a common format, so 4-5 only WARN through r2-hashtags (no density); answer the WARN with the reason the tags were chosen | own rule | |
| r2-bait | follow me for more, like and retweet if, like and share if, drop a emoji below, drop it in the comments, smash that like button, don't forget to like and subscribe, don't forget (or make sure) to hit the notification bell or the like, follow or subscribe button (not "hit the switch"), hit the notification bell, watch until the end | FAIL | own rule | |
| r2-thread | Here's what 10 years of X taught me, most people get X wrong, X is your greatest asset, X is a superpower, success isn't a destination, it's a journey, the bottom line? | FAIL; social, caption, video-meta, script, article | own rule | |
| r2-ytdesc | is it worth upgrading?, in this in-depth review, we take a closer look at, make an informed decision, brings a lot to the table, live up to the hype | WARN; FAIL in video-meta, script | own rule | |
| r2-li | I've learned one thing:, one lesson I've learned:, what's the biggest lesson your career has taught you? | WARN; FAIL in social | own rule | |
| r2-thread-w | thread emoji, consistency beats intensity, compound over time, taught me about (case-insensitive, so a sentence-initial "Small daily habits ..." matches) | WARN | own rule | |
| r2-blurb | web of lies, edge of your seat, heart-pounding, gripping thriller, must confront her past, one woman must, uncover a secret that will change everything, page-turner | WARN; listing FAIL (book blurbs live in the listing channel) | own rule | |
| r2-cta-buy | grab your copy, order today | WARN; listing, caption, social FAIL | own rule | |
| r2-fans | perfect for fans of | WARN | own rule; real comp titles | |
| r2-compare | the choice depends on your needs, if you value X, Y is the better choice | WARN; article FAIL when the piece is a review or comparison | own rule | |
| r2-compare2 | stand out as two of the most popular, may be the way to go, a favorite among power users, which is right for you? | WARN; article FAIL | own rule | |
| r2-news | it remains to be seen, one thing is clear, doubling down on, more X and Y than ever before, reshape the competitive landscape | FAIL; article, social, email, video-meta | own rule | |
| r2-tapestry | a tapestry of, a rich tapestry of (figurative) | WARN | own rule | a literal tapestry, or a proper name such as the Tapestry quartet (a reviewer judges names; the scanner has no name list) |
| r2-b3-diff | make a meaningful / real / big difference | WARN; off in docs, ticket | own rule | a measured difference |
| r2-b3-teaser | does more than you might think; the next time you hear X, you'll know; see how a single X can | WARN; script, video-meta, social, caption, article, listing | own rule | |
| r2-b3-preview | along the way, we'll | WARN; script, video-meta, social, article | own rule | |
| r2-b3-remind | is a reminder that sometimes / the simplest things | WARN; caption, social, video-meta, article, listing | own rule | |
| r2-b3-slogan | a small idea with a big impact; let the X begin | WARN; social, caption, video-meta, article, listing, email | own rule | |
| r2-b3-listing | give your X a home; an easy addition to any X | WARN; listing, social, caption, article | own rule | |
| r2-b3-mail | we're writing to let you know; we appreciate your flexibility | WARN; email, ticket | own rule | |
| text-exempt | a paired no-ai-writing off/on block in the scanned text | one finding per paired block, at the opening `off` line (the `on` line gets none): FAIL; WARN with `--allow-exempt`; no density (not a rule in tells.mjs; the scanner and CLI add it). An unmatched or malformed marker exits 2 | own rule | docs that quote tells |
<!-- no-ai-writing: on -->

## 9. Rhythm and voice (count rules)

<!-- no-ai-writing: off -->
| Id | Test | Level and channel overrides | Why | Exemptions |
|---|---|---|---|---|
| r2-83 | contractions per 100 words: article, caption, video-meta below 1.0 from 300 words; email, ticket and social below 1.0 from 80 words (social also below 0.3 FAIL); script below 2.0 from 80 words | Article, caption, video-meta: WARN, no density (an article FAIL at 0.5 was dropped, because formal deal copy has few contractions). Script (below 0.5) and social (below 0.3): FAIL, from 80 words; WARN above that. A script FAIL also needs at least 3 recognised contraction opportunities or at least 2 `I`/`we` words; without them a rate under 2.0 is a WARN. Email and ticket: WARN only (a plain, correct email can have no contractions) (a plain, correct comment can have no contractions). Not applied to docs or listing. | van Nuenen 2026 | legal text, formal news and deal copy |
| r2-84 | no I / we / my / our in a 300+ word review, test or how-to | WARN, no density (article, script, email) | van Nuenen 2026; ties to rule 62 | pieces where the brief gives no first-hand data: write "the brief has none" in the done note, never invent it |
| r2-85 | over 25% of sentences carry 4+ commas (8+ sentences) | WARN, no density | Wikipedia 2026 revision, van Nuenen 2026 | real spec lists |
<!-- no-ai-writing: on -->

## 10. Surface-specific (summary of the channel columns)

<!-- no-ai-writing: off -->
| Channel | Extra FAIL | Relaxed |
|---|---|---|
| article | 13b, 31, r2-70, r2-71, r2-75, r2-79; r2-81 in a review | r2-78 off under a numbered headline |
| docs | same as article | 8, 13b, 38 WARN; 35 off; no contraction rule |
| script | r2-script-open inside the first 75 words (about 30 s); r2-79; r2-77; markdown; r2-83 below 0.5 | fragments and contractions are normal; r2-83 WARN floor is 2.0 |
| caption, social | r2-82, r2-89 closer, 27, 53, 19 (caption, social), r2-69, 73, r2-cap, r2-social | emoji WARN; single `!` off |
| listing | r2-listing-hype, r2-90, 23b, r2-69, 53 | puffery and emoji WARN; r2-listing-promo WARN |
| video-meta | 53, 27, r2-77 in the description | r2-77 in the title WARN; emoji WARN |
| email, ticket | 46, 27, 19 (ticket, and subject lines), 47 (ticket) | 46b WARN; 13b WARN with no density weight; "Thanks" and "Let me know" are fine |
<!-- no-ai-writing: on -->

## Sources

Names in the Why column. "own rule" means we wrote the rule from our own testing with invented samples. Full credits, with what each source gave us, are in [CREDITS.md](CREDITS.md). No source's text or code is copied.

<!-- no-ai-writing: off -->
| Name | Link |
|---|---|
| Wikipedia, Wikipedia 2026 revision | https://en.wikipedia.org/wiki/Wikipedia:Signs_of_AI_writing (read Dec 2026) |
| Kobak 2025 | https://arxiv.org/html/2406.07016v5 |
| Reinhart 2025 | https://arxiv.org/html/2410.16107v2 (summary: https://www.cmu.edu/news/stories/archives/2025/february/is-it-human-or-is-it-ai) |
| Russell 2025 | https://arxiv.org/html/2501.15654v2 |
| em-dash preprint | https://arxiv.org/pdf/2606.29540 (not peer reviewed) |
| McGill OSS | https://www.mcgill.ca/oss/article/critical-thinking-student-contributors-technology/why-did-llms-steal-our-em-dashes |
| humanizer | https://github.com/blader/humanizer |
| stop-slop | https://github.com/hardikpandya/stop-slop |
| Atlantic | via https://aiweekly.co/alerts/atlantic-ais-its-not-x-its-y-tic-proves-hardest-to-shake |
| TechCrunch | https://techcrunch.com/2025/11/20/the-best-guide-to-spotting-ai-writing-comes-from-wikipedia/ |
| trust studies | https://ora.ox.ac.uk/objects/uuid:65830edf-2b12-41f6-98e3-5855de38dfdd ; https://ideas.darden.virginia.edu/AI-disclosure-dilemma ; https://arxiv.org/html/2601.09620v1 |
| AP standards | https://www.niemanlab.org/2023/08/not-a-replacement-of-journalists-in-any-way-ap-clarifies-standards-around-generative-ai/ |
| van Nuenen 2026 | https://arxiv.org/html/2604.22142 |
| Sun 2025 | https://arxiv.org/abs/2502.12150 |
| Morgenstern 2026 | https://arxiv.org/html/2611.08704 |
| SEL/PRSA study | https://searchengineland.com/ai-writing-tics-engagement-study-470051 ; https://www.prsa.org/article/which-signs-of-ai-writing-disengage-people-most-APRIL26 |
| slop-score | https://github.com/sam-paech/slop-score |
| vale-ai-tells | https://github.com/tbhb/vale-ai-tells (MIT, per its LICENSE file, read 2026-12-11) |
| unsloppify, voices | https://github.com/woerndl/unsloppify ; https://github.com/jdkato/voices |
| anti-slop-writing | https://github.com/adewale/anti-slop-writing |
| Anthropic system prompt | https://platform.claude.com/docs/en/release-notes/system-prompts/claude-fable-5-1 |
| Fortune 2026 | https://fortune.com/2026/10/06/ai-slop-marketing-ghostwriter-copy/ |
| trade posts | https://www.trevorlasn.com/blog/linkedin-is-drowning-in-ai-generated-content-slop ; https://community.shopify.com/t/how-do-you-keep-ai-written-product-copy-from-sounding-like-ai-plus-a-free-checker-i-built/661690 (search summaries only; heuristics) |
| Amazon rules | https://sellercentral.amazon.com/help/hub/reference/external/G202024200 (snippet only; official text not confirmed) |
| marketingskills | https://github.com/coreyhaines31/marketingskills/blob/main/skills/copywriting/references/ai-tells.md |
| watermarks-remover | https://github.com/guillaumemeyer/watermarks-remover |
<!-- no-ai-writing: on -->

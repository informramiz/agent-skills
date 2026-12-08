// Text tells: phrasing and structure that reads as machine-written. The numbers are stable item ids.
// Review the list now and then: the vocabulary drifts with every model generation.
// Channels: article (default), docs, script, caption, listing, email, ticket.

export const CHANNELS = ["article", "docs", "script", "caption", "listing", "email", "ticket"];
export const DENSITY = { per1000: 5, floor: 3 }; // distinct WARN phrases that turn into a FAIL

const T = (id, name, re, level, o = {}) => ({ id, name, re, level, ...o });
const SOFT = { caption: "WARN", listing: "WARN" };
const MAIL = { email: "WARN", ticket: "WARN" };

export const TELLS = [
  // 1. vocabulary and stock phrases
  T("1", "peak AI words", /\b(delv(e|es|ed|ing)|tapestry|testament to)\b/gi, "FAIL"),
  T("2", "inflated-significance verbs", /\b(underscor(e|es|ed|ing)|showcas(e|es|ed|ing)|highlight(s|ed|ing)? (the|its|their) (importance|significance|need|role))\b/gi, "WARN"),
  T("3", "AI adjective set", /\b(pivotal|crucial|vibrant|robust|intricate|intricacies|meticulous(ly)?|seamless(ly)?|multifaceted|enduring|invaluable|bustling|nuanced)\b/gi, "WARN"),
  T("4", "AI verb set", /\b(foster(s|ed|ing)?|garner(s|ed|ing)?|bolster(s|ed|ing)?|leverag(e|es|ed|ing)|elevat(e|es|ed|ing)|empower(s|ed|ing)?|streamlin(e|es|ed|ing)|resonat(e|es|ed|ing) with|align(s|ed)? with|embark(s|ed|ing)? on)\b/gi, "WARN"),
  T("5", "abstract-noun cliche", /\b(the (digital|evolving|ever-changing|competitive|modern) landscape|ever-(evolving|changing)|in the (realm|world|landscape) of|interplay (of|between)|beacon of|cornerstone of|game[- ]changer|indelible mark)\b/gi, "FAIL"),
  T("5b", "abstract-noun cliche", /\b(deeply rooted|focal point|navigat(e|es|ed|ing) the (world|landscape|complexit\w*))\b/gi, "WARN"),
  T("6", "2026-era words", /\b(quietly|universally|dependable)\b/gi, "WARN", { density: false }),
  T("7", "stock opener or hype", /\b(in today'?s (fast-paced|digital|modern|ever)|in an (era|age) (of|where)|whether you'?re an? [^.,\n]{1,40} or an?\b|unlock (the|your) (power|potential|full)|take [^.\n]{1,20} to the next level|look no further|elevate your)/gi, "FAIL"),
  T("8", "throat-clearing", /\b(let'?s (dive|dig) (right |straight )?in|dive (deep|right in)|let me walk you through|in this (article|post|guide|video),? (we|i)('ll| will)|as we'?ll see|without further ado|buckle up)\b/gi, "FAIL"),
  T("8b", "throat-clearing", /\b(let'?s (take a (closer )?look|explore|break (it|this) down)|deep dive|stay tuned)\b/gi, "WARN"),
  T("9", "emphasis crutch", /\b(let that sink in|full stop\.|make no mistake|and that'?s (okay|the point)|trust me,)/gi, "FAIL"),
  T("10", "filler adverb", /\b(truly|genuinely|incredibly|notably|essentially|fundamentally|ultimately|importantly|arguably)\b/gi, "WARN"),
  T("11", "sentence-initial connector", /(^|[.!?]\s+)(additionally|furthermore|moreover|in addition),/gim, "WARN"),
  T("12", "says-verb substitution", /\b(notes|explains|emphasizes|highlights|underscores) that\b/gi, "WARN"),
  // 2. sentence patterns
  T("13", "not X, it's Y", /\b((it'?s|this is|that'?s|they'?re) not (just|only|merely|simply|about)|(isn'?t|wasn'?t|aren'?t) (just|only|merely|simply|about))\b[^.!?\n]{0,60}[,;.—–]\s*(it'?s|this is|that'?s|they'?re)\b/gi, "FAIL"),
  T("13b", "not only X but Y", /\bnot (just|only|merely) [^.!?\n]{1,60},? but (also )?\b/gi, "WARN"),
  T("14", "binary-contrast reversal", /\b(isn'?t|aren'?t) the (problem|point|question|issue|answer)[^.!?\n]{0,40}[.;,—]\s*[^.!?\n]{1,40}\b(is|are)\b/gi, "WARN"),
  T("15", "corrective framing", /\b(should be (seen|treated|understood|read) as [^.\n]{1,40} rather than|does not by itself)\b/gi, "WARN"),
  T("16", "no X, no Y, just Z", /\bno [a-z]+,\s*no [a-z]+,?\s*(just|only)\b/gi, "FAIL"),
  T("18", "false range", /(^|[.!?]\s+)from [^,.\d\n]{3,40} to [^,.\d\n]{3,40},/gim, "WARN"),
  T("20", "staged setup", /\b(here'?s the (thing|kicker|catch|deal|truth|twist)\b|the (best|worst) part\?|the (catch|result|answer|twist)\?|and honestly\?|that'?s where [^.,\n]{1,30} comes in)/gi, "FAIL"),
  T("20b", "staged setup", /\bhere'?s (what|why|how|where) [^.\n]{0,30}:/gi, "WARN"),
  T("21", "question then answer", /\?\s+(it|this|that) (means|matters|comes down)\b|\bwhy (does|is) (this|that) (matter|important)\?/gi, "FAIL"),
  T("22", "trailing -ing analysis", /,\s+(highlighting|underscoring|emphasizing|showcasing|symbolizing|fostering|cultivating|solidifying|cementing|paving the way)\b/gi, "FAIL"),
  T("22b", "trailing -ing analysis", /,\s+(reflecting|ensuring|contributing to|marking)\b/gi, "WARN"),
  T("23", "copula avoidance", /\b(serves|stands|functions|operates) as an?\b/gi, "WARN"),
  T("23b", "copula avoidance", /\bboasts\b/gi, "WARN", { ch: { listing: "FAIL" } }),
  T("24", "dramatic one-line closer", /^[^\S\n]*(simple as that|full stop|game over|and that changes everything|and it shows)\.?\s*$/gim, "FAIL"),
  T("24b", "dramatic one-line closer", /^[^\S\n]*that'?s it\.?\s*$/gim, "WARN"),
  T("25", "profound-sounding saying", /\b(at the end of the day|in a world where)\b/gi, "FAIL"),
  T("25b", "profound-sounding saying", /\b(at its (core|heart)|the (truth|reality) is,|when it comes to)/gi, "WARN"),
  T("26", "influence-on-discussions claim", /\b(sparked|shaped|fueled|ignited) (a )?(conversations?|discussions?|debates?|discourse)\b/gi, "WARN"),
  // 3. structure
  T("31", "recap ending", /\b(in (conclusion|summary)|to (sum|wrap) (it )?up|wrap\w* up|all in all|the future (looks|is) bright|only time will tell)\b|^#+\s*(conclusion|final thoughts|key takeaways|wrap\w* up)\s*$/gim, "FAIL"),
  T("31b", "recap ending", /(^|[.!?]\s+)overall,/gim, "WARN"),
  T("32", "challenges-and-outlook formula", /\bdespite (these|its|their|the) (challenges|setbacks|hurdles)\b|\bfaces (several|many|numerous) challenges\b|^#+\s*(challenges and (legacy|future)|future outlook)/gim, "FAIL"),
  T("35", "writing about the document", /\b(the (table|list|section|chart) below (shows|compares|outlines)|this (guide|article|post) (covers|explores|will)|in the (next|following) section)\b/gi, "WARN"),
  // 4. padding and hedging
  T("38", "didactic disclaimer", /\bit( is|'?s) (important|worth|crucial|essential|vital) (to (note|remember|mention|understand|consider)|noting|mentioning)\b/gi, "FAIL"),
  T("38b", "didactic disclaimer", /\bit is (important|crucial) to (?!note|remember|mention|understand|consider)/gi, "WARN"),
  T("39", "source-availability hedge", /\b(while (specific )?(details|information) (is|are) (limited|scarce)|based on (the )?available (information|sources|data)|not widely (documented|available|reported))\b/gi, "FAIL"),
  T("40", "stacked qualifiers", /\b(could|may|might) (potentially|possibly|perhaps|arguably)\b/gi, "FAIL"),
  T("41", "generic hedge", /\b(generally speaking|to (some|a certain) extent|depends on (various|several|many) factors|a (wide )?(range|variety) of factors)\b/gi, "WARN"),
  T("43", "AI self-reference", /\b(as of my (last|latest) (knowledge |training )?(update|cutoff)|as an ai( language model)?|as a large language model|i (don'?t|do not) have (access to )?real-time)\b/gi, "FAIL"),
  // 5. tone
  T("44", "promotional puffery", /\b(nestled|breathtaking|rich (cultural )?(heritage|history)|must-(visit|see)|world-class|unparalleled|second to none)\b/gi, "FAIL", { ch: SOFT }),
  T("44b", "promotional puffery", /\b(in the heart of|must-have)\b/gi, "WARN"),
  T("45", "inflated significance", /\b(plays? an? (crucial|pivotal|vital|key|significant) role|marks? an? (pivotal|significant|key|major) (moment|shift|milestone)|key turning point|setting the stage for|paving the way for|reflects broader)\b/gi, "FAIL"),
  T("46", "chatbot residue", /\b(great question|certainly!|absolutely!|you'?re absolutely right|i hope this (helps|finds you well)|would you like me to|i'?d be happy to)/gi, "FAIL"),
  T("46b", "chatbot residue", /\b(let me know if you'?d like|happy to help|feel free to (reach out|ask))\b/gi, "FAIL", { ch: MAIL }),
  T("47", "customer-service clerk tone", /\b(apologi[sz]e for any inconvenience|rest assured|we have carefully reviewed|thank you for your patience and understanding)\b/gi, "WARN", { ch: { ticket: "FAIL" } }),
  T("48", "false agency", /\bthe (data|numbers|results|market|research) (tells?|shows? us|speaks?|rewards?|suggests? that we)\b|speak for themselves/gi, "WARN"),
  T("50", "manufactured sincerity", /(^|[.!?]\s+)(honestly|to be honest|truth be told|frankly),/gim, "WARN"),
  // 6. formatting
  T("52", "emoji as bullet or heading decoration", /^[^\S\n]*(#+[^\S\n]*)?[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gmu, "FAIL", { ch: SOFT, raw: true }),
  T("52b", "decorative emoji", /[🚀💡🔥✅👉]/gu, "FAIL", { ch: SOFT, raw: true }),
  T("53", "markdown in a channel that does not render it", /(\*\*[^*\n]+\*\*|^#{1,6}\s|^---$|\[[^\]\n]{1,300}\]\([^)\n]{1,2000}\))/gm, "FAIL", { only: ["email", "listing", "caption", "script"], raw: true }),
  T("55", "placeholder left in", /\[(your|insert|add|company|product|name|link|source)[^\]\n]{0,300}\](?!\()|\b\d{4}-xx-xx\b|INSERT_[A-Z_]+|PASTE_[A-Z_]+|example\.com\/source/gi, "FAIL", { raw: true }),
  T("56", "AI tool trace", /utm_source=(chatgpt\.com|openai|copilot\.com|perplexity)|referrer=grok\.com|contentreference\[oaicite|oai_citation|turn\d+(search|view)\d+/gi, "FAIL", { raw: true }),
  T("57", "hyphenated-pair habit", /\b(data-driven|user-centric|future-proof|cutting-edge|state-of-the-art|best-in-class|next-gen(eration)?|top-notch)\b/gi, "WARN"),
  // 7. content
  T("58", "vague attribution", /\b(experts (say|believe|agree|argue|suggest|warn)|studies (show|suggest|have shown)|research (shows|suggests) that|many (people )?(believe|say|argue)|industry (reports|experts|observers)|observers have (noted|cited)|critics (argue|say)|it is (widely|generally) (believed|accepted))\b/gi, "WARN"),
  T("59", "media-coverage padding", /\b(featured in (multiple|several|numerous|various)|(widespread|significant) (media )?(attention|coverage)|has garnered (attention|praise|acclaim))\b/gi, "WARN"),
  T("60", "speculative filler about people", /\b(maintains? a (low|private) profile|keeps? (his|her|their) personal (life|details) private)\b/gi, "WARN"),
  T("65", "AI-default names", /\b(elara|sarah chen|dr\. chen|emily carter)\b/gi, "WARN"),
  // 8. marketing copy (patterns from coreyhaines31/marketingskills ai-tells, MIT; see CREDITS.md)
  T("66", "marketing slogan", /\b(say (goodbye|hello) to|unleash (the|your)|transform the way (you|your)|the future of [a-z ]{1,20} is here|built for teams (who|that)|join (thousands|millions) of|this changes everything|[a-z]+, (reimagined|redefined))\b/gi, "FAIL"),
  T("67", "effortless / few-clicks claim", /\b(effortless(ly)?|in (just )?a few (clicks|taps)|all-in-one|everything you need to)\b/gi, "WARN"),
  T("68", "AI vocabulary", /\b(paradigm|synergy|myriad|plethora|utili[sz](e|es|ed|ing)|supercharg(e|es|ed|ing)|turbocharg(e|es|ed|ing)|harness(es|ed|ing)?|holistic|innovative|revolutionary|transformative|ecosystem)\b/gi, "WARN"),
  T("69", "intensifier", /\b(deeply|significantly)\b/gi, "WARN"),
  T("70", "colon reveal", /(^|[.!?]\s+)(one word|the secret|the trick|the key|the best part|the upshot):/gim, "WARN"),
  T("71", "self-narration", /\b(this is where it gets interesting|the takeaway is simple|here'?s why (this|that|it) matters)\b/gi, "FAIL"),
  T("72", "tidy closer", /\b(you|your [a-z]+) deserves? better\b|\b(starts|begins) (now|today)\.?\s*$/gim, "WARN"),
  T("73", "fake vulnerability", /\b(i'?ll be honest|i was skeptical (too|at first)|let'?s be honest|we get it)\b/gi, "WARN", { ch: { email: "FAIL", caption: "FAIL" } }),
  T("74", "weasel social proof", /\btrusted by (industry leaders|thousands|leading)\b/gi, "FAIL"),
  T("75", "abstract subject", /\b(our (solution|platform)|the platform) (enables|empowers|allows)\b/gi, "WARN"),
  T("76", "over-explaining", /\bthink of it as\b|\bimagine (never|a world|if)\b/gi, "WARN"),
  T("77", "hype punctuation", /[?!]{2,}/g, "FAIL"),
  T("77b", "exclamation mark", /(?<![?!])!(?![?!\[])/g, "WARN", { density: false, ch: { caption: "OFF", email: "OFF" } }),
  T("78", "unicode bold or italic letters", /[\u{1D400}-\u{1D7FF}]+/gu, "FAIL", { raw: true }),
  T("79", "placeholder left in", /\[(NEED|TODO|TBD)\b[^\]\n]{0,300}\]/gi, "FAIL", { raw: true }),
];

const blank = (s) => s.replace(/[^\n]/g, " ");
const MINOR = new Set("a an and as at but by for from in into nor of on or per the to up via vs with".split(" "));

// Returns [{ level, line, rule, what, why }]. `phrasesOnly` skips the count rules (subtitle files).
export function scanProse(text, channel = "article", phrasesOnly = false) {
  const out = [];
  // Line starts are built once (every blanking below keeps the newlines, so one table serves text, noCode and prose); lineOf is a binary search.
  const starts = [0]; for (let k = text.indexOf("\n"); k >= 0; k = text.indexOf("\n", k + 1)) starts.push(k + 1);
  const lineOf = (_s, i) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= i) lo = mid; else hi = mid - 1; } return lo + 1; };
  // Global exemptions: code, then (for wording) URLs, blockquotes and direct quotes. Blanked in place so line numbers hold.
  const noCode = text.replace(/```[\s\S]*?```/g, blank).replace(/`[^`\n]+`/g, blank);
  const prose = noCode.replace(/https?:\/\/\S+/g, blank).replace(/^[^\S\n]*>.*$/gm, blank).replace(/"[^"\n]{2,300}"/g, blank).replace(/“[^”\n]{2,300}”/g, blank);
  const words = (prose.match(/[A-Za-z0-9][\w'’-]*/g) || []).length;
  const add = (level, line, id, name, what, density) => out.push({ level, line, rule: `text-${id}`, what: String(what).trim().replace(/\s+/g, " ").toLowerCase().slice(0, 70), why: `${name} (text tell ${id})`, density });

  for (const t of TELLS) {
    if (t.only && !t.only.includes(channel)) continue;
    const level = t.ch?.[channel] ?? t.level, src = t.raw ? noCode : prose;
    if (level === "OFF") continue;
    for (const m of src.matchAll(t.re)) add(level, lineOf(src, m.index), t.id, t.name, m[0].replace(/^[.!?]\s+/, ""), level === "WARN" && t.density !== false);
  }

  if (!phrasesOnly && words) {
    const lines = prose.split("\n"), body = lines.filter((l) => l.trim());
    const isList = (l) => /^\s*([-*•]|\d+[.)])\s+/.test(l), isHead = (l) => /^\s*#{1,6}\s+\S/.test(l);
    const paras = prose.split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p && !isHead(p) && !isList(p) && !p.startsWith("|"));
    const count = (re, s = prose) => (s.match(re) || []).length;
    // 11: connectors
    if (count(/(^|[.!?]\s+)(additionally|furthermore|moreover|in addition),/gim) * 1000 / Math.max(words, 1000) >= 3) add("FAIL", 1, "11", "sentence-initial connectors, 3 or more per 1,000 words", "additionally / furthermore / moreover");
    // 17: triads in more than half of the paragraphs
    if (paras.length >= 4) { const n = paras.filter((p) => /\b\w+, \w+,? and \w+\b/.test(p)).length; if (n > paras.length / 2) add("WARN", 1, "17", "rule of three in most paragraphs", `${n} of ${paras.length} paragraphs`, false); }
    // 19: em dashes
    const dash = count(/—/g);
    if (["caption", "ticket"].includes(channel) && /\s—\s/.test(prose)) add("FAIL", lineOf(prose, prose.search(/\s—\s/)), "19", "em dash in a caption or ticket comment", "—");
    else if (paras.length && dash / paras.length > 3) add("FAIL", 1, "19", "em-dash overuse, more than 3 per paragraph", `${dash} em dashes`);
    else if (dash >= 2 && dash / words > 1 / 150) add("WARN", 1, "19", "em-dash overuse, more than 1 per 150 words", `${dash} em dashes in ${words} words`, false);
    // 27: headings where none belong
    if (["email", "ticket", "caption"].includes(channel)) { const i = lines.findIndex(isHead); if (i >= 0) add("FAIL", i + 1, "27", "heading in an email, ticket comment or caption", lines[i]); }
    // 28: inline-header bullets
    const bullets = body.filter(isList), inl = bullets.filter((l) => /^\s*([-*•]|\d+[.)])\s+\*\*[^*]{1,40}:?\*\*:?/.test(l));
    if (bullets.length >= 3 && inl.length / bullets.length >= 0.6) add("FAIL", 1, "28", "bold inline-header on most bullets", `${inl.length} of ${bullets.length} bullets`);
    else if (inl.length) add("WARN", 1, "28", "bold inline-header bullets", `${inl.length} of ${bullets.length} bullets`, false);
    // 80: bullets that all open with the same word
    for (let i = 2; i < bullets.length; i++) { const w = (l) => (l.replace(/^\s*([-*•]|\d+[.)])\s+/, "").match(/[A-Za-z'’]+/) || [""])[0].toLowerCase(); if (w(bullets[i]) && w(bullets[i]) === w(bullets[i - 1]) && w(bullets[i]) === w(bullets[i - 2])) { add("WARN", 1, "80", "three bullets in a row open with the same word", w(bullets[i]), false); break; } }
    // 29: bold sprinkled in prose
    const bold = count(/\*\*[^*\n]+\*\*/g, body.filter((l) => !isList(l)).join("\n"));
    if (bold >= 3 && bold / words > 2 / 300) add("WARN", 1, "29", "bold sprinkled through prose", `${bold} bold spans in ${words} words`, false);
    // 30: list-everything
    if (channel === "article" && body.length >= 12 && bullets.length / body.length > 0.5) add("WARN", 1, "30", "more than half the lines are list items", `${bullets.length} of ${body.length} lines`, false);
    // 36, 37: sentence openings and rhythm
    const sents = paras.join(" ").split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => /[A-Za-z]/.test(s));
    for (let i = 2; i < sents.length; i++) { const w = (s) => (s.match(/[A-Za-z'’]+/) || [""])[0].toLowerCase(); if (w(sents[i]) && w(sents[i]) === w(sents[i - 1]) && w(sents[i]) === w(sents[i - 2])) { add("WARN", 1, "36", "three sentences in a row open with the same word", w(sents[i]), false); break; } }
    if (sents.length >= 10) { const len = sents.map((s) => s.split(/\s+/).length), mean = len.reduce((a, b) => a + b, 0) / len.length, sd = Math.sqrt(len.reduce((a, b) => a + (b - mean) ** 2, 0) / len.length); if (sd < 4) add("WARN", 1, "37", "uniform sentence length", `spread ${sd.toFixed(1)} words over ${len.length} sentences`, false); }
    // 51: Title Case headings
    lines.forEach((l, i) => { if (!isHead(l)) return; const ws = l.replace(/^\s*#+\s+/, "").split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && !MINOR.has(w.toLowerCase())); if (ws.length >= 3 && ws.slice(1).filter((w) => /^[A-Z]/.test(w)).length / (ws.length - 1) >= 0.7) add("WARN", i + 1, "51", "Title Case heading (sentence case reads more natural)", l, false); });
    // 54: quote-style mix
    if (/[“”‘’]/.test(noCode) && /["']/.test(noCode)) add("WARN", 1, "54", "curly and straight quotes mixed", "“ ” with \" '", false);
    // 61: claim paragraphs with no specifics
    const vague = paras.filter((p) => p.split(/\s+/).length > 60 && !/\d/.test(p) && !/[a-z,;] [A-Z]/.test(p)).length;
    if (vague) add("WARN", 1, "61", "paragraph with no number, name, date or place", `${vague} paragraph${vague > 1 ? "s" : ""}`, false);
  }

  // Density beats single hits: enough distinct WARN phrases together is a FAIL.
  const distinct = new Set(out.filter((f) => f.density).map((f) => f.what)), need = Math.max(DENSITY.floor, Math.ceil(DENSITY.per1000 * words / 1000));
  if (distinct.size >= need) out.push({ level: "FAIL", line: 1, rule: "text-density", what: `${distinct.size} distinct stock phrases in ${words} words`, why: `each is only a warning, together they read as machine-written (limit ${need - 1})` });
  return out;
}

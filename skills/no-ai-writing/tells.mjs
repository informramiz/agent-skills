// no-ai-writing: the text tells and the scanner.
// Ids 1-65: the first pattern set. Ids 66-80: marketing tells.
// Ids "r2-NN": the second pattern set (its own numbers 66-90 clash with 66-80 above, so they carry the prefix).
// Rule names print as `text-<id>`. Review the vocabulary each quarter: it drifts with every model generation.
// Channels: article (default), docs, script, caption, social, listing, video-meta, email, ticket.

import { decode } from "./entities.mjs";
import { TAG_ATTRS, lineNumber, mdTokenize, maskRanges, unclosedFence, fenceOpeners, blankFences } from "./md.mjs";
export { unclosedFence, fenceOpeners, blankFences };

// Rule 52: an emoji used as a bullet or heading. It fires on a Markdown heading that starts with an emoji, a list item whose marker is followed by an emoji, and each line of two or more
// consecutive lines that start with an emoji (an emoji list); the lookbehind runs only where an emoji stands, so long runs of spaces stay linear. One prose line that opens with an emoji does not fire. A text status mark (check or cross, then a status word) is not an emoji here.
const EMOJI_LEAD = String.raw`(?![✓✗][ \t]+(?:Passed|Failed|Pass|Fail|OK|Done|Skipped|Missing)\b)[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]`;
const EMOJI_BULLET = new RegExp(String.raw`^[ \t]*(?:#{1,6}[ \t]+${EMOJI_LEAD}|(?:[-*+•]|\d{1,9}[.)])[ \t]+${EMOJI_LEAD}|${EMOJI_LEAD}(?=[^\n]*\n[ \t]*${EMOJI_LEAD}))|(?=[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}])(?<=^[ \t]*${EMOJI_LEAD}[^\n]*\n[ \t]*)${EMOJI_LEAD}`, "gmu");

// A few rules need one part of a pattern to match case exactly ("As an AI" at a sentence start) and another part in any case. Inline regex modifiers would do it,
// but they only load on Node 23 and later, so the pattern is written with islands and expanded here into a plain regex that Node 22 compiles too.
//   ⟦cs:...⟧ keeps its text case-sensitive inside a pattern whose flags include i; ⟦ci:...⟧ makes its text case-insensitive inside a pattern without i.
// A pattern given the i flag is expanded letter by letter (every letter outside a character class, escape or group header becomes [xX]) and loses the flag.
function mixedCase(src, flags) {
  const wide = (s) => { // case-insensitive expansion of a pattern fragment
    let out = "";
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (c === "\\") { const n = s[i + 1]; let len = 2; if ((n === "p" || n === "P" || n === "u" || n === "k") && s[i + 2] === "{") len = s.indexOf("}", i) - i + 1; else if (n === "x") len = 4; else if (n === "u") len = 6; out += s.slice(i, i + len); i += len - 1; }
      else if (c === "[") { let j = i + 1; if (s[j] === "^") j++; while (j < s.length && s[j] !== "]") { if (s[j] === "\\") j++; j++; } const body = s.slice(i, j + 1); if (/[A-Za-z]-[A-Za-z]/.test(body)) throw new Error("letter range in a mixed-case class"); out += body.replace(/(\\.)|([A-Za-z])/g, (m, esc, ch) => (esc ? esc : ch + (ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()))); i = j; }
      else if (c === "(" && s[i + 1] === "?") { const m = /^\(\?(?:<[=!]|[:=!]|<[A-Za-z_]\w*>)/.exec(s.slice(i)); out += m[0]; i += m[0].length - 1; }
      else if (/[A-Za-z]/.test(c)) out += "[" + c.toLowerCase() + c.toUpperCase() + "]";
      else out += c;
    }
    return out;
  };
  const ci = flags.includes("i");
  const body = src.replace(/⟦(cs|ci):([^⟧]*)⟧/g, (m, kind, inner) => (kind === "cs" ? "(?:" + inner + ")" : "(?:" + wide(inner) + ")"));
  if (!ci) return new RegExp(body, flags);
  // case-insensitive pattern: expand everything except the ⟦cs:⟧ islands, which stay as written
  let out = "", pos = 0;
  for (const m of src.matchAll(/⟦cs:([^⟧]*)⟧/g)) { out += wide(src.slice(pos, m.index)) + "(?:" + m[1] + ")"; pos = m.index + m[0].length; }
  return new RegExp(out + wide(src.slice(pos)), flags.replace("i", ""));
}

export const CHANNELS = ["article", "docs", "script", "caption", "social", "listing", "video-meta", "email", "ticket"];
export const DENSITY = { per1000: 4, floor: 3 }; // distinct WARN phrases that turn into a FAIL

// Per-channel count-rule settings. contr = [warn below, fail below] contractions per 100 words (300+ words only).
// min = word floor (default 300). article stays WARN-only (deal and news copy is formal by convention); spoken and personal channels FAIL on a drought.
const PROFILE = {
  article: { contr: [1.0] }, docs: {}, script: { contr: [2.0, 0.5], min: 80 }, caption: { contr: [1.0] }, social: { contr: [1.0, 0.3], min: 80 },
  listing: {}, "video-meta": { contr: [1.0] }, email: { contr: [1.0], min: 80 }, ticket: { contr: [1.0], min: 80 }, // email and ticket: WARN only; ticket
};
export const NO_MD = ["email", "listing", "caption", "social", "script", "video-meta"]; // channels that do not render markdown
const NO_HEAD = ["email", "ticket", "caption", "social", "video-meta"]; // channels that never carry headings

// One pattern for the connector count and rule 11's density matches.
const CONNECTOR = "(?=[afmi])(?<=(?:^|[.!?]\\s+)[\"“‘'(]?)(additionally|furthermore|moreover|in addition),"; // zero-width sentence start, optional opening quote
// pieces of the straw-opinion rules.
const STRAW_START = "(?=[a-z])(?<=^|[.!?]\\s+|\\n)"; // every opener starts with a letter: the lookbehind runs only there, so a long run of spaces is read once, not from every position
const STRAW_OPEN = "(?:some (?:(?:people|readers|folks|critics) )?(?:might|may|would|could) (?:say|argue|think|claim|suggest)|(?:you|one) (?:might|may|could) (?:well )?(?:think(?! of\\b)|be (?:thinking|wondering)|wonder)|it'?s easy to (?:think|assume|believe)|many (?:people )?(?:believe|think|assume))\\b";
const STRAW_HINT = "(?:a tempting approach would be|one might be tempted to)\\b";
const STRAW_BODY = "(?:[^.!?\\n]|(?<=\\d)\\.(?=\\d)){0,120}";
const STRAW_STOCK = "(?:(?:but |however,? )?the numbers say otherwise|(?:but )?in reality|(?:but )?the truth is|they (?:would|are) (?:be )?wrong|they'?d be wrong|they'?re wrong|that'?s a myth|it is not|it isn'?t|it'?s not)\\b";
const STRAW_PIVOT = "(?:but|however|actually|in reality|the truth is|that'?s a myth|they (?:would|are) (?:be )?wrong|they'?d be wrong|they'?re wrong|it is not|it isn'?t|it'?s not)\\b";
// email and ticket: "you may be wondering if/whether ..." answered directly in the next sentence is a reader question, not a straw opinion
const STRAW_W_MAIL = new RegExp(`${STRAW_START}(?!(?:you|one) (?:might|may|could) be wondering (?:if|whether)\\b${STRAW_BODY}[.!?]\\s+(?!${STRAW_PIVOT}))(?:${STRAW_OPEN}|${STRAW_HINT})${STRAW_BODY}`, "gi");
const T = (id, name, re, level, o = {}) => ({ id, name, re, level, ...o });
const SOFT = { caption: "WARN", listing: "WARN", social: "WARN", "video-meta": "WARN" };
const PUFF = { caption: "WARN", listing: "WARN", social: "WARN" };
const MAIL = { email: "WARN", ticket: "WARN" };
const FAILS = (...c) => Object.fromEntries(c.map((x) => [x, "FAIL"]));
// sentence end for the rule-22 literal-use lookup: a period after an abbreviation (Dr., St.) or inside a decimal is not a boundary
const SENT_END = /(?<!\b(?:Dr|Mr|Mrs|Ms|Prof|St|Jr|Sr))[.!?](?!\d)|\n/;

// Three emoji in one post. An emoji is a whole RGI sequence (flag, ZWJ family, skin-tone or keycap form), counted once.
// Where \p{RGI_Emoji} is unsupported (older runtimes): regional-indicator pairs and ZWJ sequences count as one each.
const EMOJI3 = (() => {
  // Returns a matchAll-able object: non-overlapping emoji tokens are enumerated once; the third token is the hit.
  // the count is per post. A post ends at a blank line or at a new `Platform:` label line, so a multi-post caption file is not one post.
  // a blank line does not end a post (one input is one post); only an explicit platform label line starts a new one.
  const POST_END = /\n[ \t]*(?:Instagram|Facebook|Threads|X|TikTok|LinkedIn|Pinterest)[ \t]*:/i;
  const make = (tok) => new (class extends RegExp { *[Symbol.matchAll](str) { let n = 0, prev = 0; for (const m of str.matchAll(tok)) { if (POST_END.test(str.slice(prev, m.index))) n = 0; prev = m.index; if (++n === 3) yield m; } } })(tok.source, tok.flags);
  let tok;
  try { tok = new RegExp("\\p{RGI_Emoji}", "gv"); }
  catch { // older runtimes: regional-indicator pairs and ZWJ sequences count as one token each
    const pict = "[\\u{1F300}-\\u{1FAFF}\\u{2600}-\\u{27BF}]", mod = "[\\uFE0F\\u{1F3FB}-\\u{1F3FF}]*";
    tok = new RegExp("[\\u{1F1E6}-\\u{1F1FF}]{2}|" + pict + mod + "(?:\\u200D" + pict + mod + ")*", "gu");
  }
  return make(tok);
})();

// a "whether you're X or Y" inside a direct request question (can you confirm / check ...?) in email or ticket is a plain non-density warning.
const askWhether = (what, ch, after, before) => (/^whether\b/i.test(what) && ["email", "ticket"].includes(ch) && /\b(?:can|could|would|will) you (?:please )?(?:confirm|check|tell me|let me know|ask[ \t]+[\p{L}'’-]+(?:[ \t]+[\p{L}'’-]+){0,3})[ \t]*$/iu.test((before || "").split(/[.!?\n]/).pop()) && /^[^.!?\n]*\?/.test(after || "") ? "WARN" : null);

export const TELLS = [
  // 1. vocabulary and stock phrases
  T("1", "peak AI words", /\b(delv(e|es|ing)[ \t]+(deeper|deep|into the (world of|intricacies))|let'?s delve|testament to(?![ \t]+the[ \t]+dead\b))\b/gi, "FAIL"),
  T("1d", "testament to the dead (a literal memorial use is possible)", /\btestament to the dead\b/gi, "WARN", { density: false }),
  T("1c", "delve into (a literal use is possible)", /\bdelv(e|es|ed|ing)[ \t]+into\b(?![ \t]+the[ \t]+(world of|intricacies))/gi, "WARN", { density: false }), // "I delved into my coat pocket"
  T("1b", "bare delve (a literal use is possible)", /\bdelv(e|es|ed|ing)\b/gi, "WARN"),
  T("2", "inflated-significance verbs", /\b(underscor(e|es|ed|ing)|showcas(e|es|ed|ing)|highlight(s|ed|ing)? (the|its|their) (importance|significance|need|role))\b/gi, "WARN"),
  T("3", "AI adjective set", /\b(pivotal|crucial|vibrant|robust|intricate|intricacies|meticulous(ly)?|seamless(ly)?|multifaceted|enduring|invaluable|bustling|nuanced)\b/gi, "WARN", { noDensity: ["docs"] }),
  T("4", "AI verb set", /\b(foster(s|ed|ing)?|garner(s|ed|ing)?|bolster(s|ed|ing)?|leverag(e|es|ed|ing)|elevat(e|es|ed|ing)|empower(s|ed|ing)?|streamlin(e|es|ed|ing)|resonat(e|es|ed|ing) with|align(s|ed)? with|embark(s|ed|ing)? on)\b/gi, "WARN", { anyLv: true, afterLen: 160, hitLv: (what, ch, after, before) => { // a literal construction use is a plain non-density warning: `elevate` with a physical object and a lifting tool in one sentence, `bolster` with a support material in one clause
    const sent = ((before || "").split(SENT_END).pop() + " " + (after || "").split(SENT_END)[0]), clause = ((before || "").split(/[,;.!?\n]/).pop() + " " + (after || "").split(/[,;.!?\n]/)[0]);
    return (/^elevat/i.test(what) && /\b(?:jack|jacks|crane|hoist|winch|lever|crowbar|pry bar|forklift|pulley|lift)\b/i.test(sent) && /\b(?:beam|beams|joist|joists|post|posts|plank|planks|slab|pipe|pallet|crate|engine|axle|girder|rafter|header|sill)\b/i.test(sent)) || (/^bolster/i.test(what) && /\b(?:cribbing|shoring|timber|lumber|plywood|struts?|props?|braces?|bracing|blocking|planks?|joists?)\b/i.test(clause)) ? "WARN" : null; } }),
  T("5", "abstract-noun cliche", /\b(the (digital|evolving|ever-changing|competitive|modern) landscape|ever-evolving|in the realm of|game[- ]changer|beacon of (hope|innovation|excellence|progress|resilience|inspiration|stability|opportunity))\b/gi, "FAIL"),
  T("5c", "abstract-noun cliche (a literal domain is possible)", /\bin the world of\b/gi, "WARN", { density: false }), // "In the world of insurance, the shed counts..." names a domain
  T("5b", "abstract-noun cliche", /\b(indelible mark|beacon of|in the landscape of|ever-changing|interplay (of|between)|deeply rooted|focal point|cornerstone of|navigat(e|es|ed|ing) the (world|landscape|complexit\w*))\b/gi, "WARN"),
  T("6", "2026-era words", /\b(quietly|universally|dependable)\b/gi, "WARN", { density: false }),
  T("7b", "era/age opener (a literal period is possible)", /\bin an (era|age) (of|where)\b/gi, "WARN", { density: false }),
  T("7", "stock opener or hype", /\b(in today'?s (?:(?:fast-paced|digital|modern)\b|ever-(?:evolving|changing)\b)|whether you'?re an? [^.,\n]{1,40} or an?\b|unlock (?:the|your) (?:power of|(?:full )?potential)\b|take [^.\n]{1,20} to the next level|look no further|elevate your\b)/gi, "FAIL", { afterLen: 160, hitLv: askWhether }),
  T("8", "throat-clearing", /\b(let'?s (dive|dig) (right |straight )?in|before we dive in|dive into the world of|dive right ?(in|into)|let'?s get (right )?into it|let me walk you through|in this (article|post|guide|video),? (we|i)('ll| will| dive| explore| delve)|as we'?ll see|without further ado)\b/gi, "FAIL", { ch: { docs: "WARN" }, afterLen: 200, hitLv: (what, ch, after) => (/^let'?s dive in$/i.test(what) && /^[ \t]+on[ \t]+(?:three|my count|the count|my signal)\b/i.test(after || "") && /\b(?:goggles|pool|diving board|deep end|snorkel\w*|wetsuit|swim\w*)\b/i.test((after || "").split(/[.!?]/).slice(0, 3).join(" ")) ? "WARN" : null) }), // a count cue ("on three") plus a swimming or diving cue within the same or next two sentences is a literal instruction (non-density WARN); an unqualified invitation stays a FAIL
  T("8c", "throat-clearing", /\b(diving (right )?(in|deep)|dive deep|buckle up)\b/gi, "WARN", { density: false }), // bare "dive deep" and "buckle up" can be literal (diving, seat belts); unframed "diving in" / "diving deep" can be literal (pools, quarries); only an explicit invitation FAILs
  T("8b", "throat-clearing", /\b(let'?s (take a (closer )?look|explore|break (it|this) down|get (started|going))|deep dive|stay tuned)\b/gi, "WARN"),
  T("9w", "emphasis crutch (bare)", /\bmake no mistake\b/gi, "WARN", { density: false }), // mid-sentence "make no mistake about the date" is a plain warning; the sentence-start rhetorical form stays rule 9
  T("9", "emphasis crutch", /\b(let that sink in|(?=m)(?<=(?:^|[.!?\n])\s*["“']?)make no mistake(?=[.,;:!—–-])|and that'?s (okay|the point)|trust me,)/gi, "FAIL"),
  T("10", "filler adverb", /\b(truly|genuinely|incredibly|notably|essentially|fundamentally|ultimately|importantly|arguably)\b/gi, "WARN"),
  // a lone connector proves nothing. Counts toward density and the 3-per-1,000 rule, never shows alone.
  T("11", "sentence-initial connector", new RegExp(CONNECTOR, "gim"), "WARN", { silent: true }),
  T("12", "says-verb substitution", /\b(notes|explains|emphasizes|highlights|underscores) that\b/gi, "WARN"),
  // 2. sentence patterns
  T("13", "not X, it's Y", /\b((it'?s|it is|this is|that'?s|that is|they'?re|they are) not (just|only|merely|simply|about)|(isn'?t|wasn'?t|aren'?t) (just|only|merely|simply|about))\b[^.!?\n]{0,60}[,;.—–]\s*(it'?s|it is|this is|that'?s|that is|they'?re|they are)\b|(?=n)(?<=(?:^|[.!?]["”’']?[ \t]+|\n[ \t]*)["“]?)(?:not (?:just|only|merely) [^.!?\n]{1,60})\.[ \t]+(?:it'?s|it is|this is|that'?s)\b|(?=n)(?<=(?:^|[.!?]["”’']?[ \t]+|\n[ \t]*)["“]?)not an? [a-z'-]+(?: [a-z'-]+)?\.[ \t]+an? [a-z'-]+(?: [a-z'-]+){0,2}(?=[.!?]|$)/gi, "FAIL", { hitLv: (what, ch) => (/^not an? [a-z'-]+(?: [a-z'-]+)?\.\s+an? /i.test(what) ? "WARN" : /\.\s*(?:it'?s|it is|this is|that'?s|they'?re)$/i.test(what) && !["listing", "social", "caption", "video-meta"].includes(ch) ? "WARN" : null) }), // sentence-split fragment forms ("Not just a mouse. It's a statement.", "This isn't a tablet. It's a laptop.", bare "Not a phone. A pocket computer." is always a WARN) // hitLv: the period-separated form can be a concrete identification ("It's the original 1998 harness"), so it is a WARN outside the promotional channels
  T("13b", "not only X but Y", /\bnot (just|only|merely) [^.!?\n]{1,60},? but (also )?\b/gi, "FAIL", { ch: { docs: "WARN", ...MAIL, listing: "WARN" }, noDensity: ["email", "ticket", "listing"] }), // a used-item listing can report two damaged parts; strengthened; in email and ticket the two clauses can be separate events, so a plain warning with no density weight
  T("14", "binary-contrast reversal", /\b(isn'?t|aren'?t) the (problem|point|question|issue|answer)[^.!?\n]{0,40}[.;,—]\s*[^.!?\n]{1,40}\b(is|are)\b/gi, "WARN"),
  T("15", "corrective framing", /\b(should be (seen|treated|understood|read) as [^.\n]{1,40} rather than|does not by itself)\b/gi, "WARN"),
  T("16", "no X, no Y, just Z", /\bno [a-z]+,\s*no [a-z]+,?\s*(just|only)\b/gi, "FAIL", { ch: { ticket: "WARN" }, noDensity: ["ticket"] }),
  T("18", "false range", /(^|[.!?]\s+)from [^,.\d\n]{3,40} to [^,.\d\n]{3,40},/gim, "WARN"),
  T("20", "staged setup", /\b(here'?s the (thing|kicker|catch|deal|truth|twist)\b|the (best|worst) part\?|the (catch|result|answer|twist)\?|and honestly\?|that'?s where [^.,\n]{1,30} comes in)/gi, "FAIL", { hitLv: (what, ch, after) => (/^here'?s the thing$/i.test(what) && /^[ \t]+(?:[Ii]|[Ww]e|[Yy]ou|[Hh]e|[Ss]he|[Tt]hey|\p{Lu}[\p{L}'’-]*(?:[ \t]+\p{Lu}[\p{L}'’-]*){0,2})[ \t]+(?:found|picked up|pulled out|dug out|dug up|fished out|took out|unearthed)\b/u.test(after || "") ? "WARN" : null) }), // "Here's the thing I found in the pocket" names an object; `Here's the thing: ...` stays a FAIL
  T("20b", "staged setup", /\bhere'?s (what|why|how|where) [^.\n]{0,30}:/gi, "WARN"),
  T("21", "question then answer", /\?\s+(it|this|that) (means|matters|comes down)\b|\bwhy (does|is) (this|that) (matter|important)\?/gi, "FAIL"),
  T("22", "trailing -ing analysis", /,\s+(highlighting|underscoring|emphasizing|showcasing|symbolizing|fostering|cultivating|solidifying|cementing|paving the way)\b/gi, "FAIL", { ch: { ticket: "WARN" }, afterLen: 400, anyLv: true, hitLv: (what, ch, after, before) => (/^,\s+highlighting$/i.test(what) && /^[ \t]+(?:the|a|an|their|her|his|our|my)[ \t]+(?:[\p{L}-]+[ \t]+){0,2}(?:route|line|point|spot)\b[^.!?\n]{0,40}?\bwith[ \t]+(?:(?:their|her|his|our|my|a|your|both|two|one)[ \t]+)*(?:(?:index|own)[ \t]+)*(?:fingers?|fingertips?)\b/iu.test(after || "") ? "WARN" : /^,\s+highlighting$/i.test(what) && /\b(?:marker|highlighter|pencil|pen|crayon|sharpie|chalk|lights?|headlights?|lamp|torch|flashlight|spotlight|beam|glow|sun|sunlight|moonlight)\b/i.test((before || "").split(SENT_END).pop() + (after || "").split(SENT_END)[0]) ? "WARN" : null) }), // `, highlighting ...` stays a FAIL (ticket: WARN) unless the same sentence shows a literal use (a writing instrument or a light), which is a plain non-density warning in every channel
  T("22b", "trailing -ing analysis", /,\s+(reflecting|ensuring|contributing to|marking)\b/gi, "WARN"),
  T("23", "copula avoidance", /\b(serves|stands|functions|operates) as an?\b/gi, "WARN"),
  T("23b", "copula avoidance", /\bboasts\b/gi, "WARN", { ch: { listing: "FAIL" } }),
  T("24", "dramatic one-line closer", /^[ \t]*["“‘']?(?:(simple as that|and that changes everything|and it shows)\.?["”’']?\.?[ \t]*$|(?:full stop|game over)\.?["”’']?\.?[ \t]*$(?!\s*\S))/gim, "FAIL"),
  T("24b", "dramatic one-line closer", /^[ \t]*["“‘]?that'?s it\.?["”’]?\.?[ \t]*$/gim, "WARN"),
  T("25", "profound-sounding saying", /\bin a world (where|full of|filled with|of constant)\b/gi, "FAIL"),
  T("25c", "profound-sounding saying (ordinary in plain speech, so a warning)", /\bat the end of the day\b/gi, "WARN"),
  T("25b", "profound-sounding saying", /\b(at its (core|heart)|the (truth|reality) is,|when it comes to)/gi, "WARN"),
  T("26", "influence-on-discussions claim", /\b(sparked|shaped|fueled|ignited) (a )?(conversations?|discussions?|debates?|discourse)\b/gi, "WARN"),
  // 3. structure
  T("31", "recap ending", /\b(in (conclusion|summary)|to (sum|wrap) (it )?up|all in all|the future (looks|is) bright|only time will tell)\b/gi, "FAIL", { head: /^ {0,3}#{1,6}[ \t]+(conclusion|final thoughts|key takeaways|wrapping up)(?:[ \t]+#+)?[ \t]*$/gim }), // prose alternatives read the folded stream, `head` the line-preserving one
  T("31b", "recap ending", /(^|[.!?]\s+)overall,/gim, "WARN"),
  T("32", "challenges-and-outlook formula", /\bdespite (these|its|their|the) (challenges|setbacks|hurdles)\b|\bfaces (several|many|numerous) challenges\b/gi, "FAIL", { head: /^ {0,3}#{1,6}[ \t]+(challenges and (legacy|future)|future outlook)(?:[ \t]+#+)?[ \t]*$/gim }),
  T("35", "writing about the document", /\b(the (table|list|section|chart) below (shows|compares|outlines)|this (guide|article|post) (covers|explores|will)|in the (next|following) section)\b/gi, "WARN", { ch: { docs: "OFF" } }),
  // 4. padding and hedging
  T("38", "didactic disclaimer", /\bit( is|'?s) (important|worth|crucial|essential|vital) (to (note|remember|understand|consider)|noting)\b/gi, "FAIL", { ch: { docs: "WARN" }, hitLv: (what, ch) => (/(?:remember|noting)$/i.test(what) && ["email", "ticket"].includes(ch) ? "WARN" : null) }),
  T("38c", "didactic disclaimer (a concrete reminder is possible)", /\bit( is|'?s) (important|worth|crucial|essential|vital) (to mention|mentioning)\b/gi, "WARN", { density: false }), // "it's important to mention the penicillin allergy" is a specific reminder in personal mail
  T("38b", "didactic disclaimer", /\bit is (important|crucial) to (?!note|remember|mention|understand|consider)/gi, "WARN"),
  T("39", "source-availability hedge", /\b(while (specific )?(details|information) (is|are) (limited|scarce)|based on (the )?available (information|sources)|not widely (documented|reported)|(?:records|sources|documents|archives|data|information|details|documentation|accounts|reports) (?:is|are) not widely available)\b/gi, "FAIL"), // a bare "not widely available" is 39b (parts, stock); it FAILs only when it is about source material
  T("39c", "not widely available (can describe stock or parts)", /(?<!\b(?:records|sources|documents|archives|data|information|details|documentation|accounts|reports) (?:is|are) )\bnot widely available\b/gi, "WARN", { density: false }),
  T("39b", "based on the available data (can name a real measurement)", /\bbased on (the )?available data\b/gi, "WARN", { density: false }),
  T("40", "stacked qualifiers", /\b(could|may|might) (potentially|possibly|perhaps|arguably)\b/gi, "FAIL", { ch: { docs: "WARN" }, density: false, hitLv: (what) => (/perhaps|possibly/i.test(what) ? "WARN" : null) }), // a redundant qualifier in a troubleshooting note is a warning only
  T("41", "generic hedge", /\b(generally speaking|to (some|a certain) extent|depends on (various|several|many) factors|a (wide )?(range|variety) of factors)\b/gi, "WARN"),
  T("43b", "no real-time access (a human limitation is possible)", /\bi (don'?t|do not) have (access to )?real-time\b/gi, "WARN", { density: false }),
  T("43", "AI self-reference", mixedCase("\\b(as of my (last|latest) (knowledge |training )?(update|cutoff)|(?:(?=as)(?<=,[ \\t]+|\\(|\\b(?:sure|well|honestly|okay|ok|yes|hi|hello|thanks|certainly|absolutely)[ \\t]+)as (?:an ai(?:[ \\t]+(?:language model|assistant|model|chatbot))?|a large language model)(?=[ \\t]*,[ \\t]*(?:i['’]?(?:m|ve|d|ll)?|my|me)\\b))|(?:(?:(?=as)(?<=(?:^|[.!?:\\n])[ \\t]{0,20}[#>\\[(\"“'`*_—–-]{0,8}[ \\t]{0,20}|(?:^|\\n)[ \\t]{0,20}(?:[-+*•]|\\d{1,9}[.)])[ \\t]+[#>\\[(\"“'`*_—–-]{0,8}[ \\t]{0,20}|\\bI(?:['’]m| am|(?:[ \\t]+(?:just|only|also|mostly|still))?[ \\t]+(?:work|act|serve|function|operate|exist|wrote|write|answer|reply|respond|speak|say)(?:[ \\t]+(?:this|that|it|here|today))?)[ \\t]+|\\bspeaking[ \\t]+)as|⟦cs:(?<=[“\"'‘`])As|As(?=[^.!?\\n]{1,40},[ \\t]*(?:I|my|me)\\b)⟧) (?:an ai (?:language model|assistant|model|chatbot)|a large language model)(?=[ \\t]*[\"”’')\\]*_`]*(?:[,.:;!?—–-]|\\n|$))|as (?:an ai (?:language model|assistant|model|chatbot)|a large language model)(?=[ \\t]+(?:i|i['’]\\w+)\\b)|(?:(?=as)(?<=(?:^|[.!?:\\n])[ \\t]{0,20}[#>\\[(\"“'`*_—–-]{0,8}[ \\t]{0,20}|(?:^|\\n)[ \\t]{0,20}(?:[-+*•]|\\d{1,9}[.)])[ \\t]+[#>\\[(\"“'`*_—–-]{0,8}[ \\t]{0,20}|\\bI(?:['’]m| am|(?:[ \\t]+(?:just|only|also|mostly|still))?[ \\t]+(?:work|act|serve|function|operate|exist|wrote|write|answer|reply|respond|speak|say)(?:[ \\t]+(?:this|that|it|here|today))?)[ \\t]+|\\bspeaking[ \\t]+|\\b(?:works?|worked|acts?|serves?|functions?|operates?)[ \\t]+)as|⟦cs:(?<=[“\"'‘`])As|As(?=[^.!?\\n]{1,40},[ \\t]*(?:I|my|me)\\b)⟧) (?:an ai (?:language model|assistant|model|chatbot)|a large language model)(?=[ \\t]+(?:is|are|was|has|have|trained|designed|developed|built|created|made)\\b))|(?:(?=as)(?<=(?:^|[.!?:\\n])[ \\t]{0,20}[#>\\[(\"“'`*_—–-]{0,8}[ \\t]{0,20}|(?:^|\\n)[ \\t]{0,20}(?:[-+*•]|\\d{1,9}[.)])[ \\t]+[#>\\[(\"“'`*_—–-]{0,8}[ \\t]{0,20}|\\bI(?:['’]m| am|(?:[ \\t]+(?:just|only|also|mostly|still))?[ \\t]+(?:work|act|serve|function|operate|exist|wrote|write|answer|reply|respond|speak|say)(?:[ \\t]+(?:this|that|it|here|today))?)[ \\t]+|\\bspeaking[ \\t]+)as|⟦cs:(?<=[“\"'‘`])As|As(?=[^.!?\\n]{1,40},[ \\t]*(?:I|my|me)\\b)⟧) an ai(?=[ \\t]*`*([,.:;!?]|\\n|$))|\\bI(?:['’]m| am) an ai (?:language model|assistant|model|chatbot)(?=[ \\t]*(?:[,.;:!?]|\\n|$)|[ \\t]+(?:and|so|but|trained|designed|developed|built|created|made|therefore)\\b))\\b", "gi"), "FAIL", { zero: true, zeroCode: true, head: mixedCase("(?:(?:(?=⟦ci:as⟧)(?<=(?:^|[.!?:\\n])[ \\t]{0,20}[#>\\[(\"“'`*_—–-]{0,8}[ \\t]{0,20}|^[ \\t]*(?:[-+*•]|\\d{1,9}[.)])[ \\t]+[#>\\[(\"“'`*_—–-]{0,8}[ \\t]{0,20}|\\bI(?:['’]m| am|⟦ci:[ \\t]+(?:just|only|also|mostly|still)⟧?[ \\t]+⟦ci:work|act|serve|function|operate|exist|wrote|write|answer|reply|respond|speak|say⟧(?:[ \\t]+⟦ci:this|that|it|here|today⟧)?)[ \\t]+|\\bspeaking[ \\t]+)⟦ci:as⟧|(?<=[“\"'‘`])As) ⟦ci:an ai(?:[ \\t]+(?:language model|assistant|model|chatbot))?|a large language model⟧|\\b⟦ci:i(?:['’]m| am) an ai (?:language model|assistant|model|chatbot)⟧)[ \\t]*[\"”’')\\]*_`]*\\n(?![ \\t]*(?!⟦ci:(?:how|what)[ \\t]+(?:can|may)[ \\t]+i\\b⟧)\\p{Ll})", "gmu") }), // a lowercase first-person chatbot question (how can I, how may I, what can I) is not a wrapped continuation. the folded stream has no newline, so a phrase at a line end is read on the line-preserving stream; a lowercase next line is a wrapped sentence
  // 5. tone
  T("44", "promotional puffery", /\b(nestled|breathtaking|rich (cultural )?(heritage|history)|must-(visit|see)|world-class|unparalleled|second to none)\b/gi, "FAIL", { ch: PUFF }),
  T("44b", "promotional puffery", /\b(in the heart of|must-have)\b/gi, "WARN"),
  T("45", "inflated significance", /\b(plays? an? (crucial|pivotal|vital|key|significant) role|(marks?|marking) an? (pivotal|significant|key|major) (moment|shift|milestone)|key turning point|setting the stage for|paving the way for|reflects broader)\b/gi, "FAIL"),
  T("46", "chatbot residue", /\b(certainly!|absolutely!|you'?re absolutely right|i hope this finds you well(?![a-z0-9_]|-[a-z]|[ \t]+(?:enough|fed|rested|read|known|made|done|off|behaved|paid|lit|worn|used|kept|trained|received|liked|loved|deserved|earned|stocked|timed|prepared)\b)|i hope this helps(?=[ \t]*(?:["”’']+[ \t]*)?(?:[.!?]|\n|$))|would you like me to\b)|(?=great)(?<=(?:^|[.!?:\n])\s*(?:(?:[-*•+]|\d+[.)])[ \t]+)?(?:#{1,6}[ \t]+)?["“']?)great questions?(?=[!.,:;?—–-])/gi, "FAIL", { zero: true, head: mixedCase("(?:\\b⟦ci:i hope this helps⟧(?=[ \\t]*[\"”’']*[ \\t]*(?:$(?![\\s\\S])|\\n[ \\t]*(?:\\n|$(?![\\s\\S]))|\\n[ \\t]*(?:\\p{Lu}[\\p{L}'’.-]*|⟦ci:best|thanks|cheers|regards⟧)(?:[ \\t]+\\p{Lu}[\\p{L}'’.-]*){0,2}[ \\t]*,?[ \\t]*(?:\\n|$(?![\\s\\S]))))|(?=⟦ci:great⟧)(?<=^[ \\t]*(?:(?:[-*•+]|\\d+[.)])[ \\t]+)?(?:#{1,6}[ \\t]+)?[\"“']?)⟦ci:great questions?⟧(?=[!.,:;?—–-]))", "gmu"), hitLv: (what, ch, after) => ((/^(would you like me to|absolutely!|you'?re absolutely right)$/i.test(what) ||(/^i hope this finds you well$/i.test(what) && /^[ \t]+(?:after|apart from)\b/i.test(after || "")) || (/^great questions?$/i.test(what) && /^,[ \t]+\p{Lu}[\p{L}'’-]*(?:[ \t]+\p{Lu}[\p{L}'’-]*){0,2}[ \t]*(?:[.!?]|,[ \t]+(?:I|we|he|she|they|you)\b)/u.test(after || ""))) && ["email", "ticket"].includes(ch) ? "WARN" : null) }), // "Great question, Sal." is a personal reply to a named person (a non-density warning in email and ticket). "great question" only as a whole reply at a sentence start (a mention such as "asked a great question about" is ordinary). "would you like me to" is a specific offer in personal mail, so a plain non-density warning in email and ticket
  // Reply openers, a refusal and left-over placeholders: a single hit fails in every channel. Reply openers and refusals count at the start of the text or of a line, so "Sure, the shop opens at nine." and "I'm sorry I missed your call." are ordinary writing.
  T("46d", "chatbot residue (reply opener)", /^[ \t]*(?:[-*•+>#]+[ \t]+)?(?:(?:sure|certainly|absolutely)[!,][ \t]+here(?:'s|[ \t]+(?:is|are|you go))\b|of course!|of course,[ \t]+here(?:'s|[ \t]+(?:is|are))\b)/gim, "FAIL", { zero: true }),
  T("46e", "chatbot residue (opening line that introduces the answer)", /^\s*here(?:'s|[ \t]+is)[ \t]+(?:a|an|the)[ \t]+[^.!?:\n]{1,80}?[ \t](?:about|on|for)[ \t]+[^.!?:\n]{1,100}:(?=\s|$)/gi, "FAIL", { zero: true }),
  T("46f", "chatbot residue (refusal)", /^[ \t]*(?:[-*•+>#]+[ \t]+)?(?:(?:i'?m[ \t]+)?sorry,?[ \t]+but[ \t]+)?i[ \t]+(?:can'?t|cannot|am[ \t]+unable[ \t]+to|won'?t[ \t]+be[ \t]+able[ \t]+to)[ \t]+(?:help|assist)(?:[ \t]+you)?[ \t]+with[ \t]+(?:that|this)(?:[ \t]+request)?(?=[ \t]*(?:[.!]|$))/gim, "FAIL", { zero: true }),
  T("46c", "offer of help", /\bi'?d be happy to\b/gi, "WARN", { density: false }), // an ordinary personal commitment ("I'd be happy to pick up Niko"); a warning, no density weight
  T("46b", "chatbot residue", /\b(let me know if you'?d like|happy to help|feel free to (reach out|ask))\b/gi, "FAIL", { ch: { ...MAIL, docs: "WARN" } }),
  T("47", "customer-service clerk tone", /\b(apologi[sz]e for any inconvenience|rest assured|we have carefully reviewed|thank you for your patience and understanding)\b/gi, "WARN", { ch: { ticket: "FAIL" } }),
  T("48", "false agency", /\bthe (data|numbers|results|market|research) (tells?|shows? us|speaks?|rewards?|suggests? that we)\b|speak for themselves/gi, "WARN"),
  T("50", "manufactured sincerity", /(^|[.!?]\s+)(honestly|to be honest|truth be told|frankly),/gim, "WARN"),
  // 6. formatting
  T("52", "emoji as bullet or heading decoration", EMOJI_BULLET, "FAIL", { ch: SOFT, raw: true }), // a line-leading text status mark (check/cross + status word) is not decoration
  T("52b", "decorative emoji", /[🚀💡🔥✅👉👇☀🤍]/gu, "FAIL", { ch: SOFT, raw: true }),
  T("53", "markdown in a channel that does not render it", /((?:(?<![\p{L}\p{N}_])\*\*|\*\*(?![\p{L}\p{N}_]))(?!\/)[^*\n]*[^*\n\/](?:(?<![\p{L}\p{N}_])\*\*|\*\*(?![\p{L}\p{N}_]))|(?<=^|[\s\p{P}])(?<![/\\.*_-])__[^_\s](?:[^_\n]*[^_\s])?__(?=$|[\s\p{P}])(?![/\\*_-]|\.[\p{L}\p{N}])|(?<=^|[\s\p{P}])(?<![/\\.*_-])_[^_\s](?:[^_\n]*[^_\s])?_(?=$|[\s\p{P}])(?![/\\*_-]|\.[\p{L}\p{N}])|(?<=^|[\s\p{P}])(?<![/\\.*_-])\*[^*\s](?:[^*\n]*[^*\s])?\*(?=$|[\s\p{P}])(?![/\\*_-]|\.[\p{L}\p{N}])|^ {0,3}#{1,6}[ \t]+\S|^---$|^ {0,3}>(?![ \t]*[+\-−]?\d+(?:[.,]\d+)?[ \t]*(?:mm|cm|kg|ms|mV|mA|m|g|s|%|V|A|W|Hz|Ω|°[CF]|psi|bar|kPa|MPa|kHz|MHz|rpm|mph|dB|lbs?|oz|ml|mL|km|µm|kW|Wh|kWh|mAh|GB|MB|px|N|Nm|in(?:ch(?:es)?)?)(?![A-Za-z0-9_]))[ \t]*\S|\[[^\[\]\n]+\]\((?:[^()\n]|\([^()\n]*\))+\)|`[^`\n]+`)/gmu, "FAIL", { only: NO_MD, raw: true, noclaim: true }), // noclaim: inline code and markdown wrap other copy, which the other rules must still see
  T("55", "placeholder left in", /(?<!\[)\[(your|insert|add(?![ \t:]*\])|company|product|name|link|paste)(?=[ \t:\n\]])[^\]\n]{0,300}(?:\n[^\]\n]{1,300})?\](?!\])|(?<!\[)\[source(?![ \t]*:)(?=[ \t\n\]])[^\]\n]*(?:\n[^\]\n]+)?\](?!\])|(?<!\[)\[source[ \t]*:[ \t]*(?:(?=\])|(?:insert|add|paste|your|link|url|name|credit|tbd|todo|here|xxx|n\/a)\b)[^\]\n]{0,300}\](?!\])|\b\d{4}-xx-xx\b|\b(?:INSERT|PASTE)_[A-Z_]+\b|example\.com\/source/gi, "FAIL", { raw: true, zero: true, zeroCode: true }),
  T("55b", "placeholder left in", /\[citation needed\]|\blorem ipsum\b/gi, "FAIL", { raw: true, zero: true }),
  T("55c", "placeholder left in (a bare TODO or TBD line)", /^[ \t]*(?:[-*•+>][ \t]+)?(?:TODO|TBD)[ \t]*(?::|$)/gm, "FAIL", { raw: true, zero: true }), // upper case and at the start of a line only: "the TODO list app" is a name, "todo" in lower case is a word
  T("56", "AI tool trace", /(?=utm_source=)(?<=[?&])(?<!\]\([^\s()]{0,500}[?&])(?<!#[^\s]{0,500}[?&])utm_source=(?:chatgpt\.com|openai|copilot\.com|perplexity)(?![\p{L}\p{N}_%+\/=~@-])(?!\.[\p{L}\p{N}])(?=[&#]|[.,;:!?)\]]*(?:[\s"'<>&#]|$))|(?=utm_source=)(?<=\]\([^\s()]{0,500}[?&])(?<!#[^\s()]{0,500}[?&])utm_source=(?:chatgpt\.com|openai|copilot\.com|perplexity)(?![\p{L}\p{N}_%+\/=~@-])(?!\.[\p{L}\p{N}])(?=[&#)\s"'<>]|$)|(?=referrer=)(?:(?<=[?&])(?<!#[^\s]{0,500}[?&])|(?<![\p{L}\p{N}_=\/%+~@.:?&#-]))referrer=grok\.com(?![\p{L}\p{N}_%+\/=~@-])(?!\.[\p{L}\p{N}])(?=[&#]|[.,;:!?)\]]*(?:[\s"'<>&#]|$))|contentreference\[oaicite|oai_citation|(?<![\p{L}\p{N}_])turn\d+(search|view)\d+(?![\p{L}\p{N}_])/giu, "FAIL", { raw: true, zero: true, zeroCode: true, attr: true, reAttr: /(?=utm_source=)(?<=[?&])(?<!#[^\s]{0,500}[?&])utm_source=(?:chatgpt\.com|openai|copilot\.com|perplexity)(?![\p{L}\p{N}_%+\/=~@-])(?=[&#\s]|$)|(?=referrer=)(?:(?<=[?&])(?<!#[^\s]{0,500}[?&])|(?<![\p{L}\p{N}_=\/%+~@.:?&#-]))referrer=grok\.com(?=[&#\s]|$)|contentreference\[oaicite|oai_citation|(?<![\p{L}\p{N}_])turn\d+(search|view)\d+(?![\p{L}\p{N}_])/giu }), // an exact query key; a destination (markdown "(...)" or an HTML attribute) ends at its own boundary, so a trailing period is part of the value there
  T("57", "hyphenated-pair habit", /\b(data-driven|user-centric|future-proof|cutting-edge|state-of-the-art|best-in-class|next-gen(eration)?|top-notch)\b/gi, "WARN"),
  // 7. content
  T("58", "vague attribution", /\b(experts (say|believe|agree|argue|suggest|warn)|studies (show|suggest|have shown)|research (shows|suggests) that|many (people )?(believe|say|argue)|industry (reports|experts|observers)|observers have (noted|cited)|critics (argue|say)|it is (widely|generally) (believed|accepted))\b/gi, "WARN"),
  T("59", "media-coverage padding", /\b(featured in (multiple|several|numerous|various)|(widespread|significant) (media )?(attention|coverage)|has garnered (attention|praise|acclaim))\b/gi, "WARN"),
  T("60", "speculative filler about people", /\b(maintains? a (low|private) profile|keeps? (his|her|their) personal (life|details) private)\b/gi, "WARN"),
  T("65", "AI-default names", /\b(elara|sarah chen|dr\. chen|emily carter)\b/gi, "WARN"),
  // 8. marketing copy (ids 66-80)
  T("66b", "marketing slogan (a literal greeting or farewell is possible)", /\bsay (goodbye|hello) to\b/gi, "WARN", { ch: { listing: "FAIL", caption: "FAIL", social: "FAIL", "video-meta": "FAIL" }, density: false, hitLv: (what, ch, after, before) => ((/\b(?:I|we)\b[^.!?\n]{0,60}\bto[ \t]*$/i.test((before || "").split(/[.!?\n]/).pop()) || /\b[A-Za-z][A-Za-z'’-]*[ \t]+(?:came|went|ran|walked|drove|popped|hurried|rushed|stopped|called|turned up|showed up)(?:[ \t]+(?:over|by|down|out|up|round|along|in))?[ \t]+to[ \t]*$/i.test((before || "").split(/[.!?\n]/).pop())) && /^[ \t]+\p{Lu}[\p{L}'’-]*(?:[ \t]+\p{Lu}[\p{L}'’-]*){0,2}(?=[.!?,;]|[ \t]|$)/u.test(after || "") || /^[ \t]+(?:my|our|your|his|her|their)[ \t]+(?:mom|mum|mother|dad|father|sister|brother|grandma|grandpa|grandmother|grandfather|aunt|uncle|cousin|son|daughter|wife|husband|partner|nan|nana|gran)\b/i.test(after || "") || /^[ \t]+(?:(?:Mr|Mrs|Ms|Mx|Dr|Prof)\.?[ \t]+)?\p{Lu}[\p{L}'’-]*(?:[ \t]+\p{Lu}[\p{L}'’-]*){0,2}[ \t]+for[ \t]+(?:me|us)\b/u.test(after || "") || /^[ \t]+(?:him|her|them)[ \t]+for[ \t]+(?:me|us)\b/i.test(after || "") || /^[ \t]+\p{Lu}[\p{L}'’-]*(?:[ \t]+\p{Lu}[\p{L}'’-]*){0,2}[ \t]+[Oo]n your way (?:in|out|over|back)\b/u.test(after || "") || /^[ \t]+\p{Lu}[\p{L}'’-]*(?:[ \t]+\p{Lu}[\p{L}'’-]*){0,2}(?:[.!?]|[ \t]+(?:if|when)\b[^.!?\n]{1,80}[.!?])[ \t]+(?:He|She|They)\b/u.test(after || "") || /^[ \t]+\p{Lu}[\p{L}'’-]*(?:[ \t]+\p{Lu}[\p{L}'’-]*){0,2}[ \t]+(?:if\b[^.!?\n]{0,80}|when you (?:see|meet|run into))[ \t]+(?:him|her|them)\b/u.test(after || "") ? "WARN" : null), afterLen: 160 }), // a greeting to a named person "for me/us" is literal
  T("66", "marketing slogan", /\b(unleash (the|your)|transform the way (you|your)|the future of [a-z ]{1,20} is here|built for teams (who|that)|join (thousands|millions) of|this changes everything|[a-z]+, (reimagined|redefined))\b/gi, "FAIL"),
  T("67", "effortless / few-clicks claim", /\b(effortless(ly)?|in (just )?a few (clicks|taps)|all-in-one|everything you need to)\b/gi, "WARN"),
  T("68", "AI vocabulary", /\b(paradigm|synergy|myriad|plethora|utili[sz](e|es|ed|ing)|supercharg(e|es|ed|ing)|turbocharg(e|es|ed|ing)|harness(es|ed|ing)?|holistic|innovative|revolutionary|transformative|ecosystem)\b/gi, "WARN"),
  T("69", "intensifier", /\b(deeply|significantly)\b/gi, "WARN"),
  T("70", "colon reveal", /(^|[.!?]\s+)(one word|the secret|the trick|the key|the best part|the upshot):/gim, "WARN"),
  T("71", "self-narration", /\b(this is where it gets interesting|the takeaway is simple|here'?s why (this|that|it) matters)\b/gi, "FAIL"),
  T("72", "tidy closer", /\b(you|your [a-z]+) deserves? better\b|\b(starts|begins) (now|today)\.?\s*$/gim, "WARN"),
  T("73", "fake vulnerability", /\b(i'?ll be honest|i was skeptical (too|at first)|let'?s be honest|we get it(?=[ \t]*(?:[.!?:](?:\s|$)|$)))\b/gi, "WARN", { ch: { email: "FAIL", caption: "FAIL", social: "FAIL" }, hitLv: (what, ch) => (ch === "email" && /^i'?ll be honest$/i.test(what) ? "WARN" : null) }),
  T("74", "weasel social proof", /\btrusted by (industry leaders|thousands|leading)\b/gi, "FAIL"),
  T("75", "abstract subject", /\b(our (solution|platform)|the platform) (enables|empowers|allows)\b/gi, "WARN"),
  T("76", "over-explaining", /\bthink of it as\b|\bimagine (never|a world|if)\b/gi, "WARN"),
  T("77", "hype punctuation", /[?!]{2,}/g, "FAIL", { chRe: { docs: /(?=[?!])(?!(?:(?<=\bnullish coalescing operator[^.!?\n]*)|(?=\?\?,?[ \t][^.!?\n]*\bnullish coalescing operator\b))\?\?(?![?!]))(?!(?:(?<=\bdouble factorial[^.!?\n]*\d)|(?<=\d)(?=!!,?[ \t][^.!?\n]*\bdouble factorial\b))!!(?![?!]))[?!]{2,}/gi } }), // in docs a numeric !! right after the label `double factorial` is notation
  T("77b", "exclamation mark", /(?<![?!])!(?![?!\[])/g, "WARN", { density: false, ch: { caption: "OFF", social: "OFF", email: "OFF" } }),
  T("78", "unicode bold or italic letters", /[\u{1D400}-\u{1D7FF}]+/gu, "FAIL", { raw: true, chRe: { docs: /(?<![\p{L}\p{N}])[\u{1D400}-\u{1D7FF}](?=[⁰¹²³⁴-⁹₀-₉]*(?![⁰¹²³⁴-⁹₀-₉])[\p{L}\p{N}])|[\u{1D400}-\u{1D7FF}]{2,}|(?<=[\p{L}\p{N}])[\u{1D400}-\u{1D7FF}]/gu } }), // docs: an isolated mathematical symbol (𝑥 = 12) is notation; decorated words still fail
  T("79", "placeholder left in", /\[(NEED|TODO|TBD)\b[^\]\n]{0,300}\]/gi, "FAIL", { raw: true, zero: true, zeroCode: true }),
  // 9. second pattern set (ids prefixed r2- because its numbers 66-90 clash with the block above)
  T("r2-66", "figurative consultant verb", /\b(lands?|landed) (well|badly|differently|hard)\b|\b(sits?|sat) (elsewhere|at the (heart|center|core))\b|\bsurfac(es|ed|ing) (a|the|an) (pattern|tension|question|insight)\b|\bearns? (its|their) (place|keep|spot)\b/gi, "WARN"),
  T("r2-67", "vendor-flagged adverb", /\bstraightforward(ly)?\b/gi, "WARN"),
  T("r2-68", "2026 encyclopedia label", /\b(maintains? an? (active |strong )?(digital|online|social media) presence|is (identified|recognized) as (a|an|one of)|has been associated with)\b/gi, "WARN"),
  T("r2-69", "distinction hedge", /\bshould (not be confused with|be distinguished from)\b/gi, "WARN", { ch: FAILS("caption", "listing", "social") }),
  T("r2-70", "source-reading residue", /\b(based on (the|this) (text(?![ \t]+(?:of|messages?)\b|[ \t]+in[ \t]+(?:cell[ \t]+)?\$?[A-Z]{1,3}\$?\d+\b)|passage(?![ \t]+of\b)|provided[ \t]+(?:text(?![ \t]+(?:of|messages?)\b)|passage(?![ \t]+of\b)|information|context)|information provided)|according to the (provided|given) (text|information|context)|from the (provided|given) (text|context))\b/gi, "FAIL", { zero: true }),
  T("r2-71", "urgency inflation", /\b(more (important|critical|urgent) than ever|now more than ever|can('?t| no longer) afford to (ignore|wait)|stakes have never been higher|there'?s never been a better time)\b/gi, "FAIL"),
  T("r2-72", "cross-sentence negation", /\b(?:(?:is|are)n'?t (?:a|an|just|about|luck|the)|(?:was|were)n'?t (?:just|about|luck))\b[^.!?\n]{0,40}\.\s+(it|this|that|they)('s| is| was| are| were)\b/gi, "FAIL", { ch: { docs: "WARN", ticket: "WARN" }, hitLv: (what, ch, after) => (/^[^.!?\n]*\d/.test(after || "") ? "WARN" : null) }), // a figure in the sentence after "It's" is a concrete identification, so a warning. docs and ticket: a literal correction ("It isn't a relay. It's a fuse.", "the bracket isn't a handle. It's a stop") is ordinary there
  T("r2-73", "pseudo-cleft setup", /(^|[.!?]\s+)what (makes|matters|really matters|sets|most people (miss|get wrong)|stands out|surprised me)\b[^.!?\n]{0,40}\b(is|are|was)\b/gim, "WARN", { escalate: 2, dropIf: (rest) => /^(?:[^.!?]|(?<=\d)\.(?=\d)|(?<=\b(?:Dr|Mr|Mrs|Ms|Prof|St|Jr|Sr))\.)*\?/.test(rest.split(/\n[ \t]*\n/)[0]) }),
  T("r2-74", "shell-noun label then colon", /(^|[.!?]\s+)the (result|problem|catch|takeaway|upshot|reality|lesson|bottom line|kicker)( is simple)?\s*[:?]/gim, "FAIL"),
  T("r2-75", "mic-drop closer", /(^|[.!?]\s+)(that'?s the (difference|point|whole point|secret|game)|that changes everything|and that matters|and it shows|and that'?s (huge|everything))\.[ \t]*(?=\n[ \t]*\n|\s*(?![\s\S]))/gim, "FAIL"), // the phrase must end its paragraph (blank line or end of text), not a soft-wrapped line
  T("r2-76", "same X. same Y. different Z.", /\bsame [a-z]+\.\s+same [a-z]+\.\s+(different|but)\b/gi, "FAIL", { ch: { caption: "WARN" }, noDensity: ["caption"] }), // a family-photo caption can use the shape literally
  T("r2-77", "false exclusivity", /\b(the only [a-z ]{1,20} you'?ll (ever )?need|(what|the thing) (nobody|no one) (tells you|talks about)|most people don'?t (know|realize)|the secret (to|that))\b/gi, "FAIL", { titleWarn: true, hitLv: (what, ch) => (/^the secret to$/i.test(what) && ["article", "docs", "email", "ticket"].includes(ch) ? "WARN" : null) }), // a bare "the secret to" is a plain warning in plain-prose channels
  T("r2-78", "cataphoric forecast", /\b(here are|there are) (two|three|four|five|\d+) (reasons|things|ways|lessons|takeaways)\b|\bcomes down to (one|two|three) things?\b/gi, "WARN", { escalate: 2, lv: (c) => (c.listicle ? "OFF" : null) }),
  T("r2-79", "narrative pivot", /\b(here'?s where it gets (interesting|tricky|weird)|then everything changed|but (there'?s|here'?s) a catch|fast[- ]forward to)\b|\bplot twist[:!]/gi, "FAIL"),
  T("r2-80", "look-ahead pivot", /\b(looking ahead|moving forward|going forward),[^.\n]{0,80}\b(poised|pivotal|well-positioned|set to)\b/gi, "FAIL"),
  T("r2-81", "hedged symmetry", /\b(both (have|offer) (their|its) (merits|strengths)|there are pros and cons|each has (its|their) (place|merits|strengths)|it (really )?depends on your (needs|use case))\b/gi, "WARN", { lv: (c) => (c.channel === "article" && c.review ? "FAIL" : null) }),
  T("r2-86", "emotion-word inflation", /\b(delightful|a joy to|frustrating|thrilling|heartwarming|satisfying|exciting|refreshing)\b/gi, "WARN"),
  T("r2-87", "distanced retrospection", /\b(looking back|in hindsight|in retrospect),[^.\n]{0,60}\b(proved|became clear|revealed|taught)\b/gi, "WARN"),
  T("r2-88", "legacy section on a minor subject", /^#+\s*(awards and recognition|legacy and impact|cultural impact|reception and legacy)\s*$/gim, "WARN"),
  T("r2-89", "engagement-bait closer", /^[ \t]*["“‘]?(agree\?|thoughts\?|what do you think\?|what would you add\?|am i wrong\?)[^\p{L}\p{N}\n]*$/gimu, "WARN", { ch: FAILS("social", "caption") }),
  T("r2-listing-hype", "hype opener in a listing", /(?=[edui])(?<=^[ \t]*(?:(?:[-*•+]|\d+[.)])[ \t]+)?["“‘']?)(experience|discover|elevate|unleash|introducing)(?:[ \t]+|[ \t]*\n[ \t]*)(the|your)\b/gim, "FAIL", { only: ["listing"] }),
  // The Amazon bullet rules are unconfirmed against the platform's official text: WARN until confirmed.
  T("r2-listing-promo", "promotional word in a listing bullet", /(\bbest[- ]?seller\b|#1\b|\bfree shipping\b|\blimited time\b|\bguaranteed?\b|\bon sale\b)/gi, "WARN", { only: ["listing"] }),
  T("r2-script-open", "stock video opener", /\b(in today'?s video|in this video,? (we|i)('ll| will)|before we (dive|get) in|smash (that|the) like)/gi, "WARN", { only: ["script", "video-meta"], early: { words: 75, level: "FAIL", channels: ["script"] } }),
  // 10. friendly-copy recall. Phrases a careful human uses often stay WARN (density); FAIL is for stock combos and channel-specific cases.
  T("r2-gift", "gift-copy filler", /\b(adds? a touch of (charm|elegance|magic|class|style|warmth|whimsy|personality)|lovingly (made|crafted|handcrafted|designed)|beautifully (handcrafted|crafted))\b/gi, "FAIL"),
  T("r2-gift2", "gift-copy filler", /\b(perfect (gift|present) for (your )?(loved ones|any occasion|everyone)|with care and attention to detail)\b/gi, "FAIL"),
  T("r2-gift-w", "gift-copy filler", /\b((hand)?made with (love|care)|beautifully (made|designed)|attention to detail|perfect (gift|present) for (her|him|mom|dad))\b/gi, "WARN"),
  T("r2-howto", "how-to filler", /\b(follow these (simple|easy|quick) steps|by following these (simple )?steps,? you('ll| will) ensure)\b/gi, "FAIL"),
  T("r2-howto-w", "how-to filler", /\b(by following these steps|follow these steps|to get started|an? extra layer of (protection|security)|navigate to the [^.\n]{1,40} to access)\b/gi, "WARN"),
  T("r2-cap", "caption cliche", /\b(nature never fails|never fails to (amaze|inspire|impress)|there'?s something (truly|so|just) (special|magical) about)/gi, "FAIL", { only: ["caption", "social", "video-meta", "listing"] }),
  T("r2-cap-magic", "caption cliche", /\b[a-z]+ magic\s*✨/gi, "FAIL", { only: ["caption", "social", "video-meta", "listing"] }),
  T("r2-contrarian", "contrarian hook", /\bmost people (think|believe|assume|get)\b[^.!?\n]{1,80}[.!?]\s+(they'?re|that'?s) (wrong|a lie|backwards)\b/gi, "FAIL"),
  // an unnamed straw opinion, then a rebuttal in the next sentence. The opinion alone is a plain warning; docs warn for both.
  // one shared sentence body (a period between digits is not a boundary). FAIL only for a stock dismissal after the opener or a stock negation after ", but" in the same sentence; a general pivot (but, however, actually) stays the opener's WARN.
  T("r2-straw", "arguing with no one (straw opinion, then a rebuttal)", new RegExp(`${STRAW_START}${STRAW_OPEN}(?:${STRAW_BODY}[.!?]["”]?\\s+${STRAW_STOCK}|${STRAW_BODY},\\s+but\\s+(?:it|that|this|they)\\s+(?:doesn'?t|does not|isn'?t|is not|won'?t|will not|aren'?t|are not|can'?t|cannot|didn'?t|did not)\\b)`, "gi"), "FAIL", { ch: { docs: "WARN" }, density: false }),
  T("r2-straw-w", "arguing with no one (straw opinion)", new RegExp(`${STRAW_START}(?:${STRAW_OPEN}|${STRAW_HINT})${STRAW_BODY}`, "gi"), "WARN", { density: false, chRe: { email: STRAW_W_MAIL, ticket: STRAW_W_MAIL } }),
  T("r2-cap-w", "caption cliche", /\b(there'?s something (special|magical) about|(dip|dips|sink|sinks|sinking|dipping) below the horizon)\b/gi, "WARN"),
  T("r2-hashtags", "hashtag block", /(?:^|[ \t](?<!(?:^|[ \t])#[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]*[ \t]))#[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]*(?:[ \t]#[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]*){3,}[ \t]*$/gmu, "WARN", { only: ["caption", "social"], density: false }),
  T("r2-filler", "marketing filler", /\b(hope this (email|message) finds you( well)?|discover the difference|special just for you|explore everything)\b/gi, "FAIL"),
  T("r2-announce", "announcement cliche", /\b((i'?m|we'?re|i am|we are) (thrilled|excited|delighted|pleased) to (announce|share))\b/gi, "WARN", { ch: FAILS("social", "email"), anyLv: true, hitLv: (what, ch, after) => (/\bshare$/i.test(what) && /^[ \t]+(?:a|an|the|my|our|your|his|her|their)[ \t]+(?:taxi|cab|ride|lift|car|van|bus|train|bench|seat|table|booth|driving)\b/i.test(after || "") ? "WARN" : null) }), // "I'm delighted to share a taxi" has a literal transport or seating object (non-density WARN); the news form stays a FAIL
  T("r2-offer", "offer filler", /\b(don'?t miss out( on)?|we'?ve got you covered|(has|have) you covered)\b/gi, "WARN", { ch: FAILS("email", "social", "caption", "listing", "video-meta") }),
  T("r2-whether", "whether you're X or Y", /\bwhether you'?re [^.!?\n,]{2,60}\bor\b[ \t]+(?!not\b)[\p{L}\p{N}]+(?:[ \t]+[\p{L}\p{N}]+)?/giu, "WARN", { ch: FAILS("email", "script", "video-meta", "social", "caption", "listing"), afterLen: 160, hitLv: askWhether }), // inside a direct request question ("can you confirm whether you're taking the van or the trailer?") it is a plain non-density warning in email and ticket
  T("r2-social", "social-post cliche", /\b(reflecting on this journey|here are \d+ key (lessons|takeaways)|here are \d+ (lessons|things) i'?(ve)? ?learned|let me know in the comments( below)?)\b/gi, "FAIL", { only: ["social", "caption"] }),
  T("r2-comments", "comment prompt", /\blet me know in the comments\b/gi, "WARN"),
  T("r2-clerk", "clerk filler", /\b(thank you for reaching out|please don'?t hesitate to (reach out|contact)|please allow \d[-–]?\d* (business )?days|it appears that)\b/gi, "WARN"),
  T("r2-clerk-f", "clerk filler", /\b(i understand how (frustrating|difficult|inconvenient|upsetting|disappointing)|we'?re here to help)\b/gi, "WARN", { ch: FAILS("ticket", "email") }),
  T("r2-review", "review filler", /\b(an? stellar (choice|option|pick)|(truly |really )?delivers? an? (immersive|seamless|exceptional|unparalleled|unforgettable) [a-z]+)\b/gi, "FAIL"),
  T("r2-review-w", "review filler", /\b(highly recommended|immersive (listening |viewing |gaming )?experience|anyone (seeking|looking for)|top-tier)\b/gi, "WARN"),
  T("r2-vocab", "essay filler", /\b(backbone of|is essential (for|to)|never be an afterthought|from an? (challenge|problem|burden) (in)?to an? (opportunity|advantage|strength)|it is recommended to|everyone thrives|a natural choice for|powerful (workflow|feature)s?)\b/gi, "WARN"),
  // 11. pattern families, not sample phrases. Careful-human phrases stay WARN (density); FAIL is channel-scoped.
  T("r2-list-fx", "listing filler", /\b(experience (?:crystal[- ]clear|the[ \t]+\w+)|brings? your \w+ to life|hassle[- ]free (experience|setup|use)|ergonomically designed|always here to help)\b/gi, "WARN", { ch: { listing: "FAIL" } }),
  T("r2-list-fx3", "listing filler (a concrete list of uses is possible)", /\bperfect for (the )?\w+,? \w+,? (and|or) \w+\b/gi, "WARN", { density: false }), // "perfect for boots, skates, and shoes" can be a concrete list
  T("r2-list-fx2", "listing filler", /\b(so you can (stay|enjoy|keep|focus|relax)|dedicated (customer )?(support|service) team|immersive sound|crystal[- ]clear (audio|sound|quality)|worry[- ]free)\b/gi, "WARN"),
  T("r2-cap2", "caption cliche", /\b(appreciate the little things|grateful for (days|moments|times) like|tell us (below|in the comments)|what'?s your (perfect|favou?rite|ideal) [a-z ]{1,20}\?|(sunday|monday|friday|weekend|summer|cozy|mood|good|beach|holiday) vibes\b|[a-z]+ vibes only)/gi, "WARN", { ch: FAILS("caption", "social", "video-meta") }),
  T("r2-cap2b", "caption cliche", /\bnothing beats\b/gi, "WARN", { density: false }), // a plain human comparison; it only counts next to other tells
  T("r2-cap3", "caption cliche", /\b(slow(ing)? down and (appreciate|enjoy)|living my best life|take a moment to (slow down|appreciate)|life'?s little (things|moments))\b/gi, "WARN"),
  T("r2-emoji3", "more than 2 emoji in one post (style rule)", EMOJI3, "FAIL", { only: ["caption", "social"], raw: true, noclaim: true }),
  T("r2-hashtags5", "hashtag block, 6 or more tags (over the Instagram cap of 5)", /(?:(?:^|[ \t])#[\p{L}\p{N}_][\p{L}\p{M}\p{N}_]*){6}(?![\p{L}\p{M}\p{N}_])/gmu, "FAIL", { only: ["caption", "social"] }),
  T("r2-ytdesc", "review-description filler", /\b(brings? a lot to the table|live up to the hype|make an informed (decision|choice)|(we|i) take a closer look at|in this in-depth (review|look|video)|is (it|the [^?\n]{1,30}) worth (it|upgrading|buying)[^?\n]{0,20}\?)/gi, "WARN", { ch: FAILS("video-meta", "script") }),
  T("r2-li", "LinkedIn lesson frame", /\b(i'?ve learned one thing:|one lesson (i'?ve|that) [^.\n]{0,30}:|what'?s the biggest lesson [^?\n]{1,40}\?)/gi, "WARN", { ch: FAILS("social") }),
  T("r2-bait", "engagement bait", /\b(follow (me )?for more|like (and|&|or|,) ?(re-?tweet|re-?post|share|comment|subscribe)( this)? if|like,? share,? (and )?(subscribe|follow)|(re-?tweet|re-?post|share) if (this|you) (resonated|agree|helped|found)|drop (a [a-z]+|it|them|yours) (below|in the comments)|(don'?t forget|make sure) to (like|subscribe|hit (?:the notification bell|(?:the|that) (?:like|follow|subscribe) button))|hit the notification bell|watch (un)?til the end( to find out)?|(smash|hit) (that|the) (like|follow) button)\b/gi, "FAIL"),
  T("r2-thread", "thread cliche", /\b(here'?s what \d+ (years?|months?|decades?) of [^.\n]{1,50} taught me|most people (get|think|believe|assume|do) [^.!?\n]{1,40} (wrong|backwards)|(is|are) (a|your|the) (superpower|greatest asset|biggest asset|secret weapon)|\w+ (isn'?t|is not) a (destination|race|sprint|marathon)[^.\n]{0,20}[,;] (it'?s|it is) a\b|the bottom line\?)/gi, "FAIL", { only: ["social", "caption", "video-meta", "script", "article"] }),
  T("r2-thread-w", "thread cliche", /(🧵|\b(\w+ beats \w+|compound(s)? over time|taught me (about|how)|small daily habits)\b)/giu, "WARN"),
  T("r2-blurb", "book-blurb cliche", /\b(web of (lies|deceit|secrets|betrayal)|(uncover|discover|unravel|reveal)(ing|s)? (a|the) (dark )?(secret|truth) that (will|could|would)|secret that will change everything|edge of (your|their) seat|heart-?pounding|gripping (thriller|tale|read|page-turner)|(must|has to|will have to) (confront|face) (her|his|their) (past|demons|fears)|one (man|woman|detective|girl|boy|mother|father) (must|has to|will)\b|page-turner|unputdownable|twists and turns|(will )?keeps? you guessing)/gi, "WARN", { ch: FAILS("listing") }),
  T("r2-cta-buy", "buy-now closer", /\b(grab your copy|get your copy (today|now)|order (your copy )?(today|now)|don'?t wait,? (order|buy|grab))\b/gi, "WARN", { ch: FAILS("listing", "caption", "social"), hitLv: (what, ch, after) => (/^order (today|now)$/i.test(what) && /^[ \t]+(by (phone|email|e-mail|post|mail|telephone)|in person)\b/i.test(after) ? "WARN" : null) }), // "Order now by phone on ..." names an ordering method, so it is an instruction, not a closer
  T("r2-fans", "comp-title filler", /\bperfect for (fans|readers|lovers) of\b/gi, "WARN"),
  T("r2-compare", "hedged verdict", /\b(the (choice|decision|answer) (ultimately |really )?(depends|comes down) (on|to) [^.\n]{1,30}|if you (value|prioritize|prefer|need) [^.\n]{1,40}, [A-Z][\w ]{1,25} (is|may be|might be) (the|a) (better|best|good|great|right) (choice|fit|option|pick))\b/gi, "WARN", { lv: (c) => (c.channel === "article" && c.review ? "FAIL" : null) }),
  T("r2-compare2", "comparison filler", /\b(stand(s)? out as (two|one) of the most [a-z]+|(may|might) be the way to go|a favou?rite among (power )?users|cater(s)? to different (needs|users|audiences)|which is (right|best) for you\?)/gi, "WARN", { ch: FAILS("article") }),
  T("r2-news","news filler", /\b(it remains to be seen|one thing is (clear|certain)|doubling down on|more [a-z]+ and [a-z]+ than ever before|only time will (tell|reveal)|reshape the (competitive |digital )?landscape)\b/gi, "FAIL", { only: ["article", "social", "email", "video-meta"] }),
  // 12. figurative tapestry and further stock shapes. WARN + density; scoped to channels where they are tells.
  T("r2-tapestry", "figurative tapestry", /\b(?:a |the )?(?:(?:rich|vibrant|intricate) )?tapestry of\b/gi, "WARN"),
  T("r2-b3-diff", "generic uplift ending", /\bmak(?:e|es|ing) (?:a|the) (?:real |truly |big |huge |lasting |positive |measurable |meaningful |world of )+difference\b/gi, "WARN", { ch: { docs: "OFF", ticket: "OFF" } }),
  T("r2-b3-teaser", "teaser then payoff", /\bdoes more than you (?:might|may|would|could) (?:think|expect|realize)\b|\bthe next time you (?:hear|see|spot|notice|pick up|walk past|open|use)\b[^.!?\n]{0,70},? you'?ll (?:know|understand|remember|realize|see)\b|\bsee how (?:a|an|one|just one|a single|a simple) [a-z -]{1,30} (?:can|could|will|might)\b/gi, "WARN", { only: ["script", "video-meta", "social", "caption", "article", "listing"] }),
  T("r2-b3-preview", "preview of the next beats", /\balong the way,? (?:we'?ll|we will|you'?ll|you will|i'?ll|i will)\b/gi, "WARN", { only: ["script", "video-meta", "social", "article"] }),
  T("r2-b3-remind", "reminder pivot to a life lesson", /\b(?:is|are|as|be|just) (?:a |another )?(?:gentle |simple |little |small |quiet |lovely |sweet )?reminder that (?:sometimes|the (?:simplest|little|small|best)|even the|little things|small things|life)\b|\ba reminder that sometimes\b/gi, "WARN", { only: ["caption", "social", "video-meta", "article", "listing"] }),
  T("r2-b3-slogan", "slogan closer", /\b(?:a )?(?:small|simple|tiny|little) (?:idea|step|change|gesture|habit|act) with a (?:big|huge|real|lasting|powerful|outsized) (?:impact|difference|effect)\b|\blet the [a-z]+ begin\b/gi, "WARN", { only: ["social", "caption", "video-meta", "article", "listing", "email"] }),
  T("r2-b3-listing", "listing opener and closer", /\bgive your [a-z' -]{1,30} a (?:home|new home|place to live)\b|\ban? (?:easy|perfect|simple|great|welcome|stylish|elegant|effortless) (?:addition|touch) to any [a-z -]{1,30}\b/gi, "WARN", { only: ["listing", "social", "caption", "article"] }),
  T("r2-b3-mail", "mail preamble and stock appreciation", /\bwe'?re writing to (?:let you know|inform you|share)\b|\bwe (?:really )?appreciate your (?:flexibility|patience|understanding|cooperation|continued support)\b/gi, "WARN", { only: ["email", "ticket"] }),
];

// <!-- no-ai-writing: off --> ... <!-- no-ai-writing: on --> hides a block from the scan (docs that quote tells).
// Each marker must sit alone on its line, so documenting the marker in backticks inside a sentence does not trigger it.
// findMarkers validates the pairing and returns the exact source spans; applyExempt blanks only those spans, so what the audit saw is what gets hidden.
// A comment that opens with `no-ai-writing:` but spans lines, or a standalone one that is not exactly `off` or `on`, is `malformed` (the CLI exits 2 at its line).
// with `md` (a Markdown-rendering input) a marker whose row starts inside a parsed code span, fence or indented block is literal code, not a directive: the audit and the masking both skip it.
export function findMarkers(text, md = false, cm = null) { // cm: offsets of real HTML comment tokens (.html/.htm). Only a row that starts at one is a directive; attribute values, textarea text and the inside of a larger comment are not
  const markers = [], spans = []; let open = null, unmatched = null, malformed = null, pos = 0;
  // inside(ranges): is an offset in any [a, b)? The ranges are merged and sorted once, so each lookup is a binary search (a file with thousands of marker rows stays linear-ish).
  const inside = (ranges) => {
    const rs = ranges.filter(([a, b]) => b > a).sort((x, y) => x[0] - y[0]), m = [];
    for (const [a, b] of rs) { const last = m[m.length - 1]; if (last && a <= last[1]) last[1] = Math.max(last[1], b); else m.push([a, b]); }
    return (o) => { let lo = 0, hi = m.length - 1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (o < m[mid][0]) hi = mid - 1; else if (o >= m[mid][1]) lo = mid + 1; else return true; } return false; };
  };
  const tk0 = !cm && md && /no-ai-writing/i.test(text) ? mdTokenize(text) : null, codeAt = tk0 ? [...tk0.fences, ...tk0.indented, ...tk0.codes].map((c) => [c.s, c.e]) : [], inCode = inside(codeAt), inComR = inside(tk0 ? [...tk0.comments, ...tk0.tags].map((c) => [c.s + 1, c.e]) : []), inCom = (o) => !!tk0 && inComR(o); /* a row inside a whole HTML tag (a quoted attribute value) is attribute text, never a directive */ // a candidate strictly inside a comment the tokenizer recognized is example text, not a directive
  for (const x of text.matchAll(/<!--\s*no-ai-writing\s*:[\s\S]*?(-->|$)/gi)) if ((cm ? cm.has(x.index) : !inCode(x.index) && !inCom(x.index)) && (x[0].includes("\n") || !x[1])) { malformed = { line: lineNumber(text, x.index) }; break; }
  const rows = text.split("\n");
  rows.forEach((row, i) => {
    const start = pos; pos += row.length + 1;
    if (cm ? !cm.has(start + (row.length - row.trimStart().length)) : (codeAt.length && inCode(start + (row.length - row.trimStart().length))) || inCom(start + (row.length - row.trimStart().length))) return;
    const m = row.match(/^[ \t]*<!--[ \t]*no-ai-writing:[ \t]*(off|on)[ \t]*-->[ \t\r]*$/i);
    if (!m) { if (!malformed && /^[ \t]*<!--[ \t]*no-ai-writing[ \t]*:/i.test(row) && /-->[ \t\r]*$/.test(row)) malformed = { line: i + 1 }; return; } // a standalone directive that is not exactly off/on
    const kind = m[1].toLowerCase(); markers.push({ kind, line: i + 1 });
    if (kind === "off") { if (open && !unmatched) unmatched = { kind, line: i + 1 }; if (!open) open = { start, line: i + 1 }; }
    else if (!open) { if (!unmatched) unmatched = { kind, line: i + 1 }; }
    else { spans.push([open.start, start + row.length]); open = null; }
  });
  if (open) { if (!unmatched) unmatched = { kind: "off", line: open.line }; spans.push([open.start, text.length]); }
  return { markers, spans, unmatched, malformed };
}
// The error text for a malformed or unmatched marker (null when the markers are fine); check.mjs and strip-invisible.mjs both refuse such a file with it.
export const markerProblem = ({ unmatched, malformed }, file) => malformed
  ? `malformed no-ai-writing marker (a marker is one line, alone on it: <!--, optional spaces or tabs, no-ai-writing:, optional spaces or tabs, off or on in any letter case, optional spaces or tabs, -->; usual form "<!-- no-ai-writing: off -->" or "<!-- no-ai-writing: on -->"): ${file}:${malformed.line}`
  : unmatched ? `unmatched no-ai-writing ${unmatched.kind} marker: ${file}:${unmatched.line}` : null;
export const applyExempt = (text, md = false, cm = null) => { // each exempt span is blanked (newlines kept); the pieces are joined once, so the cost stays linear however many spans there are
  const parts = []; let p = 0;
  for (const [a, b] of findMarkers(text, md, cm).spans) { parts.push(text.slice(p, a), text.slice(a, b).replace(/[^\n]/g, " ")); p = b; }
  return parts.length ? parts.join("") + text.slice(p) : text;
};
// Quoted wording (a "..." or “...” span, or a blockquote) is exempt from the wording rules in exactly two cases, both judged OUTSIDE the quoted words:
//   (a) the text just before the quote ends with a speech verb and a colon: "Maria said:", "wrote:", "says:", "writes:", "told us:", "asked:"
//       (same line before the quote, or, for a quote that starts its line, the line before it);
//   (b) the line just after the quote or block starts with "— " or "-- " and a capitalised source (the source line must sit outside the blockquote).
// Anything else is the writer's own copy and is scanned. Zero-tolerance rules scan inside quotes regardless (see scanProse).
// (Approved exemption spans are blanked earlier.)
// The cue is anchored at the end of the text before a quote, so only the tail can matter: a very long row is not rescanned from its start for every quote (linear, not quadratic).
const SPEECH_RE = /\b(?:said|says|wrote|writes|told us|asked)[ \t]*:[ \t]*$/i;
const SPEECH = { exec(s) { const b = s.length > 400 ? s.slice(-400) : s, m = SPEECH_RE.exec(b); if (m) m.index += s.length - b.length; return m; }, test(s) { return !!this.exec(s); } };
const SOURCE = /^[ \t]*(?:—|--)[ \t]+\p{Lu}[\p{L}\p{N}'’.&-]*(?:[ \t]+(?:(?:of|the|and|de|van|von|der|la|le|del|&)[ \t]+)*\p{Lu}[\p{L}\p{N}'’.&-]*){0,5}(?:[ \t]*[,(][^.!?\n]*)?[ \t]*\r?$/u; // the whole line is a name or organisation label with an optional role, never a sentence
// Independent prose, once headings, labels, credits and sign-offs are set aside: one complete sentence (ends in . ! or ?) of 4+ words, or two or more
// complete sentences that total 4+ words. A third way is judged in blankQuotes: an inline quote inside a named speaker's reporting sentence with a reporting
// action after it ("Maria said: "...," and sat down."). `bare` is the text with exempt quotes and their attribution blanked.
// Without any of these the quote is the submission and gets scanned.
const NOT_PROSE = /^[ \t]*(?:#{1,6}[ \t]|[^\s.!?]{1,30}[ \t]*:[ \t]*\S{0,40}$|(?:photo|photograph|image|credit|credits|source|via|illustration|video|courtesy|copyright)(?:[ \t]*:|\b(?:[ \t]+(?:by|courtesy of|credit)\b[^.!?]{0,60}|(?:[ \t]+[^\s.!?]+){0,3})[ \t]*(?:\.[ \t]*)?$)|thanks[ \t]*(?:[.!,]+[ \t]*)?$|[©—-])/i; // "Thanks" is a sign-off only as a whole line; "Thanks to a grant..." is a sentence
const SIGNOFF = /^[ \t]*(?:[Bb]est(?: [Ww]ishes| [Rr]egards)?|[Rr]egards|[Kk]ind regards|[Ww]arm regards|[Cc]heers|[Ss]incerely|[Yy]ours(?: sincerely| truly)?)(?:[ \t]*[.!,]+|[ \t]*,[ \t]*(?:[Tt]he[ \t]+)?\p{L}[\p{L}.'’-]*(?:[ \t]+\p{L}[\p{L}.'’-]*)?(?:[ \t]*[.!,]+)?)?[ \t]*$/u; // a sign-off is a whole line (optionally a signer's name); "Best of all, ..." is a sentence
const CREDIT = /^[ \t]*(?:[Bb]y|[Ww]ritten by|[Tt]ranslated by)[ \t]+\p{Lu}[\p{L}.'’-]*(?:[ \t]+\p{Lu}[\p{L}.'’-]*){0,3}[ \t]*$/u; // a credit is a whole line with a name; "By noon, the crew..." is a sentence
export function independentProse(bare) {
  const LINK = /!?\[([^\[\]]{0,1000})\]\((?:[^()\s]|\([^)]{0,1000}\))*(?:[ \t]+(?:"[^"]*"|'[^']*'))?[ \t]*\)/g; // a rendered link is its label; destinations, titles and reference definitions are not prose
  const kept = bare.split("\n").filter((l) => !/^[ \t]{0,3}\[[^\]]+\]:[ \t]*\S/.test(l)).map((l) => l.replace(LINK, (m, a) => (m[0] === "!" ? "" : a)).replace(/(!?)\[([^\[\]]{0,1000})\]\[[^\[\]]{0,1000}\]/g, (m, bang, a) => (bang ? "" : a))).filter((l) => { const x = l.replace(/^[ \t>]+/, "").replace(/^(?:[-*+]|\d{1,9}[.)])[ \t]+/, ""); /* an ordered-list marker is not prose either */ /* a list marker is not prose */ /* rendered inline emphasis does not change what a credit or sign-off line is */ const y = x.replace(/\*+|~~/g, "").replace(/(^|[^\p{L}\p{N}])_+|_+(?=[^\p{L}\p{N}]|$)/gu, "$1").trim(); return l.trim() && !NOT_PROSE.test(x) && !SIGNOFF.test(x) && !CREDIT.test(x) && !NOT_PROSE.test(y) && !SIGNOFF.test(y) && !CREDIT.test(y); });
  const flat = kept.map((l) => l.replace(/^([ \t>]*)\d{1,9}[.)][ \t]+/, "$1").replace(/\*+|~~|`/g, "").replace(/(^|[^\p{L}\p{N}])_+|_+(?=[^\p{L}\p{N}]|$)/gu, "$1")).join(" ").replace(/\s+/g, " "); // count sentences on the rendered inline text, so closing emphasis does not hide a full stop
  let sentences = 0, total = 0;
  // Linear scan equivalent to matching /[^.!?]*[.!?]+(?=\s|$)/g: a sentence runs to a full run of terminators that is followed by whitespace or the end; a run followed by anything else is skipped.
  const TERM = /[.!?]/g;
  for (let pos = 0; pos < flat.length;) {
    TERM.lastIndex = pos; const t = TERM.exec(flat); if (!t) break;
    let e = t.index; while (e < flat.length && ".!?".includes(flat[e])) e++;
    const sentence = flat.slice(pos, e), ok = e >= flat.length || /\s/.test(flat[e]); pos = e;
    if (!ok) continue;
    const w = wordsIn(sentence.replace(/^[^\p{L}\p{N}]+/u, "")); if (!w) continue; if (w >= 4) return true; sentences++; total += w;
  }
  return sentences >= 2 && total >= 4;
}
// Returns { text, bare }. text has the exempt quotes blanked. bare also has their attached attribution blanked (the lead-in sentence up to the speech verb
// and colon, the line before a quote, the "— Source" line), so the caller can tell whether any independent prose remains once quote and attribution are both set aside.
const NAMED = /(?:^|[\s,;(])(\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*){0,2})[ \t]+$/u; // a capitalised name (1 to 3 words) right before the speech verb
const named = (b) => { const m = NAMED.exec(b); return !!m && !/^(?:He|She|They|It|We|I|You|Who|Someone|Everyone|Nobody)$/.test(m[1]); };
// A same-sentence reporting clause after the quote: "and sat down", "she added", "he said", "they asked", "Maria nodded". Words that merely follow do not count.
const REPORT = /^[^\p{L}\p{N}]*(?:(?:[Aa]nd|[Tt]hen|[Bb]ut)[ \t]+(?:then[ \t]+)?)?(?:(?:[Hh]e|[Ss]he|[Tt]hey|\p{Lu}[\p{L}'’-]*(?:[ \t]\p{Lu}[\p{L}'’-]*){0,2})[ \t]+)?(?:added|said|asked|replied|continued|explained|noted|wrote|told|whispered|called|answered|agreed|sat|stood|nodded|smiled|paused|turned|shrugged|sighed|laughed|left|went|walked|looked|stopped)\b/u;
const QUOTE = /"[^"\n]{2,}"|“[^”“\n]{2,}”|‘(?:[^’‘\n]|(?<=\p{L})’(?=\p{L})){2,}’|(?<![\p{L}\p{N}])'(?:[^'\n]|(?<=\p{L})'(?=\p{L})){2,}'(?!\p{L})/gu; // a curly single-quoted span; a ’ between letters is an apostrophe, not the closer
// Bounded looks around a quote, so a long one-line text with thousands of quotes stays linear: the sentence after a quote, the words before the speech verb, the start of the lead-in sentence.
const sufOf = (r) => { const w = r.slice(0, 1000), k = w.search(/[.!?]/); return k < 0 ? w : w.slice(0, k); };
const tail = (b, i) => b.slice(Math.max(0, i - 200), i);
const leadStart = (b, i) => { const lo = Math.max(0, i - 400); let st = lo; for (const x of b.slice(lo, i).matchAll(/[.!?]\s+/g)) st = lo + x.index + x[0].length; return st; };
function blankQuotes(text, bqOn = true) {
  // a <br> is a line boundary here too, as in the wording stream (length-preserving, so every offset and line stays the source's)
  const brAt = []; // [start, original tag] of each <br>: the analysis copy has a newline there, the returned streams get the original tag back
  const rows = (bqOn ? text.replace(/<br(?:[ \t][^<>]*)?\/?>/gi, (y, off) => { brAt.push([off, y]); return "\n" + y.slice(1).replace(/[^\n]/g, " "); }) : text).split("\n");
  const restore = (s) => { if (!brAt.length) return s; const parts = []; let p = 0; for (const [o, y] of brAt) { parts.push(s.slice(p, o), y); p = o + y.length; } parts.push(s.slice(p)); return parts.join(""); }; // one pass: the offsets ascend
  const isBq = (r) => bqOn && /^[ \t]*>/.test(r); // a literal ">" line in a channel that does not render markdown is copy, never an exempt blockquote
  const prevOk = (i) => i > 0 && SPEECH.test(rows[i - 1].replace(/\r$/, ""));
  const srcOk = (i) => i + 1 < rows.length && SOURCE.test(rows[i + 1]);
  // the speaker is named whether the speech verb is on the quote's line or on the line before it
  const nameOfAt = (i, before) => { if (before.trim()) { const sp = SPEECH.exec(before); return !!sp && named(tail(before, sp.index)); } if (!prevOk(i)) return false; const r = rows[i - 1].replace(/\r$/, ""), sp = SPEECH.exec(r); return named(r.slice(0, sp.index)); };
  const out = rows.slice(), bare = rows.slice(), kill = new Set(), killPre = new Set(), outI = rows.slice(); let inline = false; // outI: only the quotes that individually qualify for the inline exception are blanked
  for (let i = 0; i < rows.length; i++) {
    if (isBq(rows[i])) {
      let b = i; while (b + 1 < rows.length && isBq(rows[b + 1])) b++;
      const pre = prevOk(i), src = srcOk(b);
      if (pre || src) { // a "> — Source" line inside the quote is quoted words, not attribution
        for (let k = i; k <= b; k++) out[k] = bare[k] = blank(rows[k]);
        if (pre) killPre.add(i - 1);
        if (src) kill.add(b + 1);
      }
      i = b; continue;
    }
    // a quote left open at the end of a row and closed on a following soft-wrapped row of the same paragraph is matched as one unit (newlines become spaces for the match; lengths are kept, so the result splits back by row).
    let j = i; {
      const open = (x) => (x.match(/"/g) || []).length % 2 === 1 || (x.match(/“/g) || []).length !== (x.match(/”/g) || []).length || (x.match(/‘/g) || []).length > (x.match(/(?<!\p{L})’|’(?!\p{L})/gu) || []).length || (x.match(/(?<![\p{L}\p{N}])'(?=\p{L}|\p{N})/gu) || []).length > (x.match(/(?<=[^\s'])'(?!\p{L})/gu) || []).length;
      let c = rows[i]; while (open(c) && j - i < 3 && j + 1 < rows.length && rows[j + 1].trim() && !isBq(rows[j + 1]) && !HARD_START.test(rows[j + 1])) { j++; c += " " + rows[j]; }
      if (open(c)) j = i;
    }
    const cur = rows.slice(i, j + 1).join(" ");
    const put = (arr, str) => { let p = 0; for (let k = i; k <= j; k++) { arr[k] = str.slice(p, p + rows[k].length); p += rows[k].length + 1; } };
    const srcOkJ = j + 1 < rows.length && SOURCE.test(rows[j + 1]);
    const lastQ = [...cur.matchAll(QUOTE)].pop(), lastOff = lastQ ? lastQ.index : -1; // a following source line binds to the final quote only
    const attr = []; let hit = false;
    put(outI, cur.replace(QUOTE, (q, off, whole) => {
      const before = whole.slice(0, off), sp = before.trim() ? SPEECH.exec(before) : null;
      if (nameOfAt(i, before)) { const suf = sufOf(whole.slice(off + q.length, off + q.length + 1001)); if (REPORT.test(suf) && wordsIn(suf.replace(/^[^\p{L}\p{N}]+/u, "")) >= 2) return blank(q); }
      return q;
    }));
    put(out, cur.replace(QUOTE, (q, off, whole) => {
      const before = whole.slice(0, off), sp = before.trim() ? SPEECH.exec(before) : null;
      if (!(before.trim() ? sp : prevOk(i)) && !(srcOkJ && off === lastOff)) return q;
      hit = true;
      if (nameOfAt(i, before) && (() => { const suf = sufOf(whole.slice(off + q.length, off + q.length + 1001)); return REPORT.test(suf) && wordsIn(suf.replace(/^[^\p{L}\p{N}]+/u, "")) >= 2; })()) inline = true; // a named speaker, and a same-sentence reporting clause after the quote
      if (sp) attr.push([leadStart(before, sp.index), sp.index + sp[0].length]);
      { // the attached suffix is attribution whenever the quote is attributed (same line, line before or source line after); its offset is separate from the attribution's
        // a pronoun-led attribution has no named speaker, so its attached reporting clause is attribution too, not independent prose (to the end of its sentence)
        { const rest = whole.slice(off + q.length, off + q.length + 1001), suf = sufOf(rest); /* a comma, semicolon or lower-case word after the quote joins the rest of the sentence to it: attached to the attribution, whatever it says */ const joined = /[,;]$/.test(q.slice(1, -1).trimEnd()) || /^[ \t]*(?:[,;]|\p{Ll})/u.test(rest); if (joined || (sp && !named(tail(before, sp.index)) && REPORT.test(suf) && wordsIn(suf.replace(/^[^\p{L}\p{N}]+/u, "")) >= 2)) attr.push([off + q.length, off + q.length + suf.length + (rest.length > suf.length ? 1 : 0)]); } }
      return blank(q);
    }));
    { const b = out.slice(i, j + 1).join(" "), merged = []; for (const [x, y] of attr.sort((p, q) => p[0] - q[0])) { const last = merged[merged.length - 1]; if (last && x <= last[1]) last[1] = Math.max(last[1], y); else merged.push([x, y]); } put(bare, maskRanges(b, merged)); } // one pass over the merged ranges, not one string rebuild per quote
    if (hit) {
      if (srcOkJ) kill.add(j + 1);
      if (!cur.slice(0, cur.search(/"|“|‘|(?<![\p{L}\p{N}])'/u)).trim() && prevOk(i)) killPre.add(i - 1);
    }
    i = j;
  }
  for (const k of kill) bare[k] = blank(rows[k]);
  // only the reporting clause of the line before a quote is attribution (from the last sentence boundary before the speech verb); an earlier complete sentence on that line stays prose.
  for (const k of killPre) { const r = rows[k], sp = SPEECH.exec(r.replace(/\r$/, "")); let st = 0; if (sp) for (const x of r.slice(0, sp.index).matchAll(/[.!?]\s+/g)) st = x.index + x[0].length; bare[k] = r.slice(0, st) + blank(r.slice(st)); }
  return { text: restore(out.join("\n")), bare: restore(bare.join("\n")), inline, textInline: restore(outI.join("\n")) };
}

// The visible-text stream for wording rules: what a reader sees, with an offset map back to the source text.
// Drops markdown emphasis and link syntax, blockquote markers and zero-width characters; folds a soft line break inside a paragraph into a space
// and collapses runs of spaces, so a phrase split by formatting is still one phrase. Lists, headings, tables and hard breaks keep their newline.
// Returns { text, map } where map[i] is the offset in `s` of text[i]. Line-anchored rules (those with the m flag) run on `s` itself instead.
const HARD_START = /^[ \t]*(?:(?:[-*•+]|\d+[.)])[ \t]+\S|#{1,6}[ \t]|\||(?:```|~~~)|[-*_][ \t]*[-*_][ \t]*[-*_][-*_ \t]*$)/;
// Removes the leading blockquote markers and one following space or tab. A loop, not a repeated regex group, so any number of markers uses constant stack.
function stripBq(r) {
  let i = 0;
  for (;;) { let j = i; while (j < r.length && (r[j] === " " || r[j] === "\t")) j++; if (r[j] !== ">") break; i = j + 1; }
  if (i === 0) return r;
  return r[i] === " " || r[i] === "\t" ? r.slice(i + 1) : r.slice(i);
}
// Removes an ATX closing run ("title ##") and the blanks around it, scanning back from the end once (the regex form retries at every space).
function dropClosingHashes(s) {
  let e = s.length; while (e > 0 && (s[e - 1] === " " || s[e - 1] === "\t")) e--;
  let h = e; while (h > 0 && s[h - 1] === "#") h--;
  if (h === e || h === 0 || (s[h - 1] !== " " && s[h - 1] !== "\t")) return s;
  while (h > 0 && (s[h - 1] === " " || s[h - 1] === "\t")) h--;
  return s.slice(0, h);
}
export function visible(s, keepNl = false, bq = true) {
  const rows = s.split("\n"), out = [], map = []; let p = 0, last = "\n";
  // bq = false (channels that do not render markdown): a ">" is a literal character, not a blockquote marker
  const isBq = (r) => bq && /^[ \t]*>/.test(r), body = (r) => (bq ? stripBq(r) : r).replace(/\r$/, "");
  const put = (ch, at) => { out.push(ch); map.push(at); last = ch; };
  rows.forEach((row, k) => {
    const b = body(row), off = row.length - (row.endsWith("\r") ? 1 : 0) - b.length, del = new Uint8Array(b.length);
    const mark = (re) => { for (const m of b.matchAll(re)) for (let i = m.index; i < m.index + m[0].length; i++) del[i] = 1; };
    const bullet = /^[ \t]*\*(?=[ \t])/.exec(b);
    mark(/\*+|~~|[\u200B-\u200D\u2060\uFEFF\u00AD]/g);
    // an underscore run is emphasis unless it sits inside a word. Each run is judged once, from its two neighbours (a lookaround pattern would rescan a long run from every position).
    for (const m of b.matchAll(/_+/g)) {
      const i = m.index, e = i + m[0].length, prev = b[i - 1] || "", wordNext = /\w/.test(b[e] || "");
      if (/\w/.test(prev) ? !wordNext : wordNext || m[0].length > 1 || (prev !== "" && `.!?,;:)"'”’…`.includes(prev))) del.fill(1, i, e);
    }
    if (bullet) del[bullet[0].length - 1] = 0;
    for (let j = 0; j < b.length; j++) {
      if (del[j]) continue;
      const ch = b[j];
      if (/[ \t\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/.test(ch)) { if (last !== " " && last !== "\n") put(" ", p + off + j); }
      else put(ch === "‐" || ch === "‑" || (ch === "–" && /\p{L}/u.test(b[j - 1] || "") && /\p{L}/u.test(b[j + 1] || "")) ? "-" : ch, p + off + j); // a Unicode hyphen (or an en dash joining two letters) matches like an ASCII hyphen
    }
    if (k < rows.length - 1) {
      const n = body(rows[k + 1]);
      const soft = !keepNl && b.trim() && n.trim() && isBq(row) === isBq(rows[k + 1]) && !HARD_START.test(n) && !/^[ \t]*(?:#{1,6}[ \t]|\||(?:```|~~~))/.test(b) && !/(?: {2}|\\)$/.test(b);
      if (soft) { if (last !== " ") put(" ", p + row.length); } else put("\n", p + row.length);
    }
    p += row.length + 1;
  });
  return { text: out.join(""), map };
}
const blank =(s) => s.replace(/[^\n]/g, " ");
const INLINE_TAG = new RegExp(`</?(?:strong|b|em|i|u|s|span|a|mark|small|sub|sup|del|ins|kbd|abbr|cite|q|font|big|tt)(?:[ \\t\\r\\n]${TAG_ATTRS})?/?>`, "gi");
export const BLOCK_NAMES = ["p", "div", "ul", "ol", "table", "tr", "blockquote", "section", "article", "li", "button", "option", "textarea", "dl", "dt", "dd", "main", "aside", "header", "footer", "nav", "figure", "figcaption", "form", "fieldset", "title", "body", "details", "summary", "address", "pre", "hgroup", "hr"]; // one block-tag inventory for the HTML converter (check.mjs) and the Markdown visible-text path
const BLOCK_TAG = new RegExp("</?(?:" + [...BLOCK_NAMES, "td", "th", "h[1-6]", "br"].join("|") + `)(?:[ \\t\\r\\n]${TAG_ATTRS})?/?>`, "gi"); // ordinary HTML block tags: a line boundary in the visible stream
// a tracking key counts only as a top-level query key: the query starts at the token's first "?", so path text ("/a&utm_source=x") and a second "?" inside another key's value do not count.
// The token start and its first "?" are remembered for the previous call on the same text (matches arrive in order), so a long run of keys with no space between them stays linear.
const tkMemo = { src: null, i: 0, a: 0, q: -1 };
const topKey = (src, i) => { const c = src[i - 1]; if (c !== "?" && c !== "&") return true; let a, q; const m = tkMemo; if (m.src === src && i >= m.i && !/[\s"<>]/.test(src.slice(m.i, i))) { a = m.a; q = m.q; } else { a = i; while (a > 0 && !/[\s"<>]/.test(src[a - 1])) a--; q = src.indexOf("?", a); } tkMemo.src = src; tkMemo.i = i; tkMemo.a = a; tkMemo.q = q; return c === "?" ? q === i - 1 : q >= 0 && q < i; };
const MINOR = new Set("a an and as at but by for from in into nor of on or per the to up via vs with".split(" "));
// One Unicode-aware word counter for every count in this file (density, contractions, thresholds, sentence length).
const SEG = new Intl.Segmenter("en", { granularity: "word" });
export const wordsIn = (s) => { let n = 0; for (const x of SEG.segment(s)) if (x.isWordLike) n++; return n; };
// The offset where word number n+1 starts: a hit at or before it has at most n words in front. Remembered per text, so thousands of hits do not each recount the words.
const earlyMemo = { src: null, n: 0, end: 0 };
const earlyEnd = (src, n) => {
  if (earlyMemo.src !== src || earlyMemo.n !== n) {
    let k = 0, end = Infinity;
    for (const x of SEG.segment(src)) if (x.isWordLike && ++k > n) { end = x.index; break; }
    Object.assign(earlyMemo, { src, n, end });
  }
  return earlyMemo.end;
};
// Is offset o inside one of the [start, end) ranges? They are disjoint and sorted by start, so only the last one that starts at or before o can hold it.
const within = (ranges, o) => { let lo = 0, hi = ranges.length - 1, k = -1; while (lo <= hi) { const mid = (lo + hi) >> 1; if (ranges[mid][0] <= o) { k = mid; lo = mid + 1; } else hi = mid - 1; } return k >= 0 && o < ranges[k][1]; };
const LISTICLE =/\b(\d+|two|three|four|five|six|seven|eight|nine|ten) (best |top |easy |simple )?(ways|reasons|things|tips|picks|lessons|mistakes|steps|tricks|mics|apps)\b/i;
const REVIEW = /\b(review|vs\.?|versus|comparison|compared|roundup|best)\b/i;

// Returns [{ level, line, rule, what, why, density }]. `phrasesOnly` skips the count rules (subtitle files).
// opts.lineAt(index) maps an offset to a source line when the text was rebuilt from html or subtitles.
export function scanProse(text, channel = "article", phrasesOnly = false, opts = {}) {
  const out = [], spans = [];
  const lineOf = (s, i) => (opts.lineAt ? opts.lineAt(i) : lineNumber(s, i));
  // Global exemptions: code, then (for wording) URLs, blockquotes and direct quotes. Blanked in place so offsets hold.
  // HTML comments (image/audio markers, fixture headers) never publish, so they are exempt too.
  // Converted HTML (opts.html) was tokenized already: its real comments are gone, markers were audited on the raw source, and any "<!--" left is visible text.
  // opts.noMarkers: the caller (the CLI) audited the raw source already and passes converted text; a directive found in converted text (a decoded YAML value) is plain text.
  const markers = opts.html || opts.noMarkers ? [] : findMarkers(text, !NO_MD.includes(channel)).markers.filter((m) => m.kind === "off");
  if (!opts.html && !opts.noMarkers) text = applyExempt(text, !NO_MD.includes(channel));
  // One tokenizer pass finds code fences, code spans, HTML comments, autolinks and links (md.mjs), so a comment delimiter inside code is code and a backtick inside a comment is a comment.
  // Channels that do not render markdown have no code: a fence there is copy, so it is reported (text-53) and its contents are scanned, and backticks are copy too:
  // the content stays visible to every rule and text-53 reports it. Elsewhere only a parsed code span is masked. HTML input has no markdown: a backtick or a fence there is a visible character.
  // in converted HTML only a "#" the converter recorded for a real h1-h6 is a heading; any other line-start "#" run is literal text, so the space after it becomes a word joiner (same length, dropped by visible()).
  if (opts.html && opts.headings) text = text.replace(/^([ \t]*)(#{1,6})([ \t])/gm, (m0, a, h, s, off) => (opts.headings.has(off + a.length) ? m0 : a + h + "\u2060"));
  const keepTicks = NO_MD.includes(channel) && !opts.html;
  const tk = opts.html ? null : mdTokenize(text, { code: !NO_MD.includes(channel) });
  const rg = (xs) => xs.map((x) => [x.s, x.e]);
  const noComment = tk && !opts.keepComments ? maskRanges(text, rg(tk.comments)) : text; // opts.keepComments: a plain .txt file has no comment syntax, so "<!-- x -->" is published as written
  const fenceLines = keepTicks ? tk.fences.map((f) => [f.line, f.row, f.s]) : [];
  // A submission with fenced content but no prose of 4+ words outside the fences is the fenced text itself: scan the body as copy (only the fence delimiter rows are masked),
  // unless the caller passes opts.codeOnly (the CLI's --code-only: an intentional code-only check).
  // indented code blocks are code too (masked from the wording rules; zeroCode rules read the raw stream). A submission that is only code is scanned as copy.
  let fenceMask = tk && !keepTicks ? [...rg(tk.fences), ...(opts.keepComments ? [] : rg(tk.indented))].sort((a, b) => a[0] - b[0]) : [];
  if (fenceMask.length && !opts.codeOnly && wordsIn(maskRanges(maskRanges(maskRanges(noComment, fenceMask), rg(tk.codes)), tk.del).replace(/https?:\/\/[^\s<>]+/gi, blank).replace(/^[ \t]*(?:[-*+•]|\d{1,9}[.)])[ \t]+/gm, "")) < 4) fenceMask = tk.fences.flatMap((f) => [[f.s, f.s + f.row.length], ...(f.closed ? [[noComment.lastIndexOf("\n", f.e - 1) + 1, f.e]] : [])].filter(([a, b]) => b > a));
  const noCodeRaw = !tk || keepTicks ? noComment : maskRanges(noComment, fenceMask);
  const noTicks = !tk || keepTicks ? noCodeRaw : maskRanges(noCodeRaw, rg(tk.codes));
  // URLs are blanked: an autolink only up to its ">" (the text after it stays visible), a bare URL up to a space, "<" or ">". Link syntax and destinations are removed from the visible stream by `dl` below.
  const urlFree = (tk ? maskRanges(maskRanges(noTicks, rg(tk.autolinks)), tk.dests) : noTicks).replace(/https?:\/\/[^\s<>]+/gi, blank);
  // the quote analysis sees the same inline tags as the visible text: tag delimiters and attributes (a title tooltip) are blanked at their offsets, the enclosed text stays.
  const urlTag = keepTicks ? urlFree : urlFree.replace(INLINE_TAG, blank);
  const bq = blankQuotes(urlTag, !keepTicks);
  let prose0 = bq.text;
  // No independent prose left once the exempt quotes AND their attribution are set aside: the quoted text is the submission, so scan it.
  if (!independentProse(opts.alts?.length ? blankQuotes(maskRanges(urlTag, opts.alts), !keepTicks).bare : bq.bare) && wordsIn(urlFree)) prose0 = bq.inline ? bq.textInline : urlFree; // the inline exception masks only its own quote spans
  const norm = (s) => s.replace(/[’‘]/g, "'");
  const noCode = norm(noTicks), prose = norm(prose0), proseZ = norm(noTicks); // proseZ: quotes and URLs kept (code masked), for the zero-tolerance rules that read inside quotes and URLs
  const proseR = norm(tk && !keepTicks && tk.titles.length ? maskRanges(noComment, tk.titles) : noComment); // link titles are not published copy for the raw rules either (destinations stay)
  // raw stream: before code and URL masking, for the zeroCode rules (43, 55, 56)
  // Two views of each stream: folded (soft line breaks join, for phrase rules) and line-preserving (every newline kept, for the line-anchored m-flag rules). Both collapse spaces and keep the source map.
  const lazy = (f) => { let v; return () => (v ??= f()); };
  // `dl` removes markdown link syntax (brackets, destinations, reference labels and definition lines) from a stream: the word joiner is dropped by visible(), offsets hold.
  // inline HTML tags (strong, em, span...) render as nothing in markdown, so their delimiters and attributes leave the visible stream too (the enclosed text stays).
  const dl = (x) => (tk && !keepTicks ? maskRanges(x, tk.del, (y) => y.replace(/[^\n]/g, "\u2060")).replace(INLINE_TAG, (y) => y.replace(/[^\n]/g, "\u2060")).replace(BLOCK_TAG, (y) => "\n" + y.slice(1).replace(/[^\n]/g, "\u2060")) : x);
  const BQ = !keepTicks;
  const VS = { vis: lazy(() => visible(dl(prose), false, BQ)), visZ: lazy(() => visible(dl(proseZ), false, BQ)), visR: lazy(() => visible(dl(proseR), false, BQ)), L: lazy(() => visible(dl(prose), true, BQ)), LZ: lazy(() => visible(dl(proseZ), true, BQ)), LR: lazy(() => visible(dl(proseR), true, BQ)) };
  const vis = VS.vis();
  const titleSpan = (() => { const f = /^[ \t]*\S.*$/m.exec(prose); return f && /^[ \t]*title[ \t]*:[ \t]*\S/i.test(f[0]) ? [f.index, f.index + f[0].length] : null; })();
  const words = wordsIn(vis.text); // the same visible prose the wording rules read, so emphasis markers and link syntax do not change the count
  const lines = prose.split("\n"), starts = []; { let o = 0; for (const l of lines) { starts.push(o); o += l.length + 1; } }
  const lineN = (i) => lineOf(prose, starts[i]); // source line of prose line i
  const head = prose.trimStart().slice(0, 400);
  const ctx = { channel, review: REVIEW.test(head), listicle: LISTICLE.test(head) };

  // href values of inline HTML anchors in Markdown are destinations too (same stream as link destinations).
  // tokenize each opening tag's attributes, so only an attribute named exactly `href` counts (not `data-href`, not text inside another quoted value).
  // the shared rendered-text model. Link titles, destinations and definitions are masked first (a tag inside a title is title text), and every opening tag is enumerated whole by the
  // quote-aware tokenizer, so an `<a ...>` inside another tag's attribute value is never a tag of its own.
  const tagScan = tk && !keepTicks && !opts.html ? maskRanges(noTicks, [...tk.titles, ...tk.dests, ...tk.defs.map((d) => [d.s, d.e])].sort((x, y) => x[0] - y[0])) : "";
  // every attribute value of every real opening tag, once: { name, range }. A destination is the href of a real tag; any other attribute value is attribute text (a tooltip), never a URL.
  const tagAttrs = tk && !keepTicks && !opts.html ? [...tagScan.matchAll(new RegExp(`<([a-z][a-z0-9]*)(?=[\\t\\n\\f\\r >/])(${TAG_ATTRS})>`, "gi"))].flatMap((tag) => {
    const base = tag.index + 1 + tag[1].length; // offset of the attribute text
    return [...tag[2].matchAll(/([^\t\n\f\r "'<>\/=]+)(?:[ \t\n]*=[ \t\n]*(?:"([^"]*)"|'([^']*)'|([^\t\n\f\r "'<>]+)))?/gd)].map((a) => { const g = a.indices.slice(2).find(Boolean); return g && g[1] > g[0] ? { name: a[1].toLowerCase(), range: [base + g[0], base + g[1]] } : null; }).filter(Boolean);
  }) : [];
  const anchorDests = tagAttrs.filter((a) => a.name === "href").map((a) => a.range);
  const attrText = tagAttrs.filter((a) => !["href", "src", "srcset"].includes(a.name)).map((a) => a.range);
  // a tag whose attribute value spans lines is one token: its rows are never headings, directives or fences (headings read the masked streams hsrc / hlines).
  const mlTags = tk && !keepTicks && !opts.html ? tk.tags.filter((t) => text.slice(t.s, t.e).includes("\n")).map((t) => [t.s, t.e]) : [];
  const hsrc = mlTags.length ? maskRanges(noTicks, mlTags) : noTicks, hlines = mlTags.length ? maskRanges(prose, mlTags).split("\n") : lines;
  const allDests = tk ? [...tk.dests, ...anchorDests].sort((x, y) => x[0] - y[0]) : [];
  // text-56 reads every destination (inline, reference, autolink, HTML href) through the whole-value matcher; those ranges are excluded from its bare-URL pass.
  const autoDests = tk && !keepTicks ? rg(tk.autolinks).map(([a, b]) => [a + 1, b - 1]) : [];
  const mkAttr = (ranges) => (ranges.length ? (() => {
    let t = ""; const at = []; for (let [a, b] of ranges) { if (text[a] === "<" && text[b - 1] === ">" && b - a > 1) { a++; b--; } at.push([t.length, a]); t += norm(text.slice(a, b)) + "\n"; }
    return { text: t, lineAt: (i) => { let k = at.length - 1; for (let lo = 0; lo < k;) { const mid = (lo + k + 1) >> 1; if (at[mid][0] <= i) lo = mid; else k = mid - 1; } return lineOf(prose, at[k][1] + i - at[k][0]); } };
  })() : null);
  const dests56 = tk && !keepTicks ? [...allDests, ...autoDests].sort((x, y) => x[0] - y[0]) : [];
  const attrS = opts.attr || (tk && !keepTicks ? mkAttr(allDests) : null), attr56 = opts.attr || mkAttr(dests56);
  const add = (level, line, id, name, what, density, silent) => out.push({ level, line, rule: `text-${id}`, what: String(what).trim().replace(/\s+/g, " ").toLowerCase().slice(0, 70), key: String(what).trim().replace(/\s+/g, " ").toLowerCase(), why: `${name} (text tell ${id})`, density, silent });
  // spans stay disjoint and sorted by start, so only the last span that starts before e can overlap [s, e)
  const firstAtOrAfter = (x) => { let lo = 0, hi = spans.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (spans[mid][0] < x) lo = mid + 1; else hi = mid; } return lo; };
  const overlaps = (s, e) => { const k = firstAtOrAfter(e); return k > 0 && spans[k - 1][1] > s; };
  const claim = (s, e) => spans.splice(firstAtOrAfter(s), 0, [s, e]);

  for (const [, row, off] of fenceLines) add("FAIL", lineOf(noComment, off), "53", "markdown in a channel that does not render it", row.trim());
  // Setext headings ("Title" over "=====" or "-----"): a paragraph line directly above an underline. A lone underline (thematic break) has no paragraph above it. HTML input was converted already.
  const setext = opts.html ? [] : (() => {
    const rows = hsrc.split("\n"), hits = []; let o = 0; // real frontmatter is removed by the .md converter, so no heuristic here
    rows.forEach((r, k) => {
      if (k > 0 && /^ {0,3}(?:=+|-+)[ \t]*\r?$/.test(r) && !(channel === "email" && /^--[ \t]*$/.test(r) && (rows[k + 1] || "").trim())) {
        const p = rows[k - 1];
        if (p.trim() && !HARD_START.test(p) && !/^[ \t]*>/.test(p) && !/^ {0,3}(?:=+|-+)[ \t]*\r?$/.test(p) && !/^[ \t]{4}/.test(p)) hits.push({ line: lineOf(noTicks, o - rows[k - 1].length - 1), text: p.trim(), row: k - 1, off: o - rows[k - 1].length - 1 + (p.length - p.trimStart().length) });
      }
      o += r.length + 1;
    });
    return hits;
  })();
  // a Setext heading inside a blockquote (rule 27 only): label and underline rows are read after their `>` markers are removed, and must sit at the same quote depth.
  // the same inventory, container-aware, for rules 27 and 31: a row is peeled of its quote markers and list-item markers (the content column of each), then ATX and Setext syntax is read on what is left.
  // A Setext underline must sit in the same container: the same quote depth and, inside a list item, indented to the item's content column. Tag rows spanning lines are masked (hsrc).
  const cont = opts.html || !tk || keepTicks ? { setext: [], atx: [] } : (() => {
    const rows = hsrc.split("\n"), setx = [], atx = [], UL = /^ {0,3}(?:=+|-+)[ \t]*\r?$/, offs = []; let o = 0;
    for (const r of rows) { offs.push(o); o += r.length + 1; }
    const peel = (r) => { const seq = []; let used = 0, s = r; for (;;) { const m = /^[ \t]{0,3}>[ \t]?/.exec(s); if (m) { seq.push(0); used += m[0].length; s = s.slice(m[0].length); continue; } const l = /^ {0,3}(?:[-*+]|\d{1,9}[.)])([ \t]+)(?=\S)/.exec(s); if (l) { const w = l[0].length - l[1].length + (l[1].length > 4 ? 1 : l[1].length); seq.push(w); used += w; s = s.slice(w); continue; } return { seq, used, s }; } };
    const replay = (r, seq) => { let s = r; for (const w of seq) { if (w === 0) { const m = /^[ \t]{0,3}>[ \t]?/.exec(s); if (!m) return null; s = s.slice(m[0].length); } else { if (!new RegExp(`^ {${w}}`).test(s)) return null; s = s.slice(w); } } return s; };
    const ATX = /^#{1,6}[ \t]+\S/;
    rows.forEach((r, k) => {
      const P = peel(r), c = P.s.trimStart(), lead = P.s.length - c.length;
      if (P.seq.length && lead <= 3 && ATX.test(c)) { const lab = c.replace(/^#{1,6}[ \t]+/, ""); atx.push({ line: lineOf(noTicks, offs[k]), off: offs[k] + P.used + lead, label: lab.replace(/[ \t]+#+[ \t]*$/, ""), labelOff: offs[k] + P.used + lead + (c.length - lab.length), text: r.trim() }); }
      const Q = k > 0 ? peel(rows[k - 1]) : null;
      if (Q && Q.seq.length) { const u = replay(r, Q.seq), p = Q.s, pc = p.trimStart(); if (u != null && UL.test(u) && p.trim() && !HARD_START.test(p) && !UL.test(p) && !/^[ \t]{4}/.test(p) && !ATX.test(pc)) setx.push({ line: lineOf(noTicks, offs[k - 1]), off: offs[k - 1] + Q.used + (p.length - pc.length), text: p.trim() }); }
    });
    return { setext: setx, atx };
  })();
  const qsetext = cont.setext;
  if (keepTicks) for (const h of setext) add("FAIL", h.line, "53", "markdown in a channel that does not render it", h.text);
  // Link definitions and reference links stay literal text here (their wording is scanned); each recognised one is reported. Inline links are matched by the rule-53 regex itself.
  if (keepTicks) {
    for (const d of tk.defs) add("FAIL", lineOf(noComment, d.s), "53", "markdown in a channel that does not render it", noComment.slice(d.s, d.e).trim());
    for (const l of tk.links) if (l.kind !== "inline") add("FAIL", lineOf(noComment, l.s), "53", "markdown in a channel that does not render it", noComment.slice(l.s, l.e));
  }

  // FAIL-level rules claim their text first, so a weaker overlapping rule never hides a stronger one.
  const active = [];
  for (const t of TELLS) {
    if (t.only && !t.only.includes(channel)) continue;
    if (opts.html && t.id === "53") continue; // HTML input: tags were converted, so markdown-looking output is real HTML structure
    let level = t.ch?.[channel] ?? t.level;
    const alt = t.lv?.(ctx); if (alt) level = alt;
    if (level !== "OFF") active.push({ t, level });
  }
  active.sort((a, b) => (a.level === "FAIL" ? 0 : 1) - (b.level === "FAIL" ? 0 : 1));
  // every hit's effective severity (contextual, per-hit, title overrides) is known before overlap resolution, and an effective FAIL claims its span before an effective WARN.
  const effLv = (t, lv, h) => {
    let l = lv;
    if (t.early && t.early.channels.includes(channel)) l = h.s <= earlyEnd(h.src, t.early.words) ? t.early.level : "WARN";
    const hl = t.hitLv?.(h.what, channel, h.after, h.before); const down = !!hl && (l === "FAIL" || !!t.anyLv); if (down) l = hl; // a downgraded hit is a plain warning: it does not count toward density
    if (t.titleWarn && channel === "video-meta" && titleSpan && h.os >= titleSpan[0] && h.oe <= titleSpan[1]) l = "WARN"; // the one title span: the first nonblank line of the converted text, `Title: <text>`; the whole hit must sit inside it (a phrase folded onto the next line is not a title)
    return { l, down };
  };
  const cands = [];
  active.forEach(({ t, level }, ai) => {
    // Stream: raw rules see the code-free text (quotes and URLs included); every other rule sees a whitespace-normalised visible-text stream (line-anchored m-flag rules the line-preserving one). Zero-tolerance rules never lose quoted text. `map` turns a stream offset back into a source offset (null = identity).
    const nl = t.re.multiline, V = t.raw ? null : t.zeroCode ? VS[nl ? "LR" : "visR"]() : t.zero ? VS[nl ? "LZ" : "visZ"]() : nl ? VS.L() : vis;
    const src = t.raw ? (t.zeroCode ? proseR : noCode) : V ? V.text : t.zero ? proseZ : prose;
    // A rule may carry a second, line-anchored pattern (`head`, headings) that runs on the line-preserving stream while `re` runs on the folded one.
    const runs = [{ re: t.chRe?.[channel] ?? t.re, V, src }];
    if (t.head) { const HV = t.zeroCode ? VS.LR() : t.zero ? VS.LZ() : VS.L(); runs.push({ re: t.head, V: HV, src: HV.text }); } // a zeroCode rule's line-preserving companion reads the same raw stream as its folded pattern
    for (const run of runs) {
      const at = (i) => (run.V ? run.V.map[Math.min(i, run.V.map.length - 1)] ?? 0 : i);
      for (const m of run.src.matchAll(run.re)) {
        const lead = (m[0].match(/^([.!?]\s+|\s+)/) || [""])[0].length, s = m.index + lead, e = m.index + m[0].length;
        if ((t.id === "55" || t.id === "79") && tk && !keepTicks && m[0][0] === "[" && !(t.id === "55" && /^\[(?:your|insert|add (?:your|an?|the|link|name|source|product|company)|paste|source[ \t]*:)/i.test(m[0]) && tk.rendered.some((l) => m.index >= l[0] && e <= l[1])) && tk.labels.some((l) => m.index >= l[0] && e <= l[1])) continue; // a bracket pair that is a link or definition label is not a placeholder; a bracketed destination still is
        if (t.dropIf?.(run.src.slice(e, e + 300))) continue; // a candidate whose sentence ends in a question mark is a real question
        const os = at(s), oe = run.V ? at(Math.max(s, e - 1)) + 1 : e;
        if (t.attr && within(dests56, os)) continue; // read by the destination pass below
        if (t.attr && /^(?:utm_source|referrer)=/i.test(m[0]) && !topKey(run.src, m.index)) continue;
        if (t.attr && /^(?:utm_source|referrer)=/i.test(m[0]) && within(attrText, os)) continue; // attribute text (a tooltip holding an anchor-shaped string) is not a URL; citation residue and code examples are still read raw
        const h = { s, os, oe, src: run.src, after: run.src.slice(e, e + (t.afterLen || 80)), before: run.src.slice(Math.max(0, s - 300), s), what: m[0].replace(/^[.!?]\s+/, "") };
        cands.push({ t, ai, h, prio: effLv(t, level, h).l === "FAIL" ? 0 : 1, keep: false });
      }
    }
    // Setext headings carry the same heading text as the ATX form: the heading pattern is applied to "# <text>" at the heading's own offset.
    if (t.head) for (const sh of setext) { const hm = new RegExp(t.head.source, t.head.flags.replace("g", "")).exec("# " + sh.text); if (!hm) continue; const h = { s: sh.off, os: sh.off, oe: sh.off + sh.text.length, src: prose, after: "", what: sh.text }; cands.push({ t, ai, h, prio: effLv(t, level, h).l === "FAIL" ? 0 : 1, keep: false }); }
  });
  // a repeat-escalating rule (escalate: n) counts its eligible matches BEFORE overlap resolution, so a weaker overlapping WARN never hides the escalation; the effective FAIL also claims its span first.
  active.forEach((a, ai) => { if (a.t.escalate && a.level === "WARN" && cands.filter((c) => c.ai === ai).length >= a.t.escalate) { a.level = "FAIL"; for (const c of cands) if (c.ai === ai) c.prio = 0; } });
  const order = cands.map((c, i) => i).sort((x, y) => cands[x].prio - cands[y].prio || x - y);
  for (const i of order) { const c = cands[i], { os, oe } = c.h; if (!c.t.noclaim) { if (overlaps(os, oe)) continue; claim(os, oe); } c.keep = true; } // noclaim: count rules span other text, so they neither claim nor yield
  active.forEach(({ t, level }, ai) => {
    const hits = cands.filter((c) => c.ai === ai && c.keep).map((c) => c.h);
    const lv = level;
    for (const h of hits) {
      const line = lineOf(prose, h.os), { l, down } = effLv(t, lv, h);
      add(l, line, t.id, t.name, h.what, l === "WARN" && t.density !== false && !t.noDensity?.includes(channel) && !down, t.silent);
    }
    // Link destinations (HTML href and src, markdown inline and reference destinations) live in their own stream, so they never cut a visible phrase. The tool-trace rule reads it
    // (HTML only: markdown destinations are already in the raw stream), and so do the other zero-tolerance rules that read the visible stream, which must read inside URLs.
    const AS = t.attr ? attr56 : attrS;
    if (AS && (t.attr || (t.zero && !t.raw) || (opts.attr && (t.id === "55" || t.id === "79")))) for (const m of AS.text.matchAll(t.reAttr ?? t.re)) { if (t.attr && /^(?:utm_source|referrer)=/i.test(m[0]) && !topKey(AS.text, m.index)) continue; const e = m.index + m[0].length, h = { s: m.index, os: -1, oe: -1, src: AS.text, after: AS.text.slice(e, e + 80), what: m[0] }; add(effLv(t, level, h).l, AS.lineAt(m.index), t.id, t.name, m[0], false, t.silent); } // destinations take the same per-channel severity; os/oe -1 keeps them out of title downgrades
  });

  // 27: headings where none belong (heading syntax needs no word count: )
  if (!phrasesOnly && NO_HEAD.includes(channel)) { const ct = hsrc.split("\n"), CH = /^(?:(?:[ \t]*(?:>|(?:[-*+•]|\d{1,9}[.)])[ \t]))+[ \t]*|[ \t]{0,3})#{1,6}[ \t]+\S/; const i = lines.findIndex((l, k) => /^ {0,3}#{1,6}[ \t]+\S/.test(hlines[k]) || (tk && !keepTicks && CH.test(ct[k] ?? ""))); if (i >= 0) add("FAIL", lineN(i), "27", "heading in a channel that has none", lines[i].trim() ? lines[i] : ct[i]); else if (setext.length || qsetext.length) { const s0 = [...setext, ...qsetext].sort((a, b) => a.line - b.line)[0]; add("FAIL", s0.line, "27", "heading in a channel that has none", s0.text); } else if (tk && !keepTicks) { const hm = [...maskRanges(noTicks, [...tk.titles, ...tk.dests, ...tk.defs.map((d) => [d.s, d.e])]).matchAll(new RegExp(`<([a-z][a-z0-9]*)${TAG_ATTRS}>`, "gi"))].find((x) => /^h[1-6]$/i.test(x[1])); if (hm) add("FAIL", lineOf(noComment, hm.index), "27", "heading in a channel that has none", hm[0]); } } // a real <h1>-<h6> block on the Markdown path is a heading (code and comments are already masked in noTicks)

  if (phrasesOnly && ["caption", "ticket", "social"].includes(channel)) { const dm = prose.match(/—/); if (dm) add("FAIL", lineOf(prose, dm.index), "19", "em dash in a caption, ticket comment, social post or subject line: style rule (not an AI tell)", "—"); } // subtitle files skip the count rules, but this style rule is a single match, not a count
  if (!phrasesOnly && words) {
    const body = lines.filter((l) => l.trim());
    const isList = (l) => /^\s*([-*•+]|\d+[.)])\s+/.test(l), isHead = (l) => /^\s*#{1,6}\s+\S/.test(l);
    // Paragraph blocks end at a blank line AND at a heading (ATX or Setext), so a heading never swallows the body under it. Each keeps its source offset.
    const blocks = []; { let cur = null; const stop = () => { if (cur) blocks.push(cur); cur = null; }; const hrow = new Set(setext.flatMap((x) => [x.row, x.row + 1]));
      lines.forEach((l, i) => { if (!l.trim() || isHead(l) || hrow.has(i)) { stop(); return; } if (!cur) cur = { text: l, off: starts[i], lead: l.length - l.trimStart().length }; else cur.text += "\n" + l; }); stop(); }
    const plist = blocks.map((b) => ({ ...b, text: b.text.trim(), off: b.off + b.lead })).filter((b) => b.text && !isList(b.text) && !b.text.startsWith("|"));
    const paras = plist.map((b) => b.text);
    const count = (re, s = prose) => (s.match(re) || []).length;
    const sents = paras.join(" ").split(/(?<=[.!?。！？])\s+/u).map((s) => s.trim()).filter((s) => /\p{L}/u.test(s));
    // 11: connectors (a single one shows nowhere; 3 per 1,000 words fails)
    // article keeps the 1,000-word floor (long human pieces use them); every other channel: 2+ hits and 3 per 1,000 at a 500-word floor
    const conn = count(new RegExp(CONNECTOR, "gim"), VS.L().text);
    if (channel === "article" ? conn * 1000 / Math.max(words, 1000) >= 3 : conn >= 2 && conn * 1000 / Math.max(words, 500) >= 3) add("FAIL", 1, "11", "sentence-initial connectors, 3 or more per 1,000 words", "additionally / furthermore / moreover");
    // 17: triads in more than half of the paragraphs
    if (paras.length >= 4) { const n = paras.filter((p) => /\b\w+, \w+,? and \w+\b/.test(p)).length; if (n > paras.length / 2) add("WARN", 1, "17", "rule of three in most paragraphs", `${n} of ${paras.length} paragraphs`, false); }
    // 19: em dashes (weakened; the paragraph-average FAIL is gone, a style rule keeps captions, tickets and subject lines dash-free)
    // Style rule: a line that is only a sign-off ("— Sam", "—Sam Lee": 1 to 3 capitalised words) is exempt in those channels.
    const styleCh = ["caption", "ticket", "social"].includes(channel);
    const dprose = styleCh ? prose.replace(/^[ \t]*—[ \t]?\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*){0,2}[ \t]*$/gmu, (m, off) => (/\S/.test(prose.slice(0, off)) && !/\S/.test(prose.slice(off + m.length)) ? blank(m) : m)) : prose; // only the final nonblank line, with copy before it
    const dash = count(/—/g, dprose);
    const dashStyle = styleCh ? /—/ : channel === "email" ? /^subject:.*—/im : null; // spaced or not: "baked—today" reads the same
    const dm = dashStyle && dprose.match(dashStyle);
    if (dm) add("FAIL", lineOf(prose, dm.index + dm[0].indexOf("—")), "19", "em dash in a caption, ticket comment, social post or subject line: style rule (not an AI tell)", "—");
    else if (dash >= 2 && dash / words > 1 / 150) add("WARN", 1, "19", "em-dash overuse, more than 1 per 150 words", `${dash} em dashes in ${words} words`, channel !== "article");
    // 28: inline-header bullets
    // Label-and-value fact lists ("- **Price:** $147.99") are data, not the tell: a header bullet that carries a digit or a name does not count toward the FAIL.
    const bullets = body.filter(isList), inl = bullets.filter((l) => /^\s*([-*•+]|\d+[.)])\s+\*\*[^*]{1,40}:?\*\*:?/.test(l));
    // Exemptions: a currency amount ("$147.99") always marks a data bullet; a digit (date, model) or a capitalised name counts only on short label-and-value bullets (under 8 words after the label), so "Navigate to the Settings menu ..." stays generic.
    // the fact check reads the bullet with its inline-code payloads restored (a masked span would look like an empty value); bullet detection stays on the masked lines.
    const rl = (() => { if (!tk || keepTicks || !tk.codes.length) return lines; const ch = prose.split(""); for (const c of tk.codes) for (let k = c.s; k < c.e && k < ch.length; k++) if (ch[k] !== "\n") ch[k] = norm(text[k]); return ch.join("").split("\n"); })();
    const inlSet = new Set(inl), codeLine = new Map(); { const seen = new Map(); lines.forEach((l, i) => { if (l.trim() && inlSet.has(l)) { const n = seen.get(l) || 0; seen.set(l, n + 1); codeLine.set(l + "\u0000" + n, rl[i]); } }); }
    const seenG = new Map();
    const generic = inl.filter((l0) => { const n = seenG.get(l0) || 0; seenG.set(l0, n + 1); const l = codeLine.get(l0 + "\u0000" + n) ?? l0; const rest = l.replace(/^\s*([-*•+]|\d+[.)])\s+\*\*[^*]{1,40}:?\*\*:?/, "").trim(); return !(/[$€£]\d/.test(rest) || (/^\s*([-*•+]|\d+[.)])\s+\*\*(?:Owner|Contact|Office|Location|Author|Maintainer|Address|City|Team|Lead|Reviewer|Region|Site)s?:?\*\*:?/i.test(l) && /^\p{Lu}[\p{L}'’.-]*(?: \p{Lu}[\p{L}'’.-]*){0,2}$/u.test(rest)) || (wordsIn(rest) < 8 && !/[.!?][*_`~)"'”’]*$/.test(rest) && (/\d/.test(rest) || /[a-z,;] [A-Z]/.test(rest))) || /^[+\-−]?\d[\d.,:]*(?:[ \t]*(?:[%°][CFcf]?|[\p{L}µΩ]+(?:\/[\p{L}]+)?))?\.?$/u.test(rest.replace(/(\*\*|__|~~|[*_`])(?=\S)(.+?)(?<=\S)\1/g, "$2").trim())); }); // a wholly numeric or number+unit value (one optional final period, paired markup stripped) is a data bullet, not a sentence
    if ((bullets.length >= 3 && generic.length === bullets.length) || (bullets.length >= 4 && generic.length / bullets.length >= 0.6)) add("FAIL", 1, "28", "bold inline-header on most bullets", `${generic.length} of ${bullets.length} bullets`);
    else if (inl.length) add("WARN", 1, "28", "bold inline-header bullets", `${inl.length} of ${bullets.length} bullets`, false);
    // r2-caps: ALL-CAPS label on most bullets ("PREMIUM SOUND:"), the marketplace template (not docs, where NOTE: is normal)
    if (channel !== "docs" && bullets.length >= 3) { const SU = "(?:V(?:AC|DC)|[Ww]atts?|[kKmM]?(?:V|A|W|Hz|Ω|ohms?)|mAh|Ah|Wh|kWh|[mck]?m|kg|g|lbs?|°[CF]|rpm|psi|bar|dB|L|ml|in(?:ch(?:es)?)?|ft|foot|feet)", SN = "[+\\-−]?(?:\\d+[ \\t]+\\d+/\\d+|\\d*[\u00BC-\u00BE\u2150-\u215E]|\\d+(?:[.,]\\d+)?(?:/\\d+)?)"; // a rating may be a range or slash pair with a shared unit, or slash-separated number-plus-unit pairs
    const SPEC = new RegExp(`:\\**[ \\t]*\\**(?:${SN}(?:[ \\t]*[–-][ \\t]*${SN}|(?:[ \\t]*/[ \\t]*${SN})+)?[ \\t]*${SU}|${SN}[ \\t]*${SU}(?:[ \\t]*/[ \\t]*${SN}[ \\t]*${SU})+)[ \\t]*\\.?[ \\t]*$`); // "AC IN: 110 V" is a rated value, not a promotional label
    // an inventory field is a fact: the whole value is a stock identifier, a pickup place such as "Gate 3", or a bare money amount (a promotional suffix still counts).
    const INV = /:\**[ \t]*\**(?:(?:[A-Z]{1,4}-?)?\d[\d-]{0,11}|(?:Gate|Bay|Door|Dock|Unit|Aisle|Lot|Bldg|Building|Room|Shed|Table|Bench)[ \t]+[A-Za-z]?\d{1,3}[A-Za-z]?|[$€£][ \t]?\d[\d,.]*|\d[\d,.]*[ \t]*(?:dollars|euros|pounds|USD|EUR|GBP|CHF))[ \t]*(?:\.[ \t]*)?$/i;
    // colour, material and origin are catalog facts when the whole value is a short attribute fragment (1 to 3 plain words).
    const ATTR = /^\s*([-*•+]|\d+[.)])\s*\**(?:COLOU?R|MATERIAL|ORIGIN):\**[ \t]*\**[\p{L}\p{M}][\p{L}\p{M}\-'’]*(?:[ \t]+[\p{L}\p{M}][\p{L}\p{M}\-'’]*){0,2}\.?[ \t]*$/u;
    // a MODEL / SERIAL / SKU / PART NUMBER value that is one alphanumeric-hyphen token with a digit is an identifier.
    const IDENT = /^\s*(?:[-*•+]|\d+[.)])\s*\**(?:MODEL|SERIAL|SKU|PART[ \t]+(?:NUMBER|NO\.?|#)):\**[ \t]*\**(?=[A-Za-z0-9\-./]*\d)[A-Za-z0-9]+(?:[-./][A-Za-z0-9]+)*\.?[ \t]*$/; // one optional terminal period straight after the identifier
    const caps = bullets.filter((l) => /^\s*([-*•+]|\d+[.)])\s*\**[A-Z][A-Z0-9 \-\/&]{4,40}:/.test(l) && !SPEC.test(l) && !INV.test(l) && !ATTR.test(l) && !IDENT.test(l)).length; if (caps / bullets.length >= 0.6) add("FAIL", 1, "r2-caps", "ALL-CAPS label on most bullets (marketplace template)", `${caps} of ${bullets.length} bullets`, false); }
    // 80 (and r2-90 inside a listing): bullets that open with the same word
    const first = (l) => (l.replace(/^\s*([-*•+]|\d+[.)])\s+/, "").match(/[A-Za-z'’]+/) || [""])[0].toLowerCase();
    for (let i = 2; i < bullets.length; i++) if (first(bullets[i]) && first(bullets[i]) === first(bullets[i - 1]) && first(bullets[i]) === first(bullets[i - 2])) { add("WARN", lineN(lines.map((l, k) => (l.trim() && isList(l) ? k : -1)).filter((k) => k >= 0)[i - 2]), "80", "three bullets in a row open with the same word", first(bullets[i]), false); break; }
    if (channel === "listing") {
      const two = (l) => (l.replace(/^\s*([-*•+]|\d+[.)])\s+/, "").match(/[A-Za-z'’]+/g) || []).slice(0, 2).join(" ").toLowerCase();
      const bi = []; lines.forEach((l, k) => { if (l.trim() && isList(l)) bi.push(k); }); // prose line of each bullet, parallel to `bullets`
      const t2 = Object.create(null), t2at = Object.create(null); bullets.forEach((b, k) => { const w = two(b); if (w.includes(" ") && w.split(" ")[0].length > 3 && !["with your", "with this", "this is", "that is", "from your", "have a"].includes(w)) { t2[w] = (t2[w] || 0) + 1; t2at[w] ??= bi[k]; } });
      const pair = Object.entries(t2).find(([, n]) => n >= 3); // only a repeated multiword opener is a FAIL; one repeated word alone is a warning. the FAIL names the pair and its first bullet.
      const tally = new Map(), tallyAt = new Map(); bullets.forEach((b, k) => { const w = first(b); if (w.length > 3 && !["with", "your", "this", "that", "from", "they", "their", "have", "for"].includes(w)) { tally.set(w, (tally.get(w) || 0) + 1); if (!tallyAt.has(w)) tallyAt.set(w, bi[k]); } }); // the line of the first bullet with the word // a Map, so "constructor" is not an inherited property
      const rep = [...tally].find(([, n]) => n >= 3);
      if (pair) add("WARN", lineN(t2at[pair[0]]), "r2-90", "catalog template: same two leading words on 3 or more bullets of one listing (a parts list can repeat a material)", pair[0], false);
      if (rep && !(pair && pair[0].split(" ")[0] === rep[0])) add("WARN", lineN(tallyAt.get(rep[0])), "r2-90", "catalog template: same leading word on 3 or more bullets of one listing", rep[0], false);
    }
    // 29: bold sprinkled in prose
    const bold = count(/\*\*[^*\n]+\*\*/g, body.filter((l) => !isList(l)).join("\n"));
    if (bold >= 3 && bold / words > 2 / 300) add("WARN", 1, "29", "bold sprinkled through prose", `${bold} bold spans in ${words} words`, false);
    // 30: list-everything
    if (channel === "article" && body.length >= 12 && bullets.length / body.length > 0.5) add("WARN", 1, "30", "more than half the lines are list items", `${bullets.length} of ${body.length} lines`, false);
    // 31: "Final verdict" as the closing heading of a piece that is not a review 
    if (channel === "article") {
      const norm31 = (t) => { t = t.trim(); let m; while ((m = /^(\*{1,3}|_{1,3})([^]*)\1$/.exec(t))) t = m[2].trim(); return t; };
      const hds = []; // source-ordered headings: { off, line, label, what }
      // the label is the reader's rendered text: link syntax and destinations are removed (the link text stays), inline tags are dropped.
      const rend = (s, base) => { if (!tk) return s; let o = "", p = 0; for (const [a, b] of tk.del) { const x = a - base, y = b - base; if (y <= 0 || x >= s.length) continue; const cx = Math.max(x, p), cy = Math.min(y, s.length); if (cy <= cx) continue; o += s.slice(p, cx); p = cy; } return (o + s.slice(p)).replace(INLINE_TAG, ""); };
      for (const h of cont.atx) hds.push({ off: h.off, line: h.line, label: norm31(rend(h.label, h.labelOff)), what: h.text }); // container headings (a quoted or listed ATX heading); Setext ones follow
      for (const h of cont.setext) hds.push({ off: h.off, line: h.line, label: rend(h.text, h.off).trim(), what: h.text });
      const setextRows = new Set(setext.map((x) => x.row));
      lines.forEach((l, i) => { if (/^ {0,3}#{1,6}[ \t]+\S/.test(hlines[i])) hds.push({ off: starts[i], line: lineN(i), label: norm31(rend(dropClosingHashes(l.replace(/^ {0,3}#{1,6}[ \t]+/, "")), starts[i] + (l.length - l.replace(/^ {0,3}#{1,6}[ \t]+/, "").length))), what: l }); else if (setextRows.has(i)) hds.push({ off: starts[i], line: lineN(i), label: rend(lines[i], starts[i]).trim(), what: lines[i] }); });
      // A real HTML <h1>-<h6> block on the Markdown path is a heading too. Headings are read from the actual tag tokens (quote-aware, titles and destinations masked), so a tag-shaped string inside an attribute value is never one.
      if (tk && !keepTicks && !opts.html) {
        const toks = [...tagScan.matchAll(new RegExp(`<(/?)(h[1-6])(?=[\\t\\n\\f\\r >/])(${TAG_ATTRS})>|<(?!/?h[1-6][\\t\\n\\f\\r >/])/?[a-z][a-z0-9]*(?=[\\t\\n\\f\\r >/])${TAG_ATTRS}>`, "gi"))].filter((t) => t[2]);
        const closer = new Map(), closeOf = []; // the next closing tag of the same level, found in one backwards pass
        for (let k = toks.length - 1; k >= 0; k--) { const level = toks[k][2].toLowerCase(); if (toks[k][1]) closer.set(level, toks[k]); else closeOf[k] = closer.get(level); }
        toks.forEach((o, k) => { if (o[1]) return; const c = closeOf[k]; if (!c) return; const a = o.index + o[0].length, label = norm31(decode(rend(noTicks.slice(a, c.index), a).replace(/\s+/g, " "))); hds.push({ off: o.index, line: lineOf(prose, o.index), label, what: label }); });
      }
      hds.sort((a, b) => a.off - b.off);
      const hv = hds[hds.length - 1];
      if (hv && /^final verdict$/i.test(hv.label)) add(ctx.review ? "WARN" : "FAIL", hv.line, "31", "generic closing heading 'Final verdict'", hv.what, false);
    }
    // 36, 37: sentence openings and rhythm
    const w1 = (s) => (s.match(/[\p{L}'’]+/u) || [""])[0].toLowerCase();
    for (let i = 2; i < sents.length; i++) if (w1(sents[i]) && w1(sents[i]) === w1(sents[i - 1]) && w1(sents[i]) === w1(sents[i - 2])) { add("WARN", 1, "36", "three sentences in a row open with the same word", w1(sents[i]), false); break; }
    if (sents.length >= 10) { const len = sents.map((s) => wordsIn(s)), mean = len.reduce((a, b) => a + b, 0) / len.length, sd = Math.sqrt(len.reduce((a, b) => a + (b - mean) ** 2, 0) / len.length); if (sd < 4) add("WARN", 1, "37", "uniform sentence length", `spread ${sd.toFixed(1)} words over ${len.length} sentences`, false); }
    // 51: Title Case headings (a style rule, not AI evidence)
    lines.forEach((l, i) => { if (!isHead(hlines[i])) return; const ws = l.replace(/^\s*#+\s+/, "").split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && !MINOR.has(w.toLowerCase())); if (ws.length >= 3 && ws.slice(1).filter((w) => /^[A-Z]/.test(w)).length / (ws.length - 1) >= 0.7) add("WARN", lineN(i), "51", "Title Case heading (a style rule: sentence case)", l, false); });
    // 54: quote-style mix (a style rule)
    if (/[“”‘’]/.test(noCodeRaw) && /["']/.test(noCodeRaw)) add("WARN", 1, "54", "curly and straight quotes mixed", "“ ” with \" '", false);
    // 61: claim paragraphs with no specifics
    const vague = paras.filter((p) => wordsIn(p) > 60 && !/\d/.test(p) && !/[a-z,;] [A-Z]/.test(p)).length;
    if (vague) add("WARN", 1, "61", "paragraph with no number, name, date or place", `${vague} paragraph${vague > 1 ? "s" : ""}`, false);
    // r2-75 (by-eye part): more than 2 paragraphs ending on a sentence under 6 words
    if (!["docs", "script"].includes(channel)) {
      const short = paras.filter((p) => { const ss = p.split(/(?<=[.!?])\s+/).filter((s) => /\p{L}/u.test(s)); return ss.length >= 2 && wordsIn(ss[ss.length - 1]) < 6; }).length;
      if (short > 2 && short / paras.length > 0.4) add("WARN", 1, "r2-75", "paragraphs ending on a one-line punch", `${short} of ${paras.length} paragraphs`, false);
    }
    // r2-82: the first sentence of the piece is a rhetorical question
    const open = (paras[0] || "").replace(/^[^A-Za-z]+/, ""), openOff = plist[0] ? plist[0].off + (plist[0].text.length - open.length) : 0;
    const openQ = open.match(/^(ever (wondered|noticed)|what if i told you|have you ever|did you know)\b[^?]{0,80}\?/i);
    if (openQ) { const soft = /^(?:have you ever (?!wondered|noticed)|did you know)/i.test(open); add(soft || ["email", "ticket"].includes(channel) ? "WARN" : "FAIL", lineOf(prose, openOff), "r2-82", "rhetorical-question opener", openQ[0], soft); }
    // r2-83: contraction drought (formal "it is / do not" through casual copy)
    const prof = PROFILE[channel] || {};
    if (prof.contr && words >= (prof.min || 300)) {
      const c = count(/\b[a-z]+n't\b|\b(i|you|we|they|he|she|it|that|there|here|what|who|let)'(m|s|re|ve|ll|d)\b/gi), rate = c * 100 / words;
      const opp = count(/\b(?:there|here|what|who|that|it|you|we|they|he|she|i) (?:is|are|am|have|will|would|had)\b|\b(?:do|does|did|is|are|was|were|have|has|had|would|could|should|can|will|must) not\b|\bcannot\b/gi);
      if (prof.contr[1] != null && rate < prof.contr[1] && (channel !== "script" || opp >= 3 || count(/\b(?:i|we)\b/gi) >= 2)) add("FAIL", 1, "r2-83", "contraction drought, formal throughout", `${c} contractions in ${words} words (${rate.toFixed(2)} per 100)`);
      else if (rate < prof.contr[0]) add("WARN", 1, "r2-83", "contraction drought, formal throughout", `${c} contractions in ${words} words (${rate.toFixed(2)} per 100)`, false);
    }
    // r2-84: first-person drought in a review, test or how-to
    if (["article", "script", "email"].includes(channel) && words >= 300 && /\b(review|tested|hands-on|how to|set ?up|i tried)\b/i.test(head) && !count(/\b(i|i'm|i've|i'd|my|we|we're|we've|our)\b/gi)) add("WARN", 1, "r2-84", "no first person in a review, test or how-to", "no I / we / my / our", false);
    // r2-85: comma-chain sentences (the dash moved into commas)
    if (sents.length >= 8) { const n = sents.filter((s) => count(/,/g, s) >= 4).length; if (n / sents.length > 0.25) add("WARN", 1, "r2-85", "comma-chain sentences (4+ commas) in over a quarter of sentences", `${n} of ${sents.length} sentences`, false); }
    // r2-89 (script part): broetry in a long social post
    if (channel === "social" && words >= 150) { let ps = prose.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean); if (ps.length < 3) ps = prose.split("\n").map((p) => p.trim()).filter(Boolean); const one = ps.filter((p) => p.split(/(?<=[.!?])\s+/).filter((s) => /\p{L}/u.test(s)).length <= 1).length; if (ps.length >= 5 && one / ps.length > 0.7) add("WARN", 1, "r2-89", "broetry: most paragraphs are one sentence", `${one} of ${ps.length} paragraphs`, false); }
  }

  for (const m of markers) out.push({ level: opts.allowExempt ? "WARN" : "FAIL", line: m.line, rule: "text-exempt", what: "no-ai-writing exemption block", why: opts.allowExempt ? "allowed only in docs that quote tells; a reviewer treats it in copy as a send-back" : "exemption markers are not allowed in copy (docs that quote tells pass --allow-exempt)", density: false });

  // Density beats single hits: enough distinct WARN phrases together is a FAIL.
  const distinct = new Set(out.filter((f) => f.density).map((f) => f.key ?? f.what)); // the full normalized match, not the truncated display text
  let need = Math.max(DENSITY.floor, Math.ceil(DENSITY.per1000 * words / 1000));
  if (words > 0 && words < 150 && distinct.size * 100 / words > 3) need = 2; // short piece dense with tells: 2 distinct phrases is enough
  const res = out.filter((f) => !f.silent).map(({ key, ...f }) => f);
  if (!phrasesOnly && distinct.size >= need) res.push({ level: "FAIL", line: 1, rule: "text-density", what: `${distinct.size} distinct stock phrases in ${words} words`, why: `each is only a warning, together they read as machine-written (limit ${need - 1})` });
  return res;
}

// r2-90 across a batch of listings: one template for many products (also scaled-content abuse). Needs 4+ listings.
export function scanBatch(entries, channel = "listing") {
  if (channel !== "listing" || entries.length < 4) return [];
  // The opener is the first five VISIBLE words (after the same format conversion and comment masking scanProse uses) and the source line they start on. Fewer than five visible words: no opener.
  // An entry may carry html: true (its text was converted already, so a leftover "<!--" is visible text) and lineAt (offset to source line).
  const opener = (e) => {
    let t = e.text;
    if (!e.html && !e.keepComments) t = maskRanges(t, mdTokenize(t, { code: false }).comments.map((x) => [x.s, x.e]));
    const v = visible(t, false, false), lead = /^[\s#>*\u2022+-]*/.exec(v.text)[0].length, toks = []; // five words by the same segmenter as wordsIn, so punctuation does not change the key
    for (const x of SEG.segment(v.text.slice(lead))) if (x.isWordLike && toks.push({ 0: x.segment, index: x.index }) >= 5) break;
    if (toks.length < 5) return null;
    const off = v.map[lead + toks[0].index] ?? 0;
    return { key: toks.map((m) => m[0].toLowerCase()).join(" "), line: e.lineAt ? e.lineAt(off) : lineNumber(t, off) };
  };
  const groups = new Map(); for (const e of entries) { const o = opener(e); if (!o) continue; if (!groups.has(o.key)) groups.set(o.key, []); groups.get(o.key).push({ file: e.file, line: o.line }); }
  const out = [];
  for (const [k, hits] of groups) if (hits.length >= 2 && hits.length / entries.length > 0.2) for (const h of hits) out.push({ file: h.file, level: "FAIL", line: h.line, rule: "text-r2-90", what: k, why: `catalog template: ${hits.length} of ${entries.length} listings open with the same five words (text tell r2-90)` });
  return out;
}

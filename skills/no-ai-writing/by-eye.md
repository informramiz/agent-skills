# By-eye questions

What `check.mjs` cannot answer. A PASS means the checker found zero FAIL findings; WARNs may still be present and need an answer. Answer every question for every piece, whatever the checker said. **Any two "yes" sends the piece back to the writer.** Q12 and Q26 are the other way round (see the note on each).

Not counted: direct quotes and blockquotes, code, URLs, and user content being reported on. Titles, product and brand names and wording a platform requires (a disclosure line) are yours to weigh: the scanner reads them as submitted, so a name that contains a watched phrase is still reported, and you decide whether it stays. Sources are listed in BAN-LIST.md.

## Substance

1. Could this paragraph be pasted into an article on a different product or topic with only the nouns changed?
2. Does any claim lack a number, name, date, place or source that a real reporter would have?
3. Is there nothing that shows the writer used, tested, visited or did the thing? ("No" is good: there is at least one first-hand detail from the brief.)
4. Does the piece invent an opponent or misconception just to knock it down ("Many think X. In reality...")? (The scanner now catches the stock forms, `r2-straw`; look for the rest by eye.)
<!-- no-ai-writing: off -->
5. Does the tone praise the subject more than the facts support (puffery, "pivotal", "game-changing")?
<!-- no-ai-writing: on -->
6. Is anything hedged twice, or hedged where the writer has the fact?
7. Does the text explain what the reader already knows (from the brief, the ticket, the title) before getting to the point?
8. Is there a wisdom-shaped sentence nobody would disagree with ("Speed is a feature")?
9. Do numbers or anecdotes look suspiciously round or neat, with no source behind them?
10. Is the voice casual but certain about everything, with no honest limit or "not for you if"?
11. Is there a witty word pairing ("Spreadsheets with a heartbeat") that says nothing true?
12. Is there a surprise, an opinion, or a concrete detail a reader would repeat to someone else? ("No" is the problem.)
<!-- no-ai-writing: off -->
13. A review or comparison: does it end without a pick, or with "it depends on your needs" (r2-81)?
<!-- no-ai-writing: on -->
14. Does any first-hand claim ("I tested", "in my use", "we measured") lack a source in the brief? Adding one without a test behind it is invention, not a fix.

## Shape and rhythm

<!-- no-ai-writing: off -->
Q15: are there three or more triads (three adjectives, three clauses, three examples) where two or four would sound more natural? Q16: do most paragraphs end on a punchline, a moral or a one-line summary? Q17: doesn't the ending just restate the intro, or close on vague optimism ("the future looks bright", "only time will tell")?
<!-- no-ai-writing: on -->

Q18: are sentences and paragraphs all about the same length, with the same shape? Q19: aren't the sections symmetric, same length and same intro-bullets-wrap pattern, whatever each topic needs? Q20: does content that reads better as a paragraph sit in bullets, or is there a header where none is needed (email, caption, ticket)?

Q21: with dashes and stock words removed, does the text still sound templated, all short clean comma-and-period sentences or one long comma chain? That's over-correction: a text with no dash and no semicolon anywhere is as suspect as one full of dashes. Q22: is there a rhetorical question the writer immediately answers?

## Voice

Q23: don't the quoted people sound like the narrator, polished and long? Q24: does every quote use "notes / explains / emphasizes" instead of "says"? Q25: does the same thing get a new synonym each time ("the device ... the gadget ... the unit")?

Q26: would the requester (or the writer, for client-facing text) say this sentence out loud? Read it aloud and mark every sentence you wouldn't say to a colleague (Fortune 2026). ("No" is the problem.) Q27: is the register wrong for the channel: a caption that reads like a report, a ticket that reads like a press release, a listing that reads like a blog post (Morgenstern 2026)?

<!-- no-ai-writing: off -->
Q28: is the casualness forced: slang, "honestly", "let's be real", or typos added to sound human (Anthropic system prompt)? Q29: does the text look back from a distance ("Looking back, it proved ...") or attach feelings to objects in most sentences ("a delightful hinge", "a frustrating menu") (van Nuenen 2026)? Q30: is there a model habit that survives rewording, such as "based on the text", bold on every other phrase, or italics for emphasis everywhere (Sun 2025)?
<!-- no-ai-writing: on -->

## Process

<!-- no-ai-writing: off -->
31. Is the only difference from the previous draft a swapped synonym ("crucial" became "key", "delve" became "dig into")? The pattern is still there; send it back.
<!-- no-ai-writing: on -->
32. Listings in a batch: do sibling listings share one opener, bullet order and set of power verbs (r2-90)?
33. Is AI use material to the piece and not disclosed where the platform's rules require it? Disclose only there, never by choice.

## Openings

34. Does the piece open on a sweeping or textbook statement about its subject, a stock benefit, or an imagined reader scene ("Picture a ...", "If you've ever ...") instead of the first concrete fact?
35. Does the opening stage a teaser or a surprise ("more than you might expect", "a closer look at") that the text then pays off vaguely, or by restating the title?
36. Does a message or description spend its first sentence on a preamble ("a quick update", "I wanted to reach out", "we're writing to let you know") before the news or the ask?
37. Does a post tell a tidy growth arc (an origin, a few small steps, a broad payoff: "what began as A became B") where the practical detail belongs: where, when, what to bring?

## Closings

38. Does the last sentence widen a concrete point into generic significance, uplift or a life lesson ("a reminder that small things add up")?
39. Does the ending restate the point just made as a balanced line ("as much about X as about Y"), a tidy transformation, or a "come for A, stay for B" line?
40. Does the piece end on a soft invitation or open-ended promise ("we'd love to hear from you", "will update once ...") with no date, place, owner or route?
41. Does it close on stock thanks or a service sign-off that restates the action instead of naming the next step?
42. Does it end on a vague qualification or unnamed consequences ("depends on conditions", "effects reach far beyond") where one measured fact or one test to run belongs?

## Procedures and instructions

43. Does a step carry a soft reason or benefit ("so it's easier to compare", "this helps prevent confusion") where a value, threshold, count, control name or error text belongs?
44. Does an instruction hedge where it should decide ("whenever possible", "where appropriate", "once it settles") with no tolerance, time or number?
45. Does the procedure end on a generic check ("confirm that everything works as expected") with no observable success condition: what to see, hear or read?
46. Does it run a smooth generic sequence (check the cable, refresh, retry) without naming the menu, control or file involved, or what to do when a step fails? (Weak alone; common in real docs.)

## Reports, tickets and status notes

47. Does a note say "verified", "resolved" or "as expected" with no who, when, value or count, or soften the diagnosis ("appears to be related to", "seems to happen")?
48. Does a report run symptom, retry, request-to-confirm in tidy order and jump to a cause or a next step with no unit ID, timestamp, observed event or named owner? (Weak alone.)
49. Does a message hand the scheduling to the reader ("let me know what works for your schedule", "find a time that suits everyone") instead of proposing a date and asking for one yes or no? (Weak alone; common in real email.)

## Scripts, captions and descriptions

50. Does a script stage a reveal or demonstration ("watch what happens", "listen closely") and pay it off with a polished line instead of showing or naming the mechanism?
51. Does a caption add a generic reflection or stock formula ("a little X, a lot of Y") after a plain observed scene?
52. Does a video or episode description preview the piece beat by beat ("along the way", "from A to B", "you'll see how ... and why ...") with no timestamps or names, or only restate its title?
53. Does a listing pair every feature with a benefit in the same order, open on a stock benefit imperative, close on a use-anywhere line, and give no size, capacity or fit?
54. Does a message wrap a concrete ask in check-in boilerplate and generic reassurance, so the ask comes late or never?
55. Does a caption name a mood ("a moment of calm") where a plain observation (what, where, when) belongs?
56. Does a listing lean on stock charm or gift copy ("adds a personal touch", "a lovely little detail") or an unmeasured quality claim ("sits comfortably in the hand") where size, material and pattern belong?
57. Does a script or description talk about itself or its channel ("welcome back", "in this video we cover", "stick around", "check the timestamps below") before the first fact?

## Structure and phrasing

58. Are there mirrored or balanced pairs ("some did X, others did Y", "every A ... every B", "from the moment ... to the moment ...") where plain facts would do?
59. Does the text offer hypothetical examples ("might point to ... can reveal ...") where one named case would do?
60. Does it praise the craft, the work or the people generically ("every detail carries care") instead of showing one thing they did?
61. Does it open with an apparent contradiction and resolve it neatly ("looks simple until ...", "too fragile to work, yet it does") instead of stating the measured fact?
62. Does a sentence in the middle only restate the one before it in other words, with no new fact?
63. Is a thing personified or given a decorative metaphor ("is having its moment", "a living snow globe") where a plain description would do?
64. Does a line use the "No X, no Y. Just Z." cadence? (Weak alone; common in real copy.)

## Done note

List each "yes" with the sentence it applies to. Zero or one "yes" = the piece stays. Two or more = send back with the quoted sentences.

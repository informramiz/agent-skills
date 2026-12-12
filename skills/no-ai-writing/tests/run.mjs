#!/usr/bin/env node
// Runs every fixture, the CLI cases and the rule list itself. Exit 1 if anything is off. Plain Node, no packages.
//   bad/           must FAIL and trip every `rule:LEVEL` pair named in `<!-- expect: text-XX:FAIL, text-YY:WARN -->`
//                  (a bare rule id means "any level"; use it only where the level is undecidable). A fixture with a
//                  `<!-- status: ... -->` pin may stay below FAIL: it records text a regex cannot catch (by-eye only) and pins what the scanner says.
//   good/          must have zero FAIL, and trip any `rule:LEVEL` pair its expect comment names (a human control that must WARN)
//   overcorrected/ must trip the expected rule(s) at the stated level
//   invisible/     bad-* FAIL on exactly the named code point, warn-* warn once, good-* pass; strip-invisible.mjs is run on each
//   isolated rules: one sentence, exactly one rule, so a disabled rule cannot hide behind a fixture that fails elsewhere
//   CLI cases:     spawn check.mjs and assert exit status and --json findings (format conversion, source lines, exemptions, fences, quotes)
//   severity rows: rules with an `lv` hook (review, listicle) are asserted per context, and the mutation check removes `lv`
//   cli-cases.mjs: over 1,700 more CLI assertions (exit code and rule@line findings); any mismatch fails the suite
//   docs:          SKILL.md, README.md, WRITE-HUMAN.md, by-eye.md and BAN-LIST.md must pass the skill's own gate
import { readFileSync, readdirSync, existsSync, mkdtempSync, writeFileSync, rmSync, openSync, closeSync, chmodSync, linkSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawnSync, spawn } from "node:child_process";
import { TELLS, CHANNELS, scanProse, scanBatch } from "../tells.mjs";
import { FORMS, ELSEWHERE } from "../forms.mjs";
import { ENTITIES, decode } from "../entities.mjs";

const here = join(dirname(fileURLToPath(import.meta.url)), "..");
let bad = 0, ran = 0;
const fail = (msg) => { bad++; console.log(`not ok  ${msg}`); };
let okN = 0;
const ok = (msg) => { okN++; console.log(`ok      ${msg}`); };

// 1. rule list sanity: unique ids, compiling regexes, valid channels, zero-tolerance never relaxed, every id documented
const ids = new Set();
const banList = existsSync(join(here, "BAN-LIST.md")) ? readFileSync(join(here, "BAN-LIST.md"), "utf8") : "";
if (!banList.trim()) fail("BAN-LIST.md is missing or empty: the rule inventory cannot be checked");
const banRows = new Set(banList.split("\n").flatMap((l) => ((l.match(/^\|([^|]*)\|/) || [])[1] || "").split(",").map((s) => s.trim()).filter((s) => /^[0-9a-z][0-9a-z]*(?:-[0-9a-z]+)*$/.test(s) && !/^\d+-\d+$/.test(s))));
for (const t of TELLS) {
  if (!(t.re instanceof RegExp)) fail(`tell ${t.id}: not a RegExp`);
  else { try { new RegExp(t.re.source, t.re.flags); "".match(t.re); } catch (e) { fail(`tell ${t.id}: regex does not compile (${e.message})`); } }
  if (!t.re.flags.includes("g")) fail(`tell ${t.id}: regex needs the g flag`);
  if (ids.has(t.id)) fail(`tell ${t.id}: duplicate id`);
  ids.add(t.id);
  if (!["FAIL", "WARN"].includes(t.level)) fail(`tell ${t.id}: bad level ${t.level}`);
  for (const c of [...Object.keys(t.ch || {}), ...(t.only || [])]) if (!CHANNELS.includes(c)) fail(`tell ${t.id}: unknown channel ${c}`);
  if (t.zero && (t.level !== "FAIL" || Object.keys(t.ch || {}).length || t.only || t.lv)) fail(`tell ${t.id}: zero-tolerance rule must FAIL in every channel`);
  if (banList && !banRows.has(t.id)) fail(`tell ${t.id}: no row with this id in the BAN-LIST.md ID column`);
}
// rows are read from the table's ID column (first cell), so a deleted row cannot hide behind the id appearing elsewhere. The inventory is the TELLS list plus the structural ids the scanner emits itself (add("LEVEL", line, "id", ...) in tells.mjs).
if (banList) for (const id of readFileSync(join(here, "tells.mjs"), "utf8").matchAll(/add\("(?:FAIL|WARN)", [^,]*, "([^"]+)"/g)) if (!banRows.has(id[1])) fail(`structural rule ${id[1]}: no row in the BAN-LIST.md ID column`);
// explicit structural-rule inventory (ids emitted by tells.mjs outside TELLS, some with a computed severity such as r2-82 and 31). Each needs a BAN-LIST row; deleting a row fails here.
const STRUCTURAL = ["11", "17", "19", "27", "28", "29", "30", "31", "36", "37", "51", "53", "54", "61", "80", "r2-75", "r2-82", "r2-83", "r2-84", "r2-85", "r2-89", "r2-90", "r2-caps"];
if (banList) for (const id of STRUCTURAL) if (!banRows.has(id)) fail(`structural rule ${id}: no row in the BAN-LIST.md ID column (explicit inventory)`);
{ const src = readFileSync(join(here, "tells.mjs"), "utf8"); for (const id of STRUCTURAL) if (!src.includes(`"${id}"`)) fail(`structural inventory lists ${id}, which tells.mjs no longer emits`); }
ok(`${TELLS.length} rules compile, ids unique, levels valid`);

// 2. fixtures
const meta = (txt, key) => (txt.match(new RegExp(`<!--\\s*${key}:\\s*([^>]*?)\\s*-->`)) || [])[1];
// An expectation is `rule:LEVEL`; a bare `rule` matches any level.
const found = (res, e) => { const [rule, level] = e.split(":"); return res.some((r) => r.rule === rule && (!level || r.level === level)); };
for (const dir of ["bad", "good", "overcorrected"]) {
  const d = join(here, "tests", "fixtures", dir);
  if (!existsSync(d)) { fail(`fixtures/${dir} missing`); continue; }
  const files = readdirSync(d).filter((f) => !f.startsWith("."));
  if (dir === "bad" && files.length < 12) fail(`fixtures/bad needs at least 12 samples (has ${files.length})`);
  if (dir === "good" && files.length < 8) fail(`fixtures/good needs at least 8 samples (has ${files.length})`);
  if (dir === "overcorrected" && files.length < 2) fail(`fixtures/overcorrected needs at least 2 samples (has ${files.length})`);
  for (const f of files) {
    ran++;
    const txt = readFileSync(join(d, f), "utf8"), channel = meta(txt, "channel") || "article";
    if (!CHANNELS.includes(channel)) { fail(`${dir}/${f}: unknown channel ${channel}`); continue; }
    const res = scanProse(txt, channel), fails = res.filter((r) => r.level === "FAIL");
    // `<!-- status: PASS -->` pins the scanner status of a fixture (PASS = no findings at all, WARN = no FAIL and at least one warning), so a new false FAIL or stray finding on a by-eye or control fixture fails the suite.
    const pin = meta(txt, "status");
    if (pin) { const act = fails.length ? "FAIL" : res.length ? "WARN" : "PASS"; if (act !== pin) { fail(`${dir}/${f}: pinned status ${pin}, got ${act} (${[...new Set(res.map((r) => `${r.rule}:${r.level}`))].join(", ") || "nothing"})`); continue; } }
    const expect = (meta(txt, "expect") || "").split(",").map((s) => s.trim()).filter(Boolean);
    if (dir !== "good" && !expect.length) { fail(`${dir}/${f}: no expect comment`); continue; }
    const missing = expect.filter((e) => e !== "by-eye" && !found(res, e)), got = [...new Set(res.map((r) => `${r.rule}:${r.level}`))].join(", ") || "nothing";
    if (dir === "bad") {
      const own = new Set(fails.map((r) => r.rule).filter((r) => r !== "text-density"));
      if (!fails.length && !pin) fail(`bad/${f}: did not FAIL (a fixture that stays below FAIL needs a <!-- status: ... --> pin)`);
      else if (/^typical2?-/.test(f) && own.size < 2) fail(`bad/${f}: typical sample must FAIL on 2+ distinct rules without density (got ${[...own].join(", ") || "none"})`);
      else if (missing.length) fail(`bad/${f}: expected ${missing.join(", ")}, got ${got}`);
      else ok(`bad/${f}: ${fails.length ? "FAIL" : "WARN only"} as expected (${expect.join(", ")})`);
    } else if (dir === "good") {
      if (missing.length) fail(`good/${f}: expected ${missing.join(", ")}, got ${got}`);
      else if (fails.length) fail(`good/${f}: false FAIL ${fails.map((r) => `${r.rule} "${r.what}"`).join("; ")}`);
      else ok(`good/${f}: PASS${res.length ? ` (${res.length} warn)` : ""}`);
    } else {
      if (missing.length) fail(`overcorrected/${f}: expected a rhythm warning ${missing.join(", ")}, got ${got}`);
      else if (fails.length) fail(`overcorrected/${f}: unexpected FAIL ${fails.map((r) => `${r.rule} "${r.what}"`).join("; ")}`);
      else ok(`overcorrected/${f}: warns on ${expect.join(", ")}`);
    }
  }
}

// 3. the skill's own docs must pass their own gate (quoted tells sit inside no-ai-writing off/on blocks, so the docs run with --allow-exempt)
for (const doc of ["SKILL.md", "README.md", "by-eye.md", "WRITE-HUMAN.md", "BAN-LIST.md"]) {
  ran++;
  const res = scanProse(readFileSync(join(here, doc), "utf8"), "article", false, { allowExempt: true }), fails = res.filter((r) => r.level === "FAIL");
  const cli = spawnSync(process.execPath, [join(here, "check.mjs"), join(here, doc), "--allow-exempt"], { encoding: "utf8" });
  if (fails.length) fail(`${doc}: own doc fails the gate ${fails.slice(0, 5).map((r) => `${r.rule} "${r.what}"`).join("; ")}${fails.length > 5 ? ` (+${fails.length - 5})` : ""}`);
  else if (cli.status !== 0) fail(`${doc}: check.mjs --allow-exempt exits ${cli.status}`);
  else ok(`${doc}: PASS (${res.length} warn)`);
}

// 4. isolated rules: [channel, text, rule, level, companions, scannerOnly, mutateId]. A scannerOnly row is a count or structure rule that shares an id with a tell (or has none): it pins level and channel but is not part of the mutation check. One short text that trips the rule and nothing else (companions are the only other rules allowed to show).
//    mutateId names the tell to disable when the row asserts a different finding (a silent tell shows only through text-density).
//    A rule that only a fixture covers could be disabled without the suite noticing, so EVERY regex rule needs a row here (WARN-level too).
const ISOLATED = [
  // WARN-level rules
  ["article", "The report underscores the budget.", "text-2", "WARN"],
  ["article", "The notary said to make no mistake about the date.", "text-9w", "WARN"],
  ["email", "Mina, it's important to mention the penicillin allergy when you ring Dr Patel.", "text-38c", "WARN"],
  ["article", "The pivotal vote passed.", "text-3", "WARN"],
  ["article", "The grant will foster new work.", "text-4", "WARN"],
  ["article", "The focal point of the room is the stove.", "text-5b", "WARN"],
  ["article", "In the world of insurance, the shed counts as a separate building.", "text-5c", "WARN"],
  ["article", "The oven runs quietly.", "text-6", "WARN"],
  ["article", "Stay tuned for the schedule.", "text-8b", "WARN"],
  ["article", "The women are diving in the south pool.", "text-8c", "WARN"],
  ["article", "The pier is truly open.", "text-10", "WARN"],
  ["article", "Additionally, the gate is open. The robust lock.", "text-density", "FAIL", ["text-3:WARN"], false, "text-11"],
  ["article", "The report notes that the pier is shut.", "text-12", "WARN"],
  ["article", "The delay isn't the problem. The cost is.", "text-14", "WARN"],
  ["article", "The fee should be treated as a deposit rather than a charge.", "text-15", "WARN"],
  ["article", "From the north gate to the south gate, the road is shut.", "text-18", "WARN"],
  ["article", "Here's what happened: the pier closed.", "text-20b", "WARN"],
  ["article", "The vote passed, reflecting the mood.", "text-22b", "WARN"],
  ["article", "The pier serves as a ferry stop.", "text-23", "WARN"],
  ["article", "The cafe boasts a garden.", "text-23b", "WARN"],
  ["article", "The pier is shut.\nThat's it.", "text-24b", "WARN"],
  ["article", "At its core the pier is a ferry stop.", "text-25b", "WARN"],
  ["article", "The vote sparked a debate.", "text-26", "WARN"],
  ["article", "Overall, the pier is open.", "text-31b", "WARN"],
  ["article", "This guide covers the pier.", "text-35", "WARN"],
  ["article", "It is important to check the lock.", "text-38b", "WARN"],
  ["article", "Generally speaking the pier is open.", "text-41", "WARN"],
  ["article", "The cafe is in the heart of town.", "text-44b", "WARN"],
  ["article", "We apologize for any inconvenience.", "text-47", "WARN"],
  ["article", "The data tells the story.", "text-48", "WARN"],
  ["article", "Honestly, the pier is open.", "text-50", "WARN"],
  ["article", "A data-driven plan for the pier.", "text-57", "WARN"],
  ["article", "Experts say the pier is shut.", "text-58", "WARN"],
  ["article", "It was featured in several papers.", "text-59", "WARN"],
  ["article", "She maintains a low profile.", "text-60", "WARN"],
  ["article", "Sarah Chen runs the pier.", "text-65", "WARN"],
  ["article", "The setup is effortless.", "text-67", "WARN"],
  ["article", "The harbor ecosystem is small.", "text-68", "WARN"],
  ["article", "The fee rose significantly.", "text-69", "WARN"],
  ["article", "The secret: the pier is open.", "text-70", "WARN"],
  ["article", "Your pier deserves better.", "text-72", "WARN"],
  ["article", "I'll be honest, the pier is shut.", "text-73", "WARN"],
  ["article", "Our platform enables the pier to grow.", "text-75", "WARN"],
  ["article", "Think of it as a ferry.", "text-76", "WARN"],
  ["article", "The pier lands well with riders.", "text-r2-66", "WARN"],
  ["article", "The route is straightforward.", "text-r2-67", "WARN"],
  ["article", "The pier has been associated with trade.", "text-r2-68", "WARN"],
  ["article", "This pier should not be confused with the old pier.", "text-r2-69", "WARN"],
  ["article", "What makes the pier special is the view.", "text-r2-73", "WARN"],
  ["article", "The pier question comes down to one thing.", "text-r2-78", "WARN"],
  ["article", "Both have their merits.", "text-r2-81", "WARN"],
  ["article", "The ride was thrilling.", "text-r2-86", "WARN"],
  ["article", "Looking back, the delay proved costly.", "text-r2-87", "WARN"],
  ["article", "## Legacy and impact\nThe pier is old.", "text-r2-88", "WARN"],
  ["social", "Agree?", "text-r2-89", "FAIL"],
  ["listing", "Free shipping on every order.", "text-r2-listing-promo", "WARN"],
  ["script", "In today's video we look at the pier.", "text-r2-script-open", "FAIL"],
  ["article", "Made with love.", "text-r2-gift-w", "WARN"],
  ["article", "To get started, open the gate.", "text-r2-howto-w", "WARN"],
  ["article", "There's something special about the pier.", "text-r2-cap-w", "WARN"],
  ["caption", "Pier day #pier #boat #river #harbour", "text-r2-hashtags", "WARN"],
  ["article", "We're thrilled to announce the pier.", "text-r2-announce", "WARN"],
  ["article", "Don't miss out on the pier.", "text-r2-offer", "WARN"],
  ["article", "Whether you're walking or riding, the pier is open.", "text-r2-whether", "WARN"],
  ["article", "Let me know in the comments.", "text-r2-comments", "WARN"],
  ["article", "Thank you for reaching out.", "text-r2-clerk", "WARN"],
  ["ticket", "We're here to help.", "text-r2-clerk-f", "FAIL"],
  ["article", "Highly recommended.", "text-r2-review-w", "WARN"],
  ["article", "The pier is the backbone of the town.", "text-r2-vocab", "WARN"],
  ["listing", "Hassle-free setup for the lamp.", "text-r2-list-fx", "FAIL"],
  ["listing", "Sit back and experience the quiet of the chair.", "text-r2-list-fx", "FAIL"], // the `experience` alternative
  ["listing", "Sit back and experience crystal-clear sound.", "text-r2-list-fx", "FAIL"],
  ["article", "Worry-free use.", "text-r2-list-fx2", "WARN"],
  ["listing", "Perfect for boots, skates, and shoes.", "text-r2-list-fx3", "WARN"], // a concrete list of uses is a warning even in listings
  ["caption", "Sunday vibes at the pier.", "text-r2-cap2", "FAIL"],
  ["article", "Living my best life.", "text-r2-cap3", "WARN"],
  ["video-meta", "We take a closer look at the pier.", "text-r2-ytdesc", "FAIL"],
  ["social", "I've learned one thing: the pier opens at six.", "text-r2-li", "FAIL"],
  ["article", "Her small daily habits matter.", "text-r2-thread-w", "WARN"],
  ["article", "The book is full of twists and turns.", "text-r2-blurb", "WARN"],
  ["article", "Grab your copy today.", "text-r2-cta-buy", "WARN"],
  ["article", "The choice depends on the budget.", "text-r2-compare", "WARN"],
  ["article", "It might be the way to go.", "text-r2-compare2", "FAIL"],
  ["article", "Perfect for fans of Le Guin.", "text-r2-fans", "WARN"],
  ["article", "The cloth is a tapestry of voices from three towns.", "text-r2-tapestry", "WARN"],
  ["article", "A rain garden gives stormwater somewhere to go. With a little planning, even a small yard can make a meaningful difference.", "text-r2-b3-diff", "WARN"],
  ["script", "The lid pulls down. So the next time you hear that pop, you'll know what it is.", "text-r2-b3-teaser", "WARN"],
  ["caption", "A little color on a gray day. These kites are a reminder that sometimes the simplest things bring the most joy.", "text-r2-b3-remind", "WARN"],
  ["social", "A seed swap is a small idea with a big impact.", "text-r2-b3-slogan", "WARN"],
  ["listing", "Give your records a home with this wall-mounted rack.", "text-r2-b3-listing", "WARN"],
  ["video-meta", "Title: Beavers\nAlong the way, we'll meet the animals that move in.", "text-r2-b3-preview", "WARN"],
  ["email", "We're writing to let you know the room is closed on Tuesday.", "text-r2-b3-mail", "WARN"],
  ["caption", "Nothing beats Dad's 1981 Civic.", "text-r2-cap2b", "WARN"],
  ["article", "The gate is open!", "text-77b", "WARN"],
  // FAIL-level rules from the tell list
  ["article", "The report delves deeper into the budget.", "text-1", "FAIL"],
  ["article", "I delved into my coat pocket for the key.", "text-1c", "WARN"],
  ["article", "The museum has a testament to the dead.", "text-1d", "WARN"],
  ["article", "Based on the available data the bridge is closed.", "text-39b", "WARN"],
  ["article", "Replacement valves are not widely available at the shop.", "text-39c", "WARN"],
  ["article", "I delved under the sink for the brass nut.", "text-1b", "WARN"],
  ["article", "It formed in an age of volcanic eruptions.", "text-7b", "WARN"],
  ["email", "I don't have real-time access to the freezer log.", "text-43b", "WARN"],
  ["article", "The new bus is a game-changer for the town.", "text-5", "FAIL"],
  ["article", "Look no further than the corner shop.", "text-7", "FAIL"],
  ["article", "Without further ado, here is the schedule.", "text-8", "FAIL"],
  ["article", "The pier closed at six. Let that sink in.", "text-9", "FAIL"],
  ["article", "It's not just a phone, it's a camera.", "text-13", "FAIL"],
  ["article", "We not only fixed the roof but also painted the shed.", "text-13b", "FAIL"],
  ["article", "No fuss, no mess, just soup.", "text-16", "FAIL"],
  ["article", "Here's the thing about the bridge.", "text-20", "FAIL"],
  ["article", "Why does this matter? The bridge carries 4,000 cars a day.", "text-21", "FAIL"],
  ["article", "The council voted on Tuesday, highlighting the cost.", "text-22", "FAIL"],
  ["article", "The bridge is open.\nSimple as that.", "text-24", "FAIL"],
  ["article", "In a world where bridges close, the bridge is open.", "text-25", "FAIL"],
  ["article", "At the end of the day the bridge is open.", "text-25c", "WARN"],
  ["article", "In conclusion the bridge is open.", "text-31", "FAIL"],
  ["article", "Despite these challenges the bridge opened in May.", "text-32", "FAIL"],
  ["article", "It is important to note that the bridge is closed.", "text-38", "FAIL"],
  ["article", "Based on available information the bridge is closed.", "text-39", "FAIL"],
  ["article", "The bridge could potentially close.", "text-40", "FAIL"],
  ["docs", "As an AI language model, the bridge is open.", "text-43", "FAIL"],
  ["docs", "As an AI assistant, the bridge is open.", "text-43", "FAIL"],
  ["docs", "As an AI, the bridge is open.", "text-43", "FAIL"],
  ["docs", "The bridge is open, I wrote this as an AI", "text-43", "FAIL"],
  ["docs", "As of my last update the bridge was open.", "text-43", "FAIL"],
  ["article", "The nestled village sits by the river.", "text-44", "FAIL"],
  ["article", "The bridge plays a key role in the town.", "text-45", "FAIL"],
  ["article", "The ferry ran late. Great question, the bridge is open.", "text-46", "FAIL"],
  ["article", "Let me know if you'd like the map.", "text-46b", "FAIL"],
  ["article", "I'd be happy to check the bridge.", "text-46c", "WARN"],
  ["article", "- 📍 Pier 4 opens at nine.", "text-52", "FAIL"],
  ["article", "The pier is open 🔥 today.", "text-52b", "FAIL"],
  ["listing", "**Solid** brass lamp with a linen shade.", "text-53", "FAIL"],
  ["article", "Dear [your name], the pier is open.", "text-55", "FAIL"],
  ["article", "See https://example.org/?utm_source=chatgpt.com for the map.", "text-56", "FAIL"],
  ["article", "Unleash the power of the oven.", "text-66", "FAIL"],
  ["listing", "Say goodbye to queues at the pier.", "text-66b", "FAIL"],
  ["article", "I heard them say goodbye to their dad at the gate.", "text-66b", "WARN"],
  ["article", "This is where it gets interesting.", "text-71", "FAIL"],
  ["article", "Trusted by thousands of riders.", "text-74", "FAIL"],
  ["article", "The gate is open!!", "text-77", "FAIL"],
  ["article", "𝐁𝐨𝐥𝐝 letters in a title.", "text-78", "FAIL"],
  ["article", "[TODO] add the opening hours.", "text-79", "FAIL"],
  ["article", "Based on the text, the pier is open.", "text-r2-70", "FAIL"],
  ["article", "Now more than ever the pier matters.", "text-r2-71", "FAIL"],
  ["article", "It isn't a bridge. It's a ferry.", "text-r2-72", "FAIL"],
  ["article", "The result: the pier is open.", "text-r2-74", "FAIL"],
  ["article", "The pier is open. That's the difference.", "text-r2-75", "FAIL"],
  ["article", "Same pier. Same boat. Different river.", "text-r2-76", "FAIL"],
  ["article", "The only map you'll ever need.", "text-r2-77", "FAIL"],
  ["article", "Then everything changed.", "text-r2-79", "FAIL"],
  ["article", "Looking ahead, the pier is poised to grow.", "text-r2-80", "FAIL"],
  ["listing", "Discover the lamp.", "text-r2-listing-hype", "FAIL"],
  ["article", "The mug adds a touch of charm.", "text-r2-gift", "FAIL"],
  ["article", "A perfect gift for any occasion.", "text-r2-gift2", "FAIL"],
  ["article", "Follow these simple steps to open the pier.", "text-r2-howto", "FAIL"],
  ["caption", "Nature never fails.", "text-r2-cap", "FAIL"],
  ["caption", "Summer magic ✨", "text-r2-cap-magic", "FAIL"],
  ["article", "Most people think the pier is shut. They're wrong.", "text-r2-contrarian", "FAIL"],
  ["article", "Some might say a budget mouse is enough. They would be wrong.", "text-r2-straw", "FAIL"],
  ["article", "You may be wondering why this matters.", "text-r2-straw-w", "WARN"],
  ["article", "Special just for you.", "text-r2-filler", "FAIL"],
  ["social", "Tell me what you saw. Let me know in the comments below.", "text-r2-social", "FAIL"],
  ["article", "A stellar choice for the pier.", "text-r2-review", "FAIL"],
  ["caption", "Pier 🌊 day 🌊 and 🌊", "text-r2-emoji3", "FAIL"],
  ["caption", "Saw 🇵🇰 🇯🇵 🇰🇪 at the stall.", "text-r2-emoji3", "FAIL"],
  ["caption", "Pier day #pier #boat #river #harbour #dock #quay", "text-r2-hashtags5", "FAIL"],
  ["article", "Follow me for more.", "text-r2-bait", "FAIL"],
  ["article", "Patience is your secret weapon.", "text-r2-thread", "FAIL"],
  ["article", "It remains to be seen whether the pier reopens.", "text-r2-news", "FAIL"],
  // FAIL-level rules that live in the scanner, not in the tell list (no regex to disable; the row still pins their level and channel)
  ["caption", "Shelf done — finally.", "text-19", "FAIL"],
  ["ticket", "## Pickup\nLeave by the side gate.", "text-27", "FAIL"],
  ["article", "- **Fast:** quick\n- **Light:** easy\n- **Cheap:** low", "text-28", "FAIL"],
  ["listing", "- PREMIUM SOUND: clear\n- LONG BATTERY: all day\n- EASY SETUP: two steps", "text-r2-caps", "FAIL"],
  ["listing", "- Durable frame\n- Durable lid\n- Durable base", "text-r2-90", "WARN", ["text-80:WARN"]],
  ["listing", "- Solid brass frame\n- Solid brass lid\n- Solid brass base", "text-r2-90", "WARN", ["text-80:WARN"]],
  ["article", "# Final verdict\nBuy it.", "text-31", "FAIL", [], true],
  ["article", "Have you ever wondered why the pier is shut? It closes at six.", "text-r2-82", "FAIL"],
  ["email", "Additionally, the room is closed. Furthermore, the key is at the desk.", "text-11", "FAIL", ["text-density:FAIL"], true],
  ["article", "The robust, seamless setup.", "text-density", "FAIL", ["text-3:WARN", "text-3:WARN"], true],
  // chatbot residue and placeholders: one hit fails in every channel
  ["email", "Sure, here is the article for the board.", "text-46d", "FAIL"],
  ["article", "Here is a short article about bread:", "text-46e", "FAIL"],
  ["article", "I'm sorry, but I can't help with that.", "text-46f", "FAIL"],
  ["article", "The pier opens at six [citation needed].", "text-55b", "FAIL"],
  ["article", "TODO: add the opening hours.", "text-55c", "FAIL"],
];
const isoRun = ([ch, text, rule, level, companions = []]) => {  // mutateId (index 6) is only read by the mutation check
  const res = scanProse(text, ch);
  // the complete finding multiset by rule and level must equal the expectation (the row itself plus each companion written as `rule:LEVEL`)
  const want = [`${rule}:${level}`, ...companions].sort().join(","), got = res.map((r) => `${r.rule}:${r.level}`).sort().join(",");
  return want === got;
};
const isoGot = ([ch, text]) => scanProse(text, ch).map((r) => `${r.rule}:${r.level}`).join(", ") || "nothing";
for (const row of ISOLATED) {
  ran++;
  if (isoRun(row)) ok(`isolated ${row[2]} (${row[0]}): ${row[3]}`);
  else fail(`isolated ${row[2]} (${row[0]}): wanted ${row[2]}:${row[3]} alone${row[4] ? ` (plus ${row[4].join(", ")})` : ""}, got ${isoGot(row)}`);
}
// the isolated assertion compares the whole finding multiset, so a row that omits a real companion, or lists one that does not fire, is rejected
ran++;
if (isoRun(["article", "The robust, seamless setup.", "text-density", "FAIL"]) || isoRun(["article", "The robust, seamless setup.", "text-density", "FAIL", ["text-3:WARN", "text-3:WARN", "text-3:FAIL"]]) || !isoRun(["article", "The robust, seamless setup.", "text-density", "FAIL", ["text-3:WARN", "text-3:WARN"]])) fail("isolated assertion: the finding multiset is not compared in full"); else ok("isolated assertion compares the full finding multiset by rule and level");
// the gate must have a row for every regex rule, WARN-level too: any gap fails
const mutId = (r) => r[6] ?? r[2];
{
  const covered = new Set(ISOLATED.filter((r) => !r[5]).map(mutId));
  const missing = TELLS.filter((t) => !covered.has(`text-${t.id}`));
  ran++;
  if (missing.length) fail(`regex rules without an isolated assertion (${missing.length} of ${TELLS.length}): ${missing.map((t) => t.id).join(", ")}`); else ok(`every regex rule (${TELLS.length} of ${TELLS.length}) has an isolated assertion`);
}
// mutation self-check: with a rule's regex replaced by one that never matches, every isolated row of that rule must fail, else the suite could not see a disabled rule.
// N is every regex rule in the list, so a rule that was never given a row counts as a survivor.
{
  let killed = 0; const survivors = [];
  const never = /(?!)/g;
  for (const t of TELLS) {
    const rows = ISOLATED.filter((r) => !r[5] && mutId(r) === `text-${t.id}`);
    if (!rows.length) { survivors.push(`${t.id} (no row)`); continue; }
    const keep = t.re, before = rows.every(isoRun);
    t.re = never; const after = rows.map(isoRun); t.re = keep;
    if (before && after.every((v) => !v)) killed++; else survivors.push(t.id);
  }
  const total = TELLS.length;
  ran++;
  if (killed !== total) fail(`mutation self-check: ${killed} of ${total} rules killed; survivors: ${survivors.join(", ")}`); else ok(`mutation self-check: ${killed} of ${total} rules killed (whole-rule removal: regex set to /(?!)/g, every isolated row of the rule fails; word forms are checked separately in 4a)`);
  console.log(`MUTATION ${killed}/${total}`);
}

// 4a. documented forms: every alternation branch and word form of the FAIL-level rules has its own one-sentence expectation (forms.mjs), so narrowing a regex
//     (dropping "delving", one emoji, one tool-trace host) fails here even though whole-rule removal (the MUTATION score) would not notice.
//     A coverage guard splits each FAIL-level regex into its alternation branches (pipes at paren depth 0 or 1) and needs every branch to match at least one form sentence (ELSEWHERE counts branches whose forms another rule claims first).
{
  let n = 0, miss = 0;
  for (const [id, ch, lv, ss] of FORMS) for (const sent of ss) {
    ran++; n++;
    if (!scanProse(sent, ch).some((r) => r.rule === `text-${id}` && r.level === lv)) { miss++; fail(`form text-${id} (${ch}): ${JSON.stringify(sent)} should report ${lv}`); }
  }
  if (!miss) ok(`${n} documented forms: every sentence trips its rule at the stated level`);
  // Branches of the rule: the pipes at paren depth 0, or, when one group wraps the whole rule (\b( ... )\b), the pipes at depth 1 inside it. Nested word forms are covered by hand.
  // Per-branch coverage: the rule regex is split into its branches and every branch must match at least one form sentence of that rule (ELSEWHERE counts branches whose forms another rule claims first).
  const branches = (re) => {
    const s0 = re.source, s = s0.replace(/^\\b/, ""), pre0 = s0.length - s.length; let wrap = false, close = -1;
    if (s[0] === "(" && s[1] !== "?") { let d = 0, cls = false; for (let j = 0; j < s.length; j++) { const c = s[j]; if (c === "\\") { j++; continue; } if (cls) { if (c === "]") cls = false; continue; } if (c === "[") cls = true; else if (c === "(") d++; else if (c === ")") { d--; if (d === 0) { wrap = /^(?:\\b)?$/.test(s.slice(j + 1)); close = j; break; } } } }
    const lvl = wrap ? 1 : 0, cuts = []; let d = 0, cls = false;
    for (let j = 0; j < s.length; j++) { const c = s[j]; if (c === "\\") { j++; continue; } if (cls) { if (c === "]") cls = false; continue; } if (c === "[") cls = true; else if (c === "(") d++; else if (c === ")") d--; else if (c === "|" && d === lvl) cuts.push(j); }
    const head = wrap ? s0.slice(0, pre0) + "(" : "", tail = wrap ? s.slice(close) : "", body = wrap ? s.slice(1, close) : s, off = wrap ? 1 : 0;
    const parts = []; let a = 0; for (const c of cuts) { parts.push(body.slice(a, c - off)); a = c - off + 1; } parts.push(body.slice(a));
    return parts.map((x) => { try { return new RegExp(head + x + tail, re.flags.replace(/[gy]/g, "")); } catch { return null; } });
  };
  const SKIP = new Set(["r2-emoji3"]); // built from \p{RGI_Emoji}; its forms are listed by hand in FORMS
  const short = [];
  for (const t of TELLS) {
    // also WARN rules that can escalate to FAIL (ch / lv), and the t.head and t.chRe patterns of any rule
    const esc = t.level === "FAIL" || t.ch || t.lv || t.hitLv;
    if (SKIP.has(t.id) || !(esc || t.head || t.chRe)) continue;
    const sents = FORMS.filter((r) => r[0] === t.id).flatMap((r) => r[3]).map((x) => x.replace(/[’‘]/g, "'"));
    const pats = [...(esc ? [["re", t.re]] : []), ...(t.head ? [["head", t.head]] : []), ...Object.entries(t.chRe || {}).map(([c, re]) => [`chRe.${c}`, re])];
    for (const [nm, re] of pats) {
      const bs = branches(re), unc = bs.filter((b) => !b || !sents.some((x) => b.test(x))).length;
      if (unc > (nm === "re" ? ELSEWHERE[t.id] || 0 : (ELSEWHERE[`${t.id}:${nm}`] || 0))) short.push(`${t.id}${nm === "re" ? "" : "." + nm} (${bs.length - unc} of ${bs.length} branches hit)`);
    }
  }
  ran++;
  if (short.length) fail(`FAIL-level rules with an alternation branch no form sentence matches: ${short.join(", ")}`); else ok("every alternation branch of every FAIL-level rule matches at least one form sentence");
  // the entity table: the named references the CLI relies on
  ran++;
  const want = { Tab: "\t", NewLine: "\n", nbsp: "\u00a0", ensp: "\u2002", emsp: "\u2003", thinsp: "\u2009", hairsp: "\u200a", zwnj: "\u200c", zwj: "\u200d", mdash: "—", ndash: "–", hellip: "…", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", eacute: "é", Uuml: "Ü", szlig: "ß", yuml: "ÿ", copy: "©" };
  const bad = Object.entries(want).filter(([k, v]) => ENTITIES[k] !== v).map(([k]) => k);
  const latin1 = Array.from({ length: 96 }, (_, i) => String.fromCharCode(0xa0 + i)).filter((ch) => !Object.values(ENTITIES).includes(ch));
  if (bad.length || latin1.length) fail(`entity table: wrong or missing ${[...bad, ...latin1.map((c) => "U+" + c.charCodeAt(0).toString(16))].join(", ")}`); else ok(`entity table: ${Object.keys(ENTITIES).length} names, the whole Latin-1 set and the whitespace and typographic ones decode`);
  ran++;
  if (decode("a&Tab;b&NewLine;c&#9;d") !== "a b c d" || decode("x&ampfoo &notit; ?a=1&copy=2", false) !== "x&foo ¬it; ?a=1©=2" || decode("?a=1&copy=2&amp;b", true) !== "?a=1&copy=2&b") fail("entity decoder: text and attribute rules"); else ok("entity decoder: whitespace results collapse, legacy names without a semicolon follow the text and attribute rules");
}

// 4b. channel boundaries: every rule with `only` or `ch` settings gets one triggering text run through all 9 channels (CHANNELS order: article docs script caption social listing video-meta email ticket).
//     The expected string is written by hand per channel and never derived from the rule itself: F = FAIL, W = WARN, - = the rule does not fire. A rule that starts firing on the wrong channel, or at the wrong level, fails here.
const BOUNDARY = [
  ["8", "Without further ado, here is the schedule.", "FWFFFFFFF"],
  ["40", "The caller may potentially see two receipts.", "FWFFFFFFF"],
  ["22", "The council voted on Tuesday, highlighting the cost.", "FFFFFFFFW"],
  ["35", "This guide covers the pier.", "W-WWWWWWW"],
  ["38", "It is important to note that the bridge is closed.", "FWFFFFFFF"],
  ["66b", "Say goodbye to queues at the pier.", "WWWFFFFWW"],
  ["44", "The nestled village sits by the river.", "FFFWWWFFF"],
  ["47", "We apologize for any inconvenience.", "WWWWWWWWF"],
  ["52", "- 📍 Pier 4 opens at nine.", "FFFWWWWFF"],
  ["53", "**Solid** brass lamp with a linen shade.", "--FFFFFF-"],
  ["73", "I'll be honest, the pier is shut.", "WWWFFWWWW"],
  ["13b", "We not only fixed the roof but also painted the shed.", "FWFFFWFWW"],
  ["16", "There is no heat, no water, just a red light.", "FFFFFFFFW"], // a factual incident report in a ticket is a warning
  ["23b", "The cafe boasts a garden.", "WWWWWFWWW"],
  ["46b", "Let me know if you'd like the map.", "FWFFFFFWW"],
  ["52b", "The pier is open 🔥 today.", "FFFWWWWFF"],
  ["77b", "The gate is open!", "WWW--WW-W"],
  ["r2-69", "This pier should not be confused with the old pier.", "WWWFFFWWW"],
  ["r2-89", "Agree?", "WWWFFWWWW"],
  ["r2-listing-hype", "Discover the lamp.", "-----F---"],
  ["r2-listing-promo", "Free shipping on every order.", "-----W---"],
  ["r2-script-open", "In today's video we look at the pier.", "--F---W--"],
  ["r2-cap", "Nature never fails.", "---FFFF--"],
  ["r2-cap-magic", "Summer magic ✨", "---FFFF--"],
  ["r2-hashtags", "Pier day #pier #boat #river #harbour", "---WW----"],
  ["r2-announce", "We're thrilled to announce the pier.", "WWWWFWWFW"],
  ["r2-offer", "Don't miss out on the pier.", "WWWFFFFFW"],
  ["r2-whether", "Whether you're walking or riding, the pier is open.", "WWFFFFFFW"],
  ["r2-social", "Tell me what you saw. Let me know in the comments below.", "---FF----"],
  ["r2-clerk-f", "We're here to help.", "WWWWWWWFF"],
  ["r2-list-fx", "Hassle-free setup for the lamp.", "WWWWWFWWW"],
  ["r2-cap2", "Sunday vibes at the pier.", "WWWFFWFWW"],
  ["r2-ytdesc", "We take a closer look at the pier.", "WWFWWWFWW"],
  ["r2-li", "I've learned one thing: the pier opens at six.", "WWWWFWWWW"],
  ["r2-thread", "Patience is your secret weapon.", "F-FFF-F--"],
  ["r2-blurb", "The book is full of twists and turns.", "WWWWWFWWW"],
  ["r2-cta-buy", "Grab your copy today.", "WWWFFFWWW"],
  ["r2-compare2", "It might be the way to go.", "FWWWWWWWW"],
  ["r2-news", "It remains to be seen whether the pier reopens.", "F---F-FF-"],
  ["r2-emoji3", "Saw 🇵🇰 🇯🇵 🇰🇪 at the stall.", "---FF----"],
  ["r2-hashtags5", "Pier day #pier #boat #river #harbour #dock #quay", "---FF----"],
  ["r2-b3-diff", "A rain garden gives stormwater somewhere to go. With a little planning, even a small yard can make a meaningful difference.", "W-WWWWWW-"],
  ["r2-b3-teaser", "The lid pulls down. So the next time you hear that pop, you'll know what it is.", "W-WWWWW--"],
  ["r2-b3-preview", "Title: Beavers\nAlong the way, we'll meet the animals that move in.", "W-W-W-W--"],
  ["r2-b3-remind", "A little color on a gray day. These kites are a reminder that sometimes the simplest things bring the most joy.", "W--WWWW--"],
  ["r2-b3-slogan", "A seed swap is a small idea with a big impact.", "W--WWWWW-"],
  ["r2-b3-listing", "Give your records a home with this wall-mounted rack.", "W--WWW---"],
  ["r2-b3-mail", "We're writing to let you know the room is closed on Tuesday.", "-------WW"],
  ["r2-straw", "Some might say a budget mouse is enough. They would be wrong.", "FWFFFFFFF"],
  ["r2-72", "It isn't a bridge. It's a ferry.", "FWFFFFFFW"],
  ["r2-76", "Same shirt. Same garden. Different year. Mum took this one on my ninth birthday.", "FFFWFFFFF"], // 
];
const boundaryGot = (id, text) => CHANNELS.map((c) => { const r = scanProse(text, c).find((x) => x.rule === `text-${id}`); return r ? (r.level === "FAIL" ? "F" : "W") : "-"; }).join("");
const boundaryRun = ([id, text, want]) => boundaryGot(id, text) === want;
for (const row of BOUNDARY) {
  ran++;
  if (boundaryRun(row)) ok(`channels ${row[0]}: ${row[2]}`); else fail(`channels text-${row[0]}: wanted ${row[2]} over ${CHANNELS.join(" ")}, got ${boundaryGot(row[0], row[1])}`);
}
{
  const scoped = TELLS.filter((t) => t.only || t.ch), missing = scoped.filter((t) => !BOUNDARY.some((r) => r[0] === t.id));
  ran++;
  if (missing.length) fail(`rules with only/ch settings but no channel-boundary row (${missing.length} of ${scoped.length}): ${missing.map((t) => t.id).join(", ")}`); else ok(`every rule with only/ch settings (${scoped.length}) has a channel-boundary row`);
}
// channel mutation: widen `only` to every channel, and (separately) drop the `ch` overrides; the boundary row of that rule must then fail.
let chKilled = 0, chTotal = 0;
{
  const survivors = [];
  for (const t of TELLS) {
    const row = BOUNDARY.find((r) => r[0] === t.id); if (!row) continue;
    for (const key of ["only", "ch"]) {
      if (!t[key]) continue;
      chTotal++;
      const keep = t[key], before = boundaryRun(row);
      t[key] = undefined; const after = boundaryRun(row); t[key] = keep;
      if (before && !after) chKilled++; else survivors.push(`${t.id}.${key}`);
    }
  }
  ran++;
  if (chKilled !== chTotal) fail(`channel mutation: ${chKilled} of ${chTotal} killed; survivors: ${survivors.join(", ")}`); else ok(`channel mutation: ${chKilled} of ${chTotal} killed (only widened to all channels, ch overrides dropped, boundary row fails)`);
  console.log(`CHANNEL MUTATION ${chKilled}/${chTotal}`);
}

// 4c. severity hooks: a rule with `lv` changes level with the piece (a review, a listicle). One row per context: [id, channel, text, wanted level or "-" for no finding].
//     The expected levels are written by hand. The mutation check removes `lv` from each such rule and its rows must then fail.
const PAD = "The beds sit by the fence. ".repeat(20); // pushes the phrase out of the first 400 characters the context check reads
const LV = [
  ["r2-81", "article", "Headphone review\n\nEach has its place.", "FAIL"],
  ["r2-81", "article", "Garden notes\n\nEach has its place.", "WARN"],
  ["r2-81", "docs", "Headphone review\n\nEach has its place.", "WARN"],
  ["r2-81", "social", "Headphone review\n\nEach has its place.", "WARN"],
  ["r2-compare", "article", "Speaker comparison\n\nThe choice comes down to price.", "FAIL"],
  ["r2-compare", "article", "Garden notes\n\nThe choice comes down to price.", "WARN"],
  ["r2-compare", "listing", "Speaker comparison\n\nThe choice comes down to price.", "WARN"],
  ["r2-78", "article", "Five tips for the garden\n\nHere are three reasons the beds fail.", "-"],
  ["r2-78", "article", "Garden notes\n\n" + PAD + "\n\nHere are three reasons the beds fail.", "WARN"],
  ["r2-78", "docs", "Garden notes\n\n" + PAD + "\n\nHere are three reasons the beds fail.", "WARN"],
];
const lvGot = ([id, ch, text]) => { const r = scanProse(text, ch).find((x) => x.rule === `text-${id}`); return r ? r.level : "-"; };
const lvRun = (row) => lvGot(row) === row[3];
for (const row of LV) { ran++; if (lvRun(row)) ok(`severity ${row[0]} (${row[1]}): ${row[3]}`); else fail(`severity text-${row[0]} (${row[1]}): wanted ${row[3]}, got ${lvGot(row)}`); }
let lvKilled = 0, lvTotal = 0;
{
  const withLv = TELLS.filter((t) => t.lv), survivors = [], unrowed = withLv.filter((t) => !LV.some((r) => r[0] === t.id));
  ran++;
  if (unrowed.length) fail(`rules with an lv hook but no severity row: ${unrowed.map((t) => t.id).join(", ")}`); else ok(`every rule with an lv hook (${withLv.length}) has severity rows`);
  for (const t of withLv) {
    const rows = LV.filter((r) => r[0] === t.id); lvTotal++;
    const keep = t.lv, before = rows.every(lvRun);
    t.lv = undefined; const after = rows.some((r) => !lvRun(r)); t.lv = keep;
    if (before && after) lvKilled++; else survivors.push(t.id);
  }
  ran++;
  if (lvKilled !== lvTotal) fail(`lv mutation: ${lvKilled} of ${lvTotal} killed; survivors: ${survivors.join(", ")}`); else ok(`lv mutation: ${lvKilled} of ${lvTotal} killed (the lv hook removed, a severity row fails)`);
  console.log(`LV MUTATION ${lvKilled}/${lvTotal}`);
}

// 4d. repeat escalation: a rule with `escalate: 2` is a WARN once and a FAIL twice. Rows: [id, channel, one occurrence, two occurrences].
//     The mutation check removes `escalate` from each such rule, and the two-occurrence row must then stop failing.
const ESC = [
  ["r2-73", "article", "What makes the joint work is the pin.", "What makes the joint work is the pin. What makes the motor run is the rubber mount."],
  ["r2-73", "article", "What makes the joint work is the pin.", "What makes the joint work is the pin. What makes the motor run quietly is the rubber mount."], // an overlapping WARN (quietly) must not hide the escalation
  ["r2-78", "article", "Garden notes\n\n" + PAD + "\n\nHere are three reasons the beds fail.", "Garden notes\n\n" + PAD + "\n\nHere are three reasons the beds fail. Here are two ways to fix them."],
];
const escLv = (id, ch, text) => scanProse(text, ch).filter((x) => x.rule === `text-${id}`).map((x) => x.level).join(",") || "-";
const escRun = ([id, ch, one, two]) => { const a = escLv(id, ch, one), b = escLv(id, ch, two); return a === "WARN" && b === "FAIL,FAIL"; };
for (const row of ESC) { ran++; if (escRun(row)) ok(`escalation ${row[0]} (${row[1]}): one WARN, two FAIL`); else fail(`escalation text-${row[0]} (${row[1]}): wanted WARN then FAIL,FAIL, got ${escLv(row[0], row[1], row[2])} then ${escLv(row[0], row[1], row[3])}`); }
{
  const withEsc = TELLS.filter((t) => t.escalate), survivors = [], unrowed = withEsc.filter((t) => !ESC.some((r) => r[0] === t.id)); let escKilled = 0;
  ran++;
  if (unrowed.length) fail(`rules with escalate but no escalation row: ${unrowed.map((t) => t.id).join(", ")}`); else ok(`every rule with escalate (${withEsc.length}) has escalation rows`);
  for (const t of withEsc) {
    const rows = ESC.filter((r) => r[0] === t.id), keep = t.escalate, before = rows.every(escRun);
    delete t.escalate; const after = rows.some((r) => !escRun(r)); t.escalate = keep;
    if (before && after) escKilled++; else survivors.push(t.id);
  }
  ran++;
  if (escKilled !== withEsc.length) fail(`escalate mutation: ${escKilled} of ${withEsc.length} killed; survivors: ${survivors.join(", ")}`); else ok(`escalate mutation: ${escKilled} of ${withEsc.length} killed (escalate removed, the two-occurrence row stops failing)`);
  console.log(`ESCALATE MUTATION ${escKilled}/${withEsc.length}`);
}

// 4e. per-pattern mutation: the whole-rule check replaces only the primary `re`. Rules with a separate heading pattern (`head`) or a per-hit level override
//     (`hitLv`) get their own rows: [id, channel, text, level]. Removing `head` / `hitLv` must change at least one row.
const HEADROWS = [
  ["31", "article", "The pier opens at nine.\n\n## Conclusion\n\nThe pier is shut.", "FAIL"],
  ["32", "article", "The pier opens at nine.\n\n## Future outlook\n\nThe pier is shut.", "FAIL"],
  ["46", "article", "The key is under the mat.\nI hope this helps\nSam", "FAIL"],
  ["43", "article", "As an AI language model\nHow can I help?", "FAIL"], // the line-end form is found on the line-preserving stream
  ["43", "article", "As an AI\nHow can I help?", "FAIL"],
  ["43", "article", "As an AI language model\nhow can I help?", "FAIL"], // 
  ["43", "article", "Sure, as an AI language model, I cannot browse.", "FAIL"], // mid-sentence form after a comma with a first-person subject
  ["46", "email", "Subject: Wheel bearings\nGreat question!\nI have the part.", "FAIL"], // a line-start reply under a subject
  // the unpunctuated sign-off is found on the line-preserving stream
];
const HITROWS = [
  ["r2-77", "article", "The secret to the pier is an early start.", "WARN"],
  ["r2-77", "listing", "The secret to the pier is an early start.", "FAIL"],
  ["13", "article", "It's not just a ferry. It's the 1998 hull.", "WARN"],
  ["13", "listing", "It's not just a ferry. It's the 1998 hull.", "FAIL"],
  ["40", "article", "The caller may possibly see two receipts.", "WARN"],
  ["40", "article", "The caller may potentially see two receipts.", "FAIL"],
  ["46", "email", "Would you like me to bring the ladder?", "WARN"],
  ["r2-72", "article", "The cause isn't luck. It's the 1998 hull.", "WARN"],
  ["r2-72", "article", "The cause isn't luck. It's the hull.", "FAIL"],
  ["r2-cta-buy", "listing", "Order now by phone.", "WARN"],
  ["r2-cta-buy", "listing", "Order now.", "FAIL"],
  ["46", "article", "Would you like me to bring the ladder?", "FAIL"],
  ["46", "email", "I hope this finds you well after Tuesday’s surgery.", "WARN"], // 
  ["46", "email", "I hope this finds you well.", "FAIL"],
  ["46", "email", "No malignancy was found. I hope this helps.", "FAIL"], // rejected: a deliberate call, FAIL in every channel
  ["46", "email", "I hope this helps.", "FAIL"],
  ["73", "email", "I'll be honest, I forgot the key.", "WARN"],
  ["73", "email", "Let's be honest, I forgot the key.", "FAIL"],
  ["38", "email", "It's important to remember your blue inhaler.", "WARN"],
  ["38", "email", "It's important to note the blue inhaler.", "FAIL"],
  ["38", "ticket", "It's worth noting the blue lead goes to pin 4.", "WARN"],
  ["38", "article", "It's worth noting the blue lead goes to pin 4.", "FAIL"],
  ["66b", "caption", "Say hello to my sister Ruth.", "WARN"],
  ["66b", "caption", "Say hello to better sleep.", "FAIL"],
  ["66b", "social", "I stopped at Bay 3 to say goodbye to Nora. We split the last fig.", "WARN"], // 
  ["r2-whether", "email", "Al, can you confirm whether you're taking the van or the trailer? The trailer has the spare jack.", "WARN"], // 
  ["r2-whether", "email", "Whether you're walking or riding, the pier is open.", "FAIL"],
  ["7", "email", "Can you confirm whether you're a tenant or a landlord? I need to send the right form for flat 4.", "WARN"], // 
  ["7", "email", "Whether you're a tenant or a landlord, our service has you covered.", "FAIL"],
  ["66b", "caption", "Say hello to Miso. He stole a sausage.", "WARN"], // 
  ["22", "article", "Nora put a sticker on the relay, highlighting the serial number with a yellow marker.", "WARN"], // 
  ["22", "article", "The pressure dropped, highlighting a leak at the brass elbow.", "FAIL"],
  ["22", "article", "It landed on the gravel, highlighting its pale belly with each hop through the headlights.", "WARN"], // the light cue
  ["22", "article", "Prices rose again in May, highlighting the cost of waiting.", "FAIL"],
  ["20", "caption", "Here's the thing I found in the pocket of Nan's coat: her bus pass from 1987.", "WARN"], // 
  ["20", "social", "Here's the thing: nobody reads the manual.", "FAIL"],
  ["r2-announce", "social", "I'm delighted to share a taxi with Jo if she's still at the station.", "WARN"], // 
  ["r2-announce", "social", "I'm delighted to share the news.", "FAIL"],
  ["8", "script", "Let's dive in on three. One, two, three! Wait, Max left his goggles on the bench.", "WARN"], // 
  ["8", "script", "Let's dive in and look at the numbers.", "FAIL"],
  ["4", "docs", "Use the jack to elevate the beam, then bolster it with oak cribbing.", "-", "density"], // literal construction uses do not count toward density
  ["4", "docs", "We elevate the brand and bolster the team.", "FAIL", "density"],
];
const patLv = (id, ch, text) => scanProse(text, ch).filter((x) => x.rule === `text-${id}`).map((x) => x.level).join(",") || "-";
const patRun = ([id, ch, text, lv, watch]) => patLv(watch ?? id, ch, text) === lv; // watch: read another rule's level (rule 4's hitLv only changes whether the hit counts toward text-density)
{
  let hKilled = 0, lKilled = 0; const survivors = [];
  for (const [prop, rows] of [["head", HEADROWS], ["hitLv", HITROWS]]) {
    for (const t of TELLS.filter((x) => x[prop])) {
      const mine = rows.filter((r) => r[0] === t.id), keep = t[prop], before = mine.length > 0 && mine.every(patRun);
      delete t[prop]; const after = mine.some((r) => !patRun(r)); t[prop] = keep;
      if (before && after) { if (prop === "head") hKilled++; else lKilled++; } else survivors.push(`${prop}:${t.id}`);
    }
  }
  const hTotal = TELLS.filter((x) => x.head).length, lTotal = TELLS.filter((x) => x.hitLv).length;
  ran++;
  if (hKilled !== hTotal || lKilled !== lTotal) fail(`pattern mutation: head ${hKilled}/${hTotal}, hitLv ${lKilled}/${lTotal}; survivors: ${survivors.join(", ")}`); else ok(`pattern mutation: head ${hKilled}/${hTotal} and hitLv ${lKilled}/${lTotal} killed (the property removed, a row changes)`);
  console.log(`HEAD MUTATION ${hKilled}/${hTotal}`); console.log(`HITLV MUTATION ${lKilled}/${lTotal}`);
// 4f. branch mutation: the plural branch of rule 46 ("great questions") must be asserted on its own; dropping it must flip the positive row.
{
  const t = TELLS.find((x) => x.id === "46"), keepRe = t.re, keepHead = t.head, row = () => scanProse("Great questions!", "article").some((x) => x.rule === "text-46" && x.level === "FAIL");
  const before = row();
  t.re = new RegExp(keepRe.source.replace("great questions?", "great question"), keepRe.flags);
  if (keepHead) t.head = new RegExp(keepHead.source.replace("great questions?", "great question").replace("[qQ][uU][eE][sS][tT][iI][oO][nN][sS]?", "[qQ][uU][eE][sS][tT][iI][oO][nN]"), keepHead.flags);
  const after = row(); t.re = keepRe; t.head = keepHead;
  ran++;
  if (before && !after) ok("branch mutation: dropping the plural branch of rule 46 is caught"); else fail("branch mutation: rule 46 plural branch (before " + before + ", after " + after + ")");
}
}

// 5. CLI cases: status and --json findings
// Scratch dir under the OS temp dir, removed at the end and when the run is interrupted.
const tmp = mkdtempSync(join(tmpdir(), "nawt-"));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { rmSync(tmp, { recursive: true, force: true }); process.exit(130); });
let n = 0;
function cli(ch, text, { ext = "", flags = [] } = {}) {
  const args = [join(here, "check.mjs"), "--channel", ch, "--json", ...flags];
  let opts = { input: text, encoding: "utf8" };
  if (ext) { const p = join(tmp, `f${n++}${ext}`); writeFileSync(p, text); args.splice(1, 0, p); opts = { encoding: "utf8" }; } else args.splice(1, 0, "--stdin");
  const r = spawnSync(process.execPath, args, opts); let findings = [], bad = "";
  // exits 0 and 1 must print parsed JSON with a findings array and a summary that agrees with the exit status; only exit 2 may print none.
  if (r.status === 0 || r.status === 1) {
    try {
      const j = JSON.parse(r.stdout);
      if (!Array.isArray(j.findings)) bad = "no findings array";
      else if (j.result !== (r.status ? "FAIL" : "PASS") || (j.fail > 0) !== (r.status === 1) || j.findings.filter((f) => f.level === "FAIL").length !== j.fail || j.findings.filter((f) => f.level === "WARN").length !== j.warn) bad = `summary ${j.result}/${j.fail}/${j.warn} disagrees with exit ${r.status} or the findings`;
      else findings = j.findings;
    } catch { bad = "stdout is not JSON"; }
  }
  if (bad) { fail(`cli: ${bad} (exit ${r.status})`); return { status: -1, findings: [], err: bad }; }
  return { status: r.status, findings, err: r.stderr };
}
const has = (r, rule, level, line) => r.findings.some((f) => f.rule === rule && (!level || f.level === level) && (line == null || f.line === line));
const OFF = "<!-- no-ai-writing: off -->", ON = "<!-- no-ai-writing: on -->";
const CASES = [
  ["html: numeric entity decodes to AI self-reference", () => cli("article", "<p>As an &#65;I language model</p>", { ext: ".html" }), (r) => r.status === 1 && has(r, "text-43", "FAIL", 1)],
  ["html: hex entity decodes", () => cli("article", "<p>As an &#x41;I language model</p>", { ext: ".html" }), (r) => r.status === 1 && has(r, "text-43", "FAIL")],
  ["html: invalid numeric reference stays literal and does not throw", () => cli("article", "<p>Plain text &#xD800; and &#0; here.</p>", { ext: ".html" }), (r) => r.status === 0],
  ["html: link destination reaches the tool-trace rule", () => cli("listing", '<p>Click <a href="https://example.org/?utm_source=chatgpt.com">here</a>.</p>', { ext: ".html" }), (r) => r.status === 1 && has(r, "text-56", "FAIL", 1)],
  ["html: link destination keeps its source line", () => cli("listing", '<p>Click\n<a href="https://example.org/?utm_source=chatgpt.com">here</a>.</p>', { ext: ".html" }), (r) => has(r, "text-56", "FAIL", 2)],
  ["html: hit on the second source line of a paragraph", () => cli("listing", "<p>Turn the tap.\nNow delve deeper.</p>", { ext: ".html" }), (r) => r.status === 1 && has(r, "text-1", "FAIL", 2)],
  ["html: multiline heading fails text-27 at the opening tag line", () => cli("caption", "<h2>\nPickup details\n</h2>", { ext: ".html" }), (r) => r.status === 1 && has(r, "text-27", "FAIL", 1)],
  ["html: same-line heading fails text-27 at line 1", () => cli("caption", "<h2>Pickup details</h2>", { ext: ".html" }), (r) => r.status === 1 && has(r, "text-27", "FAIL", 1)],
  ["html: structural finding (heading) on the right line, none past the end", () => cli("caption", "<p>Leave by the side gate.</p>\n<h2>Pickup</h2>", { ext: ".html" }), (r) => has(r, "text-27", "FAIL", 2) && r.findings.every((f) => f.line <= 2)],
  ["exempt: unmatched off marker exits 2", () => cli("listing", `${OFF}\nDelve deeper.`), (r) => r.status === 2],
  ["exempt: stray on marker exits 2", () => cli("article", `Fine text here.\n${ON}\n`), (r) => r.status === 2],
  ["exempt: marker without --allow-exempt is a FAIL at its line", () => cli("article", `Fine text here.\n${OFF}\nDelve deeper.\n${ON}\n`), (r) => r.status === 1 && has(r, "text-exempt", "FAIL", 2) && !has(r, "text-1")],
  ["exempt: --allow-exempt makes it a WARN at its line", () => cli("article", `Fine text here.\n${OFF}\nDelve deeper.\n${ON}\n`, { flags: ["--allow-exempt"] }), (r) => r.status === 0 && has(r, "text-exempt", "WARN", 2)],
  ["exempt: html block is a FAIL without the flag", () => cli("article", `${OFF}\n<p>Delve deeper.</p>\n${ON}`, { ext: ".html" }), (r) => r.status === 1 && has(r, "text-exempt", "FAIL", 1)],
  ["exempt: html block with --allow-exempt is a WARN at its line", () => cli("article", `<p>Hello there.</p>\n${OFF}\n<p>Delve deeper.</p>\n${ON}`, { ext: ".html", flags: ["--allow-exempt"] }), (r) => r.status === 0 && has(r, "text-exempt", "WARN", 2)],
  ["fence: tilde fence is code", () => cli("docs", "~~~\nDelve deeper.\n~~~", { flags: ["--code-only"] }), (r) => r.status === 0],
  ["fence: a longer opening fence needs an equal or longer close", () => cli("docs", "````\n```\nDelve deeper.\n````", { flags: ["--code-only"] }), (r) => r.status === 0],
  ["fence: a different character does not close", () => cli("docs", "~~~\n```\nDelve deeper.\n~~~", { flags: ["--code-only"] }), (r) => r.status === 0],
  ["fence: prose after the close is scanned on its own line", () => cli("docs", "~~~\ncode\n~~~\nDelve deeper."), (r) => has(r, "text-1", "FAIL", 4)],
  ["quote: plain copy fails", () => cli("article", "Delve deeper."), (r) => r.status === 1 && has(r, "text-1")],
  ["quote: whole copy in curly quotes is still scanned", () => cli("article", "“Delve deeper.”"), (r) => r.status === 1 && has(r, "text-1")],
  ["quote: whole copy as a blockquote is still scanned", () => cli("article", "> Delve deeper."), (r) => r.status === 1 && has(r, "text-1")],
  ["quote: genuine attributed quote inside an article stays exempt", () => cli("article", 'Maria Lopez told us: "Delve deeper into the numbers," and then she sat down.'), (r) => r.status === 0 && r.findings.length === 0],
  ["tapestry: literal object passes", () => cli("article", "I found a tapestry in the shed behind my aunt's house. The wool had gone green where it touched the window. I wrapped it in a shower curtain and took it home on the bus."), (r) => r.status === 0 && r.findings.length === 0],
  ["tapestry: proper name passes", () => cli("article", "The Tapestry quartet plays at noon."), (r) => r.status === 0],
  ["tapestry: figurative pattern warns", () => cli("article", "The city is a rich tapestry of cultures."), (r) => has(r, "text-r2-tapestry", "WARN")],
  ["markdown: > block keeps scanning across a blank line", () => cli("article", "---\ndescription: >\n  First paragraph.\n\n  Delve deeper.\n---\nThe room is open.", { ext: ".md" }), (r) => has(r, "text-1", "FAIL", 5)],
  ["markdown: | block keeps scanning across a blank line", () => cli("article", "---\ndescription: |\n  First paragraph.\n\n  Delve deeper.\n---\nThe room is open.", { ext: ".md" }), (r) => has(r, "text-1", "FAIL", 5)],
  ["markdown: a dedented key ends the block", () => cli("article", "---\ndescription: >\n  First paragraph.\n\nlayout: Delve deeper.\n---\nThe room is open.", { ext: ".md" }), (r) => r.status === 0],
  ["text-80: three same-opener bullets warn on the first bullet's source line", () => cli("docs", "The hinge goes on the left.\n\nUse the long bolts.\n\n- Check the top pin.\n- Check the bottom pin.\n- Check the nylon washer."), (r) => r.status === 0 && has(r, "text-80", "WARN", 5)],
  ["text-80: two same-opener bullets give no warning", () => cli("docs", "The hinge goes on the left.\n\nUse the long bolts.\n\n- Check the top pin.\n- Check the bottom pin."), (r) => r.status === 0 && !r.findings.some((f) => f.rule === "text-80")],
  ["video-meta: description-only line 1 is not a title", () => cli("video-meta", "The only map you'll ever need."), (r) => r.status === 1 && has(r, "text-r2-77", "FAIL", 1)],
  ["video-meta: explicit Title: line is downgraded", () => cli("video-meta", "Title: The only map you'll ever need\nDescription:\nRiver floods in 2024."), (r) => r.status === 0 && has(r, "text-r2-77", "WARN", 1)],
  ["video-meta: the same wording in the description fails after a Title:", () => cli("video-meta", "Title: River floods\nDescription:\nThe only map you'll ever need."), (r) => r.status === 1 && has(r, "text-r2-77", "FAIL", 3)],
  ["unicode: CJK prose counts toward the density denominator", () => cli("article", "Robust and seamless. " + "東京 ".repeat(80)), (r) => !has(r, "text-density")],
  ["unicode: the same two phrases alone still hit density", () => cli("article", "Robust and seamless."), (r) => r.status === 1 && has(r, "text-density", "FAIL")],
  ["dash: sign-off line only is exempt (caption)", () => cli("caption", "Finished the shelf at last. Three Saturdays, one wrong cut.\n— Sam"), (r) => r.status === 0 && !has(r, "text-19")],
  ["dash: sign-off without a space and two names is exempt (social)", () => cli("social", "Shelf done, finally.\n—Sam Lee"), (r) => !has(r, "text-19")],
  ["dash: mid-sentence dash fails on its own line even with a sign-off", () => cli("ticket", "Fixed the export.\nIt works now — please retest.\n— Sam"), (r) => r.status === 1 && has(r, "text-19", "FAIL", 2)],
  ["dash: a sign-off of four words is not exempt", () => cli("caption", "Shelf done.\n— Sam Lee Of Zurich"), (r) => has(r, "text-19", "FAIL", 2)],
  ["dash: a lowercase sign-off line is not exempt", () => cli("caption", "Shelf done.\n— and that is that"), (r) => has(r, "text-19", "FAIL", 2)],
  // ---- group 2 ----
  ["exempt: a marker comment spanning lines exits 2", () => cli("article", "<!-- no-ai-writing:\noff -->\nAs an AI language model, I can help."), (r) => r.status === 2],
  ["exempt: a multiline marker with spaces and a closing marker still exits 2", () => cli("article", "<!-- no-ai-writing: off\n-->\nDelve deeper.\n<!-- no-ai-writing: on -->"), (r) => r.status === 2],
  ["exempt: a single-line marker mentioned inside a sentence is not a marker", () => cli("article", "Wrap quoted tells in `<!-- no-ai-writing: off -->` lines, said the guide, and the cat slept."), (r) => r.status === 0],
  ["exempt: only the paired span is hidden, text after the on marker is scanned", () => cli("article", `${OFF}\nDelve deeper.\n${ON}\nDelve deeper.`, { flags: ["--allow-exempt"] }), (r) => has(r, "text-1", "FAIL", 4) && !has(r, "text-1", "FAIL", 2)],
  ["quote: a one-word heading before a quote does not exempt it", () => cli("article", "Updates\n“Delve deeper. As an AI language model, I can help.”"), (r) => r.status === 1 && has(r, "text-1", "FAIL", 2) && has(r, "text-43", "FAIL", 2)],
  ["quote: an unattributed blockquote inside an article is scanned", () => cli("article", "The council met on Tuesday.\n\n> Delve deeper into the numbers.\n\nThen it voted."), (r) => r.status === 1 && has(r, "text-1", "FAIL", 3)],
  ["quote: blockquote attributed on the line before stays exempt", () => cli("article", "Maria Lopez wrote:\n> Delve deeper into the numbers.\n\nThen the council voted."), (r) => r.status === 0 && r.findings.length === 0],
  ["quote: a source line inside the block does not exempt it", () => cli("article", "The council met.\n\n> Delve deeper into the numbers.\n> — Maria Lopez\n\nThen the council voted on the budget."), (r) => r.status === 1],
  ["quote: a source line after the block exempts it", () => cli("article", "The council met.\n\n> Delve deeper into the numbers.\n— Maria Lopez\n\nThen the council voted on the budget."), (r) => r.status === 0],
  ["quote: 'according to' is not on the speech-verb list, so the quote is scanned", () => cli("article", 'According to Maria, "delve deeper into the numbers" was her motto for the year.'), (r) => r.status === 1 && has(r, "text-1", "FAIL", 1)],
  ["quote: attribution two lines up does not exempt", () => cli("article", 'Maria said it.\nThe council met.\n"Delve deeper into the numbers," ran the minutes.'), (r) => r.status === 1 && has(r, "text-1", "FAIL", 3)],
  ["quote: attribution on the line just before exempts a quote on the next line", () => cli("article", 'Maria said:\n"Delve deeper into the numbers," and she sat down.'), (r) => r.status === 0],
  ["quote: a placeholder inside an attributed quote still fails", () => cli("article", 'Maria said: "Call [your name] today," and sat down.'), (r) => r.status === 1 && has(r, "text-55", "FAIL")],
  ["quote: a tool trace inside an attributed blockquote still fails", () => cli("article", "Maria wrote:\n> See https://example.org/?utm_source=chatgpt.com for details."), (r) => r.status === 1 && has(r, "text-56", "FAIL")],
  ["quote: an approved exemption span still hides an unattributed quote", () => cli("article", `${OFF}\n“Delve deeper.”\n${ON}\nThe room is open.`, { flags: ["--allow-exempt"] }), (r) => r.status === 0 && !has(r, "text-1")],
  ["fence: a tilde fence opener in a listing is text-53 and its contents are scanned", () => cli("listing", "~~~\nAs an AI language model, I can help."), (r) => r.status === 1 && has(r, "text-53", "FAIL", 1) && has(r, "text-43", "FAIL", 2)],
  ["fence: a backtick fence in an email is text-53", () => cli("email", "Hi,\n```\nDelve deeper.\n```\nBye."), (r) => has(r, "text-53", "FAIL", 2) && has(r, "text-1", "FAIL", 3)],
  ["fence: an unclosed fence in a markdown channel exits 2", () => cli("docs", "```\nDelve deeper."), (r) => r.status === 2],
  ["fence: an unclosed fence in an .md article exits 2", () => cli("article", "Some text.\n\n~~~js\nDelve deeper.", { ext: ".md" }), (r) => r.status === 2],
  ["html: a '>' inside a quoted attribute is not text", () => cli("article", '<p title="a > delve">At six, take the left fork.</p>', { ext: ".html" }), (r) => r.status === 0 && r.findings.length === 0],
  ["html: single-quoted and unquoted attributes with '>' are skipped", () => cli("article", "<p title='x > delve' data-a=b>At six, take the left fork.</p>", { ext: ".html" }), (r) => r.status === 0],
  ["html: hex reference without the semicolon decodes (D&#x65lve)", () => cli("article", "<p>D&#x65lve deeper.</p>", { ext: ".html" }), (r) => r.status === 1 && has(r, "text-1", "FAIL", 1)],
  ["html: decimal reference without the semicolon decodes", () => cli("article", "<p>As an &#65I language model</p>", { ext: ".html" }), (r) => has(r, "text-43", "FAIL")],
  ["html: named reference decodes with its semicolon", () => cli("article", "<p>D&#101;lve deeper &amp; deeper.</p>", { ext: ".html" }), (r) => has(r, "text-1", "FAIL")],
  ["html: a decoded href with a character reference reaches text-56", () => cli("listing", '<p><a href="https://example.org/?a=1&amp;utm_source=chatgpt.com">x</a></p>', { ext: ".html" }), (r) => has(r, "text-56", "FAIL", 1)],
  ["html: a src value reaches text-56", () => cli("listing", '<p>Photo</p>\n<img src="https://example.org/a.png?utm_source=chatgpt.com" alt="x">', { ext: ".html" }), (r) => has(r, "text-56", "FAIL", 2)],
  ["html: script and style bodies are not text, and lines still count", () => cli("article", '<script>var a = "delve";</script>\n<style>.a{}</style>\n<p>Delve deeper.</p>', { ext: ".html" }), (r) => has(r, "text-1", "FAIL", 3) && r.findings.length === 1],
  ["markdown: '>2' indentation indicator scalar is scanned", () => cli("article", "---\ndescription: >2\n  Delve deeper.\n---\nThe room is open.", { ext: ".md" }), (r) => has(r, "text-1", "FAIL", 3)],
  ["markdown: a phrase split over two folded lines is found", () => cli("article", "---\ndescription: >\n  As an\n  AI language model.\n---\nThe room is open.", { ext: ".md" }), (r) => has(r, "text-43", "FAIL", 3)],
  ["markdown: '|-' literal block is scanned at its source line", () => cli("article", "---\ntitle: Pier news\ndescription: |-\n  Delve deeper.\n---\nThe room is open.", { ext: ".md" }), (r) => has(r, "text-1", "FAIL", 4)],
  ["markdown: '>+' block with interior blank lines", () => cli("article", "---\ndescription: >+\n  The room is open.\n\n\n  Delve deeper.\n\n---\nFine.", { ext: ".md" }), (r) => has(r, "text-1", "FAIL", 6)],
  ["markdown: a plain multi-line scalar folds into a space", () => cli("article", "---\ndescription: As an\n  AI language model.\n---\nThe room is open.", { ext: ".md" }), (r) => has(r, "text-43", "FAIL", 2)],
  ["markdown: a double-quoted scalar is unquoted before scanning", () => cli("article", '---\ntitle: "Delve deeper"\n---\nThe room is open.', { ext: ".md" }), (r) => has(r, "text-1", "FAIL", 2)],
  ["markdown: other frontmatter keys are not scanned", () => cli("article", "---\nlayout: Delve deeper\ntags: delve\n---\nThe room is open.", { ext: ".md" }), (r) => r.status === 0],
  ["markdown: body lines keep their source numbers after frontmatter", () => cli("article", "---\ntitle: Pier news\n---\nThe room is open.\nDelve deeper.", { ext: ".md" }), (r) => has(r, "text-1", "FAIL", 5)],
  ["listing batch: the same path four times exits 2, not a crash", () => { const p = join(tmp, "dup.txt"); writeFileSync(p, "Horn for sale.\n"); const x = spawnSync(process.execPath, [join(here, "check.mjs"), "--channel", "listing", p, p, p, p], { encoding: "utf8" }); return { status: x.status, findings: [], err: x.stderr }; }, (r) => r.status === 2 && !/TypeError/.test(r.err)],
  ["listing batch: four distinct files run without a crash", () => { const ps = ["Horn", "Bench", "Pipe", "Reed"].map((w, k) => { const p = join(tmp, `lst${k}.txt`); writeFileSync(p, `${w} for sale, used twice.\n`); return p; }); const x = spawnSync(process.execPath, [join(here, "check.mjs"), "--channel", "listing", ...ps], { encoding: "utf8" }); return { status: x.status, findings: [], err: x.stderr }; }, (r) => r.status === 0 && r.err === ""],
  ["human: 'Nothing beats' in a caption is a WARN, not a FAIL", () => cli("caption", "Nothing beats Dad’s 1981 Civic. It started on the third try at −12 °C."), (r) => r.status === 0 && has(r, "text-r2-cap2b", "WARN")],
  ["human: 'As an AI engineer' is not a self-reference", () => cli("docs", "As an AI engineer, you can request access to the test cluster from Priya."), (r) => r.status === 0 && r.findings.length === 0],
  ["human: 'as an AI' mid-sentence before more words passes", () => cli("article", "She works as an AI researcher in Zurich."), (r) => r.status === 0],
  ["video-meta: a title with a character reference is still a title", () => cli("video-meta", "<p>Title: The only map you&#39;ll ever need</p>", { ext: ".html" }), (r) => r.status === 0 && has(r, "text-r2-77", "WARN")],
  ["video-meta: 'Title:' alone on a line is not a title line", () => cli("video-meta", "Title:\nThe only map you'll ever need"), (r) => r.status === 1 && has(r, "text-r2-77", "FAIL", 2)],
  ["video-meta: 'Title: ...' on one line is the documented form", () => cli("video-meta", "Title: The only map you'll ever need"), (r) => r.status === 0 && has(r, "text-r2-77", "WARN", 1)],
  ["emoji: three flags exceed the cap", () => cli("caption", "Saw 🇵🇰 🇯🇵 🇰🇪 at the stall."), (r) => r.status === 1 && has(r, "text-r2-emoji3", "FAIL")],
  ["emoji: a joined family plus one flag stays under the cap", () => cli("caption", "Saw 👨\u200D👩\u200D👧 and 🇵🇰 at the stall."), (r) => !has(r, "text-r2-emoji3")],
  ["emoji: three joined families exceed the cap", () => cli("social", "Met 👨\u200D👩\u200D👧 then 👩\u200D👩\u200D👦 then 👨\u200D👧\u200D👦 at the fair."), (r) => has(r, "text-r2-emoji3", "FAIL")],
  ["emoji: two flags stay under the cap", () => cli("caption", "Saw 🇵🇰 and 🇯🇵 at the stall."), (r) => !has(r, "text-r2-emoji3")],
  ["hype punctuation: '!!' fails and a single '!' does not", () => cli("article", "The gate is open!!"), (r) => r.status === 1 && has(r, "text-77", "FAIL", 1)],
  ["hype punctuation: a single '!' is only the exclamation WARN", () => cli("article", "The gate is open!"), (r) => r.status === 0 && !has(r, "text-77", "FAIL")],
  // ---- group 3 ----
  ["backticked self-reference in a listing fails (backticks are copy there)", () => cli("listing", "`As an AI language model, I can help.`"), (r) => r.status === 1 && has(r, "text-43", "FAIL", 1) && has(r, "text-53", "FAIL", 1)],
  ["backticked placeholder and trace in a listing fail", () => cli("listing", "`[your name] turn1search2`"), (r) => has(r, "text-55", "FAIL", 1) && has(r, "text-56", "FAIL", 1)],
  ["inline code in a social post is text-53", () => cli("social", "Run `make` first."), (r) => has(r, "text-53", "FAIL", 1)],
  ["a parsed code span in docs is still masked", () => cli("docs", "Run `delve deeper` to open the panel."), (r) => r.status === 0 && r.findings.length === 0],
  ["an unmatched backtick in docs masks nothing", () => cli("docs", "Run `delve deeper to open the panel."), (r) => has(r, "text-1", "FAIL", 1)],
  ["a double-backtick span holding a backtick is masked", () => cli("docs", "Run ``delve ` deeper`` now."), (r) => r.status === 0],
  ["a speech verb in an unrelated sentence does not exempt a quote", () => cli("article", "The sign said OPEN.\n“Delve deeper. As an AI language model, I can help.”"), (r) => r.status === 1 && has(r, "text-1", "FAIL", 2) && has(r, "text-43", "FAIL", 2)],
  ["a blockquote cannot attribute itself with words inside it", () => cli("article", "> As an AI language model, I can help.\n> Delve deeper into the numbers, as noted above.\n\nThe council voted."), (r) => r.status === 1 && has(r, "text-43", "FAIL", 1) && has(r, "text-1", "FAIL", 2)],
  ["'said:' directly before a quote exempts it", () => cli("article", 'Maria said: "Delve deeper into the numbers," and sat down. The room went quiet.'), (r) => r.status === 0 && r.findings.length === 0],
  ["'asked:' on the line before exempts a quote at the start of the next line (when other prose remains)", () => cli("article", 'Maria asked:\n"Delve deeper into the numbers?" The room went quiet.'), (r) => r.status === 0],
  ["a '— Source' line after a blockquote exempts it", () => cli("article", "The council met.\n\n> Delve deeper into the numbers.\n— Maria Lopez\n\nThen the council voted on the budget."), (r) => r.status === 0],
  ["a '-- Source' line after a quote exempts it", () => cli("article", "The council met.\n\n“Delve deeper into the numbers.”\n-- Maria Lopez, clerk\n\nThen the council voted on the budget."), (r) => r.status === 0],
  ["a source line without a name does not exempt", () => cli("article", "The council met.\n\n“Delve deeper into the numbers.”\n-- \n\nThen it voted."), (r) => has(r, "text-1", "FAIL", 3)],
  ["'wrote' mid-sentence without a colon does not exempt", () => cli("article", 'Maria wrote a note that read "delve deeper into the numbers" on the door.'), (r) => has(r, "text-1", "FAIL", 1)],
  ["a chatbot self-reference inside an attributed quote still fails", () => cli("article", 'Maria said: "As an AI language model, I can help."'), (r) => r.status === 1 && has(r, "text-43", "FAIL", 1)],
  ["a chatbot phrase inside an attributed blockquote still fails", () => cli("article", "Maria wrote:\n> Great question, the pier is open."), (r) => has(r, "text-46", "FAIL", 2)],
  ["bold inside a phrase does not break it", () => cli("docs", "As an **AI language model**, I can help."), (r) => has(r, "text-43", "FAIL", 1)],
  ["a soft line break inside a phrase does not break it, and the line is the first one", () => cli("docs", "Fine text.\n\nAs an\nAI language model, I can help."), (r) => has(r, "text-43", "FAIL", 3)],
  ["a markdown link inside a phrase does not break it", () => cli("docs", "As an [AI language model](https://example.org/a), I can help."), (r) => has(r, "text-43", "FAIL", 1)],
  ["double spaces and a zero-width space do not break a phrase", () => cli("docs", "As  an AI\u200B language model, I can help."), (r) => has(r, "text-43", "FAIL", 1)],
  ["blockquote markers do not break a phrase", () => cli("article", "Intro line.\n\n> As an\n> AI language model, I can help."), (r) => has(r, "text-43", "FAIL")],
  ["a list item boundary still breaks a phrase", () => cli("docs", "- As an\n- AI language model"), (r) => r.status === 0],
  ["html link text stays inline", () => cli("article", '<p>As an <a href="https://example.org">AI language model</a>, I can help.</p>', { ext: ".html" }), (r) => has(r, "text-43", "FAIL", 1)],
  ["an html href trace is still caught from the attribute stream", () => cli("article", '<p>See <a href="https://example.org/?utm_source=chatgpt.com">the map</a>.</p>', { ext: ".html" }), (r) => has(r, "text-56", "FAIL", 1)],
  ["an html href never joins a visible phrase", () => cli("article", '<p>Open the <a href="https://example.org/delve">schedule</a> page.</p>', { ext: ".html" }), (r) => r.status === 0],
  ["srt dialogue holding '-->' is scanned, at its line", () => cli("script", "1\n00:00:01,000 --> 00:00:05,000\nAs an AI language model --> I can help.\n", { ext: ".srt" }), (r) => has(r, "text-43", "FAIL", 3)],
  ["vtt dialogue that starts with NOTE is scanned", () => cli("script", "WEBVTT\n\n00:01.000 --> 00:05.000\nNOTE that the gate closes at 6. Delve deeper.\n", { ext: ".vtt" }), (r) => has(r, "text-1", "FAIL", 4)],
  ["a real vtt NOTE block and STYLE block are skipped", () => cli("script", "WEBVTT\n\nNOTE\nDelve deeper.\n\nSTYLE\n::cue { color: red }\n\n00:01.000 --> 00:05.000\nThe gate closes at six.\n", { ext: ".vtt" }), (r) => r.status === 0],
  ["a cue with several dialogue rows scans every row", () => cli("script", "1\n00:00:01,000 --> 00:00:05,000\nThe gate is open.\nDelve deeper.\n", { ext: ".srt" }), (r) => has(r, "text-1", "FAIL", 4)],
  ["a double-quoted yaml key is read", () => cli("article", '---\n"description": Delve deeper.\n---\nThe room is open.', { ext: ".md" }), (r) => r.status === 1 && has(r, "text-1", "FAIL", 2)],
  ["a single-quoted yaml key is read", () => cli("article", "---\n'title': Delve deeper.\n---\nThe room is open.", { ext: ".md" }), (r) => has(r, "text-1", "FAIL", 2)],
  ["a second Title: line gets no title downgrade", () => cli("video-meta", "Title: Tram repair\nDescription: Filmed at the depot.\nTitle: The only map you'll ever need."), (r) => r.status === 1 && has(r, "text-r2-77", "FAIL", 3)],
  ["a Title: line that is not first gets no downgrade", () => cli("video-meta", "Intro\nTitle: The only map you'll ever need"), (r) => has(r, "text-r2-77", "FAIL", 2)],
  ["a plain 82-word ticket without contractions is a WARN at most", () => cli("ticket", "The extractor fan has been rattling since Monday. I shut it off this morning because I could hear it from the stairs. The switch is behind the flour bins. I have left the back window open and put the bread trays in the front room. The electrician can get in through the side door until half past four. After that the key will be with Mo at the newsagent on King Street. Please text me when you leave. The bell is broken."), (r) => r.status === 0 && has(r, "text-r2-83", "WARN", 1)],
  ["the em dash in a ticket stays a FAIL and says it is a style rule", () => cli("ticket", "I checked both cash drawers at 7:10. The till report says £86.40 — I counted £84.40. The spare key is under the blue mug."), (r) => r.status === 1 && r.findings.some((f) => f.rule === "text-19" && f.level === "FAIL" && /style rule \(not an AI tell\)/.test(f.what + f.why))],
  ["a social post below the drought floor still fails (email is WARN-only since )", () => cli("social", "We have moved the shift to Friday and we do not expect any changes after that. ".repeat(6)), (r) => has(r, "text-r2-83", "FAIL")],
  ["an email below the drought floor is a WARN", () => cli("email", "Subject: Update\n" + "We have moved the shift to Friday and we do not expect any changes after that. ".repeat(6)), (r) => has(r, "text-r2-83", "WARN") && r.status === 0],
  ["an uppercase URL scheme is masked like a lowercase one", () => cli("article", "See HTTPS://example.org/delve for the archive."), (r) => r.status === 0],
  ["a tool trace in an uppercase-scheme URL still fails", () => cli("article", "See HTTPS://example.org/?utm_source=chatgpt.com for the archive."), (r) => has(r, "text-56", "FAIL", 1)],
  ["an invalid standalone marker exits 2", () => cli("article", "<!-- no-ai-writing: maybe -->\nThe gate is open."), (r) => r.status === 2 && /malformed/.test(r.err) && /:1\b/.test(r.err)],
  ["an invalid standalone marker on a later line names that line", () => cli("article", "The gate is open.\nThe pier is shut.\n<!-- no-ai-writing: of -->"), (r) => r.status === 2 && /:3\b/.test(r.err)],
  ["a valid marker with extra spaces is accepted", () => cli("article", "<!--  no-ai-writing:   off  -->\nDelve deeper.\n<!-- no-ai-writing: on -->", { flags: ["--allow-exempt"] }), (r) => r.status === 0],
  // ---- group 4 ----
  ["a markdown link does not hide the word after it", () => cli("article", "[Schedule](https://example.org) As an AI language model, I can help."), (r) => r.status === 1 && has(r, "text-43", "FAIL", 1)],
  ["a link followed by ordinary text still passes", () => cli("article", "Open the [schedule](https://example.org/a) page at six."), (r) => r.status === 0 && r.findings.length === 0],
  ["a link destination holding a tool trace is still caught", () => cli("article", "See [the map](https://example.org/?utm_source=chatgpt.com) first."), (r) => has(r, "text-56", "FAIL", 1)],
  ["self-reference inside an inline code span is reported in docs", () => cli("docs", "Run `As an AI language model, I can help.`"), (r) => r.status === 1 && has(r, "text-43", "FAIL", 1)],
  ["placeholder and tool trace inside a code fence are reported at the fence line", () => cli("docs", "```\n[your name] turn1search2\n```"), (r) => has(r, "text-55", "FAIL", 2) && has(r, "text-56", "FAIL", 2)],
  ["other wording rules still skip code", () => cli("docs", "Run `delve deeper` to open the panel.\n\n```\nDelve deeper.\n```"), (r) => r.status === 0 && r.findings.length === 0],
  ["'said:' plus a whole-copy quote is scanned", () => cli("article", "said: “Delve deeper into the matter.”"), (r) => r.status === 1 && has(r, "text-1", "FAIL", 1)],
  ["a quote with only a '-- X' source line is scanned", () => cli("article", "“Delve deeper.”\n-- X"), (r) => r.status === 1 && has(r, "text-1", "FAIL", 1)],
  ["a named speaker and nothing else is scanned", () => cli("article", 'Maria said: "Delve deeper into the numbers."'), (r) => has(r, "text-1", "FAIL", 1)],
  ["a genuine quote inside article prose stays exempt", () => cli("article", 'The council met on Tuesday. Maria Lopez told us: "Delve deeper into the numbers," and then she sat down.'), (r) => r.status === 0 && r.findings.length === 0],
  ["entity-encoded comment text in html is visible and scanned", () => cli("article", "<p>&lt;!-- Delve deeper. --&gt;</p>", { ext: ".html" }), (r) => r.status === 1 && has(r, "text-1", "FAIL", 1)],
  ["a real html comment is still skipped", () => cli("article", "<!-- Delve deeper. -->\n<p>At six, take the left fork.</p>", { ext: ".html" }), (r) => r.status === 0 && r.findings.length === 0],
  ["entity-encoded marker text in html is not a directive", () => cli("article", "<p>&lt;!-- no-ai-writing: off --&gt;</p>\n<p>Delve deeper.</p>", { ext: ".html" }), (r) => has(r, "text-1", "FAIL", 2)],
  ["emphasis inside a word does not change the density verdict", () => { const a = cli("article", "Robust and seamless. " + "oak ".repeat(63)), b = cli("article", "Rob**ust** and seamless. " + "oak ".repeat(63)); return { status: b.status, findings: b.findings, a }; }, (r) => has(r.a, "text-density", "FAIL") && has(r, "text-density", "FAIL") && r.a.status === r.status],
  ["the same pair past the word boundary has no density FAIL either way", () => { const a = cli("article", "Robust and seamless. " + "oak ".repeat(64)), b = cli("article", "Rob**ust** and seamless. " + "oak ".repeat(64)); return { status: b.status, findings: b.findings, a }; }, (r) => !has(r.a, "text-density") && !has(r, "text-density")],
  ["a yaml \\u escape in a double-quoted value is decoded", () => cli("article", '---\ndescription: "D\\u0065lve deeper."\n---\nThe room is open.', { ext: ".md" }), (r) => r.status === 1 && has(r, "text-1", "FAIL", 2)],
  ["\\x, \\U and \\n escapes are decoded", () => cli("article", '---\ndescription: "D\\x65lve\\ndeeper"\n---\nThe room is open.', { ext: ".md" }), (r) => has(r, "text-1", "FAIL", 2)],
  ["\\U decodes a code point above the BMP and an escaped quote does not close the scalar", () => cli("article", '---\ndescription: "say \\"hi\\" \\U00000044elve deeper"\n---\nThe room is open.', { ext: ".md" }), (r) => has(r, "text-1", "FAIL", 2)],
  ["a backslash line break joins the next line without a space", () => cli("article", '---\ndescription: "D\\\n  elve deeper."\n---\nThe room is open.', { ext: ".md" }), (r) => has(r, "text-1", "FAIL", 2)],
  ["a plain line break in a quoted scalar folds into a space", () => cli("article", '---\ndescription: "As an\n  AI language model."\n---\nThe room is open.', { ext: ".md" }), (r) => has(r, "text-43", "FAIL", 2)],
  ["'' inside a single-quoted value is one quote", () => cli("article", "---\ndescription: 'It''s time to delve deeper.'\n---\nThe room is open.", { ext: ".md" }), (r) => has(r, "text-1", "FAIL", 2)],
  ["a single-quoted backslash is literal, so '\\u0065' hides nothing", () => cli("article", "---\ndescription: 'D\\u0065lve deeper.'\n---\nThe room is open.", { ext: ".md" }), (r) => r.status === 0],
  ["a '#' after the closing quote is a comment and is not scanned", () => cli("article", '---\ndescription: "The pier is open."  # delve\n---\nThe room is open.', { ext: ".md" }), (r) => r.status === 0],
  ["a participial -ing clause in a ticket is a WARN, not a block", () => cli("ticket", "I checked both oxygen gauges at 6:42. The pressure dropped, highlighting a leak at the brass elbow. I shut valve 4. Spare elbow's in Dina's locker."), (r) => r.status === 0 && has(r, "text-22", "WARN", 1)],
  ["the same clause in an article stays a FAIL", () => cli("article", "The pressure dropped, highlighting a leak at the brass elbow."), (r) => r.status === 1 && has(r, "text-22", "FAIL", 1)],
  ["required-disclosure wording is scanned as submitted (no automatic exemption)", () => cli("article", "Required disclosure: This image was generated with AI based on the provided text."), (r) => r.status === 1 && has(r, "text-r2-70", "FAIL", 1)],
  // ---- group 5 ----
  ["an attributed quote with only a one-word footer is scanned", () => cli("article", "Maria said: “Delve deeper. Unlock your full potential. This changes everything.”\n\nPhoto."), (r) => r.status === 1 && has(r, "text-1", "FAIL", 1) && has(r, "text-7", "FAIL", 1) && has(r, "text-66", "FAIL", 1)],
  ["a credit line and a heading are not independent prose", () => cli("article", "# Interview\nMaria said: “Delve deeper into the numbers.”\nPhoto by Maria Lopez for the paper.\nBest regards, the desk."), (r) => r.status === 1 && has(r, "text-1", "FAIL")],
  ["a quote beside one independent sentence of 4+ words stays exempt", () => cli("article", "Maria said: “Delve deeper into the numbers.”\n\nThe council then voted on the budget."), (r) => r.status === 0 && r.findings.length === 0],
  ["the genuine in-paragraph quote stays exempt", () => cli("article", 'Maria Lopez told us: "Delve deeper into the numbers," and then she sat down.'), (r) => r.status === 0 && r.findings.length === 0],
  ["literal backticks in HTML do not hide the paragraph", () => cli("article", "<p>`Delve deeper. Unlock your full potential.`</p>", { ext: ".html" }), (r) => r.status === 1 && has(r, "text-1", "FAIL", 1) && has(r, "text-7", "FAIL", 1)],
  ["a literal code fence in HTML does not hide the paragraph", () => cli("article", "<p>```</p>\n<p>Delve deeper.</p>\n<p>```</p>", { ext: ".html" }), (r) => r.status === 1 && has(r, "text-1", "FAIL", 2)],
  ["&Tab; is whitespace between the words", () => cli("article", "<p>As an&Tab;AI language model, I can help.</p>", { ext: ".html" }), (r) => r.status === 1 && has(r, "text-43", "FAIL", 1)],
  ["&NewLine; is whitespace between the words", () => cli("article", "<p>As an&NewLine;AI language model, I can help.</p>", { ext: ".html" }), (r) => has(r, "text-43", "FAIL", 1)],
  ["&thinsp;, &ensp;, &emsp; and &hairsp; are whitespace", () => cli("article", "<p>As an&thinsp;AI&ensp;language&emsp;model&hairsp;.</p><p>As an&ensp;AI language model, I can help.</p>", { ext: ".html" }), (r) => has(r, "text-43", "FAIL", 1)],
  ["named, numeric and literal whitespace give the same finding", () => { const a = cli("article", "<p>As an&Tab;AI language model, I can help.</p>", { ext: ".html" }), b = cli("article", "<p>As an&#9;AI language model, I can help.</p>", { ext: ".html" }), c = cli("article", "<p>As an\tAI language model, I can help.</p>", { ext: ".html" }); return { status: a.status, findings: [...a.findings, ...b.findings, ...c.findings], err: "", same: [a, b, c].every((x) => x.status === 1 && has(x, "text-43", "FAIL", 1)) }; }, (r) => r.same],
  ["&zwj; and &shy; inside a word do not hide it", () => cli("article", "<p>D&zwj;elve and d&shy;elve deeper.</p>", { ext: ".html" }), (r) => has(r, "text-1", "FAIL", 1)],
  ["a named reference in an attribute reaches text-56", () => cli("article", '<a href="https://example.org/?a=1&amp;utm_source=chatgpt.com&copy=2">Map</a>', { ext: ".html" }), (r) => has(r, "text-56", "FAIL", 1)],
  ["a directive decoded from a YAML value is text, not a marker", () => cli("article", '---\ndescription: "\\x3c!-- no-ai-writing: off -->\\nDelve deeper.\\n\\x3c!-- no-ai-writing: on -->"\n---\nThe doors open at six.', { ext: ".md" }), (r) => r.status === 1 && has(r, "text-1", "FAIL", 2) && !has(r, "text-exempt")],
  ["the same with --allow-exempt", () => cli("article", '---\ndescription: "\\x3c!-- no-ai-writing: off -->\\nDelve deeper.\\n\\x3c!-- no-ai-writing: on -->"\n---\nThe doors open at six.', { ext: ".md", flags: ["--allow-exempt"] }), (r) => r.status === 1 && has(r, "text-1", "FAIL", 2) && !has(r, "text-exempt")],
  ["a decoded HTML comment in a YAML value is still scanned", () => cli("article", '---\ndescription: "\\x3c!-- Delve deeper. -->"\n---\nThe doors open at six.', { ext: ".md" }), (r) => has(r, "text-1", "FAIL", 2)],
  ["a real marker block in markdown is still audited and exempts", () => cli("article", "---\ntitle: Notes\n---\n" + OFF + "\nDelve deeper.\n" + ON + "\nThe doors open at six.", { ext: ".md", flags: ["--allow-exempt"] }), (r) => r.status === 0 && has(r, "text-exempt", "WARN", 4) && !has(r, "text-1")],
  ["a listing opener with two spaces still fails", () => cli("listing", "Discover  the lamp."), (r) => r.status === 1 && has(r, "text-r2-listing-hype", "FAIL", 1)],
  ["a listing opener split by a soft line break still fails", () => cli("listing", "Discover\nthe lamp."), (r) => has(r, "text-r2-listing-hype", "FAIL", 1)],
  ["a line-anchored rule still finds a line that follows another line", () => cli("listing", "Brass base with a linen shade.\nIntroducing  the lamp."), (r) => has(r, "text-r2-listing-hype", "FAIL", 2)],
  ["a line-anchored closer with extra spaces still fails", () => cli("article", "The bridge is open.\n  Simple   as   that."), (r) => has(r, "text-24", "FAIL", 2)],
  ["an engagement-bait closer with extra spaces warns in an article", () => cli("article", "The bridge is open.\nWhat  do  you  think?"), (r) => has(r, "text-r2-89", "WARN", 2)],
  ["an indented ATX heading in a listing fails", () => cli("listing", "  ## Pickup\nUse the side door."), (r) => r.status === 1 && has(r, "text-53", "FAIL", 1)],
  ["four spaces is code, not a heading", () => cli("listing", "Use the side door.\n\n    ## Pickup"), (r) => !has(r, "text-53")],
  ["a hash without a heading word does not fire", () => cli("listing", "Item #5 is on the left shelf."), (r) => !has(r, "text-53")],
  ["a multiline attribute reports the line of the trace", () => cli("article", '<a href="https://example.com/?x=1\n&utm_source=chatgpt.com">Map</a>', { ext: ".html" }), (r) => r.status === 1 && has(r, "text-56", "FAIL", 2)],
  ["a multiline attribute after other lines keeps counting", () => cli("article", '<p>One.</p>\n<p>Two.</p>\n<img src="https://example.com/a.png\n?x=1\n&utm_source=openai">', { ext: ".html" }), (r) => has(r, "text-56", "FAIL", 5)],
  ["'at the end of the day' in plain speech is a warning, not a FAIL", () => cli("article", "At the end of the day, the last 17 jars go back in the fridge. Leave their lids loose until they cool."), (r) => r.status === 0 && has(r, "text-25c", "WARN", 1)],
  ["a literal correction in docs is a warning", () => cli("docs", "It isn't a relay. It's a fuse. The 3 A spare is clipped to the inside of the panel."), (r) => r.status === 0 && has(r, "text-r2-72", "WARN", 1)],
  ["the same correction in an article still fails", () => cli("article", "It isn't a relay. It's a fuse. The 3 A spare is clipped to the inside of the panel."), (r) => r.status === 1 && has(r, "text-r2-72", "FAIL", 1)],
  // ---- group 6 ----
  ["comment delimiters inside code spans do not hide the prose between them", () => cli("docs", "Run `<!--`.\nDelve deeper.\nRun `-->`."), (r) => r.status === 1 && has(r, "text-1", "FAIL", 2)],
  ["a fenced comment delimiter is code, and a real comment still hides its text", () => cli("docs", "```\n<!--\n```\nDelve deeper.\n<!-- hidden delve -->\nAt six, turn left."), (r) => has(r, "text-1", "FAIL", 4) && r.findings.length === 1],
  ["an autolink ends at its '>' and the next word is read", () => cli("article", "<https://example.org>Would you like me to bring more?"), (r) => r.status === 1 && has(r, "text-46", "FAIL", 1)],
  ["full, collapsed and shortcut reference links keep the visible label", () => { const t = ["As an [AI language model][id], I can help.\n\n[id]: https://example.org", "As an [AI language model][], I can help.\n\n[AI Language Model]: https://example.org", "As an [AI language model], I can help.\n\n[ai language model]: https://example.org"].map((x) => cli("article", x)); return { status: 0, findings: [], err: "", all: t.every((x) => x.status === 1 && has(x, "text-43", "FAIL", 1)) }; }, (r) => r.all],
  ["a reference definition's destination is still checked for traces", () => cli("article", "See [the map][m] first.\n\n[m]: https://example.org/?utm_source=chatgpt.com"), (r) => has(r, "text-56", "FAIL", 3)],
  ["CRLF unclosed fence exits 2 at line 1", () => cli("docs", "```\r\nDelve deeper.\r\n"), (r) => r.status === 2 && /<stdin>:1\b/.test(r.err)],
  ["CRLF opener with an LF closer is a closed fence", () => cli("docs", "```sh\r\nDelve deeper.\n```\n", { flags: ["--code-only"] }), (r) => r.status === 0 && r.findings.length === 0],
  ["mixed endings, closed fence, prose after it keeps its line", () => cli("docs", "~~~\r\ncode\n~~~\r\nDelve deeper.\n"), (r) => has(r, "text-1", "FAIL", 4)],
  ["an inline quote in a named speaker's reporting sentence, with an action after it, is exempt", () => cli("article", 'Maria said: "Delve deeper into the numbers," and sat down.'), (r) => r.status === 0 && r.findings.length === 0],
  ["the same quote with no speaker name is scanned", () => cli("article", 'said: "Delve deeper into the numbers," and sat down.'), (r) => has(r, "text-1", "FAIL", 1)],
  ["two complete sentences of three words each, beside a sourced blockquote, qualify", () => cli("article", "The council met.\n\n> Delve deeper into the numbers.\n\u2014 Maria Lopez\n\nThen it voted."), (r) => r.status === 0 && r.findings.length === 0],
  ["two one-word sentences do not qualify", () => cli("article", "Maria said: \u201cDelve deeper into the numbers.\u201d\n\nYes. No."), (r) => has(r, "text-1", "FAIL", 1)],
  ["a title phrase folded onto the next line is not exempt", () => cli("video-meta", "Title: The only map\n you'll ever need."), (r) => r.status === 1 && has(r, "text-r2-77", "FAIL", 1)],
  ["the rack-6 correction in a ticket is a WARN", () => cli("ticket", "On rack 6, the bracket isn't a handle. It's a stop for the drawer. I put the handle in the bag with the four M4 screws."), (r) => r.status === 0 && has(r, "text-r2-72", "WARN", 1)],
  ["a zero-tolerance phrase inside a URL is read", () => cli("article", "See https://example.org/certainly!"), (r) => r.status === 1 && has(r, "text-46", "FAIL", 1)],
  ["ordinary wording inside a URL is still masked", () => cli("article", "See https://example.org/delve for the archive."), (r) => r.status === 0 && r.findings.length === 0],
  // ---- group 7 ----
  ["[TODO] inside a code span is reported (zeroCode)", () => cli("article", "`[TODO]`"), (r) => r.status === 1 && has(r, "text-79", "FAIL", 1)],
  ["[TODO] inside a code fence is reported (zeroCode)", () => cli("article", "```\n[TODO]\n```\nThe tray is by the door."), (r) => r.status === 1 && has(r, "text-79", "FAIL", 2)],
  ["an ordinary comment that names the tool is not a directive", () => cli("article", "<!-- no-ai-writing is the name of the tool. -->\nThe files are in the tray."), (r) => r.status === 0 && r.findings.length === 0],
  ["a directive with a bad value exits 2", () => cli("article", "<!-- no-ai-writing: maybe -->\nThe files are in the tray."), (r) => r.status === 2 && /malformed/.test(r.err)],

  ["prose between two horizontal rules in .md is scanned", () => cli("article", "---\n\nDelve deeper.\n\n---\n\nThe pump stopped at noon.", { ext: ".md" }), (r) => r.status === 1 && has(r, "text-1", "FAIL", 3)],
  ["control, a real mapping block is still frontmatter", () => cli("article", "---\ntitle: Pump notes\nlayout: Delve deeper.\n---\nThe pump stopped at noon.", { ext: ".md" }), (r) => r.status === 0 && r.findings.length === 0],
  ["an unpunctuated 'I hope this helps' sign-off in email fails at its line",() => cli("email", "The key is under the mat.\nI hope this helps\nSam"), (r) => r.status === 1 && has(r, "text-46", "FAIL", 2)],
  ["control, 'I hope this helps' continuing on the next line passes", () => cli("email", "The key is under the mat.\nI hope this helps\nyou find your dog."), (r) => r.status === 0 && r.findings.length === 0],
  ["cues three minutes apart do not join into a phrase", () => cli("script", "1\n00:00:01,000 --> 00:00:03,000\nHe works as an\n\n2\n00:03:11,000 --> 00:03:12,000\nAI language model is an odd job title.\n", { ext: ".srt" }), (r) => r.status === 0 && r.findings.length === 0],
  ["control, contiguous cues still join", () => cli("script", "1\n00:00:01,000 --> 00:00:03,000\nHe works as an\n\n2\n00:00:03,100 --> 00:00:04,000\nAI language model is an odd job title.\n", { ext: ".srt" }), (r) => r.status === 1 && has(r, "text-43", "FAIL", 3)],
  ["a range, a slash pair and number-unit pairs are specs, not caps labels", () => cli("listing", "Used power supply. The plug is cracked.\n- AC INPUT: 100–240 V\n- DC OUTPUT: 12 V / 2 A\n- MAINS FREQ: 50/60 Hz"), (r) => r.status === 0 && r.findings.length === 0],
  ["control, promotional text after a rating still counts", () => cli("listing", "Used power supply.\n- AC INPUT: 100–240 V and very safe\n- DC OUTPUT: 12 V / 2 A and very strong\n- MAINS FREQ: 50/60 Hz and very quiet"), (r) => r.status === 1 && has(r, "text-r2-caps", "FAIL", 1)],
  ["'> 5 V' is a comparison, not a blockquote", () => cli("email", "The cutoff is > 5 V on the newer board.\n> 5 V with the old board too. I checked at noon."), (r) => r.status === 0 && !has(r, "text-53")],
  ["control, '> Open the hatch' is still markdown", () => cli("email", "The cutoff is low.\n> Open the hatch now. I checked at noon."), (r) => r.status === 1 && has(r, "text-53", "FAIL", 2)],
  ["an unspaced dash at the start of a social post is the style rule too", () => cli("social", "—No visitors until the vet leaves. I put the spare key in the biscuit tin."), (r) => r.status === 1 && has(r, "text-19")],
  ["control, a spaced em dash in social still fails", () => cli("social", "No visitors until the vet leaves — I put the spare key in the biscuit tin."), (r) => r.status === 1 && has(r, "text-19", "FAIL", 1)],
  // rule 43 mid-sentence form after a comma or opening word, first-person subject right after the closing comma
  ["'Sure, as an AI language model, I cannot browse.' fails", () => cli("article", "Sure, as an AI language model, I cannot browse."), (r) => r.status === 1 && has(r, "text-43", "FAIL", 1)],
  ["'Happy to help, as an AI assistant, I can draft it.' fails", () => cli("article", "Happy to help, as an AI assistant, I can draft it."), (r) => r.status === 1 && has(r, "text-43", "FAIL", 1)],
  ["'Honestly, as an AI, I don't have opinions.' fails", () => cli("article", "Honestly, as an AI, I don't have opinions."), (r) => r.status === 1 && has(r, "text-43", "FAIL", 1)],
  ["control, 'works as an AI assistant.' passes", () => cli("article", "The new service works as an AI assistant. Use the status page."), (r) => r.status === 0 && !has(r, "text-43")],
  ["control, 'ships as an AI assistant, which' passes", () => cli("article", "It ships as an AI assistant, which you can turn off."), (r) => r.status === 0 && !has(r, "text-43")],
];
for (const [name, run, pass] of CASES) {
  ran++;
  const r = run();
  if (pass(r)) ok(`cli: ${name}`); else fail(`cli: ${name} (exit ${r.status}; ${r.findings.map((f) => `${f.level} ${f.rule}@${f.line}`).join("; ") || "no findings"}${r.err ? "; " + r.err.trim().slice(0, 80) : ""})`);
}
// the CLI cases, asserted (cli-cases.mjs exits 1 on any mismatch and prints `CLI-CASES n/N passed`)
{
  ran++;
  const r = spawnSync(process.execPath, [join(here, "tests", "cli-cases.mjs")], { encoding: "utf8" }), last = (r.stdout.trim().split("\n").pop() || "");
  const m = /^CLI-CASES (\d+)\/(\d+) passed$/.exec(last);
  if (r.status !== 0 || !m || m[1] !== m[2]) fail(`cli-cases.mjs: ${last || (r.stderr || "").trim().slice(0, 120)}\n${r.stdout.split("\n").filter((l) => l.startsWith("MISMATCH")).slice(0, 8).join("\n")}`);
  else ok(`cli-cases.mjs: every case asserts (${m[1]}/${m[2]} passed)`);
  console.log(`CLI-CASES ${m ? m[1] + "/" + m[2] : "?"}`);
}
// invisible Unicode: fixtures/invisible, bad-* FAIL text-invisible on exactly the named code point, warn-* exit 0 with one WARN, good-* no finding at all; strip-invisible removes bad and warn classes and keeps the controls
for (const f of readdirSync(join(here, "tests", "fixtures", "invisible")).sort()) {
  ran++;
  const p = join(here, "tests", "fixtures", "invisible", f), r = spawnSync(process.execPath, [join(here, "check.mjs"), p, "--json"], { encoding: "utf8" });
  let j = null; try { j = JSON.parse(r.stdout); } catch { /* reported below */ }
  const got = j ? j.findings.map((x) => `${x.level} ${x.rule} ${x.what.slice(0, 6)}`).join("; ") || "none" : `exit ${r.status}`, kind = f.split("-")[0], cp = (/^[a-z]+-([0-9A-F]{4,5})-/.exec(f) || [])[1];
  const want = kind === "bad" ? j && r.status === 1 && j.findings.length >= 1 && j.findings.every((x) => x.level === "FAIL" && x.rule === "text-invisible") && j.findings.some((x) => x.what.startsWith(`U+${cp} `)) : kind === "warn" ? j && r.status === 0 && j.findings.length === 1 && j.findings[0].level === "WARN" && j.findings[0].rule === "text-invisible" && j.findings[0].what.startsWith(`U+${cp} `) && j.findings[0].line === 2 : j && r.status === 0 && j.findings.length === 0;
  const s = spawnSync(process.execPath, [join(here, "strip-invisible.mjs"), p], { encoding: "utf8" });
  const keeps = kind === "good" ? s.stdout === readFileSync(p, "utf8") : !/[\u00AD\u061C\u2000-\u200F\u2060-\u2064\u206A-\u206F\u034F\u115F\u1160\u180E\u202A-\u202E\u2066-\u2069\u2800\u3000\u3164\u205F\uFEFF\uFFA0\uFFF9-\uFFFB]|[\u{E0000}-\u{E007F}]/u.test(s.stdout) && /\n/.test(s.stdout);
  // The stripped output of every bad and warn fixture must leave nothing for the checker to report.
  let clean = true;
  if (kind !== "good") { const sd = mkdtempSync(join(tmpdir(), "naw-strip-")), sp = join(sd, "stripped.txt"); writeFileSync(sp, s.stdout); const a = spawnSync(process.execPath, [join(here, "check.mjs"), sp, "--json"], { encoding: "utf8" }); let aj = null; try { aj = JSON.parse(a.stdout); } catch { /* clean stays false */ } clean = !!aj && !aj.findings.some((x) => x.rule === "text-invisible"); rmSync(sd, { recursive: true, force: true }); }
  if (want && keeps && clean) ok(`invisible ${f}: ${got}`); else fail(`invisible ${f}: unexpected (${got}${keeps ? "" : "; strip-invisible output wrong"}${clean ? "" : "; the stripped output still has an invisible-character finding"})`);
}
// An invisible or bidi character is a finding wherever it sits, code and comments included ("Trojan Source" hides in code). Only an approved exemption block is skipped.
{
  const run = (script, args, input) => spawnSync(process.execPath, [join(here, script), ...args], { input, encoding: "utf8" });
  const file = (name, text) => { const p = join(tmp, name); writeFileSync(p, text); return p; };
  const cases = [
    ["code fence", "a.md", "Bread.\n\n```js\nconst a = \"\u202Eevil\";\n```\n", []],
    ["inline code", "b.md", "Bread, see `a\u200Bb` here.\n", []],
    ["HTML comment in Markdown", "c.md", "Bread.\n\n<!-- a\u200Bb -->\n", []],
    ["indented code block", "d.md", "Bread.\n\n    a\u200Bb\n", []],
    ["--code-only submission", "e.md", "```\nx\u200By\n```\n", ["--code-only"]],
    ["<script> in HTML", "f.html", "<p>Bread.</p><script>var a = \"\u202E\";</script>\n", []],
    ["<style> in HTML", "g.html", "<p>Bread.</p><style>a { color: red; } /* \u200B */</style>\n", []],
    ["<pre> in HTML", "h.html", "<p>Bread.</p><pre>a\u200Bb</pre>\n", []],
    ["<code> in HTML", "i.html", "<p>Bread <code>a\u200Bb</code>.</p>\n", []],
    ["HTML comment in HTML", "j.html", "<p>Bread.</p><!-- a\u200Bb -->\n", []],
    ["indented .txt line", "k.txt", "Oak.\n\n    a\u200Bb\n", []],
    ["backticks in .txt", "l.txt", "Oak `a\u200Bb` bench.\n", []],
    ["a quoted attribute holding a comment opener", "m.html", "<p><a title=\"<!--\">x</a> a\u200Bb</p>\n<!-- end -->\n", []],
    ["a quoted attribute holding a script tag", "n.html", "<p><a title=\"<script>\">x</a> a\u200Bb</p>\n<script>var q = 1;</script>\n", []],
    ["a single-quoted attribute holding a comment opener", "o.html", "<p><a title='<!--'>x</a> a\u200Bb</p>\n<!-- end -->\n", []],
    ["Arabic letter mark in English text (U+061C)", "p.txt", "The bakery\u061C opens at six.\n", []],
    ["Khmer inherent vowel (U+17B4)", "q.txt", "The bakery\u17b4 opens at six.\n", []],
    ["Khmer inherent vowel (U+17B5)", "r.txt", "The bakery\u17b5 opens at six.\n", []],
    ["object replacement character (U+FFFC)", "s.txt", "The bakery\ufffc opens at six.\n", []],
    ["next line control (U+0085)", "t.txt", "The bakery\u0085opens at six.\n", []],
    ["escape control (U+001B)", "u.txt", "The bakery \u001B[31mopens at six.\n", []],
  ];
  for (const [what, name, text, flags] of cases) {
    ran++;
    const p = file(name, text), r = run("check.mjs", [p, "--json", ...flags]);
    let j = null; try { j = JSON.parse(r.stdout); } catch { /* reported below */ }
    if (j && r.status === 1 && j.findings.some((x) => x.rule === "text-invisible" && x.level === "FAIL")) ok(`invisible: reported in ${what}`); else fail(`invisible: not reported in ${what} (exit ${r.status}, ${r.stdout.slice(0, 100)})`);
    {
      const s = run("strip-invisible.mjs", [p]), after = run("check.mjs", [file("x-" + name, s.stdout)]);
      ran++;
      if (s.status === 0 && after.status === 0 && s.stdout !== text) ok(`strip-invisible: cleans ${what}`); else fail(`strip-invisible: ${what} (strip exit ${s.status}, recheck exit ${after.status})`);
    }
  }
  // an approved exemption block is still skipped
  ran++;
  { const p = file("ex.md", "Bread.\n\n<!-- no-ai-writing: off -->\nA\u200Bb.\n<!-- no-ai-writing: on -->\n"), r = run("check.mjs", [p, "--json", "--allow-exempt"]);
    let j = null; try { j = JSON.parse(r.stdout); } catch { /* reported below */ }
    if (j && r.status === 0 && !j.findings.some((x) => x.rule === "text-invisible")) ok("invisible: an exemption block is still skipped"); else fail(`invisible: exemption block (exit ${r.status}, ${r.stdout.slice(0, 100)})`); }
}
// a page description is published copy; a Unicode hyphen matches like an ASCII one; .markdown is Markdown; an unclosed fence in a channel without Markdown is a finding, not exit 2
{
  const run = (args, input) => spawnSync(process.execPath, [join(here, "check.mjs"), ...args], { input, encoding: "utf8" });
  const file = (name, text) => { const p = join(tmp, name); writeFileSync(p, text); return p; };
  const chkJ = (args, input) => { const r = run([...args, "--json"], input); let j = null; try { j = JSON.parse(r.stdout); } catch { /* reported below */ } return { r, rules: j ? j.findings.map((x) => x.rule) : [] }; };
  let x = chkJ([file("meta.html", `<meta name="description" content="Let's dive in."><p>Oak bench.</p>\n`)]);
  ran++; if (x.r.status === 1 && x.rules.includes("text-8")) ok("html: a meta description is scanned"); else fail(`html: meta description not scanned (exit ${x.r.status} ${x.rules})`);
  for (const [name, ch] of [["U+2010", "‐"], ["U+2011", "‑"], ["en dash", "–"], ["ASCII", "-"]]) {
    x = chkJ([file(`h${ch.codePointAt(0)}.txt`, `In today's fast${ch}paced world, oak benches last.\n`)]);
    ran++; if (x.r.status === 1 && x.rules.includes("text-7")) ok(`text-7: a ${name} hyphen matches`); else fail(`text-7: ${name} hyphen not matched (exit ${x.r.status} ${x.rules})`);
  }
  x = chkJ([file("fm.markdown", "---\ntitle: Oak\nlayout: Delve deeper.\n---\nOak benches last for decades.\n")]);
  ran++; if (x.r.status === 0) ok(".markdown gets Markdown frontmatter handling"); else fail(`.markdown frontmatter scanned as prose (exit ${x.r.status} ${x.rules})`);
  x = chkJ([file("fence.txt", "```\nx"), "--channel", "email"]);
  ran++; if (x.r.status === 1 && x.rules.includes("text-53")) ok("an unclosed fence in an email is a text-53 finding (exit 1)"); else fail(`unclosed fence in email (exit ${x.r.status} ${x.rules})`);
  x = chkJ([file("fence2.md", "```\nx")]);
  ran++; if (x.r.status === 2) ok("an unclosed fence in a Markdown channel exits 2"); else fail(`unclosed fence in article exit ${x.r.status}`);
}
// large output through a slow pipe: nothing may be cut, the summary is the last line, --json stays valid
{
  const slow = (script, args) => new Promise((resolve) => {
    const c = spawn(process.execPath, [join(here, script), ...args], { stdio: ["ignore", "pipe", "ignore"] }), chunks = [];
    c.stdout.pause();
    const t = setTimeout(() => { c.stdout.on("data", (d) => chunks.push(d)); c.stdout.resume(); }, 1500), k = setTimeout(() => c.kill("SIGKILL"), 90000);
    c.on("close", (code) => { clearTimeout(t); clearTimeout(k); resolve({ code, out: Buffer.concat(chunks) }); });
  });
  const toFile = (script, args, name) => { const p = join(tmp, name), fd = openSync(p, "w"); const r = spawnSync(process.execPath, [join(here, script), ...args], { stdio: ["ignore", fd, "ignore"] }); closeSync(fd); return { code: r.status, out: readFileSync(p) }; };
  const bigs = [0, 1, 2, 3, 4, 5].map((k) => { const p = join(tmp, `many${k}.txt`); writeFileSync(p, "In today's fast-paced world, let's dive in.\n".repeat(2000)); return p; }); // 6 files x 2000 lines, 4000 FAIL and 3 WARN each (24,000 FAIL, 18 WARN in all): the per-file cap (1000) and the per-run cap (5000) both apply, so 5000 are shown and 19,018 omitted
  for (const json of [false, true]) {
    const args = json ? [...bigs, "--json"] : bigs, want = toFile("check.mjs", args, json ? "ref.json" : "ref.txt"), got = await slow("check.mjs", args);
    ran++;
    if (want.out.length < 5e5 || got.code !== 1 || want.code !== 1) fail(`slow pipe (${json ? "json" : "text"}): bad setup (exit ${got.code}, reference ${want.out.length} bytes)`);
    else if (!got.out.equals(want.out)) fail(`slow pipe (${json ? "json" : "text"}): ${got.out.length} of ${want.out.length} bytes`);
    else if (json) { let j = null; try { j = JSON.parse(got.out.toString("utf8")); } catch { /* below */ } if (j && j.result === "FAIL" && j.files === 6 && j.fail === 24000 && j.warn === 18 && j.findings.length === 5000 && j.omitted === 19018) ok(`slow pipe, --json: all ${got.out.length} bytes, valid JSON, 24000 fail, 18 warn, 5000 shown, 19018 omitted`); else fail(j ? `slow pipe, --json: files ${j.files}, fail ${j.fail}, warn ${j.warn}, shown ${j.findings.length}, omitted ${j.omitted}; wanted 6, 24000, 18, 5000, 19018` : "slow pipe, --json: not valid JSON"); }
    else { const lines = got.out.toString("utf8").trimEnd().split("\n"), last = lines.pop(), shown = lines.filter((l) => /^(FAIL|WARN) {2}/.test(l)).length; if (last === "NO-AI-WRITING: FAIL  (6 files, 24000 fail, 18 warn)" && shown === 5000 && lines.some((l) => l.startsWith("... 19018 more findings not shown"))) ok(`slow pipe, text: all ${got.out.length} bytes, 5000 shown, 19018 omitted, summary is the last line`); else fail(`slow pipe, text: ${shown} shown; last line is ${last.slice(0, 80)}`); }
  }
  const zw = join(tmp, "zw.txt"); writeFileSync(zw, "The ferry leaves at nine\u200B and returns at four.\n".repeat(80000));
  const want = toFile("strip-invisible.mjs", [zw], "ref-strip.txt"), got = await slow("strip-invisible.mjs", [zw]);
  ran++; if (got.code === 0 && got.out.length > 3e6 && got.out.equals(want.out) && !got.out.includes("\u200B")) ok(`strip-invisible: ${got.out.length} bytes through a slow pipe, none cut`); else fail(`strip-invisible slow pipe: ${got.out.length} of ${want.out.length} bytes (exit ${got.code})`);
}
// a huge finding count: the report is capped (1000 per file, 5000 per run), the summary keeps the true counts, the exit code still says FAIL
{
  const p = join(tmp, "ctl.txt"); writeFileSync(p, "ok " + "\x01".repeat(5242877));
  for (const json of [false, true]) {
    const t0 = Date.now(), r = spawnSync(process.execPath, [join(here, "check.mjs"), p, ...(json ? ["--json"] : [])], { encoding: "utf8", maxBuffer: 1 << 28, timeout: 60000 }), ms = Date.now() - t0;
    ran++;
    if (r.status !== 1 || !r.stdout || ms > 30000) { fail(`huge count (${json ? "json" : "text"}): exit ${r.status}, ${r.stdout.length} bytes, ${ms} ms, ${r.stderr.slice(0, 80)}`); continue; }
    if (json) { let j = null; try { j = JSON.parse(r.stdout); } catch { /* below */ } if (j && j.result === "FAIL" && j.fail === 5242877 && j.findings.length === 1000 && j.omitted === 5241877) ok(`huge count, --json: valid, 1000 shown, omitted 5241877, exit 1 (${ms} ms)`); else fail("huge count, --json: wrong shape"); }
    else { const ls = r.stdout.trimEnd().split("\n"); if (ls.length === 1002 && /^\.\.\. 5241877 more findings not shown/.test(ls[1000]) && ls[1001] === "NO-AI-WRITING: FAIL  (1 files, 5242877 fail, 0 warn)") ok(`huge count, text: 1000 lines, omitted line, true summary, exit 1 (${ms} ms)`); else fail(`huge count, text: ${ls.length} lines, last ${ls[ls.length - 1].slice(0, 80)}`); }
  }
  // a WebVTT cue timing line directly after the header (no blank line) is the first cue; so is one after header text, and an .srt with no blank line anywhere
  const cues = [["vtt: no blank line after the header", "a.vtt", "WEBVTT\n00:00:01.000 --> 00:00:02.000\nLet's dive in.\n\n00:00:03.000 --> 00:00:04.000\nok then\n", 1], ["vtt: header text, then a cue line", "b.vtt", "WEBVTT - the gate talk\n00:00:01.000 --> 00:00:02.000\nLet's dive in.\n", 1], ["vtt: header with a Kind line, then a blank line", "c.vtt", "WEBVTT\nKind: captions\n\n00:00:01.000 --> 00:00:02.000\nLet's dive in.\n", 1], ["vtt: header lines are not dialogue", "d.vtt", "WEBVTT\nKind: Let's dive in.\n\n00:00:01.000 --> 00:00:02.000\nok then\n", 0], ["srt: no blank line before the first cue", "e.srt", "1\n00:00:01,000 --> 00:00:02,000\nLet's dive in.\n\n2\n00:00:03,000 --> 00:00:04,000\nok then\n", 1], ["srt: no index at all", "f.srt", "00:00:01,000 --> 00:00:02,000\nLet's dive in.\n", 1]];
  for (const [name, f, text, want] of cues) {
    const r = spawnSync(process.execPath, [join(here, "check.mjs"), writeFileSync(join(tmp, f), text) ?? join(tmp, f)], { encoding: "utf8" });
    ran++; if (r.status === want) ok(`${name}: exit ${want}`); else fail(`${name}: exit ${r.status}, wanted ${want}`);
  }
}
// timing: repeated Setext underlines and unterminated anchors stay linear (generous bounds; the unfixed code took 20 s at 800 KB and 43 s at 1.6 MB)
for (const [what, unit, ext, chan] of [["Setext underlines", "a\n===\n", ".md"], ["Setext underlines", "a\n===\n", ".txt"], ["anchor openers", `<a href="`, ".md"], ["anchor openers", `<a href="`, ".txt"],
  ["unclosed speech quotes", `said: "`, ".txt"], ["unclosed speech quotes", `said: "`, ".md"], ["closed quoted tells on one line", `he said: "delve" `, ".md"], ["closed quoted tells on one line", `he said: "delve" `, ".txt"],
  ["repeated tracking keys", "?utm_source=", ".md"], ["repeated tracking keys", "?utm_source=", ".txt"], ["repeated tracking keys", "?utm_source=", ".html"], ["repeated tracking keys", "?utm_source=", ".srt"],
  ["stray backticks", "- a ` b\n", ".md"], ["many link definitions", "Bread.\n\n[a]: b\n\n", ".md"],
  ["bullets with two spaces", "•  ", ".txt", "ticket"], ["dashes with spaces", " - ", ".txt", "ticket"], ["bullets with two spaces", "•  ", ".md", "ticket"], ["quote markers with spaces", ">  ", ".md", "ticket"],
  ["a credit line then long whitespace", `Photo credit${" ".repeat(20000)}x\n`, ".txt"], ["a thanks line then long whitespace", `Thanks${" ".repeat(20000)}x\n`, ".txt"], ["a sign-off then long whitespace", `Sincerely${" ".repeat(20000)}x\n`, ".txt"],
  ["a closing phrase then long whitespace", `I hope this helps${" ".repeat(20000)}x\n`, ".txt"], ["a spec bullet then long whitespace", `- MODEL: 5${" ".repeat(20000)}x\n`, ".txt", "listing"]]) {
  for (const [size, limit] of [[200000, 10000], [1600000, 40000]]) {
    ran++;
    const p = join(tmp, `perf${size}${ext}`); writeFileSync(p, unit.repeat(Math.ceil(size / unit.length)));
    // a file of only empty quote markers has no text, so it exits 2
    const t0 = Date.now(), r = spawnSync(process.execPath, [join(here, "check.mjs"), p, "--json", ...(chan ? ["--channel", chan] : [])], { encoding: "utf8", timeout: 60000, maxBuffer: 1 << 28 }), ms = Date.now() - t0;
    if ((r.status === 0 || r.status === 1 || (r.status === 2 && unit === ">  ")) && ms < limit) ok(`timing: ${what} in ${ext}, ${size / 1000} KB in ${ms} ms`); else fail(`timing: ${what} in ${ext}, ${size / 1000} KB took ${ms} ms (exit ${r.status})`);
  }
}
// batch of listings: ordinary titles must not crash (opener groups used to be a plain object)
{
  ran++;
  try { scanBatch(["constructor", "Horn", "Bench", "Pipe", "__proto__", "toString"].map((text) => ({ text, file: text }))); ok("batch: listings named constructor / __proto__ do not throw"); } catch (e) { fail(`batch: throws ${e.message}`); }
}
// empty or whitespace-only input exits 2
{
  ran++;
  const r = spawnSync(process.execPath, [join(here, "check.mjs"), "--stdin"], { input: "  \n\t\n" });
  if (r.status !== 2) fail(`empty input should exit 2, got ${r.status}`); else ok("empty input: exit 2");
}
// performance: 100 KB in under 2 s. The child must exit 0 and print a valid JSON PASS covering one file, or the time means nothing.
{
  ran++;
  const p = join(tmp, "big.txt"); writeFileSync(p, "The ferry leaves at 9 and returns at 4, and we usually walk the long way round. ".repeat(1400));
  const t0 = Date.now(), r = spawnSync(process.execPath, [join(here, "check.mjs"), p, "--json"], { encoding: "utf8" }), ms = Date.now() - t0;
  let j = null; try { j = JSON.parse(r.stdout); } catch { /* not json */ }
  if (r.status !== 0) fail(`100 KB benchmark child exited ${r.status}: ${(r.stderr || "").trim().slice(0, 80)}`);
  else if (!j || j.result !== "PASS" || j.files !== 1) fail("100 KB benchmark child did not return a valid JSON PASS for one file");
  else if (ms >= 2000) fail(`100 KB took ${ms} ms`); else ok(`100 KB check: ${ms} ms (exit 0, valid JSON PASS)`);
}
// the benchmark guard itself: an unreadable file must be rejected, not timed
{
  ran++;
  const r = spawnSync(process.execPath, [join(here, "check.mjs"), join(tmp, "missing.txt"), "--json"], { encoding: "utf8" });
  if (r.status === 2) ok("benchmark guard: an unreadable file exits 2 (would be rejected)"); else fail(`benchmark guard: unreadable file exited ${r.status}`);
}
// input that is not a regular file, --json usage error shape, strip-invisible on read-only and hard-linked outputs, docs that agree
{
  const run = (script, a, o = {}) => spawnSync(process.execPath, [join(here, script), ...a], { encoding: "utf8", timeout: 10000, ...o });
  const fifo = join(tmp, "in.fifo"), mk = spawnSync("mkfifo", [fifo]);
  ran++;
  if (mk.status === 0) { const r = run("check.mjs", [fifo]); if (r.status === 2 && !r.error && /not a regular file/.test(r.stderr)) ok("a named pipe as an input exits 2 at once"); else fail(`named pipe input: exit ${r.status} ${r.error ? r.error.code : ""}`); }
  else ok("named pipe input: skipped (no mkfifo)");
  ran++;
  { const r = run("check.mjs", [tmp]); if (r.status === 2 && /not a regular file/.test(r.stderr)) ok("a folder as an input exits 2"); else fail(`folder input: exit ${r.status}`); }
  ran++;
  { const r = run("check.mjs", ["--stdin"], { input: "The doors open at six.\n" }); if (r.status === 0) ok("--stdin still works"); else fail(`--stdin: exit ${r.status}`); }
  ran++;
  { const r = run("check.mjs", ["--json", "--bogus"]); let j = null; try { j = JSON.parse(r.stdout); } catch { /* below */ }
    if (r.status === 2 && j && j.result === "ERROR" && j.files === 0 && j.fail === 0 && j.warn === 0 && j.omitted === 0 && j.errors.length === 1 && j.errors[0].message === "unknown option: --bogus" && !("file" in j.errors[0]) && /^unknown option: --bogus\nusage: /.test(r.stderr)) ok("--json usage error matches the documented shape"); else fail(`--json usage error shape: exit ${r.status} ${r.stdout}`); }
  const text = "a\u200Bb\n";
  const ro = join(tmp, "ro.txt"); writeFileSync(ro, text); chmodSync(ro, 0o444);
  const hl = join(tmp, "hl.txt"), hl2 = join(tmp, "hl2.txt"); writeFileSync(hl, text); linkSync(hl, hl2);
  ran++;
  { const r = run("strip-invisible.mjs", [ro, ro]); const same = readFileSync(ro, "utf8") === text;
    if (process.getuid && process.getuid() === 0) ok("strip-invisible read-only output: skipped (running as root)");
    else if (r.status === 2 && same && /not writable/.test(r.stderr)) ok("strip-invisible refuses a read-only output (exit 2, file unchanged)"); else fail(`strip-invisible read-only: exit ${r.status} unchanged=${same}`); }
  ran++;
  { const r = run("strip-invisible.mjs", [hl, hl]); const same = readFileSync(hl2, "utf8") === text && readFileSync(hl, "utf8") === text;
    if (r.status === 2 && same && /hard link/.test(r.stderr)) ok("strip-invisible refuses an output with more than one hard link (exit 2, both links unchanged)"); else fail(`strip-invisible hard link: exit ${r.status} unchanged=${same}`); }
  // a path or channel name with control characters is reported on one line, the characters escaped; the usage text still follows a bad option
  for (const [what, args, want, usage] of [["missing input path with a newline", [join(tmp, "missing\npath.txt")], "missing\\x0apath.txt: ENOENT", false], ["missing input path with ESC", [join(tmp, "miss\x1bing.txt")], "miss\\x1bing.txt: ENOENT", false], ["channel name with a newline", ["--channel", "bo\ngus", hl], "unknown channel: bo\\x0agus", true]]) {
    ran++; const r = run("strip-invisible.mjs", args), lines = r.stderr.trimEnd().split("\n");
    if (r.status === 2 && lines[0].endsWith(want) && lines.length === (usage ? 2 : 1) && (!usage || lines[1].startsWith("usage:")) && !/[\x00-\x08\x0b-\x1f\x7f]/.test(r.stderr)) ok(`strip-invisible: ${what} gives one escaped line (exit 2)`); else fail(`strip-invisible: ${what}: exit ${r.status}, stderr ${JSON.stringify(r.stderr.slice(0, 200))}`);
  }
  ran++;
  // Every .mjs file under the skill folder (tests included) is scanned for raw invisible, bidi, odd-space and control characters: they are written as escapes only. An exception is an explicit "file:line" entry.
  { const RAW_RANGES = [[0x0, 0x8], [0xb, 0xc], [0xe, 0x1f], [0x7f, 0x9f], [0xad, 0xad], [0x34f, 0x34f], [0x61c, 0x61c], [0x115f, 0x1160], [0x17b4, 0x17b5], [0x180b, 0x180f], [0x2000, 0x200f], [0x2028, 0x202f], [0x205f, 0x206f], [0x2800, 0x2800], [0x3000, 0x3000], [0x3164, 0x3164], [0xfe00, 0xfe0f], [0xfeff, 0xfeff], [0xffa0, 0xffa0], [0xfff0, 0xfffc], [0x1bca0, 0x1bca3], [0x1d173, 0x1d17a], [0xe0000, 0xe007f]];
    const RAW = new RegExp("[" + RAW_RANGES.map(([a, b]) => String.fromCodePoint(a) + (b > a ? "-" + String.fromCodePoint(b) : "")).join("") + "]", "u");
    const RAW_EXCEPTIONS = new Set([]); // "path/relative/to/the/skill:line", only where a raw character is truly required
    const srcs = readdirSync(here, { recursive: true }).filter((f) => f.endsWith(".mjs") && !f.split(/[\\/]/).includes("node_modules")).map((f) => f.split("\\").join("/")).sort();
    const raw = []; for (const f of srcs) readFileSync(join(here, f), "utf8").split("\n").forEach((l, i) => { if (RAW.test(l) && !RAW_EXCEPTIONS.has(`${f}:${i + 1}`)) raw.push(`${f}:${i + 1}`); });
    if (srcs.length >= 10 && srcs.includes("tests/run.mjs") && !raw.length) ok(`JavaScript source holds no raw invisible, bidi or odd-space characters (${srcs.length} files, escapes only)`); else fail(`raw invisible or bidi characters in source (or too few files found: ${srcs.length}): ${raw.join(", ")}`); }
  ran++;
  { const rd = readFileSync(join(here, "README.md"), "utf8"), sk = readFileSync(join(here, "SKILL.md"), "utf8"), f = (s) => (/slowest recorded case ([^);]*)/.exec(s) || [])[1];
    if (f(rd) && f(rd) === f(sk)) ok("README and SKILL.md quote the same slowest-case timing"); else fail(`slowest-case timing differs: README "${f(rd)}", SKILL.md "${f(sk)}"`); }
}
// examples/: the sample files the README shows, with their documented exit codes and strip-invisible behaviour
{
  const run = (script, ...a) => spawnSync(process.execPath, [join(here, script), ...a], { encoding: "utf8" });
  const ex = (n) => join(here, "examples", n);
  const a = run("check.mjs", ex("fail-article.md")), b = run("check.mjs", ex("pass-article.md")), c = run("check.mjs", ex("zero-width.txt"));
  ran++;
  if (a.status !== 1 || !/NO-AI-WRITING: FAIL {2}\(1 files, 6 fail, 3 warn\)/.test(a.stdout)) fail(`examples/fail-article.md: exit ${a.status}\n${a.stdout}`); else ok("examples/fail-article.md: exit 1, 6 fail, 3 warn");
  if (b.status !== 0 || !/NO-AI-WRITING: PASS {2}\(1 files, 0 fail, 0 warn\)/.test(b.stdout)) fail(`examples/pass-article.md: exit ${b.status}\n${b.stdout}`); else ok("examples/pass-article.md: exit 0, no findings");
  if (c.status !== 1 || !/\(1 files, 1 fail, 2 warn\)/.test(c.stdout)) fail(`examples/zero-width.txt: exit ${c.status}\n${c.stdout}`); else ok("examples/zero-width.txt: exit 1, 1 fail, 2 warn");
  const out = join(tmp, "clean.txt"), s = run("strip-invisible.mjs", ex("zero-width.txt"), out), d = run("check.mjs", out);
  if (s.status !== 0 || !/removed 3 invisible characters/.test(s.stderr) || d.status !== 0) fail(`strip-invisible on examples/zero-width.txt: exit ${s.status} ${s.stderr.trim()}; recheck exit ${d.status}`); else ok("strip-invisible removes 3 characters and the result passes");
  // SKILL.md frontmatter and sections (what an agent loads)
  const sk = readFileSync(join(here, "SKILL.md"), "utf8"), fm = /^---\nname: no-ai-writing\ndescription: >-\n([\s\S]*?)\n---\n/.exec(sk);
  if (!fm || fm[1].length < 80) fail("SKILL.md: frontmatter must have name: no-ai-writing and a description"); else ok("SKILL.md: frontmatter has name and description");
  for (const h of ["## Step 1: run the check", "## Step 3: by eye", "## Known limits"]) if (!sk.includes(h)) fail(`SKILL.md: missing section ${h}`);
}
rmSync(tmp, { recursive: true, force: true });

console.log(`\n${bad ? "TEST FAIL" : "TEST PASS"}  (${okN} checks passed, ${bad} problem${bad === 1 ? "" : "s"}; ${ran} fixture, doc and example runs; ${TELLS.length} rules)`);
process.exit(bad ? 1 : 0);

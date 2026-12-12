#!/usr/bin/env node
// CLI and regression cases. Every entry ASSERTS an expected exit code plus the expected findings, and the script exits 1 on any mismatch.
// run.mjs runs it, so a regression here fails the suite.
// Expectation tokens:  "text-1@2" = a finding of that rule at that line (any level)   "FAIL text-1@2" / "WARN ..." = level too   "text-1" = the rule anywhere
//   "none" = no finding at all   "!text-exempt" = that rule must not appear   "err:text" = stderr contains text.
// Usage: node tests/cli-cases.mjs [--v]   (--v prints passing entries too). Last line: `CLI-CASES n/N passed`.
import { spawnSync, spawn } from "node:child_process";
import { writeFileSync, readFileSync, mkdtempSync, mkdirSync, rmSync, rmdirSync, symlinkSync, linkSync, readdirSync, utimesSync, chmodSync, statSync, existsSync, openSync, closeSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

const D = join(dirname(fileURLToPath(import.meta.url)), ".."), FX = join(D, "tests", "fixtures"), verbose = process.argv.includes("--v");
// Scratch dir under the OS temp dir, removed at the end and when the run is interrupted.
const tmp = mkdtempSync(join(tmpdir(), "nawr-"));
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { rmSync(tmp, { recursive: true, force: true }); process.exit(130); });
let n = 0, passed = 0, total = 0;
const ALL_CHANNELS = ["article", "docs", "script", "caption", "social", "listing", "video-meta", "email", "ticket"];
function chk(ch, text, ext = "", extra = []) {
  const args = [join(D, "check.mjs"), "--channel", ch, "--json", ...extra];
  let opts = { input: text, encoding: "utf8" };
  if (ext) { const p = join(tmp, `f${n++}${ext}`); writeFileSync(p, text); args.splice(1, 0, p); opts = { encoding: "utf8" }; }
  else args.splice(1, 0, "--stdin");
  const r = spawnSync(process.execPath, args, opts);
  let f = [], w = [], err = r.stderr || "";
  // exits 0 and 1 must print parsed JSON with a findings array and a summary consistent with the exit status; only exit 2 prints none.
  if (r.status === 0 || r.status === 1) {
    let j = null; try { j = JSON.parse(r.stdout); } catch { /* checked below */ }
    if (!j || !Array.isArray(j.findings) || j.result !== (r.status ? "FAIL" : "PASS") || (j.fail > 0) !== (r.status === 1) || j.findings.filter((x) => x.level === "FAIL").length !== j.fail || j.findings.filter((x) => x.level === "WARN").length !== j.warn) return { status: -1, f: [], w: [], err: "malformed JSON or summary for exit " + r.status };
    f = j.findings.map((x) => `${x.level} ${x.rule}@${x.line}`); w = j.findings.map((x) => `${x.rule}@${x.line}=${x.what}`);
  } else if (r.status === 2) { // an input that cannot be scanned still reports the findings that were kept (destinations, invisible characters)
    let j = null; try { j = JSON.parse(r.stdout); } catch { /* no JSON: a usage error */ }
    if (j && Array.isArray(j.findings)) { f = j.findings.map((x) => `${x.level} ${x.rule}@${x.line}`); w = j.findings.map((x) => `${x.rule}@${x.line}=${x.what}`); }
  }
  return { status: r.status, f, w, err };
}
const show = (r) => `exit ${r.status} ${r.f.join("; ") || "(none)"}${r.status === 2 ? " " + r.err.trim().slice(0, 90) : ""}`;
const meets = (r, tok) => {
  if (tok === "none") return r.f.length === 0;
  if (tok.startsWith("err:")) return r.err.includes(tok.slice(4));
  if (tok.startsWith("exact:")) return r.f.join("; ") === tok.slice(6); // the full finding set, in order
  if (tok.startsWith("what:")) return r.w.includes(tok.slice(5)); // "what:rule@line=full match"
  const neg = tok.startsWith("!"), t = neg ? tok.slice(1) : tok;
  const hit = /^(FAIL|WARN) /.test(t) ? r.f.includes(t) : r.f.some((x) => { const id = x.split(" ")[1]; return t.includes("@") ? id === t : id.split("@")[0] === t; });
  return neg ? !hit : hit;
};
function A(name, ok, detail) { total++; if (ok) { passed++; if (verbose) console.log(`ok      ${name}`); } else console.log(`MISMATCH ${name}: ${detail}`); }
const R = (name, r, exit, ...want) => { const bad = want.filter((t) => !meets(r, t)); A(name, r.status === exit && !bad.length, `wanted exit ${exit}${want.length ? " with " + want.join(", ") : ""}; got ${show(r)}`); };
const OFF = "<!-- no-ai-writing: off -->", ON = "<!-- no-ai-writing: on -->";

// ---- group 1 ----
R("unmatched off + listing", chk("listing", `${OFF}\nDelve deeper.`), 2, "err:unmatched");
R("html block, no flag", chk("article", `${OFF}\n<p>Delve deeper.</p>\n${ON}`, ".html"), 1, "FAIL text-exempt@1");
R("html block, --allow-exempt", chk("article", `${OFF}\n<p>Delve deeper.</p>\n${ON}`, ".html", ["--allow-exempt"]), 0, "WARN text-exempt@1");
R("plain", chk("article", "Delve deeper."), 1, "FAIL text-1@1");
R("curly whole copy", chk("article", "“Delve deeper.”"), 1, "FAIL text-1@1");
R("blockquote whole copy", chk("article", "> Delve deeper."), 1, "FAIL text-1@1");
R("attributed quote in article", chk("article", 'Maria Lopez told us: "Delve deeper into the numbers," and then she sat down.'), 0, "none");
{ const b = spawnSync(process.execPath, ["--input-type=module", "-e", `import {scanBatch} from ${JSON.stringify(join(D, "tells.mjs"))}; try{scanBatch(["constructor","Horn","Bench","Pipe"].map(text=>({text,file:text}))); console.log("ok")}catch(e){console.log("throws "+e.message.slice(0, 50))}`], { encoding: "utf8" });
  A("constructor batch does not throw", b.stdout.trim() === "ok", b.stdout.trim()); }
R("&#65;I", chk("article", "<p>As an &#65;I language model</p>", ".html"), 1, "FAIL text-43@1");
R("utm_source link", chk("listing", '<p>Click <a href="https://example.org/?utm_source=chatgpt.com">here</a>.</p>', ".html"), 1, "FAIL text-56@1");
R("literal tapestry", chk("article", "I found a tapestry in the shed behind my aunt's house. The wool had gone green where it touched the window. I wrapped it in a shower curtain and took it home on the bus."), 0, "none");
R("Tapestry quartet", chk("article", "The Tapestry quartet plays at noon."), 0, "none");
R("html line 2", chk("listing", "<p>Turn the tap.\nNow delve deeper.</p>", ".html"), 1, "FAIL text-1@2");
R("h2 line 2", chk("caption", "<p>Leave by the side gate.</p>\n<h2>Pickup</h2>", ".html"), 1, "FAIL text-27@2");
R("> blank line, hit on line 5", chk("article", "---\ndescription: >\n  First paragraph.\n\n  Delve deeper.\n---\nThe room is open.", ".md"), 1, "FAIL text-1@5");
R("| blank line, hit on line 5", chk("article", "---\ndescription: |\n  First paragraph.\n\n  Delve deeper.\n---\nThe room is open.", ".md"), 1, "FAIL text-1@5");
R("description only: no title downgrade", chk("video-meta", "The only map you'll ever need."), 1, "FAIL text-r2-77@1");
R("Title: prepended, description line fails", chk("video-meta", "Title: River floods\nDescription:\nThe only map you'll ever need."), 1, "FAIL text-r2-77@3");
R("wording on the Title: line is a WARN", chk("video-meta", "Title: The only map you'll ever need\nDescription:\nRiver floods in 2024."), 0, "WARN text-r2-77@1");
R("CJK denominator (no density)", chk("article", "Robust and seamless. " + "東京 ".repeat(80)), 0, "!text-density");
R("tilde fence is code", chk("docs", "~~~\nDelve deeper.\n~~~", "", ["--code-only"]), 0, "none");
R("r2-fans is a WARN", chk("article", "Perfect for fans of Le Guin."), 0, "WARN text-r2-fans@1");
const S = {
  "by-eye sample 1 article/rain gardens": ["article", "A rain garden gives stormwater somewhere to go. By collecting runoff from roofs and driveways, these shallow planted areas help reduce pressure on drains while supporting local wildlife. With a little planning, even a small yard can make a meaningful difference.", 0, "WARN text-r2-b3-diff@1"],
  "by-eye sample 2 docs/seismic (by-eye)": ["docs", "Before you export the seismic traces, choose a time range that includes the event you want to review. Keep the original sample rate whenever possible. This preserves the detail in the recording and makes it easier to compare results across stations.", 0],
  "by-eye sample 3 script/canning": ["script", "That little metal ring on a canning jar does more than you might think. As the jar cools, the lid pulls down and forms a seal. So the next time you hear that little pop, you'll know exactly what's happening.", 1, "WARN text-r2-b3-teaser@1", "FAIL text-density@1"],
  "by-eye sample 4 caption/kites": ["caption", "A little color on a gray day. These paper kites are a reminder that sometimes the simplest things bring the most joy.", 0, "WARN text-r2-b3-remind@1"],
  "by-eye sample 5 social/seed swap": ["social", "A seed swap is a small idea with a big impact. Every packet carries a story, and every exchange is a chance to grow something new. Bring what you have, take what you need, and let the growing begin.", 1, "WARN text-r2-b3-slogan@1", "FAIL text-density@1"],
  "by-eye sample 6 listing/vinyl rack": ["listing", "Give your records a home with this wall-mounted vinyl rack. The open-front design keeps your favorite sleeves on display and within easy reach. A clean silhouette makes it an easy addition to any listening space.", 1, "WARN text-r2-b3-listing@1", "FAIL text-density@1"],
  "by-eye sample 7 video-meta/beavers": ["video-meta", "Title: How beavers change a river\nSee how a single dam can reshape an entire stretch of water. Along the way, we'll look at the animals that move in, the trees that disappear, and what happens when the dam breaks.", 1, "WARN text-r2-b3-teaser@2", "WARN text-r2-b3-preview@2", "FAIL text-density@1"],
  "by-eye sample 8 email/rehearsal": ["email", "Subject: An update on the rehearsal room\nHi everyone,\nWe're writing to let you know that the rehearsal room will be closed on Tuesday while the floor is repaired. We appreciate your flexibility and will share an update as soon as the room is ready.\nBest,\nThe studio team", 1, "WARN text-r2-b3-mail@3", "FAIL text-density@1"],
};
for (const [k, [c, t, e, ...w]] of Object.entries(S)) R(k, chk(c, t), e, ...w);

// ---- group 2 ----
R("multiline off marker", chk("article", "<!-- no-ai-writing:\noff -->\nAs an AI language model, I can help."), 2, "err:no-ai-writing");
R("heading + quoted whole copy", chk("article", "Updates\n“Delve deeper. As an AI language model, I can help.”"), 1, "FAIL text-1@2", "FAIL text-43@2");
R("unattributed blockquote", chk("article", "The council met.\n\n> Delve deeper into the numbers.\n\nThen it voted."), 1, "FAIL text-1@3");
R("attributed quote, said:", chk("article", 'Maria said: "Delve deeper into the numbers," and sat down.'), 0, "none");
R("attributed quote + placeholder", chk("article", 'Maria said: "Call [your name] today," and sat down.'), 1, "FAIL text-55@1");
R("tilde fence in listing", chk("listing", "~~~\nAs an AI language model, I can help."), 1, "FAIL text-53@1", "FAIL text-43@2");
R("unclosed fence in docs", chk("docs", "```\nDelve deeper."), 2, "err:unclosed code fence");
R("'>' in an attribute", chk("article", '<p title="a > delve">At six, take the left fork.</p>', ".html"), 0, "none");
R("D&#x65lve without a semicolon", chk("article", "<p>D&#x65lve deeper.</p>", ".html"), 1, "FAIL text-1@1");
R("href with an entity trace", chk("listing", '<p><a href="https://example.org/?a=1&amp;utm_source=chatgpt.com">x</a></p>', ".html"), 1, "FAIL text-56@1");
R(">2 scalar", chk("article", "---\ndescription: >2\n  Delve deeper.\n---\nThe room is open.", ".md"), 1, "FAIL text-1@3");
R("folded phrase", chk("article", "---\ndescription: >\n  As an\n  AI language model.\n---\nThe room is open.", ".md"), 1, "FAIL text-43@3");
R("|- literal", chk("article", "---\ntitle: x\ndescription: |-\n  Delve deeper.\n---\nThe room is open.", ".md"), 1, "FAIL text-1@4");
{ const g = join(FX, "good/listing-plain.txt"); const r = spawnSync(process.execPath, [join(D, "check.mjs"), "--channel", "listing", g, g, g, g], { encoding: "utf8" });
  A("repeated path exits 2", r.status === 2 && /duplicate input/.test(r.stderr), `exit ${r.status} ${r.stderr.trim().slice(0, 80)}`); }
R("Nothing beats Dad is a WARN", chk("caption", "Nothing beats Dad’s 1981 Civic. It started on the third try at −12 °C."), 0, "WARN text-r2-cap2b@1");
R("As an AI engineer", chk("docs", "As an AI engineer, you can request access to the test cluster from Priya."), 0, "none");
R("As an AI,", chk("docs", "As an AI, I can help."), 1, "FAIL text-43@1");
R("html Title entity is a WARN", chk("video-meta", "<p>Title: The only map you&#39;ll ever need</p>", ".html"), 0, "WARN text-r2-77@1");
R("Title: then newline fails", chk("video-meta", "Title:\nThe only map you'll ever need"), 1, "FAIL text-r2-77@2");
R("three flags", chk("caption", "Saw 🇵🇰 🇯🇵 🇰🇪 at the stall."), 1, "FAIL text-r2-emoji3@1");
R("family + flag", chk("caption", "Saw 👨\u200D👩\u200D👧 and 🇵🇰 at the stall."), 0, "!text-r2-emoji3");
R("!!", chk("article", "The gate is open!!"), 1, "FAIL text-77@1");
R("single !", chk("article", "The gate is open!"), 0, "!text-77");
R("article (by-eye, PASS)", chk("article", "When a pipe organ is tuned, the room becomes part of the instrument. Temperature affects how air moves through each pipe, which means a note that sounds right during setup can drift by the time the audience arrives. The work is as much about listening to the building as it is about listening to the organ."), 0);

// ---- group 3 ----
R("backticked self-reference in listing", chk("listing", "`As an AI language model, I can help.`"), 1, "FAIL text-43@1");
R("backticked placeholder + trace in listing", chk("listing", "`[your name] turn1search2`"), 1, "FAIL text-55@1", "FAIL text-56@1");
R("backticked code in docs", chk("docs", "Run `delve deeper` to open the panel."), 0, "none");
R("verb from an unrelated sentence", chk("article", "The sign said OPEN.\n“Delve deeper. As an AI language model, I can help.”"), 1, "FAIL text-43@2", "FAIL text-1@2");
R("blockquote attributed by its own words", chk("article", "> As an AI language model, I can help.\n> Delve deeper into the numbers, as noted above.\n\nThe council voted."), 1, "FAIL text-43@1");
R("'said:' before a quote", chk("article", 'Maria said: "Delve deeper into the numbers," and sat down.'), 0, "none");
R("source line after a blockquote", chk("article", "The council met.\n\n> Delve deeper into the numbers.\n— Maria Lopez\n\nThen it voted."), 0, "none");
R("'-- ' source line after a quote", chk("article", "The council met.\n\n“Delve deeper into the numbers.”\n-- Maria Lopez, clerk\n\nThen it voted."), 0, "none");
R("trace in an attributed quote", chk("article", "Maria wrote:\n> See https://example.org/?utm_source=chatgpt.com for details."), 1, "FAIL text-56@2");
R("bold inside a phrase", chk("docs", "As an **AI language model**, I can help."), 1, "FAIL text-43@1");
R("soft line break inside a phrase", chk("docs", "As an\nAI language model, I can help."), 1, "FAIL text-43@1");
R("html link inside a phrase", chk("article", '<p>As an <a href="https://example.org">AI language model</a>, I can help.</p>', ".html"), 1, "FAIL text-43@1");
R("html href trace still caught", chk("article", '<p>See <a href="https://example.org/?utm_source=chatgpt.com">the map</a>.</p>', ".html"), 1, "FAIL text-56@1");
R("srt cue with '-->' in dialogue", chk("script", "1\n00:00:01,000 --> 00:00:05,000\nAs an AI language model --> I can help.\n", ".srt"), 1, "FAIL text-43@3");
R("vtt dialogue starting NOTE", chk("script", "WEBVTT\n\n00:01.000 --> 00:05.000\nNOTE that the gate closes at 6. Delve deeper.\n", ".vtt"), 1, "FAIL text-1@4");
R("vtt real NOTE block", chk("script", "WEBVTT\n\nNOTE\nDelve deeper.\n\n00:01.000 --> 00:05.000\nThe gate closes at six.\n", ".vtt"), 0, "none");
R("quoted yaml key", chk("article", '---\n"description": Delve deeper.\n---\nThe room is open.', ".md"), 1, "FAIL text-1@2");
R("second Title: line gets no downgrade", chk("video-meta", "Title: Tram repair\nDescription: Filmed at the depot.\nTitle: The only map you'll ever need."), 1, "FAIL text-r2-77@3");
const EXT = "The extractor fan has been rattling since Monday. I shut it off this morning because I could hear it from the stairs. The switch is behind the flour bins. I have left the back window open and put the bread trays in the front room. The electrician can get in through the side door until half past four. After that the key will be with Mo at the newsagent on King Street. Please text me when you leave. The bell is broken.";
R("extractor-fan ticket is WARN only", chk("ticket", EXT), 0, "WARN text-r2-83@1");
R("cash-drawer ticket keeps the style-rule dash FAIL", chk("ticket", "I checked both cash drawers at 7:10. The till report says £86.40 — I counted £84.40. The spare key is under the blue mug."), 1, "FAIL text-19@1");
R("uppercase scheme", chk("article", "See HTTPS://example.org/delve for the archive."), 0, "none");
R("uppercase scheme trace", chk("article", "See HTTPS://example.org/?utm_source=chatgpt.com for the archive."), 1, "FAIL text-56@1");
R("invalid marker", chk("article", "<!-- no-ai-writing: maybe -->\nThe gate is open."), 2, "err:malformed", "err::1");
const CASES3 = {
  "article/fog": ["article", "When a coastal fog bank moves inland, the change can feel almost immediate. Streets that were bright minutes earlier take on a softer light, and the temperature begins to drop. For people who live near the shore, it is a familiar part of the daily rhythm."],
  "docs/embroidery": ["docs", "Before archiving the embroidery files, group them by machine format. Keep a copy of the original design alongside the exported file so the two can be matched later. This helps prevent confusion when the same design is used on different machines."],
  "script/barometer": ["script", "A barometer can tell you a lot about what's happening outside before you even open the door. When the pressure starts to fall, the air around you is already changing. It's a simple way to see the signs of a weather system moving in."],
  "caption/frost": ["caption", "The first frost on the allotment, turning every leaf into a tiny work of art. A quiet moment before the day begins."],
  "social/chess": ["social", "What started as a few spare chess sets in the laundrette has grown into a weekly gathering. Some people stay for a single game, while others bring a friend and settle in for the evening. It's proof that a place to sit can be the start of something bigger."],
  "listing/tea tin": ["listing", "Keep loose tea close at hand with this stackable tin. The press-fit lid helps keep the contents fresh, while the smooth sides make it easy to label. Its compact size fits neatly in a cupboard or on an open shelf."],
  "video-meta/theremin": ["video-meta", "Title: How a theremin makes sound\nA hand moves through the air, and a note changes without anything being touched. This short film follows the signal from the antenna to the speaker and shows what changes when the player moves farther away."],
  "email/water": ["email", "Subject: Monday's water sampling route\nHi team,\nMonday's route has been adjusted to account for the bridge closure. Please use the south gate for the first stop and allow a little extra time between sites. Thanks for helping us keep the morning running smoothly.\nBest,\nField operations"],
};
for (const [k, [c, t]] of Object.entries(CASES3)) R(k + " (by-eye, PASS)", chk(c, t), 0);

// ---- group 4 ----
R("link then self-reference", chk("article", "[Schedule](https://example.org) As an AI language model, I can help."), 1, "FAIL text-43@1");
R("inline code self-reference in docs", chk("docs", "Run `As an AI language model, I can help.`"), 1, "FAIL text-43@1");
R("fenced placeholder + trace in docs", chk("docs", "```\n[your name] turn1search2\n```"), 1, "FAIL text-55@2", "FAIL text-56@2");
R("code span with ordinary wording", chk("docs", "Run `delve deeper` to open the panel."), 0, "none");
R("said: + whole quote", chk("article", "said: “Delve deeper into the matter.”"), 1, "FAIL text-1@1");
R("quote + '-- X'", chk("article", "“Delve deeper.”\n-- X"), 1, "FAIL text-1@1");
R("real quote inside prose", chk("article", 'Maria Lopez told us: "Delve deeper into the numbers," and then she sat down.'), 0, "none");
R("entity-encoded comment is visible text", chk("article", "<p>&lt;!-- Delve deeper. --&gt;</p>", ".html"), 1, "FAIL text-1@1");
R("real html comment", chk("article", "<!-- Delve deeper. -->\n<p>At six, take the left fork.</p>", ".html"), 0, "none");
R("emphasis density plain", chk("article", "Robust and seamless. " + "oak ".repeat(63)), 1, "FAIL text-density@1");
R("emphasis density Rob**ust**", chk("article", "Rob**ust** and seamless. " + "oak ".repeat(63)), 1, "FAIL text-density@1");
R("\\u escape in quoted yaml", chk("article", '---\ndescription: "D\\u0065lve deeper."\n---\nThe room is open.', ".md"), 1, "FAIL text-1@2");
R("\\x, \\U, \\n escapes", chk("article", '---\ndescription: "D\\x65lve\\ndeeper \\U00000041"\n---\nThe room is open.', ".md"), 1, "FAIL text-1@2");
R("single-quoted ''", chk("article", "---\ndescription: 'It''s time to delve deeper.'\n---\nThe room is open.", ".md"), 1, "FAIL text-1@2");
R("oxygen-gauge note in a ticket", chk("ticket", "I checked both oxygen gauges at 6:42. The pressure dropped, highlighting a leak at the brass elbow. I shut valve 4. Spare elbow's in Dina's locker."), 0, "WARN text-22@1");
R("same clause in an article", chk("article", "The pressure dropped, highlighting a leak at the brass elbow."), 1, "FAIL text-22@1");
R("required disclosure text is scanned as submitted", chk("article", "Required disclosure: This image was generated with AI based on the provided text."), 1, "FAIL text-r2-70@1");
{ const em = ALL_CHANNELS.map((c) => `${c}=${chk(c, "Saw 🇵🇰 🇯🇵 🇰🇪 at the stall.").f.some((x) => /FAIL text-r2-emoji3/.test(x)) ? "FAIL" : "-"}`).join(" ");
  A("emoji3 fails in caption and social only", em === "article=- docs=- script=- caption=FAIL social=FAIL listing=- video-meta=- email=- ticket=-", em); }
const CASES4 = {
  "article/salt flats": ["article", "Across the salt flats, survey crews work in pairs so one person can watch the horizon while the other checks the instruments. The work rewards patience. A reading is useful only if the crew can return to the same spot and take it again."],
  "docs/ice core": ["docs", "To export an ice-core profile, select the depth interval in the Sample pane. Keep the raw readings with the export so anyone checking the profile can see how it was assembled. If the interval changes, run the export again."],
  "script/kaleidoscope": ["script", "Watch what happens when I tilt the kaleidoscope. The pieces are the same, but the pattern shifts with every turn. The mirrors do the work of repeating what you see."],
  "caption/velodrome": ["caption", "Evening light on the outdoor velodrome. The last riders have gone home, and for a few minutes the whole track belongs to the shadows."],
  "social/umbrellas": ["social", "Our first community mending table for umbrellas filled up before lunch. Some people brought broken ribs, others came to learn how the catches work. We're doing it again next month, and there will be room for anyone who wants to sit down and try."],
  "listing/reed case": ["listing", "Keep spare reeds sorted with this cork-lined clarinet reed case. The slots hold each reed apart, so it's easy to see what's dry and ready to play. Slip it into the front pocket of your instrument bag between rehearsals."],
  "video-meta/chairlift": ["video-meta", "Title: How a chairlift grips the cable\nA chair comes through the terminal at walking speed, then leaves much faster. The camera follows the grip through one pass so you can see where the cable lets go and how it catches again."],
  "ticket/planetarium": ["ticket", "The planetarium dome controller is now using the updated alignment file. I checked both preset sequences, and they completed as expected. Please use the new file going forward so the settings stay consistent across shifts."],
};
for (const [k, [c, t]] of Object.entries(CASES4)) R(k + " (by-eye, PASS)", chk(c, t), 0);

// ---- group 5 ----
R("quote + one-word footer", chk("article", "Maria said: “Delve deeper. Unlock your full potential. This changes everything.”\n\nPhoto."), 1, "FAIL text-1@1", "FAIL text-7@1", "FAIL text-66@1");
R("quote + 4-word prose", chk("article", "Maria said: “Delve deeper into the numbers.”\n\nThe council then voted on the budget."), 0, "none");
R("genuine in-paragraph quote", chk("article", 'Maria Lopez told us: "Delve deeper into the numbers," and then she sat down.'), 0, "none");
R("backticks in html are text", chk("article", "<p>`Delve deeper. Unlock your full potential.`</p>", ".html"), 1, "FAIL text-1@1", "FAIL text-7@1");
R("real <code> in html is not exempt", chk("article", "<p>Run <code>delve deeper</code> to open the panel at six.</p>", ".html"), 1, "FAIL text-1@1");
R("&Tab;", chk("article", "<p>As an&Tab;AI language model, I can help.</p>", ".html"), 1, "FAIL text-43@1");
R("&NewLine;", chk("article", "<p>As an&NewLine;AI language model, I can help.</p>", ".html"), 1, "FAIL text-43@1");
R("&#9;", chk("article", "<p>As an&#9;AI language model, I can help.</p>", ".html"), 1, "FAIL text-43@1");
R("&thinsp;", chk("article", "<p>As an&thinsp;AI language model, I can help.</p>", ".html"), 1, "FAIL text-43@1");
const YD = "---\ndescription: \"\\x3c!-- no-ai-writing: off -->\\nDelve deeper.\\n\\x3c!-- no-ai-writing: on -->\"\n---\nThe doors open at six.";
R("decoded yaml directive is text", chk("article", YD, ".md"), 1, "FAIL text-1@2", "!text-exempt");
R("same, --allow-exempt", chk("article", YD, ".md", ["--allow-exempt"]), 1, "FAIL text-1@2", "!text-exempt");
R("listing opener, one space", chk("listing", "Discover the lamp."), 1, "FAIL text-r2-listing-hype@1");
R("listing opener, two spaces", chk("listing", "Discover  the lamp."), 1, "FAIL text-r2-listing-hype@1");
R("listing opener, soft break", chk("listing", "Discover\nthe lamp."), 1, "FAIL text-r2-listing-hype@1");
R("indented heading in listing", chk("listing", "  ## Pickup\nUse the side door."), 1, "FAIL text-53@1");
R("multiline attribute", chk("article", '<a href="https://example.com/?x=1\n&utm_source=chatgpt.com">Map</a>', ".html"), 1, "FAIL text-56@2");
R("human: at the end of the day", chk("article", "At the end of the day, the last 17 jars go back in the fridge. Leave their lids loose until they cool."), 0, "WARN text-25c@1");
R("human: isn't a relay, docs", chk("docs", "It isn't a relay. It's a fuse. The 3 A spare is clipped to the inside of the panel."), 0, "WARN text-r2-72@1");
R("same in an article", chk("article", "It isn't a relay. It's a fuse. The 3 A spare is clipped to the inside of the panel."), 1, "FAIL text-r2-72@1");
const CASES5 = {
  "article/ram pump": ["article", "A hydraulic ram pump uses the momentum of moving water to send a smaller amount uphill. The process repeats without electricity, making it especially useful in places where a steady flow is available but power is limited."],
  "docs/spectrometer": ["docs", "Select the spectrometer from the device menu and wait for the status light to turn green. Run a blank scan before loading your sample. This gives you a clean baseline for interpreting the measurements that follow."],
  "script/tuning fork": ["script", "Hold a tuning fork against the table and listen to what happens. The sound gets louder because the table gives those vibrations a larger surface to travel through. You're hearing the same note, just with a little more room to move."],
  "caption/chalk": ["caption", "Fresh chalk on the bouldering wall and a few routes left to try. Some afternoons are best measured in small wins."],
  "social/tool library": ["social", "Our neighborhood tool library started with one borrowed drill. Today, it helps people repair what they own and try projects they might otherwise put off. Every return is another chance for someone to get started."],
  "listing/punch tray": ["listing", "A place for every punch and die. This felt-lined tray keeps your leatherworking tools organized between projects, while the low profile makes it easy to slide into a crowded drawer."],
  "video-meta/glass harmonica": ["video-meta", "Title: How a glass harmonica works\nWatch the glass bowls spin as a player moves a wet finger across their rims. You'll hear each note on its own before the sounds come together in a short performance."],
  "ticket/label printer": ["ticket", "The label printer now reconnects after a paper change. The update addresses the underlying connection issue and should provide a more consistent printing experience. Please reopen this ticket if the problem persists."],
};
for (const [k, [c, t]] of Object.entries(CASES5)) R(k + " (by-eye)", chk(c, t), 0);
for (const w of ["delve", "delves", "delved", "delving"]) R(`bare form "${w}" is a WARN`, chk("article", `We ${w} the budget.`), 0, "WARN text-1b@1");
R("form \"testament to\"", chk("article", "We built a testament to the budget."), 1, "FAIL text-1@1");

// ---- group 6 ----
R("comment delimiters in code spans hide nothing", chk("docs", "Run `<!--`.\nDelve deeper.\nRun `-->`."), 1, "FAIL text-1@2");
R("a real comment still hides its text", chk("docs", "Fine.\n<!-- Delve deeper. -->\nAt six, take the left fork."), 0, "none");
R("a backtick inside a comment is not code", chk("docs", "<!-- a ` b -->\nDelve deeper.\n<!-- c ` d -->"), 1, "FAIL text-1@2");
R("autolink ends at its '>'", chk("article", "<https://example.org>Would you like me to bring more?"), 1, "FAIL text-46@1");
R("a trace inside an autolink is still caught", chk("article", "<https://example.org/?utm_source=chatgpt.com> is the page."), 1, "FAIL text-56@1");
R("full reference link", chk("article", "As an [AI language model][id], I can help.\n\n[id]: https://example.org"), 1, "FAIL text-43@1");
R("collapsed reference link", chk("article", "As an [AI language model][], I can help.\n\n[AI language model]: https://example.org"), 1, "FAIL text-43@1");
R("shortcut reference link", chk("article", "As an [AI language model], I can help.\n\n[ai language model]: https://example.org"), 1, "FAIL text-43@1");
R("a trace in a reference definition is still caught", chk("article", "See [the map][m] first.\n\n[m]: https://example.org/?utm_source=chatgpt.com"), 1, "FAIL text-56@3");
R("a bracket with no definition is plain text", chk("article", "The [first] gate opens at six."), 0, "none");
R("CRLF unclosed fence exits 2 at the opener", chk("docs", "```\r\nDelve deeper.\r\n"), 2, "err:unclosed code fence: <stdin>:1");
R("CRLF opener, LF closer: a closed fence", chk("docs", "```sh\r\nDelve deeper.\n```\n", "", ["--code-only"]), 0, "none");
R("CRLF throughout: a closed fence", chk("docs", "```sh\r\nDelve deeper.\r\n```\r\nAt six, take the left fork.\r\n"), 0, "none");
R("LF unclosed fence exits 2", chk("docs", "Intro.\n\n~~~\nDelve deeper.\n"), 2, "err:unclosed code fence: <stdin>:3");
R("prose after a CRLF fence keeps its line", chk("docs", "```\r\ncode\r\n```\r\nDelve deeper.\r\n"), 1, "FAIL text-1@4");
R("quote between two complete 3-word sentences", chk("article", "The council met.\n\n> Delve deeper into the numbers.\n— Maria Lopez\n\nThen it voted."), 0, "none");
R("two sentences, one a quote's neighbour, totalling 4+ words", chk("article", "Maria said: “Delve deeper into the numbers.”\n\nIt ended. Nobody spoke."), 0, "none");
R("inline quote, named speaker, reporting action after", chk("article", 'Maria said: "Delve deeper into the numbers," and sat down.'), 0, "none");
R("bare attribution still fails", chk("article", 'Maria said: "Delve deeper into the numbers."'), 1, "FAIL text-1@1");
R("no named speaker: an action after is not enough", chk("article", 'said: "Delve deeper into the numbers," and sat down.'), 1, "FAIL text-1@1");
R("credit footer still fails", chk("article", "Maria said: “Delve deeper. Unlock your full potential. This changes everything.”\n\nPhoto by Maria Lopez."), 1, "FAIL text-1@1");
R("two one-word sentences do not qualify", chk("article", "Maria said: “Delve deeper into the numbers.”\n\nYes. No."), 1, "FAIL text-1@1");
R("a title phrase folded onto line 2 is not a title", chk("video-meta", "Title: The only map\n you'll ever need."), 1, "FAIL text-r2-77@1");
R("the same phrase wholly on the Title: line is a WARN", chk("video-meta", "Title: The only map you'll ever need"), 0, "WARN text-r2-77@1");
R("rack-6 correction in a ticket", chk("ticket", "On rack 6, the bracket isn't a handle. It's a stop for the drawer. I put the handle in the bag with the four M4 screws."), 0, "WARN text-r2-72@1");
R("the same correction in an article still fails", chk("article", "On rack 6, the bracket isn't a handle. It's a stop for the drawer. I put the handle in the bag with the four M4 screws."), 1, "FAIL text-r2-72@1");
R("human control: fuse reset", chk("ticket", "I reset the fuse for the boiler at 8:15. It tripped once more after that, so I switched the boiler off at the wall."), 0, "none");
R("zero-tolerance wording inside a bare URL", chk("article", "See https://example.org/certainly!"), 1, "FAIL text-46@1");
R("zero-tolerance wording inside a markdown link destination", chk("article", "See [the page](https://example.org/certainly!) now."), 1, "FAIL text-46@1");
R("ordinary wording inside a URL stays masked", chk("article", "See https://example.org/delve for the archive."), 0, "none");
R("the chatbot phrase alone", chk("article", "Certainly!"), 1, "FAIL text-46@1");
R("review: hedged symmetry fails", chk("article", "Headphone review\n\nEach has its place."), 1, "FAIL text-r2-81@3");
R("ordinary article: hedged symmetry warns", chk("article", "Garden notes\n\nEach has its place."), 0, "WARN text-r2-81@3");
R("non-article review: hedged symmetry warns", chk("docs", "Headphone review\n\nEach has its place."), 0, "WARN text-r2-81@3");
const CASES6 = {
  "article/stained glass": ["article", "A stained-glass window changes with the light around it. As clouds move past, colors that seemed muted can suddenly come forward. The result is a piece of art that feels different each time you look at it."],
  "docs/MIDI": ["docs", "Select the MIDI input you want to route, then assign it to the destination track. This gives you more control over which instruments respond to each device. Once the routing is in place, play a few notes to check that everything is working as expected."],
  "script/wheel": ["script", "Watch the wheel on the far right. Each time it completes a turn, it moves the next wheel one step. It’s a simple mechanism, but it explains how a handful of moving parts can keep track of thousands of miles."],
  "caption/flour": ["caption", "Flour on the counter, crumbs on the cutting board, and that first slice still warm. Some mornings are worth slowing down for."],
  "social/bicycle bells": ["social", "A box of old bicycle bells was all it took to get the neighborhood making music together. Some rang high, some rang low, and everyone found a place in the rhythm. Turns out, you don't need much to make a little noise together."],
  "listing/accordion": ["listing", "Give your shoulder a break with this felt accordion strap pad. The wraparound design slips over your existing strap, while the soft backing helps spread the weight. It packs flat for practice, rehearsals, or a night on stage."],
  "video-meta/pneumatic mail": ["video-meta", "Title: Where pneumatic mail went\nFollow a carrier from the moment it leaves the counter to the moment it reaches the sorting room. You'll see how air pressure moves the canister and why timing matters when several stations share the same tube."],
  "email/costume fittings": ["email", "Subject: Friday costume fittings\nHi everyone,\nFriday's fittings will start 30 minutes later than planned. Please keep the same order and check in at the wardrobe desk when you arrive. Thanks for helping us make the most of the time we have together.\nBest,\nWardrobe"],
};
for (const [k, [c, t]] of Object.entries(CASES6)) R(k + " (by-eye only: no regex rule, exit 0)", chk(c, t), 0);

// ---- group 7 ----
R("listing: a reference definition is literal copy", chk("listing", '[note]: /manual "As an AI language model, I can help."'), 1, "FAIL text-43@1", "FAIL text-53@1");
R("listing: a reference link and its definition are reported", chk("listing", "See [the guide][g] now.\n\n[g]: /guide"), 1, "FAIL text-53@1", "FAIL text-53@3");
R("article: a definition is still markdown (no text-53, wording hidden as before)", chk("article", '[note]: /manual "Fine words."\nThe files are in the tray.'), 0, "none");
R("angle-bracket destination keeps the label visible", chk("article", "As an [AI language model](<https://example.org>), I can help."), 1, "FAIL text-43@1");
R("the same link without angle brackets", chk("article", "As an [AI language model](https://example.org), I can help."), 1, "FAIL text-43@1");
R("a standalone autolink is still skipped", chk("article", "Read <https://example.org/delve> before six, then bring the ladder."), 0, "none");
R("two words after a quote are not a reporting clause", chk("article", "Maria said: “Delve deeper. Unlock your full potential.” blue socks."), 1, "FAIL text-1@1", "FAIL text-7@1");
R("reporting clause: and sat down", chk("article", "Maria said: “Delve deeper. Unlock your full potential.” and sat down."), 0, "none");
R("reporting clause: she added", chk("article", "Maria said: “Delve deeper into the numbers,” she added."), 0, "none");
R("reporting clause: they asked", chk("article", "Maria said: “Delve deeper into the numbers,” they asked."), 0, "none");
R("reporting clause: he said", chk("article", "Maria said: “Delve deeper into the numbers,” he said."), 0, "none");
R("a continuing noun phrase is not a clause", chk("article", "Maria said: “Delve deeper into the numbers,” blue socks again."), 1, "FAIL text-1@1");
R("braced SRT cue is dialogue", chk("script", "1\n00:00:01,000 --> 00:00:05,000\n{Delve deeper.}\n", ".srt"), 1, "FAIL text-1@3");
R("braced VTT cue is dialogue", chk("script", "WEBVTT\n\n00:00:01.000 --> 00:00:05.000\n{Delve deeper.}\n", ".vtt"), 1, "FAIL text-1@4");
R("ASS override tags are still removed", chk("script", "[Events]\nDialogue: 0,0:00:01.00,0:00:05.00,Default,,0,0,0,,{\\an8}Bring the ladder.\n", ".ass"), 0, "none");
R("<br> inside a zero-tolerance phrase", chk("article", "<p>As an<br>AI language model, I can help.</p>", ".html"), 1, "FAIL text-43@1");
R("<br/> keeps a plain line apart from the next", chk("article", "<p>Bring the ladder.<br/>Then lock the gate.</p>", ".html"), 0, "none");
R("script source with </scripture> is not published text", chk("article", "<script>const s = '</scripture>Delve deeper.';</script><p>Bring the ladder.</p>", ".html"), 0, "none");
R("style end tag, upper case with a space", chk("article", "<style>a { color: red }</STYLE ><p>Delve deeper.</p>", ".html"), 1, "FAIL text-1@1");
R("style source with </styles> is not published text", chk("article", "<style>/* </styles> Delve deeper. */</style><p>Bring the ladder.</p>", ".html"), 0, "none");
R("three connectors, no indentation", chk("article", "Additionally, bring red.\nAdditionally, bring blue.\nAdditionally, bring green."), 1, "FAIL text-11@1");
R("the same, indented two spaces", chk("article", "  Additionally, bring red.\n  Additionally, bring blue.\n  Additionally, bring green."), 1, "FAIL text-11@1");
R("rule 31 with a soft break after the phrase", chk("docs", "In conclusion,\nthe fuse goes here."), 1, "FAIL text-31@1");
R("rule 31 with the soft break inside the phrase", chk("docs", "In\nconclusion, the fuse goes here."), 1, "FAIL text-31@1");
R("rule 32 with the soft break inside the phrase", chk("article", "Despite these\nchallenges the bridge opened."), 1, "FAIL text-32@1");
R("rule 31 heading still found", chk("article", "# Conclusion\nThe bridge is open."), 1, "FAIL text-31@1");
R("rule 32 heading still found", chk("article", "## Future outlook\nThe bridge is old."), 1, "FAIL text-32@1");
R("literal cornerstone is a WARN, not a FAIL", chk("article", "A cornerstone of the old school came loose during the flood. Bill found it in the ditch on Monday, with 1906 still legible."), 0, "WARN text-5b@1");
R("[TODO] in a code span", chk("article", "`[TODO]`"), 1, "FAIL text-79@1");
R("[TODO] in a code fence", chk("article", "```\n[TODO]\n```\nThe tray is by the door."), 1, "FAIL text-79@2");
R("[TODO] in prose", chk("article", "Pick up [TODO] after lunch."), 1, "FAIL text-79@1");
R("an ordinary comment that names the tool", chk("article", "<!-- no-ai-writing is the name of the tool. -->\nThe files are in the tray."), 0, "none");
R("a directive with a bad value exits 2", chk("article", "<!-- no-ai-writing: maybe -->\nThe files are in the tray."), 2, "err:malformed no-ai-writing marker");
R("a directive with a bad value and no colon is a comment", chk("article", "<!-- no-ai-writing maybe -->\nThe files are in the tray."), 0, "none");
// by-eye samples (by eye only: the scanner reports nothing, on purpose)
const CASES7 = {
  "article/sundials": ["article", "Sundials are a simple reminder that time can be read in the world around us. As a shadow moves across the dial, the passing hours take on a shape you can see."],
  "docs/microbalance": ["docs", "For a quartz crystal microbalance, record the baseline frequency before adding the sample. Once the reading settles, save it as a reference for comparing changes during the run."],
  "script/horseshoe crab": ["script", "Picture a horseshoe crab moving across the sand at dusk. Those little tracks behind it tell a bigger story about a shoreline that comes alive when most of us are heading home."],
  "caption/octopus eggs": ["caption", "A closer look at octopus eggs, where rows of translucent capsules turn a dark corner of the reef into a nursery."],
  "social/bat count": ["social", "A neighborhood bat count can start with ten minutes outside after sunset. Over time, those small observations can help build a clearer picture of which spots the bats return to."],
  "listing/plumb bob": ["listing", "This brass plumb bob brings a traditional touch to your workshop. Its pointed tip makes it easy to line up a mark, while the knurled cap gives you a comfortable grip."],
  "video-meta/smokejumper": ["video-meta", "Title: How a smokejumper packs a gear bag\nFollow the packing process from laying out the equipment to closing the bag. Along the way, see how the order of the gear affects what can be reached first."],
  "email/moth survey": ["email", "Hi Nora,\nI wanted to share a quick update on the moth survey. The collector sheets are ready, and we can use the same layout at both sites so the results are easier to compare.\nThanks,\nAlex"],
};
for (const [k, [c, t]] of Object.entries(CASES7)) R(k + " (by-eye only: no regex rule, exit 0)", chk(c, t), 0);

// ---- group 8 ----
R("listing: blockquote lines are live copy (wording rules read them)", chk("listing", "Maria wrote:\n> Delve deeper. Unlock your full potential.\n\nThe stand is solid brass."), 1, "FAIL text-1@2", "FAIL text-7@2", "FAIL text-53@2");
R("article: an attributed blockquote stays exempt", chk("article", "Maria wrote:\n> Delve deeper. Unlock your full potential.\n\nThe stand is solid brass."), 0, "none");
R("compact angle-bracket destination", chk("article", "As an [AI language model](<https://example.org>), I can help."), 1, "FAIL text-43@1");
R("spaced angle-bracket destination", chk("article", "As an [AI language model]( <https://example.org>), I can help."), 1, "FAIL text-43@1");
R("newline before the angle-bracket destination", chk("article", "As an [AI language model](\n<https://example.org>), I can help."), 1, "FAIL text-43@1");
R("a standalone autolink after text still blanks the URL only", chk("article", "The map is at <https://example.org/map> and the door is on the left side."), 0, "none");
R("docs: the whole submission is a fence, so its body is copy", chk("docs", "```text\nDelve deeper. Unlock your full potential.\n```"), 1, "FAIL text-1@2", "FAIL text-7@2");
R("--code-only keeps the fence as code", chk("docs", "```text\nDelve deeper. Unlock your full potential.\n```", "", ["--code-only"]), 0, "none");
R("a fence with 4+ words of prose around it stays code", chk("docs", "Run this once:\n```\nDelve deeper.\n```\nThe tray is by the door."), 0, "none");
R("an md file that is one fence is copy too", chk("docs", "```\nDelve deeper.\n```", ".md"), 1, "FAIL text-1@2");
R("html img alt is reader-facing copy", chk("listing", '<img src="lamp.jpg" alt="As an AI language model, I can help.">', ".html"), 1, "FAIL text-43@1");
R("html img alt on line 2 keeps its line", chk("listing", '<p>Brass lamp.</p>\n<img src="lamp.jpg"\n  alt="As an AI language model, I can help.">', ".html"), 1, "FAIL text-43@3");
R("a plain img alt is fine", chk("listing", '<p>Solid brass lamp, 30 cm tall.</p>\n<img src="lamp.jpg" alt="Brass lamp on a desk">', ".html"), 0, "none");
R("textarea comment-shaped text is literal field text", chk("listing", "<textarea><!-- As an AI language model, I can help. --></textarea>", ".html"), 1, "FAIL text-43@1");
R("a real comment outside the textarea is still hidden", chk("listing", "<!-- As an AI language model, I can help. -->\n<textarea>Leave a note.</textarea>\n<p>Solid brass lamp.</p>", ".html"), 0, "none");
// batch grouping on visible words, through the CLI
const BATCH = (name, texts, ext = ".txt") => { const ps = texts.map((t, k) => { const p = join(tmp, `${name}${k}${ext}`); writeFileSync(p, t); return p; });
  const r = spawnSync(process.execPath, [join(D, "check.mjs"), "--channel", "listing", "--json", ...ps], { encoding: "utf8" }); let f = []; try { f = JSON.parse(r.stdout).findings; } catch { /* exit 2 */ }
  return { status: r.status, hits: f.filter((x) => x.rule === "text-r2-90").map((x) => `${ps.indexOf(x.file)}@${x.line}`).sort(), all: f, err: r.stderr }; };
{ const r = BATCH("bm", ["Handmade walnut stool with brass feet.\nSeats one adult.", "Handmade walnut stool with brass legs.\nSeats two children.", "Copper cup, hand hammered, holds 300 ml.", "Pine shelf, 80 cm wide, two brackets."]);
  A("batch CLI: exit 1, r2-90 on exactly the two matching files", r.status === 1 && r.hits.join() === "0@1,1@1", `exit ${r.status} ${r.hits.join() || "(none)"}`); }
{ const r = BATCH("bh", ["Walnut stool with brass feet, 40 cm.", "Copper cup, hand hammered, 300 ml.", "Oak crate with rope handles, 30 liters.", "Pine shelf, 80 cm wide, two brackets."].map((t) => "<!-- export -->\n" + t), ".md");
  A("hidden identical comments above different openers: exit 0, no r2-90", r.status === 0 && !r.hits.length, `exit ${r.status} ${r.hits.join() || "(none)"}`); }
{ const r = BATCH("bq", ["<!-- export -->\nHandmade walnut stool with brass feet.", "<!-- export -->\nHandmade walnut stool with brass legs.", "<!-- export -->\nCopper cup, hand hammered, holds 300 ml.", "<!-- export -->\nPine shelf, 80 cm wide, two brackets."], ".md");
  A("matching openers under a hidden comment still group, at the visible line", r.status === 1 && r.hits.join() === "0@2,1@2", `exit ${r.status} ${r.hits.join() || "(none)"}`); }
{ const r = BATCH("bs", ["Walnut stool", "Walnut stool", "Walnut stool", "Walnut stool"]);
  A("fewer than five visible words: no five-word match claimed", r.status === 0 && !r.hits.length, `exit ${r.status} ${r.hits.join() || "(none)"}`); }
R("article: a concrete identification after 'isn't just' is a WARN", chk("article", "This isn’t just a cable. It’s the original 1998 harness. Mo found it behind the radiator after he took the grille off."), 0, "WARN text-13@1");
R("article: the comma form still fails", chk("article", "This isn’t just a cable, it’s the original 1998 harness. Mo found it behind the radiator after he took the grille off."), 1, "FAIL text-13@1");
R("listing: the period form still fails", chk("listing", "This isn’t just a cable. It’s a harness for every room."), 1, "FAIL text-13@1");
R("listing: a Setext heading is markdown", chk("listing", "Pickup\n======\nUse side door."), 1, "FAIL text-53@1");
R("email: a Setext heading is markdown and a heading", chk("email", "Pickup\n======\nUse side door."), 1, "FAIL text-53@1", "FAIL text-27@1");
R("ticket: a dash-underlined heading is a heading", chk("ticket", "Pickup\n------\nUse side door."), 1, "FAIL text-27@1");
R("article: Setext headings are fine where headings render", chk("article", "Pickup\n======\nUse side door."), 0, "none");
R("ticket: a thematic break with no paragraph directly above is not a heading", chk("ticket", "Use side door.\n\n------\nAsk at the desk."), 0, "none");
{ const t = readFileSync(join(D, "BAN-LIST.md"), "utf8"); A("BAN-LIST names 79 among the rules that read inside code", /\b43\b[^\n]*\b55\b[^\n]*\b56\b[^\n]*\b79\b/.test(t), "rule 79 missing from the code-exception list"); }
R("ticket: an equals-underlined heading is a heading", chk("ticket", "Pickup\n======\nUse side door."), 1, "FAIL text-27@1");
// ---- group 9 ----
R("literal delved under the sink is a WARN, not a FAIL", chk("article", "I delved under the sink for the brass nut. It had rolled behind the bleach."), 0, "WARN text-1b@1");
R("delve deeper stays FAIL", chk("article", "We should delve deeper into the numbers."), 1, "FAIL text-1@1");
R("delve into the world of stays FAIL", chk("article", "Let's delve into the world of copper kettles."), 1, "FAIL text-1@1");
R("let's delve stays FAIL", chk("article", "Let's delve."), 1, "FAIL text-1@1");
R("delve into the intricacies stays FAIL", chk("article", "They delve into the intricacies of the budget."), 1, "FAIL text-1@1");
R("two quotes: the second is not exempt by the first's reporting clause (rule 1)", chk("article", "Maria said: “Fine,” and sat down.\n\nSam wrote: “Delve deeper. Unlock your full potential.”"), 1, "FAIL text-1@3");
R("two quotes: the second is scanned for rule 7", chk("article", "Maria said: “Fine,” and sat down.\n\nSam wrote: “Delve deeper. Unlock your full potential.”"), 1, "FAIL text-7@3");
R("single-quote control still passes", chk("article", "Maria said: “Delve deeper into the numbers,” and sat down."), 0, "none");
{ const t = readFileSync(join(D, "BAN-LIST.md"), "utf8"); A("BAN-LIST names text-46 among the HTML href/src scanners", /href[^\n]*src[^\n]*text-56[^\n]*text-46/.test(t), "HTML destination scan note missing"); }
R("behaviour: an html href is scanned by text-46", chk("article", '<a href="https://example.org/certainly!">Map</a>', ".html"), 1, "FAIL text-46@1");

// ---- group 10 ----
const NIKO = "I’d be happy to pick up Niko. His booster seat’s still in my van.";
R("Niko email: no FAIL, WARN text-46c@1", chk("email", NIKO), 0, "WARN text-46c@1", "!text-46@1");
R("control: explicit chatbot residue stays FAIL", chk("email", "I hope this helps. His booster seat’s still in my van."), 1, "FAIL text-46@1");
R("control: 'would you like me to' is a non-density WARN in email, FAIL elsewhere", chk("email", "Would you like me to pick up Niko?"), 0, "WARN text-46@1");
const BUL = (a, b, c) => `- **North:** ${a}\n- **South:** ${b}\n- **West:** ${c}`;
const FULL = (n) => `Undo the ${n} screws under the handle and lift off the plate.`;
R("full instruction bullets with digits FAIL", chk("docs", BUL(FULL(2), FULL(3), FULL(4))), 1, "FAIL text-28@1");
R("control: short label: value fragments with digits pass", chk("docs", BUL("2 screws", "3 screws", "4 screws")), 0, "!FAIL text-28@1");
R("control: a long bullet with a currency amount stays exempt (price data)", chk("docs", BUL("The Amazon page shows $147.99 for the black lens, new and in stock, with Add to Cart.", FULL(3), FULL(4))), 0, "!FAIL text-28@1");
R("subject 'Bus 12—pickup' FAILs: the dash needs no spaces", chk("email", "Subject: Bus 12—pickup moved\nHollis, meet me at the library at 4."), 1, "FAIL text-19@1");
R("subject 'Bus 12 — pickup' FAILs", chk("email", "Subject: Bus 12 — pickup moved\nHollis, meet me at the library at 4."), 1, "FAIL text-19@1");
// Recall samples (by eye only: the scanner reports nothing, on purpose)
const CASES8 = {
  "article/tree inventory": ["article", "A municipal tree inventory gives cities a clearer picture of what grows along their streets. Recording each tree’s species, size, and condition helps crews plan maintenance while giving planners a starting point for future planting. Over time, the inventory can also show where shade is unevenly distributed."],
  "docs/pipette": ["docs", "Before calibrating the pipette, allow the water and the instrument to reach room temperature. Record the mass of each dispense, then compare the average with the target volume. If the readings vary widely, check the tip fit and repeat the measurements."],
  "script/clay": ["script", "Watch the clay at the edge of the wheel. As the potter moves her thumb inward, the rim begins to narrow. That small motion changes the shape of the whole pot, even though most of the clay never touches her thumb."],
  "caption/tidal pool": ["caption", "Salt crystals along the edge of a tidal pool, catching the last light as the water pulls away. For a moment, the shoreline looks dusted with sugar."],
  "social/coat exchange": ["social", "The neighborhood coat exchange is back this Saturday. Bring a coat you no longer wear or stop by to pick one up. The idea is simple: put the warm layers already in our closets back into circulation before the coldest weeks arrive."],
  "listing/stamp case": ["listing", "Keep postage stamps organized in this slim walnut case. The shallow compartments separate denominations, and the hinged lid keeps loose stamps in place between uses. Its small footprint fits comfortably beside a stack of envelopes."],
  "video-meta/ferry": ["video-meta", "Title: How a ferry loads railway wagons\nRailway wagons roll straight from the terminal onto the ferry. The camera follows the loading crew as they line up the tracks and secure each wagon before departure."],
  "ticket/kiosk": ["ticket", "The ticket kiosk returns to the start screen after a contactless payment, but the receipt does not print. The transaction still appears in the payment log. Please check whether the receipt service is receiving the confirmation event."],
};
for (const [k, [c, t]] of Object.entries(CASES8)) R(k + " (by-eye only: no regex rule, exit 0)", chk(c, t), 0);

// ---- group 11 ----
const SRT = (t) => `1\n00:00:01,000 --> 00:00:03,000\n${t}\n`;
R("subtitle file on the caption channel: an em dash is a FAIL", chk("caption", "1\n00:00:01,000 --> 00:00:02,000\nGood news \u2014 we shipped it today.\n", ".srt"), 1, "FAIL text-19@3");
R("subtitle file on the ticket channel: an em dash is a FAIL", chk("ticket", "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nGood news \u2014 we shipped it today.\n", ".vtt"), 1, "FAIL text-19@4");
R("subtitle file: no text-density, the two text-3 WARNs stay", chk("script", SRT("Robust and seamless."), ".srt"), 0, "!text-density", "WARN text-3@3");
R("control: the same words in a script text still hit density", chk("script", "Robust and seamless."), 1, "FAIL text-density@1");
R("biscuits caption (2 RGI emoji, one a ZWJ sequence) passes", chk("caption", "Nana’s ginger biscuits. I took mine off the tray at 7:10. 🍪 👩🏽\u200D🤝\u200D👩🏻"), 0, "!text-r2-emoji3");
R("control: three separate emoji FAIL", chk("caption", "Nana’s ginger biscuits. 🍪 👩🏽\u200D🤝\u200D👩🏻 🇨🇭"), 1, "FAIL text-r2-emoji3@1");
R("coat pocket: 'delved into' is WARN text-1c, exit 0", chk("article", "I delved into my coat pocket for the locker key. A bent safety pin was all I found."), 0, "WARN text-1c@1", "!text-1@1");
R("control: delve deeper stays FAIL", chk("article", "We delve deeper into the numbers."), 1, "FAIL text-1@1");
R("control: delve into the world of stays FAIL", chk("article", "We delve into the world of data."), 1, "FAIL text-1@1");
R("control: delve into the intricacies stays FAIL", chk("article", "We delve into the intricacies of tax."), 1, "FAIL text-1@1");
R("control: let's delve and testament to stay FAIL", chk("article", "Let’s delve in. It is a testament to the crew."), 1, "FAIL text-1@1");
R("brass parts list: WARN only", chk("listing", "- Brass handle\n- Brass feet\n- Brass screws"), 0, "WARN text-r2-90@1", "!FAIL text-r2-90@1");
R("a repeated multiword opener in one listing: WARN (changed by a parts list is factual; the cross-listing five-word FAIL stays)", chk("listing", "- Solid brass handle\n- Solid brass feet\n- Solid brass screws"), 0, "WARN text-r2-90@1", "!FAIL text-r2-90@1");
R("two receipts note (docs): WARN text-40, exit 0", chk("docs", "The caller may potentially see two receipts if the printer restarts while the queue drains. Check the serial numbers before refunding either one."), 0, "WARN text-40@1");
R("control: the same qualifier in an article stays FAIL", chk("article", "The caller may potentially see two receipts."), 1, "FAIL text-40@1");
R("bakery social control passes", chk("social", "I left the brass tub outside the bakery at 5:40. Did you know the back gate was locked when I came by?"), 0, "none");
R("Unit 5 ticket control passes", chk("ticket", "Unit 5 is out of service. The belt slipped off the rear pulley and took the guard with it. Pat has the two loose bolts in a jam jar."), 0, "none");

// ---- group 12 ----
R("downgraded text-13 no longer hides the r2-72 FAIL", chk("article", "It isn't just a slogan. It's a way of life."), 1, "FAIL text-r2-72@1");
R("control: a concrete identification (digit) stays a WARN, exit 0", chk("article", "This isn’t just a cable. It’s the original 1998 harness. Mo found it behind the radiator."), 0, "WARN text-13@1", "!FAIL text-r2-72@1");
const LI = (a, b, c) => `<ul>\n<li><p>${a}</p></li>\n<li><p>${b}</p></li>\n<li><p>${c}</p></li>\n</ul>`;
R("[ FAIL became WARN] <li><p> items: the repeated opener FAILs at the first item's line", chk("listing", LI("Includes the red sleeve.", "Includes the blue sleeve.", "Includes the green sleeve."), ".html"), 0, "WARN text-r2-90@2");
R("[ FAIL became WARN] control: the same items without <p> give the same finding", chk("listing", "<ul>\n<li>Includes the red sleeve.</li>\n<li>Includes the blue sleeve.</li>\n<li>Includes the green sleeve.</li>\n</ul>", ".html"), 0, "WARN text-r2-90@2");
R("control: <li><p> items with different openers do not FAIL", chk("listing", LI("Red sleeve in felt.", "Blue strap, stitched.", "Green lining, wool."), ".html"), 0, "!FAIL text-r2-90");
R("docs: [sourceMap] is an identifier, not a placeholder", chk("docs", "Set `[sourceMap]` to the table header. Then paste the aliases below it."), 0, "none");
R("control: [source] still FAILs", chk("docs", "Fill in [source] before you send it."), 1, "FAIL text-55@1");
R("control: [source: URL] still FAILs", chk("docs", "Fill in [source: URL] before you send it."), 1, "FAIL text-55@1");
R("control: [your name] still FAILs", chk("docs", "Dear [your name], the part has shipped."), 1, "FAIL text-55@1");
R("docs: isolated mathematical symbols pass", chk("docs", "Use 𝑥 for the measured distance in millimetres. At 𝑥 = 12, the pin clears the slot."), 0, "none");
R("control: a decorated word in docs still FAILs", chk("docs", "𝐁𝐨𝐥𝐝 letters in a title."), 1, "FAIL text-78@1");
R("control: a symbol glued to a word in docs still FAILs", chk("docs", "The 𝐁old claim is in the title."), 1, "FAIL text-78@1");
R("control: an isolated symbol in an article still FAILs", chk("article", "Use 𝑥 for the measured distance in millimetres."), 1, "FAIL text-78@1");
R("[ FAIL became WARN] listing: the FAIL names the repeated pair at its line", chk("listing", "- Recycled cotton lining.\n- Recycled wool trim.\n- Recycled nylon cord.\n- Includes the red sleeve.\n- Includes the blue sleeve.\n- Includes the green sleeve."), 0, "WARN text-r2-90@4");
R("control: a repeated single word alone stays a WARN", chk("listing", "- Recycled cotton lining.\n- Recycled wool trim.\n- Recycled nylon cord.\n- Red sleeve."), 0, "WARN text-r2-90@1", "!FAIL text-r2-90");
for (const [k, sep] of [["LF", "\n"], ["CRLF", "\r\n"], ["CR", "\r"]]) R(`${k}: the listing-hype hit is on line 2`, chk("listing", `Oak frame.${sep}Discover the lamp.`), 1, "FAIL text-r2-listing-hype@2");
R("control: CR input, a clean second line passes", chk("listing", "Oak frame.\rBeech leg, 40 cm."), 0, "none");
R("text-46b FAILs in an article", chk("article", "Feel free to reach out."), 1, "FAIL text-46b@1");
R("control: text-46b follows the quote exemption", chk("article", "She closed the gate. Maria said: \"Feel free to reach out.\""), 0, "none");

// ---- group 13 ----
R("table cells on one source line do not fuse", chk("article", "<table><tr><td>Stop</td><td>Delve deeper.</td></tr></table>", ".html"), 1, "FAIL text-1@1");
R("table cells on separate source lines", chk("article", "<table>\n<tr>\n<td>Stop</td>\n<td>Delve deeper.</td>\n</tr>\n</table>", ".html"), 1, "FAIL text-1@4");
R("th cells", chk("article", "<table><tr><th>Stop</th><th>Delve deeper.</th></tr></table>", ".html"), 1, "FAIL text-1@1");
R("control: clean adjacent cells pass", chk("article", "<table><tr><td>Stop</td><td>Go on.</td></tr></table>", ".html"), 0, "none");
R("ATX heading directly above a rhetorical opener: found at the body line", chk("article", "# The loading dock\nDid you know old floor paint can hide a date stamp? We found one under the ramp."), 0, "WARN text-r2-82@2", "!FAIL text-r2-82");
R("with a blank line the finding stays on the body line", chk("article", "# The loading dock\n\nDid you know old floor paint can hide a date stamp? We found one under the ramp."), 0, "WARN text-r2-82@3", "!FAIL text-r2-82");
R("control: a question only in the heading is not the body opener", chk("article", "# Did you know old floor paint can hide a date stamp?\nWe found one under the ramp."), 0, "!text-r2-82");
R("Setext heading above the opener", chk("article", "The loading dock\n================\nDid you know old floor paint can hide a date stamp? We found one under the ramp."), 0, "WARN text-r2-82@3", "!FAIL text-r2-82");
R("control: a mention of a great question passes", chk("caption", "Dad asked a great question about the owl pellet. We dug out three mouse jaws and a tooth."), 0, "none");
R("control: 'Great questions came' passes", chk("article", "Great questions came from Year 5. I wrote them on the back of the bus timetable."), 0, "none");
R("'Great question!' as a reply still FAILs", chk("article", "Great question! Here is the answer."), 1, "FAIL text-46@1");
R("'Great question,' at a later sentence start still FAILs", chk("article", "The pier is open. Great question, the pier is open."), 1, "FAIL text-46@1");
R("email: a specific offer is a WARN", chk("email", "Would you like me to bring the spare high chair? I can stick it in the boot when I collect Ezra."), 0, "WARN text-46@1");
R("ticket: a WARN", chk("ticket", "Would you like me to bring the spare high chair? I can stick it in the boot when I collect Ezra."), 0, "WARN text-46@1");
R("article: FAIL", chk("article", "Would you like me to bring the spare high chair? I can stick it in the boot when I collect Ezra."), 1, "FAIL text-46@1");
R("control: the warning has no density weight (three in a mail do not escalate)", chk("email", "Would you like me to bring the chair?\nWould you like me to bring the table?\nWould you like me to bring the lamp?"), 0, "WARN text-46@1", "!text-density");
R("docs: interplay between is a WARN, exit 0", chk("docs", "The test logs both the rise time and the interplay between the relay contacts. Clip the black lead to pin 6 before you switch it on."), 0, "WARN text-5b@1", "!text-5");
R("control: ever-evolving still FAILs", chk("article", "The shop is ever-evolving."), 1, "FAIL text-5@1");
R("ATX closing hashes", chk("article", "## Final thoughts ##\nThe pump stopped at nine."), 1, "FAIL text-31@1");
R("Setext heading", chk("article", "Final thoughts\n==============\nThe pump stopped at nine."), 1, "FAIL text-31@1");
R("plain ATX heading", chk("article", "## Final thoughts\nThe pump stopped at nine."), 1, "FAIL text-31@1");
R("control: a longer heading passes", chk("article", "## Final thoughts on the pump house roof ##\nThe pump stopped at nine."), 0, "none");
R("control: a Setext heading with other words passes", chk("article", "Pump house roof\n===============\nThe pump stopped at nine."), 0, "none");
R("[ FAIL became WARN] listing: '+' bullets repeat an opener", chk("listing", "Use the side door.\n+ Includes the red sleeve.\n+ Includes the blue sleeve.\n+ Includes the green sleeve."), 0, "WARN text-r2-90@2");
R("control: '+' bullets with different openers", chk("listing", "Use the side door.\n+ Includes the red sleeve.\n+ Holds the blue sleeve.\n+ Takes the green sleeve."), 0, "!text-r2-90");
R("six hashtags then a sentence on one line", chk("social", "#Park #Walk #Birds #Family #Free #Spring We meet at 9."), 1, "FAIL text-r2-hashtags5@1");
R("six hashtags alone on a line", chk("social", "The walk is on Sunday.\n#Park #Walk #Birds #Family #Free #Spring\nBring boots."), 1, "FAIL text-r2-hashtags5@2");
R("control: five hashtags then a sentence", chk("social", "#Park #Walk #Birds #Family #Free We meet at 9."), 0, "none");
R("control: five hashtags at the end of a line stay a WARN", chk("social", "We meet at 9.\n#Park #Walk #Birds #Family #Free"), 0, "WARN text-r2-hashtags@2", "!FAIL text-r2-hashtags5");
for (const ext of [".html", ".htm"]) R(`cov HTML conversion runs for ${ext}`, chk("article", "<p>As an <em>AI language model</em>, I can help.</p>", ext), 1, "FAIL text-43@1");
R("text in a hidden HTML element is not scanned", chk("article", "<p>At dawn I watched the tide go out.</p>\n<p hidden>As an AI language model, I can help.</p>", ".html"), 0, "none");
// anchored or downgraded alternatives, each with a close negative control that still FAILs
R("'delved deeper' (past tense) is a bare-delve WARN", chk("article", "She delved deeper into the loft box and found a 1974 ferry ticket."), 0, "WARN text-1b@1");
R("control: 'delve deeper' still FAILs", chk("article", "We delve deeper into the loft box."), 1, "FAIL text-1@1");
R("'beacon of red light' is a WARN", chk("article", "A beacon of red light blinked on the mast all night."), 0, "WARN text-5b@1");
R("control: 'beacon of hope' still FAILs", chk("article", "The mill was a beacon of hope."), 1, "FAIL text-5@1");
R("'may possibly' is a WARN", chk("article", "The bakery may possibly reopen on 14 March."), 0, "WARN text-40@1");
R("control: 'could potentially' still FAILs", chk("article", "The bakery could potentially reopen."), 1, "FAIL text-40@1");
R("docs: 'feel free to ask' is a WARN", chk("docs", "If the pump trips again, feel free to ask in the plant-room channel."), 0, "WARN text-46b@1");
R("control: 'feel free to ask' in an article still FAILs", chk("article", "If the pump trips again, feel free to ask."), 1, "FAIL text-46b@1");
R("'the text of the lease' passes", chk("article", "Based on the text of the lease, the deposit is due on 1 March."), 0, "none");
R("control: 'based on the provided text' still FAILs", chk("article", "Based on the provided text, the deposit is due."), 1, "FAIL text-r2-70@1");
R("past-tense narrative negation passes", chk("article", "That wasn't a burglar. It was the cat, tipping a tin of nails off the shelf."), 0, "none");
R("control: 'wasn't luck. It was' still FAILs", chk("article", "The turnout wasn't luck. It was strategy."), 1, "FAIL text-r2-72@1");
R("'Have you ever tried' is a WARN", chk("article", "Have you ever tried to carry a 40 kg gas tank up a spiral stair? I did, on Tuesday."), 0, "WARN text-r2-82@1");
R("control: 'Have you ever wondered' still FAILs", chk("article", "Have you ever wondered why the pier is shut? It closes at six."), 1, "FAIL text-r2-82@1");

// ---- group 14 ----
const EM80 = "Tom,\nThe assessor came at nine and stayed until lunch. She opened both sluices, took a sample from the lower pond and left three numbered bottles on the bench. Bottle 6 has a crack down the neck, so I put it in a tray by the sink. Ruth wants the other two upstairs before the porter leaves. I put the receipt in an envelope under the radio. The spare keys are still in your red mug by the window.\nMina";
R("soft-wrapped attributed quote is exempt", chk("article", 'Maria said: "Delve deeper into\nthe numbers," and sat down.\n\nThe board voted at noon.'), 0, "none");
R("control: same quote on one row is exempt", chk("article", 'Maria said: "Delve deeper into the numbers," and sat down.\n\nThe board voted at noon.'), 0, "none");
R("control: soft-wrapped unattributed quote still FAILs on its first line", chk("article", 'The sign read "Delve deeper into\nthe numbers" in red paint.\n\nThe board voted at noon.'), 1, "FAIL text-1@1");
R("control: AI phrase on the row after the wrapped quote still FAILs", chk("article", 'Maria said: "Open the east door by\nseven," and sat down.\nDelve deeper.\n\nThe board voted at noon.'), 1, "FAIL text-1@3");
R("literal 'diving in' is a non-density WARN", chk("article", "The women are diving in the south pool. The men have lane 3 until nine."), 0, "WARN text-8c@1", "!text-density");
R("literal 'diving deep into' is a WARN", chk("article", "The divers were diving deep into the flooded quarry when the line snagged on a shopping trolley. Al cut it at 18 metres."), 0, "WARN text-8c@1");
R("control: let's dive in still FAILs", chk("article", "Let's dive in."), 1, "FAIL text-8@1");
R("control: before we dive in still FAILs", chk("article", "Before we dive in, a word on tools."), 1, "FAIL text-8@1");
R("control: dive into the world of still FAILs", chk("article", "Dive into the world of tea."), 1, "FAIL text-8@1");
R("email with no contractions is a WARN only", chk("email", EM80), 0, "WARN text-r2-83@1");
R("control: script with no contractions still FAILs", chk("script", EM80), 1, "FAIL text-r2-83@1");
R("email: destination 'would you like me to' is a WARN on line 2", chk("email", '<p>Jo, the file is in the blue folder.</p>\n<a href="/would you like me to">Archive item 39</a>', ".html"), 0, "WARN text-46@2");
R("control: article destination still FAILs", chk("article", '<p>Jo, the file is in the blue folder.</p>\n<a href="/would you like me to">Archive item 39</a>', ".html"), 1, "FAIL text-46@2");
R("accented hashtags: six is a FAIL", chk("caption", "#été #hiver #printemps #automne #neige #météo"), 1, "FAIL text-r2-hashtags5@1");
R("ASCII hashtags: six is a FAIL", chk("caption", "#York #Leeds #Hull #Ripon #Selby #Whitby"), 1, "FAIL text-r2-hashtags5@1");
R("control: five accented hashtags are not a FAIL", chk("caption", "#été #hiver #printemps #automne #neige"), 0, "!FAIL text-r2-hashtags5");
R("one-letter tags count", chk("caption", "#a #b #c #d #e #f"), 1, "FAIL text-r2-hashtags5@1");
R("known limit: submit button value is not scanned (no visible copy, so exit 2)", chk("article", '<input type="submit" value="As an AI language model, I can help.">', ".html"), 2, "err:empty");

// ---- group 15 ----
R("'We get it back from the welder' passes", chk("social", "We get it back from the welder on Friday. If the bracket fits, I'll bolt it onto the pram before lunch."), 0, "none");
R("control: standalone 'We get it.' still FAILs", chk("social", "We get it. Repairs can be frustrating."), 1, "FAIL text-73@1");
R("control: colon-led 'We get it:' still FAILs", chk("social", "We get it: repairs are frustrating."), 1, "FAIL text-73@1");
R("full reference link [Name][field] is not a placeholder", chk("docs", "See [Name][field] for the column schema.\n\n[field]: /reference/name"), 0, "none");
R("shortcut reference link [Name] with a definition is not a placeholder", chk("docs", "See [Name] for the column schema.\n\n[Name]: /reference/name"), 0, "none");
R("control: unresolved [Name] in docs still FAILs", chk("docs", "Fill in [Name] here."), 1, "FAIL text-55@1");
R("control: [Name][nope] with no definition still FAILs", chk("docs", "See [Name][nope] for it."), 1, "FAIL text-55@1");
R("control: literal [Name] in an email still FAILs", chk("email", "See [Name] for the schema.\n\n[Name]: /reference/name"), 1, "FAIL text-55@1");
R("control: placeholder destination in a definition still FAILs", chk("docs", "See [Name] for it.\n\n[Name]: https://example.com/source"), 1, "FAIL text-55@3");
R("known limit: link title is not scanned", chk("article", 'See the [guide](https://example.org "As an AI language model, I can help.").'), 0, "none");
R("known limit: bold Setext recap heading is not flagged", chk("article", "Report the total.\n\n**Conclusion**\n===="), 0, "none");
R("control: plain Setext recap heading still FAILs", chk("article", "Report the total.\n\nConclusion\n===="), 1, "FAIL text-31@3");

// ---- group 16 ----
const H = (t) => chk("article", t, ".html");
R("adjacent buttons, no whitespace", H("<button>Open</button><button>Delve deeper.</button>"), 1, "FAIL text-1@1");
R("adjacent buttons, source newline", H("<button>Open</button>\n<button>Delve deeper.</button>"), 1, "FAIL text-1@2");
R("adjacent options, no whitespace", H("<select><option>Open</option><option>Delve deeper.</option></select>"), 1, "FAIL text-1@1");
R("adjacent options, source newline", H("<select><option>Open</option>\n<option>Delve deeper.</option></select>"), 1, "FAIL text-1@2");
R("adjacent textareas, no whitespace", H("<textarea>Open</textarea><textarea>Delve deeper.</textarea>"), 1, "FAIL text-1@1");
R("control: plain adjacent buttons pass", H("<button>Open</button><button>Close</button>"), 0, "none");
R("resolved reference label [TODO]", chk("docs", "The [TODO][queue] is where Jo keeps the jobs for the overnight shift.\n\n[queue]: /shift/tasks"), 0, "none");
R("control: bare [TODO] FAILs", chk("docs", "The [TODO] is where Jo keeps the jobs for the overnight shift."), 1, "FAIL text-79@1");
R("control: unresolved [TODO][nope] FAILs", chk("docs", "The [TODO][nope] is where Jo keeps the jobs for the overnight shift."), 1, "FAIL text-79@1");
R("control: `[TODO]` in code FAILs", chk("docs", "The `[TODO]` is where Jo keeps the jobs for the overnight shift."), 1, "FAIL text-79@1");
R("human I don't have real-time access (email): WARN", chk("email", "I don't have real-time access to the freezer log. Mo's reading at 8:10 was −18 °C. Can you send yours before lunch?"), 0, "WARN text-43b@1", "!FAIL text-43@1");
R("control: AI self-reference still FAILs", chk("email", "As an AI language model, I don't have real-time access to the freezer log."), 1, "FAIL text-43@1");
R("parts list: repeated two-word opener is a WARN", chk("listing", "- Solid brass knob\n- Solid brass escutcheon\n- Solid brass screws\nThe spindle is 7 mm square."), 0, "WARN text-r2-90@1", "!FAIL text-r2-90@1");
R("control: distinct openers pass", chk("listing", "- Brass knob\n- Steel plate\n- Oak block\nThe spindle is 7 mm square."), 0, "none");
{ const q = (n) => 'Maria said: “Delve deeper. ' + "We spent the morning looking at the old roof and then went home for lunch. ".repeat(n) + "”\n\nThe board voted at noon.";
  R("long attributed quote (4 repeats) is exempt like the short one", chk("article", q(4)), 0, "!FAIL text-1@1");
  R("control: short attributed quote (3 repeats)", chk("article", q(3)), 0, "!FAIL text-1@1");
  R("control: the same long text without attribution FAILs", chk("article", q(4).replace("Maria said: ", "")), 1, "FAIL text-1@1"); }
R("literal historical age: WARN", chk("article", "The trench cuts through a layer of ash. It formed in an age of volcanic eruptions, when most of the valley floor was still underwater."), 0, "WARN text-7b@1", "!FAIL text-7@1");
R("control: stock opener still FAILs", chk("article", "In today's fast-paced world, the pier is open."), 1, "FAIL text-7@1");
R("punctuation-only heading in a ticket FAILs", chk("ticket", "# ?"), 1, "FAIL text-27@1");
R("control: plain ticket passes", chk("ticket", "?"), 0, "none");
R("control: the same heading in an article is allowed", chk("article", "# ?"), 0, "!FAIL text-27@1");

// ---- group 17 ----
R("inline <strong> around AI self-reference FAILs", chk("article", "As an <strong>AI language model</strong>, I can help."), 1, "FAIL text-43@1");
R("control: the plain wording FAILs the same", chk("article", "As an AI language model, I can help."), 1, "FAIL text-43@1");
R("control: an inline tag around ordinary words passes", chk("article", "As an <strong>old sailor</strong>, I can help."), 0, "none");
R("literal 'Buckle up.' is a non-density WARN", chk("script", "Buckle up. That lap belt’s stiff, so give it a tug before we leave the yard."), 0, "WARN text-8c@1", "!FAIL text-8@1", "!text-density");
R("literal 'dive deep' is a non-density WARN", chk("article", "They dive deep for the green clay. On Friday I watched Jules come up with a fistful and tip it into a blue bucket."), 0, "WARN text-8c@1", "!FAIL text-8@1", "!text-density");
R("control: 'let’s dive in' still FAILs", chk("article", "Let’s dive in. The pier is open."), 1, "FAIL text-8@1");
R("control: 'dive into the world of' still FAILs", chk("article", "Dive into the world of piers. The pier is open."), 1, "FAIL text-8@1");
R("email: plain 'Absolutely!' reply is a non-density WARN", chk("email", "Absolutely! I can feed Puck on Friday. Leave the tin opener out this time; the one in my bag snapped."), 0, "WARN text-46@1", "!FAIL text-46@1", "!text-density");
R("ticket: a WARN", chk("ticket", "Absolutely! I can feed Puck on Friday."), 0, "WARN text-46@1");
R("control: article FAILs", chk("article", "Absolutely! I can feed Puck on Friday. Leave the tin opener out this time; the one in my bag snapped."), 1, "FAIL text-46@1");
R("control: 'You're absolutely right' still FAILs outside email and ticket (downgrades it there)", chk("article", "You’re absolutely right, the tin opener snapped."), 1, "FAIL text-46@1");
R("'Thanks to ...' sentence still lets the sourced quote be exempt", chk("article", "Thanks to a grant from Leeds, the lift is open.\n\nDana said:\n“Delve deeper into the numbers.”"), 0, "!FAIL text-1@4");
R("control: a plain sentence, same result", chk("article", "A grant from Leeds paid for the lift.\n\nDana said:\n“Delve deeper into the numbers.”"), 0, "none");
R("control: a lone 'Thanks.' line is still a sign-off, the quote is scanned", chk("article", "Dana said:\n“Delve deeper into the numbers.”\n\nThanks."), 1, "FAIL text-1@2");

// ---- group 18 ----
R("bracketed inline destination FAILs", chk("docs", "[Calibration](/calibration/[TODO])"), 1, "FAIL text-79@1");
R("bracketed reference destination FAILs at the definition line", chk("docs", "[Calibration][id]\n\n[id]: /calibration/[TODO]"), 1, "FAIL text-79@3");
R("control: a resolved [TODO] label still PASSes", chk("docs", "[TODO][id]\n\n[id]: /calibration/overview"), 0, "none");
R("control: a shortcut label naming a definition PASSes", chk("docs", "See [TODO] for the steps.\n\n[TODO]: /calibration/overview"), 0, "none");
R("control: a bare URL with a placeholder still FAILs", chk("docs", "Open https://example.org/calibration/[TODO]"), 1, "FAIL text-79@1");
R("<dl> term and description do not fuse", chk("article", "<dl><dt>Method</dt><dd>Delve deeper.</dd></dl>", ".html"), 1, "FAIL text-1@1");
R("control: a plain <dl> passes", chk("article", "<dl><dt>Method</dt><dd>Plain steel.</dd></dl>", ".html"), 0, "none");
R("'Order now by phone' is a non-density WARN, not a FAIL", chk("listing", "Order now by phone on 01632 960 123. We cut the cedar to length while you wait."), 0, "WARN text-r2-cta-buy@1", "!FAIL text-r2-cta-buy@1");
R("control: a standalone 'Order now.' still FAILs", chk("listing", "Order now. We cut the cedar to length while you wait."), 1, "FAIL text-r2-cta-buy@1");
R("mid-sentence 'make no mistake about the date' is a WARN", chk("article", "The notary said to make no mistake about the date: the lease ends on July 3, not August 3. I checked the copy in the drawer."), 0, "WARN text-9w@1", "!FAIL text-9@1");
R("control: sentence-start 'Make no mistake,' still FAILs", chk("article", "The lease ends on July 3. Make no mistake, the date matters."), 1, "FAIL text-9@1");
R("heading 'Challenges and futureproofing' passes", chk("article", "## Challenges and futureproofing\n\nTom changed the fuse at 8:40."), 0, "none");
R("control: heading 'Challenges and future' still FAILs", chk("article", "## Challenges and future\n\nTom changed the fuse at 8:40."), 1, "FAIL text-32@1");
R("control: heading 'Future outlook ##' (closing hashes) still FAILs", chk("article", "## Future outlook ##\n\nTom changed the fuse at 8:40."), 1, "FAIL text-32@1");

// ---- group 19 ----
const PQ = "What makes the joint work is the pin.";
R("overlapping WARN (quietly) no longer hides the repeat FAIL", chk("article", `${PQ} What makes the motor run quietly is the rubber mount.`), 1, "FAIL text-r2-73@1", "!WARN text-r2-73@1");
R("control: without 'quietly' both FAIL", chk("article", `${PQ} What makes the motor run is the rubber mount.`), 1, "FAIL text-r2-73@1");
R("control: one pseudo-cleft stays a WARN", chk("article", `${PQ} The motor runs on rubber mounts.`), 0, "WARN text-r2-73@1", "!FAIL text-r2-73@1");
R("r2-78 once WARN", chk("article", "Garden notes\n\n" + "The beds sit by the fence. ".repeat(20) + "\n\nHere are three reasons the beds fail."), 0, "WARN text-r2-78@5");
R("r2-78 twice FAIL", chk("article", "Garden notes\n\n" + "The beds sit by the fence. ".repeat(20) + "\n\nHere are three reasons the beds fail. Here are two ways to fix them."), 1, "FAIL text-r2-78@5");
R("HTML source wrap with trailing spaces does not hide 'As an AI language model'", chk("article", "<p>As an  \nAI language model, I can help.</p>", ".html"), 1, "FAIL text-43@1");
R("control: the same sentence on one line FAILs too", chk("article", "<p>As an AI language model, I can help.</p>", ".html"), 1, "FAIL text-43@1");
R("control: a Markdown hard break still splits a phrase in .md", chk("article", "As an  \nAI language model, I can help.", ".md"), 0, "none");
R("<main>/<aside> do not fuse words", chk("article", "<main>Details</main><aside>Delve deeper.</aside>", ".html"), 1, "FAIL text-1@1");
R("<header>/<footer> do not fuse words", chk("article", "<header>Details</header><footer>Delve deeper.</footer>", ".html"), 1, "FAIL text-1@1");
R("<figure>/<figcaption> do not fuse words", chk("article", "<figure>Photo</figure><figcaption>Delve deeper.</figcaption>", ".html"), 1, "FAIL text-1@1");
R("control: plain <aside> passes", chk("article", "<main>Details</main><aside>Plain steel.</aside>", ".html"), 0, "none");
R("attribution on the preceding line no longer erases the earlier sentence", chk("article", "The board voted at noon. Maria said:\n“Delve deeper into the numbers.”"), 0, "none");
R("control: lone attribution, quote is the submission, scanned", chk("article", "Maria said:\n“Delve deeper into the numbers.”"), 1, "FAIL text-1@2");
R("blockquote with a same-line sentence before the attribution", chk("article", "The board voted at noon. Maria said:\n> Delve deeper into the numbers."), 0, "none");
R("control: unattributed blockquote still FAILs", chk("article", "The board voted at noon.\n\n> Delve deeper into the numbers."), 1, "FAIL text-1@3");
R("'In today's Everest briefing' passes", chk("article", "In today's Everest briefing, Dorje read out the wind figures at 6."), 0, "none");
R("'In today's digitalis trial' passes", chk("article", "In today's digitalis trial, Ward 6 drew blood at 9 and again at noon."), 0, "none");
R("control: 'In today's digital age' still FAILs", chk("article", "In today's digital age, Ward 6 drew blood at 9."), 1, "FAIL text-7@1");
R("control: 'In today's ever-changing' still FAILs", chk("article", "In today's ever-changing market, Ward 6 drew blood at 9."), 1, "FAIL text-7@1");
R("literal 'leave a full stop.' passes", chk("article", "Keep the recorder running. If a word disappears under the bus noise, leave a full stop. We can patch it from the other tape."), 0, "none");
R("control: a standalone 'Full stop.' closer still FAILs (rule 24)", chk("article", "The bridge is open.\nFull stop."), 1, "FAIL text-24@2");
R("indented code is not prose", chk("docs", "Paste this command into the terminal.\n\n    echo Delve deeper."), 0, "none");
R("control: the same words as a paragraph FAIL", chk("docs", "Paste this command into the terminal.\n\nDelve deeper."), 1, "FAIL text-1@3");
R("control: an indented line right after a paragraph is a continuation, scanned", chk("docs", "Paste this command into the terminal.\n    Delve deeper."), 1, "FAIL text-1@2");
R("zero-tolerance rules still read indented code", chk("docs", "Paste this command into the terminal.\n\n    as an AI language model"), 1, "FAIL text-43@3");
R("a list-item continuation is not code and is scanned", chk("docs", "- Run it.\n\n    Delve deeper into the numbers."), 1, "FAIL text-1@3");
R("control: a code-only submission is scanned as copy", chk("docs", "    Delve deeper."), 1, "FAIL text-1@1");
R("control: --code-only keeps it masked", chk("docs", "    Delve deeper.", "", ["--code-only"]), 0, "none");
R("subtitles: repeat escalation still runs", chk("script", "1\n00:00:01,000 --> 00:00:05,000\nWhat makes the joint work is the pin. What makes the motor run is the rubber mount.", ".srt"), 1, "FAIL text-r2-73@3");

// ---- group 20 ----
R("sentence starting 'By' keeps the quote exemption", chk("article", "By noon, the crew had cleared the road.\n\nMara said: “Delve deeper.”"), 0, "none");
R("control: same sentence in the other order", chk("article", "The crew had cleared the road by noon.\n\nMara said: “Delve deeper.”"), 0, "none");
R("control: a lone 'By Name' footer is a credit, quote scanned", chk("article", "Mara said: “Delve deeper.”\n\nBy Mara Lopez"), 1, "FAIL text-1@1");
R("'unlock the power switch' passes", chk("listing", "Turn the small key to unlock the power switch before plugging the lathe in."), 0, "none");
R("'unlock the powerful deadbolt' passes", chk("listing", "Turn the key to unlock the powerful deadbolt."), 0, "none");
R("control: 'Unlock your full potential' FAILs", chk("listing", "Unlock your full potential with this planner."), 1, "FAIL text-7@1");
R("control: 'unlock the power of' FAILs", chk("listing", "Unlock the power of this planner."), 1, "FAIL text-7@1");
R("concrete reminder 'important to mention' is a WARN, not a FAIL", chk("email", "Mina, it’s important to mention the penicillin allergy when you ring Dr Patel. The last form still says none."), 0, "WARN text-38c@1", "!FAIL text-38@1");
R("control: 'important to note' still FAILs", chk("email", "Mina, it’s important to note the penicillin allergy when you ring Dr Patel."), 1, "FAIL text-38@1");
R("'#' then a 'Conclusion' line is not a heading", chk("article", "#\nConclusion"), 0, "none");
R("'######' then 'Future outlook' is not a heading", chk("article", "######\nFuture outlook"), 0, "none");
R("'###Conclusion' (no space) is not a heading", chk("article", "###Conclusion"), 0, "none");
R("control: '# Conclusion' on its own line FAILs", chk("article", "The pier opens at nine.\n\n# Conclusion\n\nThe pier is shut."), 1, "FAIL text-31@3");
R("control: '## Future outlook' FAILs", chk("article", "The pier opens at nine.\n\n## Future outlook\n\nThe pier is shut."), 1, "FAIL text-32@3");
R("'__strong__' in a listing FAILs", chk("listing", "__Blue enamel__ bowl, 18 cm across."), 1, "FAIL text-53@1");
R("'_emphasis_' in an email FAILs", chk("email", "Use _the side door_ after 6."), 1, "FAIL text-53@1");
R("'*emphasis*' in an email FAILs", chk("email", "Use *the side door* after 6."), 1, "FAIL text-53@1");
R("wording inside the span is still checked", chk("listing", "__Delve deeper__ into the bowl."), 1, "FAIL text-53@1", "FAIL text-1@1");
R("control: snake_case identifier passes", chk("email", "Rename the field to user_first_name before 6."), 0, "none");
R("control: file_names with underscores pass", chk("email", "Send the scan as ward_6_rota_final.pdf by noon."), 0, "none");
R("control: a URL with underscores passes", chk("email", "The map is at https://example.org/_maps_/ward_6/ today."), 0, "none");
R("control: spaced asterisks (arithmetic) pass", chk("email", "The total is 4 * 3 * 2 plates."), 0, "none");
R("control: '_emphasis_' in an md-rendering channel (docs) passes", chk("docs", "Use _the side door_ after 6."), 0, "none");
R("mutation case: 'Conclusion' heading is found only through `head`", chk("article", "## Conclusion"), 1, "FAIL text-31@1");
R("mutation case: 'possibly' is a WARN only through `hitLv`", chk("article", "The caller may possibly see two receipts."), 0, "WARN text-40@1");
R("control: 'potentially' stays a FAIL", chk("article", "The caller may potentially see two receipts."), 1, "FAIL text-40@1");
R("mutation case: period-separated 'not just' is a WARN in an article through `hitLv`", chk("article", "It's not just a ferry. It's the 1998 hull."), 0, "WARN text-13@1");
R("control: the same text in a listing FAILs", chk("listing", "It's not just a ferry. It's the 1998 hull."), 1, "FAIL text-13@1");
R("mutation case: 'Would you like me to' is a WARN in email through `hitLv`", chk("email", "Would you like me to bring the ladder?"), 0, "WARN text-46@1");
R("control: the same text in an article FAILs", chk("article", "Would you like me to bring the ladder?"), 1, "FAIL text-46@1");
R("mutation case: a figure after 'It's' downgrades r2-72 to WARN through `hitLv`", chk("article", "The cause isn't luck. It's the 1998 hull."), 0, "WARN text-r2-72@1");
R("control: no figure, r2-72 FAILs", chk("article", "The cause isn't luck. It's the hull."), 1, "FAIL text-r2-72@1");
R("mutation case: 'Order now by phone.' is a WARN in a listing through `hitLv`", chk("listing", "Order now by phone."), 0, "WARN text-r2-cta-buy@1");
R("control: bare 'Order now.' FAILs in a listing", chk("listing", "Order now."), 1, "FAIL text-r2-cta-buy@1");

R("'elevate yourself' is not the rule-7 FAIL", chk("docs", "If you're under 160 cm, elevate yourself on the 10 cm step before checking the sight glass."), 0, "WARN text-4@1");
R("control: 'Elevate your workspace' FAILs", chk("docs", "Elevate your workspace with this desk."), 1, "FAIL text-7@1");
R("'Video from ...' sentence keeps the quote exemption", chk("article", "Video from the depot shows two trucks leaving at six.\n\nMara said: “Delve deeper into the numbers.”"), 0, "none");
R("'Source water ...' sentence keeps the quote exemption", chk("article", "Source water comes from an old well behind the depot.\n\nMara said: “Delve deeper into the numbers.”"), 0, "none");
R("control: 'Video: Mara Lopez' is a credit, not prose", chk("article", "Video: Mara Lopez\n\nMara said: “Delve deeper into the numbers.”"), 1, "FAIL text-1@3");
R("control: 'Source: Town Clerk' is a credit, not prose", chk("article", "Source: Town Clerk\n\nMara said: “Delve deeper into the numbers.”"), 1, "FAIL text-1@3");
R("'  ## Final verdict' (indented ATX) FAILs", chk("article", "Yasmin wrote the tag on the box.\n\n  ## Final verdict"), 1, "FAIL text-31@3");
R("'#Final verdict' (no space) is not a heading", chk("article", "Yasmin wrote the tag on the box.\n\n#Final verdict"), 0, "none");
R("seven hashes are not a heading", chk("article", "Yasmin wrote the tag on the box.\n\n####### Final verdict"), 0, "none");
R("control: '## Final verdict' FAILs", chk("article", "Yasmin wrote the tag on the box.\n\n## Final verdict"), 1, "FAIL text-31@3");

R("'experience there' is not the listing filler FAIL", chk("listing", "Used copy of My First Year Behind the Counter. The author writes about her experience there between April and October 1978. Coffee ring on page 12."), 0, "none");
R("control: 'experience crystal-clear' FAILs in a listing", chk("listing", "Experience crystal-clear detail on the lamp."), 1, "FAIL text-r2-list-fx@1");
R("control: 'experience the quiet' FAILs in a listing", chk("listing", "Sit back and experience the quiet of the chair."), 1, "FAIL text-r2-list-fx@1");
R("'whether you’re home or not' passes", chk("email", "Subject: Wednesday meter reading\nCan you tell me whether you’re home or not on Wednesday? The gas reader said she’ll be at number 17 between noon and two."), 0, "none");
R("control: 'whether you’re walking or riding' FAILs in email", chk("email", "Whether you’re walking or riding, the pier is open."), 1, "FAIL text-r2-whether@1");
R("imperative script with few uncontracted forms is not a contraction FAIL", chk("script", "If the shell cracks before the white sets, fish the egg out with a spoon and put it in a cup. Leave the other eggs in the pot. When the timer rings, drain the pot in the sink and run cold water over the eggs for a minute. Tap each egg on the side of the sink to break the shell. Start peeling at the wide end, where there is usually a pocket of air under the shell. Pat the eggs dry before putting them on the plate."), 0, "!FAIL text-r2-83@1");
R("control: script with many uncontracted forms FAILs r2-83", chk("script", "It is a long pier and we are going to walk it today. You are not going to like the wind, and there is no shelter. We do not stop at the café. They are open late but it is cold, so we are going straight on. That is the plan and I am sticking to it. There is a bench at the end, and you will see the whole bay from there. We will be back by four. It is not far, and there is time. You are free to stop. We are not in a rush. I am happy to wait."), 1, "FAIL text-r2-83@1");
R("'I’ll be honest' in a personal email is a WARN", chk("email", "Subject: Jonah’s pickup\nI’ll be honest, I forgot he finishes at 3 on Tuesdays. Can you get him at the west door? His spare hat’s in my car."), 0, "WARN text-73@2", "!FAIL text-73@2");
R("control: 'Let’s be honest' still FAILs in email", chk("email", "Subject: Jonah’s pickup\nLet’s be honest, I forgot he finishes at 3 on Tuesdays."), 1, "FAIL text-73@2");
R("control: 'I’ll be honest' FAILs in a caption", chk("caption", "I’ll be honest, the pier was shut."), 1, "FAIL text-73@1");
R("'Best of all, ...' is prose, so the attributed quote stays exempt", chk("article", "Mae said: “Delve deeper into the clay until you hit the pipe.”\n\nBest of all, the tap worked again by six."), 0, "none");
R("control: a bare 'Best,' sign-off is not prose, so the quote is scanned", chk("article", "Mae said: “Delve deeper into the clay until you hit the pipe.”\n\nBest,"), 1, "FAIL text-1@1");
R("control: 'Best, Mara' sign-off is not prose", chk("article", "Mae said: “Delve deeper into the clay until you hit the pipe.”\n\nBest, Mara"), 1, "FAIL text-1@1");
R("text-70 is a WARN, not zero tolerance", chk("article", "The secret: it opens from the back."), 0, "WARN text-70@1");
R("a quoted 'The secret:' is exempt", chk("article", "Mara said: “The secret: it opens from the back.”\n\nThe board adjourned at noon."), 0, "none");
R("caption control passes", chk("caption", "Mum on West Sands in August 1986. That yellow flask leaked all the way home."), 0, "none");

R("title then body: 'As an AI language model' in the body FAILs", chk("article", "<html><head><title>Stockroom</title></head><body>As an AI language model, I can help.</body></html>", ".html"), 1, "FAIL text-43@1");
R("control: a <p> around the body copy FAILs the same", chk("article", "<html><head><title>Stockroom</title></head><body><p>As an AI language model, I can help.</p></body></html>", ".html"), 1, "FAIL text-43@1");
R("control: plain title and body pass", chk("article", "<html><head><title>Stockroom</title></head><body>The shelf is by the door.</body></html>", ".html"), 0, "none");
R("factual 'not only did ... but' personal email is a WARN", chk("email", "Subject: Ferry pass\nHi Mo, not only did the machine take my £2, but it printed a receipt for the person ahead of me. Mine ends in 047."), 0, "WARN text-13b@2", "!FAIL text-13b@2");
R("control: the same form FAILs in a social post", chk("social", "We not only fixed the roof but also painted the shed."), 1, "FAIL text-13b@1");
R("control: ticket is a WARN too", chk("ticket", "Not only did the label jam, but the printer restarted twice."), 0, "WARN text-13b@1");
R("HTML ticket text starting with '#' is not a heading", chk("ticket", "<p># 31 is boxed and ready.</p>", ".html"), 0, "none");
R("control: a real <h2> in a ticket FAILs", chk("ticket", "<h2>Boxed</h2><p>Ready.</p>", ".html"), 1, "FAIL text-27@1");
R("control: Markdown '# heading' in a ticket still FAILs", chk("ticket", "# Boxed\nReady."), 1, "FAIL text-27@1");

// ---- performance: 100 KB in under 2 s ----
{ const big = "The ferry leaves at 9 and returns at 4, and we usually walk the long way round. ".repeat(1400), bp = join(tmp, "big.txt"); writeFileSync(bp, big);
  const t0 = Date.now(), r = spawnSync(process.execPath, [join(D, "check.mjs"), bp], { encoding: "utf8" }), ms = Date.now() - t0;
  A("perf 100 KB under 2 s, exit 0", r.status === 0 && ms < 2000, `${(big.length / 1024) | 0} KB, ${ms} ms, exit ${r.status}`); }

// ---- group 24 ----
const BQ24 = "Maria said:\n> Delve deeper into the minutes.\n\n";
R("bolded independent sentence after an attributed quote keeps the quote exempt", chk("article", BQ24 + "**The discussion is now over.**"), 0, "none");
R("control: plain sentence, same", chk("article", BQ24 + "The discussion is now over."), 0, "none");
R("control: quote alone is scanned", chk("article", "Maria said:\n> Delve deeper into the minutes."), 1, "FAIL text-1@2");
R("literal '# ' after an inline tag in HTML is not a heading", chk("caption", "<p> <span># 4 is mine. Ellis took # 8.</span></p>", ".html"), 0, "none");
R("control: a real <h2> in a caption FAILs", chk("caption", "<h2>Pickup</h2>", ".html"), 1, "FAIL text-27@1");
R("docs: robust + seamless give WARNs but no density FAIL", chk("docs", "Set robust to true for the fit. The seam is open; if you need a seamless join, overlap the ends by 3 mm."), 0, "WARN text-3@1", "!text-density");
R("control: the same pair still density-FAILs in a listing", chk("listing", "Set robust to true for the fit. The seam is open; if you need a seamless join, overlap the ends by 3 mm."), 1, "FAIL text-density@1");
R("article: 'In the world of insurance' is a WARN, not a FAIL", chk("article", "In the world of insurance, the shed counts as a separate building. Mine burned down on 4 May. The adjuster measured the slab and left before lunch."), 0, "WARN text-5c@1", "!FAIL text-5@1");
R("control: 'in the realm of' still FAILs", chk("article", "In the realm of insurance, the shed counts as a separate building. Mine burned down on 4 May."), 1, "FAIL text-5@1");
R("docs: three full-sentence bold bullets with digits are not exempt", chk("docs", "- **North:** Q2 draws 4 amps.\n- **South:** Q3 trips at noon.\n- **West:** Q4 feeds the lift."), 1, "FAIL text-28@1");
R("control: short fragments with a digit stay exempt", chk("docs", "- **Voltage:** 12 V\n- **Current:** 4 A\n- **Fuse:** T2 type"), 0, "WARN text-28@1");
R("script: no contraction opportunities is a WARN only", chk("script", "At seven the bell rings above the ticket window. ".repeat(10)), 0, "WARN text-r2-83@1", "!FAIL text-r2-83@1");
R("control: with 3+ contraction opportunities it FAILs", chk("script", "It is seven and we do not wait. The bell is above the ticket window and they are not late. ".repeat(6)), 1, "FAIL text-r2-83@1");

// ---- group 25 ----
R("'tomorrow' is not the rule 46 phrase", chk("article", "“Would you like me tomorrow or Wednesday?” I asked. We settled on Wednesday at ten."), 0, "none");
R("control: 'Would you like me to bring it?' still FAILs", chk("article", "Would you like me to bring it?"), 1, "FAIL text-46@1");
R("docs: 'the text in cell B2' is a spreadsheet instruction", chk("docs", "Set the column width based on the text in cell B2. C2 contains the date."), 0, "none");
R("control: 'Based on the text provided' still FAILs", chk("docs", "Based on the text provided, the pier is open."), 1, "FAIL text-r2-70@1");
R("listing: a bulleted hype opener FAILs", chk("listing", "- Discover the lamp."), 1, "FAIL text-r2-listing-hype@1");
R("control: the plain line FAILs", chk("listing", "Discover the lamp."), 1, "FAIL text-r2-listing-hype@1");
R("control: 'Discovery of the lamp' is ordinary", chk("listing", "- Discovered in 1998, the lamp has a brass base."), 0, "!text-r2-listing-hype");
R("a linked independent sentence keeps the attributed quote exempt", chk("article", "Maria said:\n> Delve deeper into the minutes.\n\n[The discussion is now over.](/minutes)"), 0, "none");
R("control: the same sentence unlinked", chk("article", "Maria said:\n> Delve deeper into the minutes.\n\nThe discussion is now over."), 0, "none");
R("control: a link with no prose leaves the quote scanned", chk("article", "Maria said:\n> Delve deeper into the minutes.\n\n[Minutes](/minutes)"), 1, "FAIL text-1@2");
R("--code-only with prose around the fence is a usage error", chk("article", "Okay.\n```\nDelve deeper.\n```\nFine.", "", ["--code-only"]), 2, "err:--code-only");
R("control: a lone closed fence is accepted", chk("article", "```\nDelve deeper.\n```", "", ["--code-only"]), 0, "none");
R("control: surrounding blank lines are fine", chk("article", "\n```\nDelve deeper.\n```\n\n", "", ["--code-only"]), 0, "none");
R("control: without the flag the short-prose fallback scans the fence", chk("article", "Okay.\n```\nDelve deeper.\n```\nFine."), 1, "FAIL text-1@3");
R("unterminated directive on the last line is malformed", chk("article", "A rain barrel.\n<!-- no-ai-writing: off"), 2, "err:malformed");
R("same with --allow-exempt", chk("article", "A rain barrel.\n<!-- no-ai-writing: off", "", ["--allow-exempt"]), 2, "err:malformed no-ai-writing marker");
R("error names line 2", chk("article", "A rain barrel.\n<!-- no-ai-writing: off"), 2, "err::2");
R("control: a proper off/on pair still works with --allow-exempt", chk("docs", `${OFF}\nDelve deeper.\n${ON}`, "", ["--allow-exempt"]), 0, "WARN text-exempt@1");

// ---- group 26 ----
R("literal 'Did you know <person>?' is a WARN, not a FAIL", chk("article", "Did you know Ada before she moved to Leeds? I met her in 1998 at the tyre shop on Kirkstall Road."), 0, "WARN text-r2-82@1", "!FAIL text-r2-82", "what:text-r2-82@1=did you know ada before she moved to leeds?");
R("the match ends at the question mark, on its source line", chk("article", "# Shop\n\nDid you know old floor paint can hide a date stamp? We found one."), 0, "WARN text-r2-82@3", "what:text-r2-82@3=did you know old floor paint can hide a date stamp?");
R("control: 'Ever wondered' still FAILs", chk("article", "Ever wondered why the pier is shut? It closes at six."), 1, "FAIL text-r2-82@1");
R("control: 'What if I told you' still FAILs", chk("article", "What if I told you the pier is shut? It closes at six."), 1, "FAIL text-r2-82@1");
R("'>5 mm' measurement in a caption is not a blockquote", chk("caption", "The same fault showed up on racks 2 and 4.\n\n>5 mm on the left side."), 0, "!text-53");
R("'> 12.5 kg' with a space is not a blockquote", chk("caption", "Load test.\n\n> 12.5 kg on the left hook."), 0, "!text-53");
R("control: an ordinary blockquote still FAILs", chk("caption", "Notes from the shop.\n\n> Open the hatch"), 1, "FAIL text-53@3");
R("control: '>5 mmx' (not a unit) is still a blockquote", chk("caption", "Notes from the shop.\n\n>5 mmx on the left side."), 1, "FAIL text-53@3");
R("control: a quote starting with a number but no unit still FAILs", chk("caption", "Notes from the shop.\n\n> 5 racks failed."), 1, "FAIL text-53@3");
R("four hashtags alone on a line warn on that line with all four in the match", chk("caption", "Plum jam cooling on the sill.\n#jam #plums #preserves #summer"), 0, "WARN text-r2-hashtags@2", "what:text-r2-hashtags@2=#jam #plums #preserves #summer");
R("control: four tags after prose, same line", chk("caption", "Plum jam cooling on the sill. #jam #plums #preserves #summer"), 0, "WARN text-r2-hashtags@1");
R("five tags alone on a line list all five", chk("caption", "Plum jam.\n#jam #plums #preserves #summer #sill"), 0, "WARN text-r2-hashtags@2", "what:text-r2-hashtags@2=#jam #plums #preserves #summer #sill");
R("control: six tags still FAIL via the separate rule", chk("caption", "Plum jam.\n#jam #plums #preserves #summer #sill #fruit"), 1, "FAIL text-r2-hashtags5@2");
R("control: three tags on a line do not warn", chk("caption", "Plum jam.\n#jam #plums #preserves"), 0, "!text-r2-hashtags");
R("lower-case/no-space marker variant is accepted", chk("docs", "<!--no-ai-writing:OFF-->\nDelve deeper.\n<!--\tno-ai-writing:\ton\t-->", "", ["--allow-exempt"]), 0, "WARN text-exempt@1", "!text-1");
R("mixed-case variant is accepted", chk("docs", "<!-- no-ai-writing:off -->\nDelve deeper.\n<!-- no-ai-writing:ON -->", "", ["--allow-exempt"]), 0, "WARN text-exempt@1", "!text-1");
R("control: an invalid value still exits 2", chk("docs", "<!-- no-ai-writing: of -->\nDelve deeper.", "", ["--allow-exempt"]), 2, "err:malformed");
R("the diagnostic states the accepted syntax", chk("docs", "<!-- no-ai-writing: of -->\nDelve deeper.", "", ["--allow-exempt"]), 2, "err:any letter case");

// ---- group 27 ----
R("an invisible reference definition does not rescue the fence", chk("docs", "```\nDelve deeper.\n```\n\n[ref]: https://example.com/manual"), 1, "FAIL text-1@2");
R("control: without the definition", chk("docs", "```\nDelve deeper.\n```"), 1, "FAIL text-1@2");
R("control: --code-only keeps a lone fence masked", chk("docs", "```\nDelve deeper.\n```", "", ["--code-only"]), 0, "none");
R("control: real prose outside the fence keeps the code masked", chk("docs", "Run the import first and then check the totals.\n\n```\nDelve deeper.\n```\n\n[ref]: https://example.com/manual"), 0, "!text-1");
R("AUDIT_INSERT_ROW is an identifier", chk("docs", "Run `AUDIT_INSERT_ROW` after the import. It writes the event ID to column 6."), 0, "!text-55");
R("SQL_PASTE_BUFFER is an identifier", chk("docs", "Set `SQL_PASTE_BUFFER` to 4 before the import."), 0, "!text-55");
R("control: standalone INSERT_NAME still FAILs", chk("docs", "Dear INSERT_NAME, the pier is shut."), 1, "FAIL text-55@1");
R("control: standalone PASTE_LINK in code still FAILs", chk("docs", "Open the page:\n\n`PASTE_LINK`"), 1, "FAIL text-55@3");
R("quoted connectors count like unquoted ones", chk("article", "“Moreover, the panel was hot. Moreover, the fuse had blown. Moreover, the crew had left.”"), 1, "FAIL text-11@1");
R("control: the unquoted version", chk("article", "Moreover, the panel was hot. Moreover, the fuse had blown. Moreover, the crew had left."), 1, "FAIL text-11@1");
R("control: one connector does not fail", chk("article", "“Moreover, the panel was hot. The fuse had blown. The crew had left.”"), 0, "!text-11");
R("a mid-article 'Final verdict' heading is ordinary", chk("article", "On remand, the judge addressed two questions.\n\n## Final verdict\n\nThe jury acquitted Bell on both counts.\n\n## Court costs\n\nThe clerk refunded Bell’s $50 deposit."), 0, "!text-31");
R("control: a closing 'Final verdict' heading FAILs on its line", chk("article", "The pump ran for two hours.\n\n## Final verdict\n\nIt works."), 1, "FAIL text-31@3");
R("control: a closing Setext 'Final verdict' FAILs", chk("article", "The pump ran for two hours.\n\nFinal verdict\n-------------\n\nIt works."), 1, "FAIL text-31@3");
R("a dash alone on a line in a ticket is still a dash", chk("ticket", "Pump 3 held at 8 psi.\n—\nI left the gauge beside the panel."), 1, "FAIL text-19@2");
R("control: an inline spaced em dash FAILs", chk("ticket", "Pump 3 held at 8 psi — retest at noon."), 1, "FAIL text-19@1");
R("a dash alone on a line in a caption is still a dash", chk("caption", "Pump 3 held at 8 psi.\n—\nI left the gauge beside the panel."), 1, "FAIL text-19@2");
R("control: social inline dash FAILs", chk("social", "Pump 3 held at 8 psi — retest at noon."), 1, "FAIL text-19@1");
R("a specific personal message is not a chatbot sign-off", chk("email", "Marta, I hope this helps you find your dog. His collar was on the bench outside 44 Bond St."), 0, "!text-46");
R("control: 'I hope this helps.' FAILs", chk("email", "Marta, the key is under the mat. I hope this helps."), 1, "FAIL text-46@1");
R("control: 'I hope this helps!' at a line end FAILs", chk("email", "The key is under the mat.\nI hope this helps!\nSam"), 1, "FAIL text-46@2");
R("control: 'I hope this finds you well' FAILs", chk("email", "Marta, I hope this finds you well. The key is under the mat."), 1, "FAIL text-46@1");

// ---- group 28 ----
R("a quoted engagement-bait closer FAILs like the bare one", chk("social", "“Thoughts?”"), 1, "exact:FAIL text-r2-89@1");
R("control: the bare closer", chk("social", "Thoughts?"), 1, "exact:FAIL text-r2-89@1");
R("straight-quoted full stop FAILs", chk("article", "\"Full stop.\""), 1, "exact:FAIL text-24@1");
R("control: the bare full stop", chk("article", "Full stop."), 1, "exact:FAIL text-24@1");
R("quoted closer on line 2 keeps its line", chk("caption", "Notes from the shop.\n“That’s it.”"), 0, "exact:WARN text-24b@2");
R("control: a quote that only starts with the words is not a closer", chk("article", "“Full stop at the pier,” said Ana, and she left."), 0, "!text-24");
R("email: a personal correction is a non-density warning", chk("email", "You’re absolutely right, Jin. I looked at the wrong calendar. Mae’s recital is on the 18th."), 0, "exact:WARN text-46@1");
R("ticket: the same downgrade", chk("ticket", "You’re absolutely right, Jin. I looked at the wrong calendar. Mae’s recital is on the 18th."), 0, "exact:WARN text-46@1");
R("control: article still FAILs", chk("article", "You’re absolutely right, Jin. I looked at the wrong calendar. Mae’s recital is on the 18th."), 1, "FAIL text-46@1");
R("control: 'I hope this helps.' still FAILs in email", chk("email", "The key is under the mat. I hope this helps."), 1, "FAIL text-46@1");
R("listing: a concrete list of uses is a warning", chk("listing", "Oak boot tray, 68 by 35 cm. Perfect for boots, skates, and shoes. I left the knot at the left end unfilled."), 0, "exact:WARN text-r2-list-fx3@1");
R("control: other listing filler still FAILs", chk("listing", "Oak boot tray, 68 by 35 cm. Ergonomically designed. I left the knot at the left end unfilled."), 1, "FAIL text-r2-list-fx@1");
R("control: the 'hassle-free experience' alternative still FAILs", chk("listing", "Oak boot tray, 68 by 35 cm. A hassle-free experience."), 1, "FAIL text-r2-list-fx@1");
R("curly single quotes keep the attribution exemption", chk("article", "Maria said: ‘Delve deeper into the ledger.’\n\nThe board voted at noon."), 0, "none");
R("control: straight double quotes", chk("article", "Maria said: \"Delve deeper into the ledger.\"\n\nThe board voted at noon."), 0, "none");
R("control: unattributed curly single quotes are scanned", chk("article", "‘Delve deeper into the ledger.’\n\nThe board voted at noon."), 1, "FAIL text-1@1");
R("an apostrophe inside the span does not close it", chk("article", "Maria said: ‘Delve deeper into Mae’s ledger.’\n\nThe board voted at noon."), 0, "none");
R("soft-wrapped curly single quote", chk("article", "Maria said: ‘Delve deeper\ninto the ledger.’\n\nThe board voted at noon."), 0, "none");
R("control: a speech verb with no quote is still prose", chk("article", "Maria said: it is time to delve deeper.\n\nThe board voted at noon."), 1, "FAIL text-1@1");
R("--code-only rejects HTML prose", chk("docs", "<p>Run the import first.</p>\n<h2>Steps</h2>\n<ul><li>Check totals</li></ul>", ".html", ["--code-only"]), 2, "err:--code-only accepts only complete Markdown code blocks");
R("--code-only rejects a subtitle file", chk("script", "1\n00:00:01,000 --> 00:00:03,000\nDelve deeper.", ".srt", ["--code-only"]), 2, "err:--code-only accepts only");
R("--code-only rejects a non-Markdown channel", chk("caption", "```\nDelve deeper.\n```", "", ["--code-only"]), 2, "err:--code-only accepts only");
R("control: --code-only on a lone fence in docs still passes", chk("docs", "```\nDelve deeper.\n```", "", ["--code-only"]), 0, "none");
R("control: the same HTML without the flag is scanned", chk("docs", "<p>Run the import first.</p>\n<p>Delve deeper.</p>", ".html"), 1, "FAIL text-1@2");

// ---- group 29 ----
R("a '> — Source' line inside the quote does not exempt it", chk("article", "> Delve deeper into the numbers.\n> — Maria Lopez\n\nThe minutes went out on Tuesday."), 1, "exact:FAIL text-1@1");
R("control: the same quote without the source line", chk("article", "> Delve deeper into the numbers.\n\nThe minutes went out on Tuesday."), 1, "exact:FAIL text-1@1");
R("control: the source line outside the block exempts it (the next line)", chk("article", "> Delve deeper into the numbers.\n— Maria Lopez\n\nThe minutes went out on Tuesday."), 0, "none");
R("control: a speech attribution on the line before still exempts it", chk("article", "Maria Lopez said:\n> Delve deeper into the numbers.\n\nThe minutes went out on Tuesday."), 0, "none");
{ const r = BATCH("b29a", ["Made in Leeds from solid brass.", "Made in Leeds from solid oak.", "Turned from maple in York.", "Cut from steel in Hull."]), q = BATCH("b29b", ["Made in Leeds from solid brass.", "Made in Leeds, from solid oak.", "Turned from maple in York.", "Cut from steel in Hull."]);
  A("batch: control, plain repeated five-word opener FAILs both files at line 1", r.status === 1 && r.hits.join() === "0@1,1@1", `exit ${r.status} ${r.hits.join() || "(none)"}`);
  A("batch: a comma inside the opener gives the same two findings", q.status === 1 && q.hits.join() === "0@1,1@1", `exit ${q.status} ${q.hits.join() || "(none)"}`); }
R("measured data after 'based on the available data' is a non-density warning", chk("script", "Based on the available data, the peak was 6.2 amps at 07:14. We lost the 07:15 sample when the breaker opened."), 0, "exact:WARN text-39b@1");
R("control: 'based on available information' still FAILs", chk("script", "Based on available information, the peak was 6.2 amps at 07:14."), 1, "FAIL text-39@1");
R("control: 'based on the available sources' still FAILs", chk("script", "Based on the available sources, the peak was 6.2 amps at 07:14."), 1, "FAIL text-39@1");
R("equipment specs under ALL-CAPS labels do not FAIL", chk("listing", "12 V charger\n- AC IN: 110 V\n- DC OUT: 12 V\n- MAX LOAD: 2 A"), 0, "none");
R("control: three ALL-CAPS labels with prose values FAIL", chk("listing", "12 V charger\n- PREMIUM SOUND: clear and loud\n- LONG BATTERY: lasts all day\n- EASY SETUP: takes two steps"), 1, "FAIL text-r2-caps@1");
R("control: specs mixed with prose labels still count the prose bullets", chk("listing", "12 V charger\n- AC IN: 110 V\n- PREMIUM SOUND: clear and loud\n- LONG BATTERY: lasts all day"), 1, "FAIL text-r2-caps@1");
R("'testament to the dead' is a non-density warning", chk("article", "The museum still has the first headstone. It’s a testament to the dead, with their names cut all the way around."), 0, "exact:WARN text-1d@1");
R("control: another 'testament to' still FAILs", chk("article", "The museum still has the first headstone. It’s a testament to the builders, with their names cut all the way around."), 1, "FAIL text-1@1");
R("control: 'testament to' in a review still FAILs (recall)", chk("article", "This phone is a testament to good design."), 1, "FAIL text-1@1");
R("a repeated opener 'Constructor' on 3 bullets WARNs", chk("listing", "- Constructor check for 1991 models\n- Rubber seal for 1992 models\n- Constructor cap for rear housing\n- Zinc collar for the front shaft\n- Constructor clip with two screws"), 0, "WARN text-r2-90@1");
R("control: the same list with 'Caliper'", chk("listing", "- Caliper check for 1991 models\n- Rubber seal for 1992 models\n- Caliper cap for rear housing\n- Zinc collar for the front shaft\n- Caliper clip with two screws"), 0, "WARN text-r2-90@1");

// ---- group 30 ----
const SRT30 = (b) => `1\n00:00:01,000 --> 00:00:03,000\nHe works as an\n\n2\n${b} --> 00:03:12,000\nAI language model is an odd job title.\n`;
const ASS30 = (b) => `[Events]\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,He works as an\nDialogue: 0,${b},0:03:12.00,Default,,0,0,0,,AI language model is an odd job title.\n`;
R("prose between two rules in .md is scanned (line 3)", chk("article", "---\n\nDelve deeper.\n\n---\n\nThe pump stopped at noon.", ".md"), 1, "exact:FAIL text-1@3");
R("control: the same text on stdin", chk("article", "---\n\nDelve deeper.\n\n---\n\nThe pump stopped at noon."), 1, "exact:FAIL text-1@3");
R("control: a mapping block is frontmatter (its non-title key is not scanned)", chk("article", "---\ntitle: Pump notes\nlayout: Delve deeper.\n---\nThe pump stopped at noon.", ".md"), 0, "none");
R("control: a title value in frontmatter is still scanned", chk("article", "---\ntitle: Delve deeper\n---\nThe pump stopped at noon.", ".md"), 1, "FAIL text-1@2");
R("unpunctuated sign-off before a name", chk("email", "The key is under the mat.\nI hope this helps\nSam"), 1, "exact:FAIL text-46@2");
R("unpunctuated sign-off at end of input", chk("email", "The key is under the mat.\nI hope this helps"), 1, "exact:FAIL text-46@2");
R("unpunctuated sign-off before a blank line", chk("email", "The key is under the mat.\nI hope this helps\n\nSam"), 1, "exact:FAIL text-46@2");
R("control: continuing sentence on the next line passes", chk("email", "The key is under the mat.\nI hope this helps\nyou find your dog."), 0, "none");
R("control: punctuated variant still fails", chk("email", "The key is under the mat.\nI hope this helps!\nSam"), 1, "FAIL text-46@2");
R("srt: cues three minutes apart are separate paragraphs", chk("script", SRT30("00:03:11,000"), ".srt"), 0, "none");
R("control: srt contiguous cues still join (line 3)", chk("script", SRT30("00:00:03,100"), ".srt"), 1, "exact:FAIL text-43@3");
R("ass: dialogue events three minutes apart are separate", chk("script", ASS30("0:03:11.00"), ".ass"), 0, "none");
R("control: ass contiguous events still join (line 2)", chk("script", ASS30("0:00:03.10"), ".ass"), 1, "exact:FAIL text-43@2");
R("range, slash pair and number-unit pairs are specs", chk("listing", "Used power supply. The plug is cracked.\n- AC INPUT: 100–240 V\n- DC OUTPUT: 12 V / 2 A\n- MAINS FREQ: 50/60 Hz"), 0, "none");
R("control: a single value and unit still passes", chk("listing", "Used power supply. The plug is cracked.\n- AC INPUT: 110 V\n- DC OUTPUT: 12 V\n- MAINS FREQ: 60 Hz"), 0, "none");
R("control: promotional text after a rating still counts", chk("listing", "Used power supply.\n- AC INPUT: 100–240 V and very safe\n- DC OUTPUT: 12 V / 2 A and very strong\n- MAINS FREQ: 50/60 Hz and very quiet"), 1, "exact:FAIL text-r2-caps@1");
R("'> 5 V' comparison is not a blockquote", chk("email", "The cutoff is > 5 V on the newer board.\n> 5 V with the old board too. I checked at noon."), 0, "none");
R("'> 40 °C' and '> 2 mA' comparisons", chk("email", "The probe stops above 40 °C.\n> 40 °C the fan runs. > 2 mA the relay trips."), 0, "none");
R("control: '> Open the hatch' is still markdown (line 2)", chk("email", "The cutoff is low.\n> Open the hatch now. I checked at noon."), 1, "FAIL text-53@2");
R("an unspaced dash at the start of a social post FAILs", chk("social", "—No visitors until the vet leaves. I put the spare key in the biscuit tin."), 1, "FAIL text-19@1");
R("control: a spaced em dash in social still fails", chk("social", "No visitors until the vet leaves — I put the spare key in the biscuit tin."), 1, "exact:FAIL text-19@1");
R("control: a spaced dash at the start of a line still fails", chk("ticket", "Fixed the export.\n — Please retest."), 1, "FAIL text-19@2");

// ---- group 31 ----
R("a link around '[your name]' still shows a placeholder (line 1)", chk("docs", "Please contact [your name](https://example.org/contact) before noon."), 1, "exact:FAIL text-55@1");
R("control: without the destination it fails the same", chk("docs", "Please contact [your name] before noon."), 1, "exact:FAIL text-55@1");
R("control: an ordinary labelled link passes", chk("docs", "Please contact [Priya](https://example.org/contact) before noon."), 0, "none");
R("control: '[Add to cart](url)' and '[Name](url)' labels pass", chk("docs", "Use [Add to cart](https://example.org/cart) or open [Name](https://example.org/n) today."), 0, "none");
R("lowercase continuation after an unpunctuated 'I hope this helps' passes", chk("email", "The map is under the seat.\nI hope this helps\nthe next shift"), 0, "none");
R("control: the same sign-off before 'Sam' still fails", chk("email", "The map is under the seat.\nI hope this helps\nSam"), 1, "exact:FAIL text-46@2");
R("control: a lowercase 'thanks' sign-off line still fails", chk("email", "The map is under the seat.\nI hope this helps\nthanks"), 1, "exact:FAIL text-46@2");
R("stock availability is a warning, not a FAIL", chk("article", "The fountain stopped on Monday. Replacement valves are not widely available; I found a pair at Lyle's for $14 each."), 0, "exact:WARN text-39c@1");
R("control: source material not widely available still fails", chk("article", "The town records are not widely available, so the story rests on one clerk."), 1, "FAIL text-39@1");
R("signed value after '>' is a comparison", chk("email", "> -5 °C in the shed at six. The boiler was off."), 0, "none");
R("control: unsigned value still passes", chk("email", "> 5 °C in the shed at six. The boiler was off."), 0, "none");
R("control: real blockquote text still fails", chk("email", "> -Open the hatch now. I checked at noon."), 1, "FAIL text-53@1");
R("signed ratings are specs", chk("listing", "Single bracket, 17 mm wide.\n- LOWER LIMIT: -12 °C\n- UPPER LIMIT: +55 °C\n- SUPPLY: 12 V"), 0, "none");
R("control: promotional text after a signed rating still counts", chk("listing", "Single bracket.\n- LOWER LIMIT: -12 °C and very safe\n- UPPER LIMIT: +55 °C and very strong\n- SUPPLY: 12 V and very quiet"), 1, "FAIL text-r2-caps@1");
R("'AI model developer' is a job title", chk("docs", "As an AI model developer, ask Priya for access to the training queue."), 0, "none");
R("control: 'As an AI model, I can help.' still fails", chk("docs", "As an AI model, I can help."), 1, "FAIL text-43@1");
R("control: 'As an AI language model I cannot' still fails", chk("docs", "As an AI language model I cannot browse."), 1, "FAIL text-43@1");
R("control: 'As an AI engineer' still passes", chk("docs", "As an AI engineer, ask Priya for access."), 0, "none");

// ---- group 32 ----
R("curly-quoted listing opener still fails", chk("listing", "“Discover the lamp.”"), 1, "exact:FAIL text-r2-listing-hype@1");
R("straight-quoted listing opener still fails", chk("listing", '"Discover the lamp."'), 1, "exact:FAIL text-r2-listing-hype@1");
R("quoted opener after a bullet fails", chk("listing", '- "Introducing the lamp."'), 1, "exact:FAIL text-r2-listing-hype@1");
R("control: plain opener fails", chk("listing", "Discover the lamp."), 1, "exact:FAIL text-r2-listing-hype@1");
R("control: a quoted non-opener passes", chk("listing", '"Discovery lamp" in brass, 30 cm tall.'), 0, "none");
R("'Discover' alone on a line is a label, not an opener", chk("listing", "Discover\n\nThe card reader only takes chip cards."), 0, "none");
R("control: a single soft break still fails", chk("listing", "Discover\nthe lamp."), 1, "exact:FAIL text-r2-listing-hype@1");
R("'large language model evaluator' is a role", chk("docs", "As a large language model evaluator, I logged four failures."), 0, "none");
R("control: bare self-description fails", chk("docs", "As a large language model, I can help."), 1, "exact:FAIL text-43@1");
R("attributed straight single-quoted excerpt is exempt", chk("article", "Maria said: 'Delve deeper into the ledger.'\n\nThe board voted at noon."), 0, "none");
R("control: the same excerpt unattributed fails", chk("article", "'Delve deeper into the ledger.'"), 1, "exact:FAIL text-1@1");
R("control: curly single quotes pass the same way", chk("article", "Maria said: ‘Delve deeper into the ledger.’\n\nThe board voted at noon."), 0, "none");
R("control: plural possessive apostrophes are not quotes", chk("article", "The dogs' bowls sat by the door. Delve deeper than that, said the cats' sitter."), 1, "FAIL text-1@1");
R("'> 8 psi' comparison", chk("email", "The cutoff changed.\n> 8 psi with the old pump, 6 psi with the new one."), 0, "none");
R("control: '> Open the hatch' still fails (line 2)", chk("email", "The cutoff is low.\n> Open the hatch now. I checked at noon."), 1, "exact:FAIL text-53@2");
R("control: '> 2nd gear' is still a blockquote", chk("email", "The cutoff is low.\n> 2nd gear is stiff. I checked at noon."), 1, "FAIL text-53@2");
R("iframe fallback text is not displayed", chk("article", '<iframe title="Map">Delve deeper.</iframe><p>Use the side gate.</p>', ".html"), 0, "none");
R("control: the paragraph after an iframe is scanned", chk("article", '<iframe title="Map">Fallback.</iframe><p>Delve deeper.</p>', ".html"), 1, "exact:FAIL text-1@1");
R("control: the same text outside an iframe fails", chk("article", "<p>Delve deeper.</p>", ".html"), 1, "exact:FAIL text-1@1");
R("one finding per exempt block at the off line (FAIL)", chk("article", `${OFF}\nDelve deeper.\n${ON}`), 1, "exact:FAIL text-exempt@1");
R("control: --allow-exempt gives one WARN at the off line", chk("article", `${OFF}\nDelve deeper.\n${ON}`, "", ["--allow-exempt"]), 0, "exact:WARN text-exempt@1");
R("control: unmatched marker still exits 2", chk("article", `${OFF}\nDelve deeper.`), 2, "err:unmatched");

// ---- group 33 ----
{
  const run = (bodies) => { const paths = bodies.map((b) => { const p = join(tmp, `case-${n++}.html`); writeFileSync(p, b); return p; }); const r = spawnSync(process.execPath, [join(D, "check.mjs"), "--channel", "listing", "--json", ...paths], { encoding: "utf8" }); let j = null; try { j = JSON.parse(r.stdout); } catch { /* shown in the detail */ } return { r, j }; };
  const a = run(["seven", "eight", "nine", "ten"].map((w) => `---\n\nTwo brass knobs from cabinet ${w}.\n\n---\nPickup note ${w}.`));
  A("opener between --- lines in HTML is still the opener (batch FAIL, line 3)", a.r.status === 1 && !!a.j && a.j.findings.filter((x) => x.rule === "text-r2-90" && x.level === "FAIL" && x.line === 3).length === 4, `exit ${a.r.status} ${a.r.stdout.slice(0, 200)}`);
  const b = run(["Alpha lamp in oak, 30 cm tall.", "Bravo shelf in pine, 80 cm wide.", "Charlie hook in steel, 5 cm deep.", "Delta stool in ash, 45 cm high."].map((t, i) => `---\n\n${t}\n\n---\nPickup note ${i}.`));
  A("control: four different openers pass", b.r.status === 0 && !!b.j && b.j.findings.every((x) => x.rule !== "text-r2-90"), `exit ${b.r.status} ${b.r.stdout.slice(0, 200)}`);
}
R("filename containing turn1view2 passes", chk("ticket", "The overnight export wrote return1view2.csv at 02:14. I moved it to the June folder."), 0, "none");
R("control: bare turn1view2 fails", chk("ticket", "See turn1view2 for the source."), 1, "exact:FAIL text-56@1");
R("control: punctuation-delimited trace fails", chk("ticket", "Source (turn0search3) says so."), 1, "exact:FAIL text-56@1");
R("literal goodbye in an article is a warning", chk("article", "I heard them say goodbye to their dad at the gate. They waited until his bus pulled out."), 0, "exact:WARN text-66b@1");
R("control: slogan goodbye in a listing fails", chk("listing", "Say goodbye to queues at the pier."), 1, "exact:FAIL text-66b@1");
R("control: another slogan alternative still fails in an article", chk("article", "Unleash the power of the oven."), 1, "FAIL text-66@1");
R("personal reminder in email is a warning", chk("email", "It's important to remember your blue inhaler. The one in my bag expired in May."), 0, "exact:WARN text-38@1");
R("control: 'to note' in email still fails", chk("email", "It's important to note that the bridge is closed."), 1, "exact:FAIL text-38@1");
R("control: 'to remember' in an article still fails", chk("article", "It's important to remember the bridge is closed."), 1, "exact:FAIL text-38@1");
R("four-space indented # line is not a heading", chk("email", "Subject: Cooker collection\n    # 7 is mine. Please leave it by the back door."), 0, "none");
R("control: a real # heading in email still fails", chk("email", "Subject: Cooker collection\n# Cooker 7\nPlease leave it by the back door."), 1, "FAIL text-27@2");
R("control: three-space # heading still fails", chk("email", "Subject: Cooker collection\n   # Cooker 7\nPlease leave it by the back door."), 1, "FAIL text-27@2");
R("comment-only article exits 2", chk("article", "<!-- editor note -->"), 2, "err:empty");
R("control: comment plus copy passes", chk("article", "<!-- editor note -->\nThe board met at noon."), 0, "none");
R("control: --allow-exempt exemption-only doc is accepted", chk("article", `${OFF}\nDelve deeper.\n${ON}`, "", ["--allow-exempt"]), 0, "exact:WARN text-exempt@1");
R("comment-only .md exits 2", chk("article", "<!-- editor note -->", ".md"), 2, "err:empty");
R("comment-only .html exits 2", chk("article", "<!-- editor note -->", ".html"), 2, "err:empty");
R("quote with the source line inside the block fails", chk("article", "The board met at noon.\n\n> Delve deeper into the minutes.\n> — Maria Lopez"), 1, "FAIL text-1@3");
R("control: source line outside the block passes", chk("article", "The board met at noon.\n\n> Delve deeper into the minutes.\n— Maria Lopez"), 0, "none");

// ---- group 34 ----
for (const [form, o, c] of [["bare", "", ""], ["straight-single", "'", "'"], ["curly-single", "‘", "’"], ["straight-double", '"', '"'], ["curly-double", "“", "”"]]) {
  R(`listing opener, ${form} quote`, chk("listing", `${o}Discover the lamp.${c}`), 1, "exact:FAIL text-r2-listing-hype@1");
  R(`rule 24 closer, ${form} quote`, chk("article", `${o}Simple as that.${c}`), 1, "exact:FAIL text-24@1");
}
R("control: a listing line that merely starts with a different word passes", chk("listing", "‘Two used lamps, 30 cm tall.’"), 0, "none");
R("control: a quoted, attributed line is not the closer", chk("article", "Maria said 'simple as that' and left the room."), 0, "none");
R("empty paragraph HTML exits 2", chk("article", "<p></p>", ".html"), 2, "err:empty");
R("style-only HTML exits 2", chk("article", "<style>p { color: red }</style>", ".html"), 2, "err:empty");
R("empty list HTML exits 2", chk("article", "<ul><li></li></ul>", ".html"), 2, "err:empty");
R("empty heading HTML exits 2", chk("article", "<h2></h2>", ".html"), 2, "err:empty");
R("destination-only tool trace exits 2 and keeps the finding", chk("listing", '<a href="https://example.org/?utm_source=chatgpt.com"></a>', ".html"), 2, "exact:FAIL text-56@1");
R("control: HTML with visible copy passes", chk("article", "<p>The board met at noon.</p>", ".html"), 0, "none");
R("control: image name counts as copy", chk("article", '<img alt="A brass hinge on an oak door">', ".html"), 0, "none");
R("literal < in a title does not hide the text", chk("article", "<title>When x<y, delve deeper.</title><p>Use row 6.</p>", ".html"), 1, "FAIL text-1@1");
R("control: &lt; in a title fails the same way", chk("article", "<title>When x&lt;y, delve deeper.</title><p>Use row 6.</p>", ".html"), 1, "FAIL text-1@1");
R("control: plain title and paragraph pass", chk("article", "<title>Row 6 fix</title><p>Use row 6.</p>", ".html"), 0, "none");
R("doorbell instruction passes", chk("email", "The lobby door sticks after 6. Hit the bell beside the mailboxes and I’ll come down."), 0, "none");
R("control: hit the notification bell still fails", chk("social", "Hit the notification bell for more."), 1, "FAIL text-r2-bait@1");
R("control: smash that like button still fails", chk("social", "Smash that like button."), 1, "FAIL text-r2-bait@1");
R("kin caption is a warning", chk("caption", "Say hello to my sister Ruth. She drove the van back from Reno with no heater."), 0, "exact:WARN text-66b@1");
R("control: slogan caption still fails", chk("caption", "Say hello to better sleep."), 1, "exact:FAIL text-66b@1");
R("worth noting in a ticket is a warning", chk("ticket", "The replacement fan arrived at 11. It’s worth noting the blue lead goes to pin 4 on this batch."), 0, "exact:WARN text-38@1");
R("control: worth noting in an article still fails", chk("article", "It’s worth noting the bridge is closed."), 1, "exact:FAIL text-38@1");
R("control: important to note in a ticket still fails", chk("ticket", "It's important to note that the bridge is closed."), 1, "exact:FAIL text-38@1");
R("pairing: one finding at the off line, none at the on line", chk("article", `${OFF}\nDelve deeper.\n${ON}`), 1, "exact:FAIL text-exempt@1");
R("control: --allow-exempt gives one WARN at line 1", chk("article", `${OFF}\nDelve deeper.\n${ON}`, "", ["--allow-exempt"]), 0, "exact:WARN text-exempt@1");

// ---- group 35 ----
R("full reference link with a placeholder label fails", chk("docs", "Please contact [your name][contact] before noon.\n\n[contact]: https://example.org"), 1, "exact:FAIL text-55@1");
R("collapsed reference link with a placeholder label fails", chk("docs", "Please contact [your name][] before noon.\n\n[your name]: https://example.org"), 1, "exact:FAIL text-55@1");
R("shortcut reference link with a placeholder label fails", chk("docs", "Please contact [your name] before noon.\n\n[your name]: https://example.org"), 1, "exact:FAIL text-55@1");
R("control: inline link with a placeholder label still fails", chk("docs", "Please contact [your name](https://example.org) before noon."), 1, "exact:FAIL text-55@1");
R("control: ambiguous [Name][field] label stays exempt", chk("docs", "Please contact [Name][field] before noon.\n\n[field]: https://example.org"), 0, "none");
R("control: a definition label alone is not published text", chk("docs", "Please contact the office before noon.\n\n[your name]: https://example.org"), 0, "none");
R("multiline <h2> in a caption fails at the tag line", chk("caption", "<h2>\nPickup details\n</h2>", ".html"), 1, "exact:FAIL text-27@1");
R("same-line <h2> in a caption fails at the tag line", chk("caption", "<h2>Pickup details</h2>", ".html"), 1, "exact:FAIL text-27@1");
R("multiline <h2> on line 2 reports line 2", chk("caption", "<p>Leave by the side gate.</p>\n<h2>\n  Pickup\n  details\n</h2>", ".html"), 1, "exact:FAIL text-27@2");
R("control: multiline <h2> in an article passes", chk("article", "<h2>\nPickup details\n</h2>\n<p>The van leaves at noon.</p>", ".html"), 0, "none");
R("definition-only docs file exits 2", chk("docs", "[guide]: https://example.org/guide"), 2, "err:empty");
R("definition with a tool-trace destination exits 2 and keeps the finding", chk("docs", "[guide]: https://example.org/guide?utm_source=chatgpt.com"), 2, "exact:FAIL text-56@1");
R("control: definition plus copy passes", chk("docs", "Read the [guide].\n\n[guide]: https://example.org/guide"), 0, "none");
R("control: literal definition row in an email is copy and fails text-53", chk("email", "[guide]: https://example.org/guide"), 1, "FAIL text-53@1");
R("health note with 'well enough' passes", chk("email", "I hope this finds you well enough to eat something. There's soup in the blue pot."), 0, "none");
R("control: standalone greeting still fails", chk("email", "I hope this finds you well.\nJo"), 1, "FAIL text-46@1");
R("inch dimensions are a spec, not a template", chk("listing", "Old hose coupling, $3.\n- INLET: 1/2 in\n- OUTLET: 3/4 in\n- LENGTH: 2 in"), 0, "none");
R("control: metric dimensions pass", chk("listing", "Old hose coupling, $3.\n- INLET: 12 mm\n- OUTLET: 19 mm\n- LENGTH: 51 mm"), 0, "none");
R("control: a rating followed by promotional copy still fails", chk("listing", "Old hose coupling, $3.\n- INLET: 1/2 in of pure joy\n- OUTLET: 3/4 in of pure joy\n- LENGTH: 2 in of pure joy"), 1, "FAIL text-r2-caps@1");

// ---- group 36 ----
R("pronoun-led quote with an attached reporting clause fails", chk("article", "She said: “Delve deeper,” and then she sat down."), 1, "exact:FAIL text-1@1");
R("control: pronoun-led quote alone still fails", chk("article", "She said: “Delve deeper.”"), 1, "exact:FAIL text-1@1");
R("control: named speaker with a reporting clause passes", chk("article", "Maria Lopez said: “Delve deeper,” and then she sat down."), 0, "none");
R("control: pronoun-led quote followed by a separate independent sentence passes", chk("article", "She said: “Delve deeper,” and then she sat down. The van leaves at noon today."), 0, "none");
R("dimensions in feet are a spec, not a template", chk("listing", "Cedar arbor, $20. I can help carry it down the stairs.\n- HEIGHT: 5 ft\n- WIDTH: 3 ft\n- DEPTH: 2 ft"), 0, "none");
R("control: metric dimensions pass", chk("listing", "Cedar arbor, $20. I can help carry it down the stairs.\n- HEIGHT: 152 cm\n- WIDTH: 91 cm\n- DEPTH: 61 cm"), 0, "none");
R("control: feet followed by promotional copy still fails", chk("listing", "Cedar arbor, $20.\n- HEIGHT: 5 ft of pure joy\n- WIDTH: 3 ft of pure joy\n- DEPTH: 2 ft of pure joy"), 1, "FAIL text-r2-caps@1");
R("<h2> with only an image alt in a caption fails at the heading line", chk("caption", '<p>We meet at four.</p>\n<h2><img src="x.png" alt="Pickup details"></h2>', ".html"), 1, "exact:FAIL text-27@2");
R("control: the same image outside a heading in a caption passes", chk("caption", '<p>We meet at four.</p>\n<img src="x.png" alt="Pickup details">', ".html"), 0, "none");
R("control: <h2> with an image alt in an article passes", chk("article", '<p>We meet at four.</p>\n<h2><img src="x.png" alt="Pickup details"></h2>', ".html"), 0, "none");
R("wording in a multiline heading reports its own line", chk("article", "<h2>Notes from the quarry\nDelve deeper.</h2>", ".html"), 1, "exact:FAIL text-1@2");
R("control: wording on the opening-tag line reports line 1", chk("article", "<h2>Delve deeper.</h2>", ".html"), 1, "exact:FAIL text-1@1");
R("control: the heading marker still reports at the opening tag", chk("caption", "<h2>Notes from the quarry\nPickup details</h2>", ".html"), 1, "exact:FAIL text-27@1");
R("wording in an image alt inside a heading reports the alt's line", chk("article", '<h2>Notes\n<img alt="Delve deeper"></h2>', ".html"), 1, "exact:FAIL text-1@2");
R("a caption line that starts with a dash fails", chk("caption", "— Spare key is under the mat."), 1, "exact:FAIL text-19@1");
R("control: a sign-off line is exempt", chk("caption", "Spare key is under the mat.\n— Sam"), 0, "none");
R("control: a dash-led line on line 2 reports line 2", chk("caption", "Meet at four.\n— Spare key is under the mat."), 1, "exact:FAIL text-19@2");

R("an attached phrase after a comma-joined quote stays attribution and the draft fails", chk("article", "She said: “Delve deeper,” with a grin on her face."), 1, "exact:FAIL text-1@1");
R("control: the same quote followed by a separate independent sentence passes", chk("article", "She said: “Delve deeper,” with a grin on her face. The van leaves at noon today."), 0, "none");
R("a quote with an attached lower-case continuation and no comma fails", chk("article", "She said: “Delve deeper” with a grin on her face."), 1, "exact:FAIL text-1@1");
R("control: a named speaker with a reporting clause passes", chk("article", "Maria Lopez said: “Delve deeper,” and then she sat down."), 0, "none");
const GASK = "Two rubber gaskets, $4. I bought the wrong size at Voss.\n";
R("glyph fractions in spec bullets are a spec, not a template", chk("listing", GASK + "- INNER DIAMETER: 1½ in\n- OUTER DIAMETER: 2½ in\n- THICKNESS: ¼ in"), 0, "none");
R("mixed numbers in spec bullets are a spec, not a template", chk("listing", GASK + "- INNER DIAMETER: 1 1/2 in\n- OUTER DIAMETER: 2 1/2 in\n- THICKNESS: 1/4 in"), 0, "none");
R("control: fractions followed by promotional copy still fail", chk("listing", GASK + "- INNER DIAMETER: 1½ in of pure joy\n- OUTER DIAMETER: 2½ in of pure joy\n- THICKNESS: ¼ in of pure joy"), 1, "FAIL text-r2-caps@1");
R("control: real ALL-CAPS promotional labels still fail", chk("listing", GASK + "- PREMIUM SOUND: crisp\n- LONG BATTERY: all day\n- EASY SETUP: quick"), 1, "FAIL text-r2-caps@1");
R("'Great question, Sal.' in an email is a non-density warning", chk("email", "Great question, Sal. The 6:42 leaves from platform 2, same as last week."), 0, "exact:WARN text-46@1");
R("control: 'Great question!' in an email still fails", chk("email", "Great question! The 6:42 leaves from platform 2, same as last week."), 1, "exact:FAIL text-46@1");
R("control: 'Great question, Sal.' in an article still fails", chk("article", "Great question, Sal. The 6:42 leaves from platform 2, same as last week."), 1, "exact:FAIL text-46@1");
R("control: a bare comma opener without a name still fails in an email", chk("email", "Great question, thanks for asking. The 6:42 leaves from platform 2."), 1, "exact:FAIL text-46@1");
R("one paired block yields one text-exempt FAIL at the opening off line", chk("article", "<!-- no-ai-writing: off -->\nDelve deeper.\n<!-- no-ai-writing: on -->"), 1, "exact:FAIL text-exempt@1");
R("control: the same block with --allow-exempt is a WARN at the off line", chk("article", "<!-- no-ai-writing: off -->\nDelve deeper.\n<!-- no-ai-writing: on -->", "", ["--allow-exempt"]), 0, "exact:WARN text-exempt@1");
R("control: an unmatched marker exits 2", chk("article", "<!-- no-ai-writing: off -->\nDelve deeper."), 2);
const IMGQ = "Maria said: “Delve deeper.”\n\n![The gate is open today.](/door.png)";
R("an image label does not make a quote-only draft independent prose", chk("article", IMGQ), 1, "FAIL text-1@1");
R("control: a separate prose sentence after the quote and image passes", chk("article", IMGQ + "\n\nThe van leaves at noon today."), 0, "!text-1");
R("wording in the image alt is still scanned", chk("article", "Maria said: “Delve deeper.”\n\n![Delve deeper into the gate.](/door.png)\n\nThe van leaves at noon today."), 1, "FAIL text-1@3");
R("[paste link here](/team) is a placeholder label", chk("docs", "Send a note to [paste link here](/team)."), 1, "exact:FAIL text-55@1");
R("control: [insert link here](/team) fails the same way", chk("docs", "Send a note to [insert link here](/team)."), 1, "exact:FAIL text-55@1");
R("control: a resolved reference identifier is exempt", chk("docs", "Send a note to [Team][paste link here].\n\n[paste link here]: /team"), 0, "none");
R("'say hello to Priya for me' is a non-density warning in social", chk("social", "Can you say hello to Priya for me? I've got her scarf."), 0, "exact:WARN text-66b@1");
R("control: 'Say hello to effortless mornings.' still fails in social", chk("social", "Say hello to effortless mornings."), 1, "FAIL text-66b@1");
R("VAC and watts ratings are specs, not promotional labels", chk("listing", "Used ballast. The studs are sound.\n- INPUT VOLTAGE: 230 VAC\n- CURRENT DRAW: 350 mA\n- LAMP POWER: 36 watts"), 0, "none");
R("control: ratings followed by promotional text still fail", chk("listing", "Used ballast. The studs are sound.\n- INPUT VOLTAGE: 230 VAC of pure joy\n- CURRENT DRAW: 350 mA of pure joy\n- LAMP POWER: 36 watts of pure joy"), 1, "FAIL text-r2-caps@1");
R("control: real ALL-CAPS promotional labels still fail", chk("listing", "Used ballast. The studs are sound.\n- PREMIUM SOUND: crisp\n- LONG BATTERY: all day\n- EASY SETUP: quick"), 1, "FAIL text-r2-caps@1");
R("'Great question, Jo, I left...' in an email is a non-density warning", chk("email", "Great question, Jo, I left the flute case in my car."), 0, "exact:WARN text-46@1");
R("control: 'Great question, thanks for asking.' still fails in an email", chk("email", "Great question, thanks for asking."), 1, "exact:FAIL text-46@1");
R("control: 'Great question, Jo, I left...' in an article still fails", chk("article", "Great question, Jo, I left the flute case in my car."), 1, "exact:FAIL text-46@1");
R("a standalone capitalised dash caption fails", chk("caption", "— Open Side Door"), 1, "exact:FAIL text-19@1");
R("control: the lower-case form fails the same way", chk("caption", "— Open side door"), 1, "exact:FAIL text-19@1");
R("control: a final-line sign-off after copy passes", chk("caption", "See you Friday.\n— Ana Ruiz"), 0, "none");
R("a sign-off-shaped dash line that is not last fails", chk("caption", "See you Friday.\n— Ana Ruiz\nBring the key."), 1, "exact:FAIL text-19@2");
R("a soft-wrapped placeholder label fails", chk("docs", "Send a note to [your\nname][recipient].\n\n[recipient]: /team"), 1, "FAIL text-55@1");
R("control: a soft-wrapped ordinary label passes", chk("docs", "Send a note to [the\nteam][recipient].\n\n[recipient]: /team"), 0, "none");
R("HTML image alt text does not exempt a quote-only draft", chk("article", '<p>Maria said: “Delve deeper.”</p><img src="/door.png" alt="The gate is open today.">', ".html"), 1, "FAIL text-1@1");
R("control: a prose paragraph in place of the image still exempts the quote", chk("article", '<p>Maria said: “Delve deeper.”</p><p>The gate is open today.</p>', ".html"), 0, "none");
R("HTML href with [TODO] fails", chk("article", '<a href="/reports/[TODO]">Meter report</a>', ".html"), 1, "FAIL text-79@1");
R("control: an ordinary HTML href passes", chk("article", '<a href="/reports/meter">Meter report</a>', ".html"), 0, "none");
R("srcset URL with a tool trace fails", chk("article", '<img src="/meter.png" srcset="/meter@2x.png?utm_source=chatgpt.com 2x" alt="Meter">', ".html"), 1, "FAIL text-56@1");
R("control: a clean srcset passes", chk("article", '<img src="/meter.png" srcset="/meter@2x.png 2x" alt="Meter">', ".html"), 0, "none");
R("'well-rested' is not the stock greeting", chk("email", "Mara, I hope this finds you well-rested after the red-eye. I'll meet you at baggage claim 4."), 0, "none");
R("control: 'I hope this finds you well.' still fails", chk("email", "I hope this finds you well."), 1, "FAIL text-46@1");
R("'Say goodbye to her for me.' is a literal farewell (warning)", chk("caption", "Say goodbye to her for me. I couldn't stay until the end of the party."), 0, "exact:WARN text-66b@1");
R("control: 'Say goodbye to clutter.' still fails", chk("caption", "Say goodbye to clutter."), 1, "FAIL text-66b@1");
R("'as an AI assistant would see it' is third-person documentation", chk("docs", "This endpoint returns an object as an AI assistant would see it, with the internal fields stripped."), 0, "none");
R("control: 'As an AI assistant, I can help.' still fails", chk("docs", "As an AI assistant, I can help."), 1, "exact:FAIL text-43@1");
R("control: 'As an AI assistant I can help.' still fails", chk("docs", "As an AI assistant I can help."), 1, "exact:FAIL text-43@1");
R("an absolute link label keeps the quote exemption", chk("article", "Maria said: “Delve deeper.”\n\n[The gate is open today.](https://example.org)"), 0, "none");
R("control: the relative link already passed", chk("article", "Maria said: “Delve deeper.”\n\n[The gate is open today.](/notice)"), 0, "none");
R("control: a quote with no independent prose still fails", chk("article", "Maria said: “Delve deeper.”\n\n![](https://example.org/a.png)"), 1, "FAIL text-1@1");
R("'✓ Passed' / '✗ Failed' status lines are not decoration", chk("docs", "✓ Passed at 12 V.\n✗ Failed at 9 V."), 0, "none");
R("control: '✅ Passed at 12 V.' lines still fail", chk("docs", "✅ Passed at 12 V.\n✅ Passed at 9 V.\nThe board reset at 9 V."), 1, "FAIL text-52@1");
R("control: check marks with a non-status word still fail", chk("docs", "✓ Great job at 12 V.\n✓ Great job at 9 V.\nThe board reset at 9 V."), 1, "FAIL text-52@1");
R("'well fed' is not the stock greeting", chk("email", "I hope this finds you well fed after the long drive. There’s stew in the fridge if you missed dinner."), 0, "none");
R("control: 'I hope this finds you well.' still fails", chk("email", "I hope this finds you well."), 1, "FAIL text-46@1");
R("control: 'I hope this finds you well and rested.' still fails", chk("email", "I hope this finds you well and rested."), 1, "FAIL text-46@1");
R("a multiline srcset reports the trace on its own line", chk("article", '<img alt="Front of shed" srcset="/one.png 1x,\n /two.png?utm_source=chatgpt.com 2x">', ".html"), 1, "exact:FAIL text-56@2");
R("control: a trace on the first candidate stays on line 1", chk("article", '<img alt="Front of shed" srcset="/one.png?utm_source=chatgpt.com 1x,\n /two.png 2x">', ".html"), 1, "exact:FAIL text-56@1");
R("control: a clean multiline srcset passes", chk("article", '<img alt="Front of shed" srcset="/one.png 1x,\n /two.png 2x">', ".html"), 0, "none");
R("a quote attributed on the line before, with only its dependent phrase after, is the whole submission: scanned", chk("article", "Maria said:\n“Delve deeper,” with a grin on her face."), 1, "FAIL text-1@2");
R("control: the same quote beside real prose stays exempt", chk("article", "Maria said:\n“Delve deeper,” with a grin on her face. The shed was cold."), 0, "none");
R("control: the same-line attribution passes", chk("article", "Maria said: “Delve deeper,” with a grin on her face. The shed was cold."), 0, "none");
R("a quote with a source line below and only its dependent phrase is the whole submission: scanned", chk("article", "“Delve deeper,” with a grin on her face.\n— Maria Lopez"), 1, "FAIL text-1@1");
R("control: the source-line quote beside real prose stays exempt", chk("article", "“Delve deeper,” with a grin on her face.\n— Maria Lopez\n\nThe shed was cold."), 0, "none");
R("control: an unattributed quote still fails", chk("article", "“Delve deeper,” with a grin on her face."), 1, "FAIL text-1@1");
R("control: a complete sentence after the reporting sentence stays prose", chk("article", "Maria said:\n“Delve deeper,” with a grin on her face. We should delve deeper into the numbers."), 1, "FAIL text-1@2");
R("a bare trace in the second srcset candidate fails on line 2", chk("article", '<img alt="Front of shed" srcset="/front.jpg 1x,\n turn1view2 2x">', ".html"), 1, "exact:FAIL text-56@2");
R("control: a bare trace in the first candidate fails on line 1", chk("article", '<img alt="Front of shed" srcset="turn1view2 1x,\n /front.jpg 2x">', ".html"), 1, "exact:FAIL text-56@1");
R("control: a clean srcset passes", chk("article", '<img alt="Front of shed" srcset="/front.jpg 1x,\n /front2.jpg 2x">', ".html"), 0, "none");
R("a completed photo credit is not a placeholder", chk("caption", "June 1988, outside the laundrette. [Source: Dad’s slide box, sleeve 4.]"), 0, "none");
R("control: '[Source: insert credit.]' still fails", chk("caption", "June 1988, outside the laundrette. [Source: insert credit.]"), 1, "FAIL text-55@1");
R("control: an empty '[Source:]' still fails", chk("caption", "June 1988, outside the laundrette. [Source:]"), 1, "FAIL text-55@1");
R("control: '[insert source]' still fails", chk("caption", "June 1988, outside the laundrette. [insert source]"), 1, "FAIL text-55@1");
R("'as an AI assistant can render it' is third-person documentation", chk("docs", "The preview wraps each line as an AI assistant can render it in chat. The PDF uses the page width instead."), 0, "none");
R("control: 'As an AI assistant, I can help.' still fails", chk("docs", "As an AI assistant, I can help."), 1, "exact:FAIL text-43@1");
R("control: 'As an AI assistant I can help.' still fails", chk("docs", "As an AI assistant I can help."), 1, "exact:FAIL text-43@1");
R("a Markdown link title is not scanned for a tool trace", chk("article", 'See [guide](https://example.org "turn1view2").'), 0, "none");
R("control: a trace in the destination still fails", chk("article", 'See [guide](https://example.org/turn1view2 "Guide").'), 1, "FAIL text-56@1");
R("a reference-definition title is not scanned", chk("article", 'See [guide].\n\n[guide]: https://example.org "turn1view2"'), 0, "none");
R("control: a trace in a reference destination still fails", chk("article", 'See [guide].\n\n[guide]: https://example.org/turn1view2 "Guide"'), 1, "FAIL text-56@3");
R("'As an AI language model' at a line end is self-reference", chk("article", "As an AI language model\nHow can I help?"), 1, "exact:FAIL text-43@1");
R("bare 'As an AI' at a line end then an independent line", chk("article", "As an AI\nHow can I help?"), 1, "exact:FAIL text-43@1");
R("control: the comma form still fails", chk("docs", "As an AI language model, I can help."), 1, "exact:FAIL text-43@1");
R("control: a wrapped third-person model noun passes", chk("docs", "As an AI assistant\ncan render it, the file is a plain list."), 0, "none");
R("control: a wrapped bare 'As an AI' then a lowercase continuation passes", chk("article", "The shop was run, as an AI\nengineer might say, by two people."), 0, "none");
R("model noun at a line end on line 2 reports line 2", chk("article", "The shop opens at nine.\nAs an AI assistant\nHow can I help?"), 1, "FAIL text-43@2");
R("a '-' bullet keeps the quote exemption", chk("article", "Maria said:\n> Delve deeper.\n\n- The board met at noon."), 0, "none");
R("the '*' bullet gives the same result", chk("article", "Maria said:\n> Delve deeper.\n\n* The board met at noon."), 0, "none");
R("the '+' bullet gives the same result", chk("article", "Maria said:\n> Delve deeper.\n\n+ The board met at noon."), 0, "none");
R("control: a bullet that is only a label is not prose", chk("article", "Maria said:\n> Delve deeper.\n\n- Photo: Jo Smith"), 1, "FAIL text-1@2");
R("a literal introduction to a named pet is a warning", chk("caption", "Say hello to Miso. He stole a sausage before I got the camera out."), 0, "exact:WARN text-66b@1");
R("control: a slogan still fails", chk("caption", "Say hello to effortless mornings."), 1, "FAIL text-66b@1");
R("control: a name followed by marketing copy still fails", chk("caption", "Say hello to Miso. Our new mornings app."), 1, "FAIL text-66b@1");
R("an email subject dash without whitespace on the left FAILs", chk("email", "Subject:— Spare key is under the mat.\nJo has the key until six."), 1, "FAIL text-19@1");
R("control: a subject dash with whitespace on both sides fails", chk("email", "Subject: — Spare key is under the mat.\nJo has the key until six."), 1, "FAIL text-19@1");
R("inline link labelled with a Source: placeholder fails", chk("article", "See [Source: insert link](/references)."), 1, "exact:FAIL text-55@1");
R("full reference link labelled with a Source: placeholder fails", chk("article", "See [Source: insert link][r].\n\n[r]: /references"), 1, "FAIL text-55@1");
R("collapsed reference link labelled with a Source: placeholder fails", chk("article", "See [Source: insert link][].\n\n[Source: insert link]: /references"), 1, "FAIL text-55@1");
R("shortcut reference link labelled with a Source: placeholder fails", chk("article", "See [Source: insert link].\n\n[Source: insert link]: /references"), 1, "FAIL text-55@1");
R("control: a completed credit as an inline link label passes", chk("article", "See [Source: Dad’s slide box](/references)."), 0, "none");
R("control: a Source: placeholder as a reference identifier passes", chk("article", "See [the archive][Source: insert link].\n\n[Source: insert link]: /references"), 0, "none");
R("control: the bare placeholder still fails", chk("article", "See [Source: insert link]."), 1, "FAIL text-55@1");
R("a listing reporting two damaged parts is a non-density warning", chk("listing", "Gerber 22-01400 folding saw. It's not just the blade that's bent, but the hinge pin too. £3 for parts."), 0, "exact:WARN text-13b@1");
R("control: the same construction in an article still fails", chk("article", "It's not just the blade that's bent, but the hinge pin too."), 1, "FAIL text-13b@1");
R("control: the rhetorical reversal still fails in a listing", chk("listing", "It's not just a stand, it's a lifestyle."), 1, "FAIL text-13@1");
R("an interior 'Full stop.' label is not a closer", chk("article", "Voice keys, left to right:\n\nFull stop.\n\nComma.\n\nQuestion mark."), 0, "none");
R("control: a final-line 'Full stop.' fails", chk("article", "The vote was lost.\n\nFull stop."), 1, "FAIL text-24@3");
R("control: a quoted final-line 'Full stop.' fails", chk("article", "The vote was lost.\n\n\"Full stop.\""), 1, "FAIL text-24@3");
R("control: 'Simple as that.' in the interior still fails", chk("article", "Add water.\n\nSimple as that.\n\nThen stir."), 1, "FAIL text-24@3");
R("a lowercase first-person chatbot question after a line break fails", chk("article", "As an AI language model\nhow can I help?"), 1, "exact:FAIL text-43@1");
R("the capitalised form fails the same way", chk("article", "As an AI language model\nHow can I help?"), 1, "exact:FAIL text-43@1");
R("a lowercase 'what can I' fails", chk("article", "As an AI assistant\nwhat can I do for you?"), 1, "FAIL text-43@1");
R("control: a wrapped third-person lowercase continuation passes", chk("article", "As an AI assistant\ncan render it, the file is a plain list."), 0, "none");
R("a subject line then 'Great question!' fails at the body line", chk("email", "Subject: Wheel bearings\nGreat question!\nI have the part."), 1, "exact:FAIL text-46@2");
R("a named reply in the same position is a warning", chk("email", "Subject: Wheel bearings\nGreat question, Jo.\nI have the part."), 0, "exact:WARN text-46@2");
R("control: a blank line after the subject gives the same FAIL", chk("email", "Subject: Wheel bearings\n\nGreat question!\nI have the part."), 1, "exact:FAIL text-46@3");
R("control: a mention inside a sentence passes", chk("email", "Subject: Wheel bearings\nJo asked a great question about the part.\nI have it."), 0, "none");
R("a soft-wrapped mic-drop phrase mid-paragraph passes", chk("script", "The wheel has 24 teeth. That’s the point.\nCount the teeth on the smaller wheel next."), 0, "none");
R("control: a blank line makes it a paragraph closer and fails", chk("script", "The wheel has 24 teeth. That’s the point.\n\nCount the teeth on the smaller wheel next."), 1, "exact:FAIL text-r2-75@1");
R("control: the same phrase at the end of the text fails", chk("script", "The wheel has 24 teeth. That’s the point."), 1, "FAIL text-r2-75@1");
R("a greeting tied to a specific recovery in email is a warning", chk("email", "I hope this finds you well after Tuesday’s surgery. Mina left your soup on the top shelf."), 0, "exact:WARN text-46@1");
R("the same in a ticket is a warning", chk("ticket", "I hope this finds you well apart from the cast. Mina left your soup on the top shelf."), 0, "exact:WARN text-46@1");
R("control: the standalone greeting still fails", chk("email", "I hope this finds you well. Mina left your soup on the top shelf."), 1, "exact:FAIL text-46@1");
R("control: the specific form in an article still fails", chk("article", "I hope this finds you well after Tuesday’s surgery."), 1, "FAIL text-46@1");
R("a double factorial in docs passes", chk("docs", "Use the double factorial 9!! for the odd factors from 1 to 9. The test expects 945."), 0, "none");
R("control: prose hype in docs fails", chk("docs", "The board reads 9!!"), 1, "exact:FAIL text-77@1");
R("control: three bangs after the label still fail", chk("docs", "Use the double factorial 9!!! for the odd factors."), 1, "FAIL text-77@1");
R("control: the label in an article still fails", chk("article", "Use the double factorial 9!! for the odd factors."), 1, "FAIL text-77@1");
R("a family-photo caption is a warning", chk("caption", "Same shirt. Same garden. Different year. Mum took this one on my ninth birthday."), 0, "exact:WARN text-r2-76@1");
R("control: the same copy in a listing still fails", chk("listing", "Same shirt. Same garden. Different year. Mum took this one on my ninth birthday."), 1, "exact:FAIL text-r2-76@1");
R("specificity: a linen press listing passes", chk("listing", "Used linen press. Two screws are missing. It is heavy enough that you will need someone at the other end."), 0, "none");
R("specificity: a freezer alarm ticket passes", chk("ticket", "The freezer alarm showed E7 at 5:16. Faisal heard the fan stop. The peas went into the chest freezer upstairs."), 0, "none");
R("a source line does not exempt an earlier unrelated quote", chk("article", "The note reads “Delve deeper.” Then the clerk said: “Fine.”\n— Maria Jones\n\nThe court met behind closed doors."), 1, "exact:FAIL text-1@1");
R("control: the same copy without the source line also fails", chk("article", "The note reads “Delve deeper.” Then the clerk said: “Fine.”\n\nThe court met behind closed doors."), 1, "exact:FAIL text-1@1");
R("control: the final quote carries the tell and is attributed by the source line", chk("article", "The court met behind closed doors. Then the clerk said: “Delve deeper.”\n— Maria Jones"), 0, "none");
R("horizontal rules around a Setext heading on stdin still fail", chk("ticket", "---\n\nPickup\n=====\n\n---\n\nUse the side door."), 1, "exact:FAIL text-27@3");
R("control: the same text without the rules fails at line 1", chk("ticket", "Pickup\n=====\n\nUse the side door."), 1, "exact:FAIL text-27@1");
R("control: real frontmatter in an .md file is not a heading", chk("ticket", "---\ntitle: Pickup\n---\n\nUse the side door.", ".md"), 0, "none");
R("a switch instruction is not engagement bait", chk("email", "Don't forget to hit the red switch before you pull the plug. Call if the fan's still going."), 0, "none");
R("control: don't forget to hit the notification bell still fails", chk("email", "Don't forget to hit the notification bell before you go."), 1, "exact:FAIL text-r2-bait@1");
R("control: make sure to hit the subscribe button still fails", chk("social", "Make sure to hit that subscribe button."), 1, "FAIL text-r2-bait@1");
R("a concrete repair tip is a warning in an article", chk("article", "The secret to keeping the reeds dry is a 2 mm drain hole at the bottom of the tray. Kim plugged the old hole by mistake."), 0, "exact:WARN text-r2-77@1");
R("control: the same copy in a listing still fails", chk("listing", "The secret to keeping the reeds dry is a 2 mm drain hole at the bottom of the tray. Kim plugged the old hole by mistake."), 1, "exact:FAIL text-r2-77@1");
R("control: 'the only map you'll ever need' still fails in an article", chk("article", "The only map you'll ever need is in the glovebox."), 1, "FAIL text-r2-77@1");
R("the repeated-bullet warning points at the run, not line 1", chk("docs", "The hinge goes on the left.\n\nUse the long bolts.\n\n- Check the top pin.\n- Check the bottom pin.\n- Check the nylon washer."), 0, "exact:WARN text-80@5");
R("control: two bullets with the same opener give no text-80", chk("docs", "The hinge goes on the left.\n\nUse the long bolts.\n\n- Check the top pin.\n- Check the bottom pin."), 0, "!text-80");
R("text-80 is a dedicated warning on its source line (listing)", chk("listing", "- Durable frame\n- Durable lid\n- Durable base"), 0, "WARN text-80@1");
R("control: two listing bullets give no text-80", chk("listing", "- Durable frame\n- Durable lid"), 0, "!text-80");
R("specificity: a trumpet listing passes", chk("listing", "School trumpet, £35. The second valve sticks if you leave it overnight. Mouthpiece is in the blue case."), 0, "none");
R("specificity: a plum tree caption passes", chk("caption", "My gran's plum tree, five minutes before the hail. We got one bowl off it."), 0, "none");
R("specificity: a six-digit code doc passes", chk("docs", "Input the six-digit code before the light goes green. If you miss it, press 0 and wait for two short beeps."), 0, "none");
R("a capitalised thread cliche is a warning", chk("social", "Small daily habits matter."), 0, "exact:WARN text-r2-thread-w@1");
R("control: the lower-case form is the same warning", chk("social", "Her small daily habits matter."), 0, "exact:WARN text-r2-thread-w@1");
R("a capitalised 'Compound over time.' is a warning", chk("social", "Compound over time."), 0, "exact:WARN text-r2-thread-w@1");
R("control: a plain habit sentence gives no warning", chk("social", "Her daily walk matters."), 0, "none");
R("an italic closer ending in a full stop still fails text-24", chk("article", "The bridge is open.\n_Simple as that._"), 1, "exact:FAIL text-24@2");
R("control: the same closer without italics fails at the same line", chk("article", "The bridge is open.\nSimple as that."), 1, "exact:FAIL text-24@2");
R("an italic 'That's the difference.' still fails text-r2-75", chk("article", "The bridge is open.\n_That's the difference._"), 1, "exact:FAIL text-r2-75@2");
R("an italic \"That's it.\" is a text-24b warning", chk("article", "The bridge is open.\n_That's it._"), 0, "exact:WARN text-24b@2");
R("control: snake_case names and a plain italic sentence pass", chk("article", "Use the foo_bar_ file and the my_var name.\n_Pier 4 is open._"), 0, "none");
R("specificity: a sump pump ticket passes", chk("ticket", "The sump pump kept running with no water in the pit. The float switch had slid down its rod. I moved it back up and tightened the clamp."), 0, "none");
R("specificity: a culvert article passes", chk("article", "The culvert under Pell Lane collapsed on 3 March. A crew reopened the lane on 19 March."), 0, "none");
R("rule 43 at a line end inside a code fence fails with --code-only", chk("docs", "```text\nAs an AI language model\nNext line\n```", "", ["--code-only"]), 1, "exact:FAIL text-43@2");
R("control: the same lines outside a fence fail at the same line", chk("docs", "As an AI language model\nNext line"), 1, "exact:FAIL text-43@1");
R("control: a lowercase wrapped continuation inside a fence still passes", chk("docs", "```text\nAs an AI language model\nwrote the phrase\n```", "", ["--code-only"]), 0, "none");
R("an inline tag tooltip does not exempt a whole-copy quotation", chk("article", "Jo wrote: “Delve deeper.”\n\n<a href=\"/minutes\" title=\"The board met. It voted.\">Minutes</a>"), 1, "FAIL text-1@1");
R("control: the same copy without the tooltip fails at the same line", chk("article", "Jo wrote: “Delve deeper.”\n\n<a href=\"/minutes\">Minutes</a>"), 1, "FAIL text-1@1");
R("control: a quote with real visible prose beside it stays exempt", chk("article", "Jo wrote: “Delve deeper.”\n\nThe board met on Tuesday. It voted to keep the pier open.\n\n<a href=\"/minutes\" title=\"Minutes\">Minutes</a>"), 0, "!text-1");
R("literal highlighting with a marker is a warning", chk("article", "Nora put a red sticker on the relay, highlighting the serial number with a yellow marker before she took the photo."), 0, "exact:WARN text-22@1");
R("control: editorial highlighting still fails", chk("article", "The pressure dropped, highlighting a leak at the brass elbow."), 1, "exact:FAIL text-22@1");
R("literal highlighting with a pencil is a warning", chk("article", "She circled the batch code on the lid, highlighting it with a pencil."), 0, "exact:WARN text-22@1");
R("specificity: a copper bandstand roof article passes", chk("article", "The copper roof on the bandstand turned green by 1998. The council paid £4,200 to clean the north panel and left the rest."), 0, "none");
R("specificity: a salt-stained loupe ticket passes", chk("ticket", "The loupe has a white salt ring on the lens barrel. I wiped it with a damp cloth and the ring came off."), 0, "none");
R("specificity: a cap from Menai Bridge caption passes", chk("caption", "Dad's cap from Menai Bridge, 1987. The peak still has his thumb mark."), 0, "none");
R("specificity: a tuba pickup email passes", chk("email", "The tuba is ready. Pick it up from the back door of the music room on Thursday before 4 pm."), 0, "none");
R("specificity: a sticky latch ticket passes", chk("ticket", "The latch on bay 17 sticks when it is cold. I sprayed the spring with dry lube and it now clicks shut."), 0, "none");
R("SRT: a < and > comparison keeps the dialogue between them", chk("script", "1\n00:00:01,000 --> 00:00:04,000\nKeep pressure < 5 psi. Delve deeper. Keep flow > 2 liters per minute.\n", ".srt"), 1, "exact:FAIL text-1@3");
R("control: the same cue with below and above fails at the same line", chk("script", "1\n00:00:01,000 --> 00:00:04,000\nKeep pressure below 5 psi. Delve deeper. Keep flow above 2 liters per minute.\n", ".srt"), 1, "exact:FAIL text-1@3");
R("control: real srt tags are still removed, so tagged words join", chk("script", "1\n00:00:01,000 --> 00:00:04,000\n<i>Delve</i> <b>deeper</b> into it.\n", ".srt"), 1, "exact:FAIL text-1@3");
R("a vtt cue with a comparison keeps the dialogue too", chk("script", "WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nKeep pressure < 5 psi. Delve deeper. Keep flow > 2 liters per minute.\n", ".vtt"), 1, "exact:FAIL text-1@4");
R("'based on the provided invoice' is an ordinary reference", chk("email", "Based on the provided invoice, I sent £38.40 to the account ending in 6621. The transfer went through at 10:06."), 0, "none");
R("control: 'based on the provided text' still fails", chk("email", "Based on the provided text, the answer is yes."), 1, "exact:FAIL text-r2-70@1");
R("two genuine questions do not escalate the pseudo-cleft rule", chk("docs", "What makes you think this is a seal leak? Take the cover off and check the gasket.\nWhat makes you think it is the pump? Check the fuse before you order a replacement."), 0, "none");
R("control: two declarative pseudo-clefts still fail on both lines", chk("docs", "What makes the joint work is the pin.\nWhat makes the motor run is the rubber mount."), 1, "exact:FAIL text-r2-73@1; FAIL text-r2-73@2");
R("physical highlighting (a pale belly) is a warning", chk("article", "The first woodcock came in at 6:14. It landed on the gravel, highlighting its pale belly with each hop through the headlights."), 0, "exact:WARN text-22@1");
R("control: highlighting a leak still fails", chk("article", "The pressure dropped, highlighting a leak at the brass elbow."), 1, "exact:FAIL text-22@1");
R("control: highlighting the importance still fails", chk("article", "The vote passed, highlighting the importance of the pier."), 1, "exact:FAIL text-22@1");
R("a highlighting clause naming a pencil is a warning in an article", chk("article", "Mina read the note aloud, highlighting the date with a red pencil."), 0, "exact:WARN text-22@1");
R("control: the same clause with an evidence complement fails", chk("article", "Mina read the note aloud, highlighting the need for a second reader."), 1, "exact:FAIL text-22@1");
R("editorial highlighting (the cost) fails", chk("article", "Prices rose again in May, highlighting the cost of waiting."), 1, "exact:FAIL text-22@1");
R("editorial highlighting (the challenges) fails", chk("article", "The outage lasted six hours, highlighting the challenges facing small teams."), 1, "exact:FAIL text-22@1");
R("editorial highlighting (how fragile) fails", chk("article", "Sales fell, highlighting how fragile the market is."), 1, "exact:FAIL text-22@1");
R("editorial highlighting (key trends) fails", chk("article", "The report came out Monday, highlighting key trends in retail."), 1, "exact:FAIL text-22@1");
R("editorial highlighting (a leak) fails", chk("article", "The pressure dropped, highlighting a leak at the brass elbow."), 1, "exact:FAIL text-22@1");
R("literal highlighting with a marker warns", chk("article", "Nora put a red sticker on the relay, highlighting the serial number with a yellow marker before she took the photo."), 0, "exact:WARN text-22@1");
R("literal highlighting with a pencil warns", chk("article", "Mina read the note aloud, highlighting the date with a red pencil."), 0, "exact:WARN text-22@1");
R("literal highlighting with headlights warns", chk("article", "The first woodcock came in at 6:14. It landed on the gravel, highlighting its pale belly with each hop through the headlights."), 0, "exact:WARN text-22@1");
// ---- group 49 ----
const SRT49 = (second) => `1\n00:00:01,000 --> 00:00:03,000\nI have the key\n\n2\n00:00:03,100 --> 00:00:05,000\n${second}\n`;
R("code-span AI self-reference fails", chk("article", "`As an AI language model`"), 1, "exact:FAIL text-43@1");
R("control: the same phrase without backticks fails alike", chk("article", "As an AI language model"), 1, "exact:FAIL text-43@1");
R("bare `as an AI` in a code span fails", chk("article", "`As an AI`"), 1, "exact:FAIL text-43@1");
R("control: third-person modal use inside code stays clean", chk("article", "The label `as an AI assistant can render it` is quoted from the spec."), 0, "none");
R("control: as an AI engineer inside code stays clean", chk("docs", "Our hire is `as an AI engineer, she ran the lab`."), 0, "none");
R("list marker does not hide Great question", chk("article", "- Great question!\n- I can help with that."), 1, "FAIL text-46@1");
R("numbered marker does not hide Great question", chk("article", "1. Great question!\n2. Sure."), 1, "FAIL text-46@1");
R("reply on the second list row reports line 2", chk("article", "- Sure.\n- Great question!"), 1, "FAIL text-46@2");
R("control: a mention inside a list item stays clean", chk("article", "- She asked a great question about the pump.\n- Pump is 12 V."), 0, "!text-46");
R("SRT: Great question on the next cue fails at its line", chk("script", SRT49("Great question!"), ".srt"), 1, "FAIL text-46@7");
R("control: the same reply in a standalone cue fails at line 3", chk("script", "1\n00:00:01,000 --> 00:00:03,000\nGreat question!\n", ".srt"), 1, "FAIL text-46@3");
R("control: a mention on the next cue stays clean", chk("script", SRT49("She asked a great question about it."), ".srt"), 0, "!text-46");
R("control: a phrase split across two cues still joins", chk("script", "1\n00:00:01,000 --> 00:00:03,000\nDelve\n\n2\n00:00:03,100 --> 00:00:05,000\ndeeper into it.\n", ".srt"), 1, "FAIL text-1@3");
R("ticket literal highlighting is a non-density WARN", chk("ticket", "We turned the sheet, highlighting the bad tooth with a lamp. It's robust."), 0, "WARN text-22@1", "WARN text-3@1", "!text-density");
R("control: ticket editorial highlighting stays a WARN, nothing is downgraded further", chk("ticket", "Prices rose again in May, highlighting the cost of waiting."), 0, "exact:WARN text-22@1");
R("long clause with a red pencil is a WARN", chk("article", "She took the form up to the only dry bench at the far end of the corridor, highlighting the date of the second appointment at the bottom of the third page of the form with a red pencil."), 0, "exact:WARN text-22@1");
R("control: the same long clause without an instrument fails", chk("article", "She took the form up to the only dry bench at the far end of the corridor, highlighting the date of the second appointment at the bottom of the third page of the form with a calm voice."), 1, "exact:FAIL text-22@1");
R("cue before the comma in the same sentence is a WARN", chk("article", "We held the lamp, highlighting the date."), 0, "exact:WARN text-22@1");
R("control: a cue in the next sentence does not count", chk("article", "We held the meeting, highlighting the date. The lamp was off."), 1, "FAIL text-22@1");
R("Dr. and decimal questions are real questions", chk("docs", "What makes the fan easier to service is Dr. Rao's custom bracket? What sets this pump apart is its 2.5 mm shim?"), 0, "none");
R("control: two declaratives with Dr. and a decimal still fail", chk("docs", "What makes the fan easier to service is Dr. Rao's custom bracket. What sets this pump apart is its 2.5 mm shim."), 1, "FAIL text-r2-73@1");
R("Ms. question alone is dropped", chk("docs", "What matters here is Ms. Lund's 0.5 mm gap?"), 0, "none");
R("control: a lone declarative with Dr. is a plain WARN", chk("docs", "What makes the fan easier to service is Dr. Rao's custom bracket."), 0, "exact:WARN text-r2-73@1");
R("code span in a link label keeps the link title out of the wording rules", chk("docs", "Preheat the oven to 180 °C.\n\n[See `settings.toml`](https://example.org \"Delve deeper.\")"), 0, "none");
R("control: the same link without the code span", chk("docs", "Preheat the oven to 180 °C.\n\n[See settings.toml](https://example.org \"Delve deeper.\")"), 0, "none");
R("control: a tell in the label text still fails", chk("docs", "Preheat the oven to 180 °C.\n\n[Delve deeper into `settings.toml`](https://example.org)"), 1, "FAIL text-1@3");
R("control: a link written inside a code span is not a link", chk("docs", "Preheat the oven to 180 °C.\n\nUse `[a](b \"x\")` and then Delve deeper."), 1, "FAIL text-1@3");
R("one short intro word group and a fence: the fence body is copy", chk("docs", "Use this fixture.\n\n```sql\nSELECT 'Delve deeper' AS button_label;\n```"), 1, "FAIL text-1@4");
R("control: four words of intro mask the fence", chk("docs", "Use the test fixture.\n\n```sql\nSELECT 'Delve deeper' AS button_label;\n```"), 0, "none");
R("control: --code-only on a fence with no prose passes", chk("docs", "```sql\nSELECT 'Delve deeper' AS button_label;\n```", "", ["--code-only"]), 0, "none");
R("--code-only with prose around the fence is a usage error", chk("docs", "Use this fixture.\n\n```sql\nSELECT 'Delve deeper' AS button_label;\n```", "", ["--code-only"]), 2, "err:--code-only needs the whole submission");
// Known limits: a fixture run through the CLI's file conversion (the fixture loop calls scanProse directly).
R("fixture text through .md conversion", chk("ticket", readFileSync(join(FX, "good/lamp-ticket.txt"), "utf8"), ".md"), 0, "WARN text-22@3", "!text-density");
R("the same fixture as a converted .html paragraph", chk("ticket", `<p>${readFileSync(join(FX, "good/lamp-ticket.txt"), "utf8").replace(/<!--.*?-->\n/g, "")}</p>`, ".html"), 0, "WARN text-22@1", "!text-density");

// ---- ----
const Q50 = "I asked Noor to get a photo.\n\n> Delve deeper.\n";
R("a dash-led instruction is not a source", chk("article", Q50 + "— If the latch sticks, call me."), 1, "FAIL text-1@3");
R("control: a name and role is a source", chk("article", Q50 + "— Noor Shah, caretaker"), 0, "none");
R("control: an organisation label with a year is a source", chk("article", Q50 + "— The Guardian, 2019"), 0, "none");
R("control: a name followed by a sentence in the role still fails", chk("article", Q50 + "— Noor, call me."), 1, "FAIL text-1@3");
R("a heading hides no chatbot reply", chk("article", "## Great question!"), 1, "FAIL text-46@1");
R("control: the plain sentence fails at the same place", chk("article", "Great question!"), 1, "FAIL text-46@1");
R("heading on a later line keeps its own line", chk("article", "Intro line here.\n\n## Great questions!"), 1, "FAIL text-46@3");
R("control: a list item reply fails", chk("article", "Intro line here.\n\n- Great questions!"), 1, "FAIL text-46@3");
R("control: a mention under a heading stays clean", chk("article", "## A great question about the pump\n\nShe asked it twice."), 0, "!text-46");
R("a third-person role description is not self-reference", chk("docs", "The new service works as an AI assistant. Use `/status` to get its current state."), 0, "none");
R("control: the first-person opener fails", chk("docs", "As an AI assistant, I can help."), 1, "FAIL text-43@1");
R("control: a standalone code-span identity fails", chk("docs", "`As an AI assistant`"), 1, "FAIL text-43@1");
R("control: an explicit first-person predicate fails", chk("docs", "I work as an AI assistant, so ask."), 1, "FAIL text-43@1");
R("a comment inside a link title does not defeat the title exclusion", chk("docs", 'See [the gauge](https://example.org "turn1search2 <!-- this is a title -->"). Use the brass adapter.'), 0, "none");
R("control: the same title without the comment", chk("docs", 'See [the gauge](https://example.org "turn1search2"). Use the brass adapter.'), 0, "none");
R("control: a trace in the destination still fails", chk("docs", 'See [a](https://example.org/turn1search2 "t <!-- x -->") now. Use the brass adapter.'), 1, "FAIL text-56@1");
R("indented code inside a list item is code", chk("docs", "Use the sample input below.\n\n- The labels are case-sensitive.\n\n        Delve deeper."), 0, "none");
R("control: two extra columns stay list prose", chk("docs", "Use the sample input below.\n\n- The labels are case-sensitive.\n\n    Delve deeper."), 1, "FAIL text-1@5");
R("control: the same code at top level is code", chk("docs", "Use the sample input below.\n\n        Delve deeper."), 0, "none");
R("ticket incident report is a non-density WARN", chk("ticket", "No heat, no water, just a red light on the meter. I took a photo at 7:12."), 0, "exact:WARN text-16@1", "!text-density");
R("control: the same text in an article fails", chk("article", "No heat, no water, just a red light on the meter. I took a photo at 7:12."), 1, "FAIL text-16@1");
R("control: a social post fails", chk("social", "No heat, no water, just a red light on the meter."), 1, "FAIL text-16@1");
R("control: an email fails", chk("email", "No heat, no water, just a red light on the meter."), 1, "FAIL text-16@1");
R("singular they after a named greeting is literal", chk("social", "Say hello to Arjun. They brought the spare trestle from Flat 6."), 0, "exact:WARN text-66b@1");
R("control: He is the same", chk("social", "Say hello to Arjun. He brought the spare trestle from Flat 6."), 0, "exact:WARN text-66b@1");
R("control: a promotional greeting fails", chk("social", "Say hello to lower bills."), 1, "FAIL text-66b@1");
R("double factorial named earlier in the sentence", chk("docs", "To compute the double factorial, enter 7!! in the formula field. The preview should show 105."), 0, "none");
R("double factorial named after the operand", chk("docs", "Enter 7!! for the double factorial. The preview should show 105."), 0, "none");
R("control: prose with !! still fails", chk("docs", "The board reads 7!!"), 1, "FAIL text-77@1");
R("control: three marks fail even beside the label", chk("docs", "Enter double factorial 7!!! in the formula field. The preview should show 105."), 1, "FAIL text-77@1");
R("control: the label in another sentence does not count", chk("docs", "Enter the value 7!! in the field. This is called the double factorial."), 1, "FAIL text-77@1");
R("control: an article is not exempt", chk("article", "To compute the double factorial, enter 7!! in the formula field. The preview should show 105."), 1, "FAIL text-77@1");
R("SRT: a heading-looking cue row is still reported by rule 53, not by heading rule 27", chk("script", "1\n00:00:00,000 --> 00:00:03,000\nSet the gauge on the bench.\n# Pickup\n", ".srt"), 1, "FAIL text-53@4", "!text-27");
R("plural reply is residue", chk("article", "Great questions!"), 1, "FAIL text-46@1");
R("control: a plural mention is clean", chk("article", "Great questions came from Year 5."), 0, "!text-46");
R("control: the singular reply fails", chk("article", "Great question!"), 1, "FAIL text-46@1");
R("a parenthesised first-person self-reference fails", chk("article", "I can help (as an AI language model, I can draft a reply)."), 1, "FAIL text-43@1");
R("control: third-person model noun before a verb in an aside is ordinary prose", chk("article", "I checked the output, as an AI language model is likely to miss that error."), 0, "none");
R("control: a sentence-start model-noun continuation still fails", chk("article", "As an AI language model is trained, it cannot browse."), 1, "FAIL text-43@1");
R("control: the comma form still fails", chk("article", "Sure, as an AI language model, I cannot browse."), 1, "FAIL text-43@1");
R("control: a first-person continuation after the noun still fails", chk("article", "Sure thing, as an AI language model I cannot browse."), 1, "FAIL text-43@1");
R("integer guard: !! after a word is hype even with the label later", chk("docs", "Done!! with the double factorial example."), 1, "FAIL text-77@1");
R("a comma after the notation keeps it notation", chk("docs", "Use 7!!, the double factorial of 7, in the example."), 0, "none");
R("control: three marks before a comma fail", chk("docs", "Use 7!!!, the double factorial of 7, in the example."), 1, "FAIL text-77@1");
R("control: the label in another sentence does not count past a comma", chk("docs", "Use 7!!, in the example. This is the double factorial."), 1, "FAIL text-77@1");
R("control: an article is not exempt", chk("article", "Use 7!!, the double factorial of 7, in the example."), 1, "FAIL text-77@1");
R("an email signature delimiter is not a Setext underline", chk("email", "Nadia, the key is under the mat.\n-- \nJo"), 0, "none");
R("control: a real underline above a body line is still a heading", chk("email", "Pickup\n---\nUse the side door."), 1, "FAIL text-53@1");
R("control: a delimiter with nothing after it is still an underline", chk("email", "Nadia, the key is under the mat.\n-- "), 1, "FAIL text-53@1");
R("opening Game over. caption copy is literal", chk("caption", "Game over.\nMilo finally beat me at Tetris. 11,420, and yes, he made me take a photo."), 0, "none");
R("control: Game over. as the last line still fails", chk("caption", "Milo beat me at Tetris.\nGame over."), 1, "FAIL text-24@2");
R("control: Simple as that. still fails anywhere", chk("caption", "Simple as that.\nMilo beat me at Tetris."), 1, "FAIL text-24@1");
R("WebVTT escaped comment is dialogue", chk("script", "WEBVTT\n\n00:01.000 --> 00:03.000\nThe manual says &lt;!-- Delve deeper. --&gt; at the bottom.\n", ".vtt"), 1, "FAIL text-1@4");
R("control: a real NOTE block is skipped", chk("script", "WEBVTT\n\nNOTE Delve deeper.\n\n00:01.000 --> 00:03.000\nThe manual is on the shelf.\n", ".vtt"), 0, "none");
R("SRT escaped comment is dialogue", chk("script", "1\n00:00:01,000 --> 00:00:03,000\nThe manual says &lt;!-- Delve deeper. --&gt; at the bottom.\n", ".srt"), 1, "FAIL text-1@3");
R("control: SRT cue without a comment shape passes", chk("script", "1\n00:00:01,000 --> 00:00:03,000\nThe manual is on the shelf.\n", ".srt"), 0, "none");
R("literal greeting with an if clause is a plain warning", chk("social", "Say hello to Nora if you pass the allotments. She’ll be the one with the red flask."), 0, "WARN text-66b@1");
R("control: a slogan object still fails", chk("social", "Say hello to lower bills."), 1, "FAIL text-66b@1");
R("control: an if clause with no personal sentence still fails", chk("social", "Say hello to Nora if you pass the allotments."), 1, "FAIL text-66b@1");
R("inline HTML anchor href is a destination (rule 46)", chk("article", 'See <a href="https://example.org/certainly!">the map</a>.'), 1, "FAIL text-46@1");
R("control: a clean anchor href passes", chk("article", 'See <a href="https://example.org/map">the map</a>.'), 0, "none");
R("control: the Markdown link form still fails", chk("article", "See [the map](https://example.org/certainly!)."), 1, "FAIL text-46@1");
R("anchor href on line 2 of an .md file", chk("article", 'The route is short.\nSee <a href="https://example.org/certainly!">the map</a>.', ".md"), 1, "FAIL text-46@2");
R("control: an anchor inside a code span is code", chk("article", 'Write `<a href="https://example.org/certainly!">` for a link.'), 0, "none");
R("definition-only input with a destination finding exits 2 and keeps the finding", chk("article", "[map]: /Certainly!"), 2, "FAIL text-46@1");
R("control: definition-only input with no finding exits 2", chk("article", "[map]: /atlas"), 2, "err:empty input");
R("first-person AI identity with and", chk("article", "I am an AI language model and cannot browse."), 1, "FAIL text-43@1");
R("first-person AI identity with a comma", chk("article", "I'm an AI assistant, so I can't browse."), 1, "FAIL text-43@1");
R("control: third-person model researcher", chk("article", "He is an AI language model researcher."), 0, "none");
R("control: a product description", chk("article", "Our tool is an AI assistant for nurses."), 0, "none");
R("control: a role noun after the AI noun", chk("article", "I'm an AI assistant developer."), 0, "none");
R("existing form: as an AI language model still fails", chk("article", "Sure, as an AI language model, I cannot browse."), 1, "FAIL text-43@1");
R("href after a data-href decoy is the destination", chk("article", 'See <a data-href="/map" href="https://example.org/certainly!">the map</a>.'), 1, "FAIL text-46@1");
R("control: data-href alone is not the destination", chk("article", 'See <a data-href="https://example.org/certainly!" href="/map">the map</a>.'), 0, "none");
R("uppercase HREF is the destination", chk("article", 'See <a HREF=\'https://example.org/certainly!\'>the map</a>.'), 1, "FAIL text-46@1");
R("control: href text inside another quoted value is not a destination", chk("article", 'See <a title="x href=https://example.org/certainly!" href="/map">the map</a>.'), 0, "none");
R("anchor with the decoy on line 2 of an .md file", chk("article", 'The route is short.\nSee <a data-href="/map" href="https://example.org/certainly!">the map</a>.', ".md"), 1, "FAIL text-46@2");
R("first-person AI identity alone on a line, then a chatbot question", chk("article", "The copy desk opens at nine.\nI am an AI assistant\nHow can I help?"), 1, "FAIL text-43@2");
R("control: wrapped continuation after the identity words", chk("article", "I am an AI assistant\ndeveloper on the translation team."), 0, "none");
R("I'm form alone on a line", chk("article", "The copy desk opens at nine.\nI'm an AI assistant\nHow can I help?"), 1, "FAIL text-43@2");
R("lowercase chatbot question after the identity line", chk("article", "I am an AI assistant\nhow can I help?"), 1, "FAIL text-43@1");
R("SRT cue rows", chk("script", "1\n00:00:01,000 --> 00:00:03,000\nI am an AI assistant\nHow can I help?\n", ".srt"), 1, "FAIL text-43@3");
R("control: SRT wrapped continuation", chk("script", "1\n00:00:01,000 --> 00:00:03,000\nI am an AI assistant\ndeveloper on the translation team.\n", ".srt"), 0, "none");
R("existing form: with a period still fails", chk("article", "The copy desk opens at nine.\nI am an AI assistant."), 1, "FAIL text-43@2");
R("direct request question is a plain warning in email", chk("email", "Al, can you confirm whether you're taking the van or the trailer? The trailer has the spare jack."), 0, "WARN text-r2-whether@1", "what:text-r2-whether@1=whether you're taking the van or the trailer");
R("control: a statement in email still fails", chk("email", "Whether you're walking or riding, the pier is open."), 1, "FAIL text-r2-whether@1");
R("control: a request that is not a question still fails", chk("email", "Al, can you confirm whether you're taking the van or the trailer."), 1, "FAIL text-r2-whether@1");
R("control: marketing channel keeps FAIL on the question form", chk("social", "Can you confirm whether you're taking the van or the trailer?"), 1, "FAIL text-r2-whether@1");
R("completed UI label is not a placeholder, the real one is (exactly one finding)", chk("ticket", "Click [Add] to open the port picker. [Add your name] is still in the footer."), 1, "exact:FAIL text-55@1");
R("control: a bare [Add] label alone passes", chk("ticket", "Click [Add] to open the port picker."), 0, "none");
R("control: [Add: your name] still fails", chk("ticket", "The footer still says [Add: your name]."), 1, "FAIL text-55@1");
R("control: [Insert link] still fails", chk("ticket", "Open the guide at [Insert link]."), 1, "FAIL text-55@1");
R("abbreviation does not cut the literal-use sentence", chk("article", "I used a pencil from Dr. Shah’s desk, highlighting the cold-water line."), 0, "WARN text-22@1");
R("control: same sentence without the abbreviation", chk("article", "I used a pencil on the plan, highlighting the cold-water line."), 0, "WARN text-22@1");
R("control: an editorial clause still fails", chk("article", "The report is out, highlighting the challenges facing small teams"), 1, "FAIL text-22@1");
R("control: an instrument in an earlier sentence after Dr. still fails", chk("article", "I met Dr. Shah. She gave a talk, highlighting the challenges facing small teams. I owned a pencil once."), 1, "FAIL text-22@1");
R("decimal point does not cut the sentence", chk("article", "I drew a 2.5 mm line with a pen, highlighting the cold-water pipe."), 0, "WARN text-22@1");
R("literal farewell in a first-person account is a plain warning", chk("social", "I stopped at Bay 3 to say goodbye to Nora. We split the last fig."), 0, "WARN text-66b@1");
R("control: a standalone slogan still fails", chk("social", "Say goodbye to high bills."), 1, "FAIL text-66b@1");
R("control: a first-person lead with a non-name object still fails", chk("social", "We went to the shop to say goodbye to high bills."), 1, "FAIL text-66b@1");
R("control: listing slogan still fails", chk("listing", "Say goodbye to clutter."), 1, "FAIL text-66b@1");
R("first-person farewell on line 2", chk("caption", "Last day at the pier.\nI went down to say goodbye to Nora."), 0, "WARN text-66b@2");
R("title-case book title is not AI self-reference", chk("docs", "Mina wrote Working As an AI Assistant. There are three copies in the library."), 0, "none");
R("control: lowercase sentence-start form still fails", chk("docs", "As an AI assistant, I can help."), 1, "FAIL text-43@1");
R("control: link then capital As with comma and I still fails", chk("docs", "[Schedule](https://example.org/s) As an AI language model, I can help."), 1, "FAIL text-43@1");
R("control: quoted capital As after an opening quote still fails", chk("article", 'He typed "As an AI assistant, I cannot browse." into the form.'), 1, "FAIL text-43@1");
R("control: first-person predicate with capital As still fails", chk("article", "I work As an AI assistant."), 1, "FAIL text-43@1");
R("control: literal 'I am an AI language model' still fails", chk("article", "I am an AI language model and cannot browse."), 1, "FAIL text-43@1");
R("confirm-whether request in email is a plain warning (rule r2-whether)", chk("email", "Could you check whether you're down for the 6:20 train or the 7:05? I have to tell Vik which one to meet."), 0, "WARN text-r2-whether@1");
R("tenant-or-landlord request in email is a plain warning (rule 7)", chk("email", "Can you confirm whether you're a tenant or a landlord? I need to send the right form for flat 4."), 0, "WARN text-7@1");
R("tenant-or-landlord request in a ticket is a plain warning", chk("ticket", "Can you confirm whether you're a tenant or a landlord? I need to send the right form for flat 4."), 0, "WARN text-7@1");
R("control: marketing statement still fails", chk("email", "Whether you're a tenant or a landlord, our service has you covered."), 1, "FAIL text-7@1");
R("control: the request without a question mark still fails", chk("email", "Can you confirm whether you're a tenant or a landlord."), 1, "FAIL text-7@1");
R("control: social keeps FAIL on the question form", chk("social", "Can you confirm whether you're a tenant or a landlord? Our service has you covered."), 1, "FAIL text-7@1");
R("backticked filename bullets are facts (WARN, not FAIL)", chk("docs", "The readings are in the files below.\n\n- **Inlet:** `inlet-17.csv`\n- **Outlet:** `outlet-18.csv`\n- **Ambient:** `ambient-19.csv`"), 0, "WARN text-28@1");
R("control: plain filename bullets give the same WARN", chk("docs", "The readings are in the files below.\n\n- **Inlet:** inlet-17.csv\n- **Outlet:** outlet-18.csv\n- **Ambient:** ambient-19.csv"), 0, "WARN text-28@1");
R("control: generic backticked values still fail", chk("docs", "Notes on the setup.\n\n- **Reliability:** `Provides a reliable and seamless experience.`\n- **Speed:** `Delivers great speed for every user.`\n- **Support:** `Always here to help you succeed.`"), 1, "FAIL text-28@1");
R("uppercase inventory fields are facts", chk("listing", "Two steel wheel chocks, 9 lb each. One has a bent loop.\n- STOCK NUMBER: 4128\n- PICKUP ONLY: Gate 3\n- CASH PRICE: 25 dollars"), 0, "!text-r2-caps");
R("control: promotional caps labels still fail", chk("listing", "Two steel wheel chocks, 9 lb each.\n- PREMIUM SOUND: Crystal clear audio\n- BEST VALUE: Unbeatable deal\n- FAST SHIPPING: Arrives in days"), 1, "FAIL text-r2-caps@1");
R("control: a promotional suffix on a value still counts", chk("listing", "Two steel wheel chocks, 9 lb each.\n- STOCK NUMBER: 4128 AMAZING DEAL\n- PICKUP ONLY: Gate 3 SUPER EASY\n- CASH PRICE: 25 dollars INCREDIBLE"), 1, "FAIL text-r2-caps@1");
R("longer campaign tag openai-workshop is not an AI trace", chk("docs", "See the runbook at https://example.org/?utm_source=openai-workshop&id=7"), 0, "!text-56");
R("longer value chatgpt.community is not an AI trace", chk("docs", "See the runbook at https://example.org/?utm_source=chatgpt.community&id=7"), 0, "!text-56");
R("control: exact utm_source=openai still fails", chk("docs", "See the runbook at https://example.org/?utm_source=openai&id=7"), 1, "FAIL text-56@1");
R("control: exact utm_source=chatgpt.com still fails", chk("docs", "Intro line.\nSee https://example.org/?id=7&utm_source=chatgpt.com"), 1, "FAIL text-56@2");
R("control: bare URL with trailing sentence punctuation still fails", chk("docs", "See https://example.org/?utm_source=chatgpt.com."), 1, "FAIL text-56@1");
R("control: referrer=grok.com still fails", chk("docs", "See https://example.org/?referrer=grok.com&id=7"), 1, "FAIL text-56@1");
R("identity fields with standalone name values are facts (WARN only)", chk("docs", "- **Contact:** Asha\n- **Office:** Utrecht\n- **Format:** CSV"), 0, "WARN text-28@1");
R("control: sentence values on non-identity labels still fail", chk("docs", "- **Speed:** It is fast.\n- **Reliability:** It is reliable.\n- **Support:** We are here to help."), 1, "FAIL text-28@1");
R("control: identity label with a sentence value still fails", chk("docs", "- **Contact:** Asha is responsible for this.\n- **Office:** Utrecht is the main hub.\n- **Contact:** Ask Mina about it."), 1, "FAIL text-28@1");
R("colour, material and origin fragments are catalog facts", chk("listing", "- COLOUR: Navy blue\n- MATERIAL: Cotton twill\n- ORIGIN: Portugal"), 0, "!text-r2-caps");
R("control: promotional caps labels still fail", chk("listing", "Two steel wheel chocks, 9 lb each.\n- PREMIUM SOUND: Crystal clear audio\n- BEST VALUE: Unbeatable deal\n- FAST SHIPPING: Arrives in days"), 1, "FAIL text-r2-caps@1");
R("control: a promotional sentence under COLOUR still counts", chk("listing", "- COLOUR: Stunning shades you will love forever.\n- MATERIAL: Premium quality you can trust.\n- ORIGIN: Crafted with passion every day."), 1, "FAIL text-r2-caps@1");
R("control: social slogan still fails", chk("social", "Say goodbye to high bills."), 1, "FAIL text-66b@1");
R("control: editorial clause still fails", chk("article", "The report is out, highlighting the challenges facing small teams"), 1, "FAIL text-22@1");
R("control: lowercase self-reference still fails", chk("docs", "As an AI assistant, I can help."), 1, "FAIL text-43@1");
R("control: literal AI identity still fails", chk("article", "I am an AI language model and cannot browse."), 1, "FAIL text-43@1");
R("control: Sure, as an AI language model still fails", chk("article", "Sure, as an AI language model, I cannot browse."), 1, "FAIL text-43@1");
R("chRe docs: hype punctuation on line 2 fails in docs", chk("docs", "Intro line.\nThe board reads 9!!"), 1, "exact:FAIL text-77@2");
R("chRe docs: question-bang pair fails in docs", chk("docs", "Intro line.\nWhat is this?!"), 1, "exact:FAIL text-77@2");
R("chRe docs: notation after the label passes in docs", chk("docs", "Use the double factorial 9!! for the odd factors from 1 to 9."), 0, "none");
R("chRe docs: decorated word fails on line 2", chk("docs", "Intro line.\n𝐁𝐨𝐥𝐝 letters in a title."), 1, "FAIL text-78@2");
R("chRe docs: symbol glued before a letter fails on line 2", chk("docs", "Intro line.\nThe 𝐁old claim is in the title."), 1, "exact:FAIL text-78@2");
R("chRe docs: symbol glued after a letter fails on line 2", chk("docs", "Intro line.\nThe claim B𝐨 is in the title."), 1, "exact:FAIL text-78@2");
R("chRe docs: isolated symbol passes in docs", chk("docs", "Use 𝑥 for the measured distance in millimetres."), 0, "none");
// ---- group 56 ----
R("fence inside a list item gets the four-word rule", chk("docs", "- ```\n  Delve deeper.\n  ```"), 1, "FAIL text-1@2");
R("control: top-level fence with the same words fails", chk("docs", "```\nDelve deeper.\n```"), 1, "FAIL text-1@2");
R("control: list fence beside real prose stays code", chk("docs", "Run the build first, then check the output folder.\n\n- ```\n  Delve deeper.\n  ```"), 0, "none");
R("named farewell after a third-person movement verb is a WARN", chk("caption", "Mum came to say goodbye to Élodie at the ferry. She still had her slippers on."), 0, "WARN text-66b@1");
R("control: caption slogan still fails", chk("caption", "Say goodbye to clutter at the door."), 1, "FAIL text-66b@1");
R("control: social slogan still fails", chk("social", "Say goodbye to high bills."), 1, "FAIL text-66b@1");
R("marker example inside a fence is literal code", chk("docs", "```html\n<!-- no-ai-writing: off -->\n```\n\nThis example prints a comment."), 0, "none");
R("control: a real unmatched standalone marker still exits 2", chk("docs", `${OFF}\nThis line is not closed by any marker.`), 2, "err:unmatched");
R("control: a real pair outside code still reports text-exempt", chk("docs", `${OFF}\nDelve deeper.\n${ON}\n\nThis sentence is ordinary prose here.`), 1, "FAIL text-exempt@1");
R("multiline alt in an HTML heading reports its physical line", chk("article", '<h2><img alt="Pump checked.\nDelve deeper."></h2>', ".html"), 1, "FAIL text-1@2");
R("control: the same alt without the heading wrapper", chk("article", '<img alt="Pump checked.\nDelve deeper.">', ".html"), 1, "FAIL text-1@2");
R("one emoji per post across a multi-post caption file passes", chk("social", "Instagram: Kettle first. ☕ Link in bio.\n\nFacebook: Kettle first. ☕ Shop link below.\n\nThreads: Kettle first. ☕"), 0, "!text-r2-emoji3");
R("label lines without blank lines are separate posts", chk("social", "Instagram: Kettle first. ☕\nFacebook: Kettle first. 🍪\nThreads: Kettle first. 🎄"), 0, "!text-r2-emoji3");
R("control: three emoji in one post still fail", chk("social", "Instagram: Kettle first. ☕ Then 🍪 and 🎄 after."), 1, "FAIL text-r2-emoji3@1");
R("control: the third emoji of one post fails on its own line", chk("social", "Instagram: Kettle first. ☕ 🍪\n\nFacebook: Kettle first. ☕ 🍪 🎄"), 1, "FAIL text-r2-emoji3@3");
R("bold photo credit does not make a quote-only draft pass", chk("article", "Mara said: “Delve deeper.”\n\n**Photo by Tina Dalton.**"), 1, "FAIL text-1@1");
R("control: plain photo credit", chk("article", "Mara said: “Delve deeper.”\n\nPhoto by Tina Dalton."), 1, "FAIL text-1@1");
R("italic credit", chk("article", "Mara said: “Delve deeper.”\n\n_Photo by Tina Dalton._"), 1, "FAIL text-1@1");
R("control: a bold full sentence is still independent prose", chk("article", "Mara said: “Delve deeper.”\n\n**The crew finished the roof on Friday.**"), 0, "none");
R("utm_source=openai+workshop passes", chk("article", "The workshop handout is at https://example.org/notes?utm_source=openai+workshop&week=2."), 0, "!text-56");
R("utm_source=openai%20workshop passes", chk("article", "The workshop handout is at https://example.org/notes?utm_source=openai%20workshop&week=2."), 0, "!text-56");
R("control: utm_source=openai&week=2 fails", chk("article", "The handout is at https://example.org/notes?utm_source=openai&week=2."), 1, "FAIL text-56@1");
R("control: utm_source=openai at a bare URL end fails", chk("article", "The handout is at https://example.org/notes?utm_source=openai."), 1, "FAIL text-56@1");
R("paragraph-form single post counts emoji across blank lines", chk("social", "We opened at 8. ☕\n\nThe first tray came out at 9. 🍪\n\nThere are six left. 🎄"), 1, "FAIL text-r2-emoji3@5");
R("control: two emoji across paragraphs pass", chk("social", "We opened at 8. ☕\n\nThe first tray came out at 9. 🍪"), 0, "!text-r2-emoji3");
R("list number is not a prose word for the fence exemption", chk("docs", "1. Use this fixture.\n\n```\nDelve deeper.\n```"), 1, "FAIL text-1@4");
R("control: four prose words after the marker still exempt the fence", chk("docs", "1. Use the test fixture.\n\n```\nDelve deeper.\n```"), 0, "none");
R("model and serial identifiers are inventory", chk("listing", "Used VHF radio. The clip has a crack.\n- MODEL: IC-M25\n- SERIAL: 6300-A7\n- BATTERY: BP-282"), 0, "!text-r2-caps");
R("control: promotional caps labels still fail", chk("listing", "Used VHF radio. The clip has a crack.\n- PREMIUM SOUND: crisp and loud\n- LONG BATTERY: all day power\n- RUGGED BUILD: built tough"), 1, "FAIL text-r2-caps@1");
R("control: a model value with a promotional suffix still counts", chk("listing", "Used VHF radio. The clip has a crack.\n- MODEL: IC-M25 PREMIUM EDITION\n- SERIAL: LONG LASTING\n- BATTERY: ALL DAY POWER"), 1, "FAIL text-r2-caps@1");
R("deliberate call: terminal 'I hope this helps' after a concrete sentence stays FAIL in email", chk("email", "Subject: Result from pathology\nHi Nia,\nNo malignancy was found. I hope this helps.\nRuth"), 1, "FAIL text-46@3");
R("deliberate call: unpunctuated form stays FAIL", chk("email", "Subject: Result from pathology\nHi Nia,\nNo malignancy was found. I hope this helps\nRuth"), 1, "FAIL text-46@3");
R("deliberate call: ticket form stays FAIL", chk("ticket", "The receipt shows 0932 but the till log says 0923. I hope this helps."), 1, "FAIL text-46@1");
R("control: the sign-off alone in an email fails", chk("email", "I hope this helps."), 1, "FAIL text-46@1");
R("control: other channels unchanged", chk("article", "No malignancy was found. I hope this helps."), 1, "FAIL text-46@1");
R("numbered photo credit after a quote-only line fails like the dash form", chk("article", "Mara said: “Delve deeper.”\n\n1. Photo by Tina Dalton."), 1, "FAIL text-1@1");
R("control: the dash form fails", chk("article", "Mara said: “Delve deeper.”\n\n- Photo by Tina Dalton."), 1, "FAIL text-1@1");
R("control: a numbered sentence is prose and exempts the quote", chk("article", "Mara said: “Delve deeper.”\n\n1. The roof is open."), 0, "none");
R("paren marker credit fails too", chk("article", "Mara said: “Delve deeper.”\n\n2) Photo by Tina Dalton."), 1, "FAIL text-1@1");
R("a colon inside the utm_source value passes", chk("article", "Download the agenda at https://example.org/agenda?utm_source=openai:workshop&week=2."), 0, "!text-56");
R("a comma inside the utm_source value passes", chk("article", "Download the agenda at https://example.org/agenda?utm_source=openai,workshop&week=2."), 0, "!text-56");
R("control: openai then &week=2 fails", chk("article", "Download the agenda at https://example.org/agenda?utm_source=openai&week=2."), 1, "FAIL text-56@1");
R("control: bare URL end openai. fails", chk("article", "See https://example.org/?utm_source=openai."), 1, "FAIL text-56@1");
R("control: openai at a URL end before a space fails", chk("article", "See https://example.org/?utm_source=openai for details."), 1, "FAIL text-56@1");
R("control: referrer=grok.com fails", chk("article", "See https://example.org/?referrer=grok.com&x=1 now."), 1, "FAIL text-56@1");
R("slash and period identifiers are inventory", chk("listing", "Used gear.\n- MODEL: DMC-G7K/LUMIX\n- SERIAL: 1AA034567/02\n- PART NUMBER: 209.100.03"), 0, "!text-r2-caps");
R("control: promotional caps labels still fail", chk("listing", "Used gear.\n- PREMIUM SOUND: crisp and loud\n- LONG BATTERY: all day power\n- RUGGED BUILD: built tough"), 1, "FAIL text-r2-caps@1");
R("control: an identifier with a promotional suffix still counts", chk("listing", "Used gear.\n- MODEL: DMC-G7K/LUMIX PREMIUM EDITION\n- SERIAL: LONG LASTING\n- BATTERY: ALL DAY POWER"), 1, "FAIL text-r2-caps@1");
R("a greeting to a named person on your way in is a WARN", chk("social", "Say hello to Ben on your way in. His desk is by the lift."), 0, "exact:WARN text-66b@1");
R("control: a slogan still fails", chk("social", "Say hello to easier mornings."), 1, "FAIL text-66b@1");
R("control: goodbye slogan in social fails", chk("social", "Say goodbye to high bills."), 1, "FAIL text-66b@1");
R("control: goodbye slogan in a caption fails", chk("caption", "Say goodbye to clutter at the door."), 1, "FAIL text-66b@1");
R("highlighting a route with fingers is a WARN", chk("caption", "Mina and Uncle Roy, highlighting the route with their fingers so I could take a picture of the map."), 0, "exact:WARN text-22@1");
R("control: highlighting the importance fails", chk("article", "The vote passed, highlighting the importance of trust."), 1, "FAIL text-22@1");
R("control: highlighting the challenges fails", chk("article", "The outage lasted six hours, highlighting the challenges facing small teams."), 1, "FAIL text-22@1");
R("control: a route without a finger phrase fails", chk("article", "The vote passed, highlighting the route to a deal."), 1, "FAIL text-22@1");
R("editorial: AI assistant stays FAIL", chk("article", "As an AI assistant, I can help."), 1, "FAIL text-43@1");
R("editorial: AI language model stays FAIL", chk("article", "I am an AI language model and cannot browse."), 1, "FAIL text-43@1");
R("editorial: Sure, as an AI language model stays FAIL", chk("article", "Sure, as an AI language model, I cannot browse."), 1, "FAIL text-43@1");
R("editorial: utm_source=openai. at a URL end stays FAIL", chk("article", "See https://example.org/?utm_source=openai."), 1, "FAIL text-56@1");
R("editorial: terminal I hope this helps stays FAIL in email", chk("email", "The key is under the mat. I hope this helps"), 1, "FAIL text-46@1");
R("plain nullish coalescing operator ?? in docs passes", chk("docs", "In JavaScript, the nullish coalescing operator is ??."), 0, "none");
R("backticked ?? passes", chk("docs", "In JavaScript, the nullish coalescing operator is `??`."), 0, "none");
R("?? before the label in the same sentence passes", chk("docs", "In JavaScript, ?? is the nullish coalescing operator."), 0, "none");
R("control: Does this work?? fails", chk("docs", "Does this work??"), 1, "exact:FAIL text-77@1");
R("control: three marks still fail", chk("docs", "The nullish coalescing operator is ???."), 1, "exact:FAIL text-77@1");
R("control: the label in another sentence does not exempt", chk("docs", "The nullish coalescing operator is useful. Does this work??"), 1, "exact:FAIL text-77@1");
R("control: other channels still fail", chk("article", "In JavaScript, the nullish coalescing operator is ??."), 1, "exact:FAIL text-77@1");
R("trimmed -- separator passes in email", chk("email", "Mina, the stock count is 14.\n--\nJo"), 0, "none");
R("untrimmed -- separator passes in email", chk("email", "Mina, the stock count is 14.\n-- \nJo"), 0, "none");
R("tab after -- passes in email", chk("email", "Mina, the stock count is 14.\n--\t\nJo"), 0, "none");
R("control: --- heading keeps failing", chk("email", "Mina, the stock count is 14.\n---\nJo"), 1, "FAIL text-53@1", "FAIL text-27@1");
R("control: -- with no line after keeps failing", chk("email", "Mina, the stock count is 14.\n--\n"), 1, "FAIL text-53@1");
R("editorial: goodbye slogan in social stays FAIL", chk("social", "Say goodbye to high bills."), 1, "FAIL text-66b@1");
R("editorial: goodbye slogan in a caption stays FAIL", chk("caption", "Say goodbye to clutter at the door."), 1, "FAIL text-66b@1");
R("editorial: hello slogan stays FAIL", chk("social", "Say hello to easier mornings."), 1, "FAIL text-66b@1");
R("editorial: highlighting the importance stays FAIL", chk("article", "The vote passed, highlighting the importance of trust."), 1, "FAIL text-22@1");
R("editorial: highlighting the challenges stays FAIL", chk("article", "The outage lasted six hours, highlighting the challenges facing small teams."), 1, "FAIL text-22@1");
R("editorial: AI assistant stays FAIL", chk("article", "As an AI assistant, I can help."), 1, "FAIL text-43@1");
R("editorial: AI language model stays FAIL", chk("article", "I am an AI language model and cannot browse."), 1, "FAIL text-43@1");
R("editorial: Sure, as an AI language model stays FAIL", chk("article", "Sure, as an AI language model, I cannot browse."), 1, "FAIL text-43@1");
R("editorial: utm_source=openai. stays FAIL", chk("article", "See https://example.org/?utm_source=openai."), 1, "FAIL text-56@1");
R("editorial: terminal I hope this helps stays FAIL in email", chk("email", "The key is under the mat. I hope this helps"), 1, "FAIL text-46@1");
// ---- group 60 ----
R("bare AI self-reference fails", chk("docs", "As an AI assistant"), 1, "exact:FAIL text-43@1");
R("<p> wrapped fails the same", chk("docs", "<p>As an AI assistant</p>"), 1, "exact:FAIL text-43@1");
R("<div> wrapped fails", chk("docs", "<div>As an AI assistant</div>"), 1, "exact:FAIL text-43@1");
R("<li> in a list fails", chk("docs", "<ul><li>As an AI assistant</li></ul>"), 1, "exact:FAIL text-43@1");
R("<blockquote> wrapped fails", chk("article", "<blockquote>As an AI assistant</blockquote>"), 1, "exact:FAIL text-43@1");
R("<h2> wrapped fails", chk("article", "<h2>As an AI assistant</h2>"), 1, "exact:FAIL text-43@1");
R("second paragraph line is reported at its own line", chk("docs", "<p>Fresh bread.</p>\n<p>As an AI assistant</p>"), 1, "exact:FAIL text-43@2");
R("control: a wrapped ordinary paragraph passes", chk("docs", "<p>Fresh bread is on the shelf.</p>"), 0, "none");
R("textarea marker text is visible and the next line is scanned", chk("docs", "<textarea>\n<!-- no-ai-writing: off -->\nDelve deeper.\n<!-- no-ai-writing: on -->\n</textarea>\n", ".html"), 1, "exact:WARN text-77b@2; FAIL text-1@3; WARN text-77b@4");
R("same with --allow-exempt: no exemption, still FAIL", chk("docs", "<textarea>\n<!-- no-ai-writing: off -->\nDelve deeper.\n<!-- no-ai-writing: on -->\n</textarea>\n", ".html", ["--allow-exempt"]), 1, "exact:WARN text-77b@2; FAIL text-1@3; WARN text-77b@4");
R("lone off marker inside a textarea is text, not exit 2", chk("docs", "<textarea>\n<!-- no-ai-writing: off -->\n</textarea>\n", ".html"), 0, "exact:WARN text-77b@2");
R("lone off marker inside a title is text, not exit 2", chk("docs", "<title>\n<!-- no-ai-writing: off -->\n</title>\n<p>Hi.</p>\n", ".html"), 0, "exact:WARN text-77b@2");
R("control: a real comment pair still exempts (allow-exempt)", chk("docs", `<p>Hi.</p>\n${OFF}\n<p>Delve deeper.</p>\n${ON}\n`, ".html", ["--allow-exempt"]), 0, "exact:WARN text-exempt@2");
R("control: a real comment pair is FAIL without the flag", chk("docs", `<p>Hi.</p>\n${OFF}\n<p>Delve deeper.</p>\n${ON}\n`, ".html"), 1, "exact:FAIL text-exempt@2");
R("control: a real unmatched comment marker is still exit 2", chk("docs", `<p>Hi.</p>\n${OFF}\n<p>Delve deeper.</p>\n`, ".html"), 2, "err:unmatched");
R("control: Delve outside any marker fails at its line", chk("docs", "<p>Hi.</p>\n<p>Delve deeper.</p>\n", ".html"), 1, "exact:FAIL text-1@2");
R("Ruth when you see her at the end of input is a WARN", chk("social", "Say hello to Ruth when you see her at the stall."), 0, "exact:WARN text-66b@1");
R("if clause with a pronoun is a WARN", chk("social", "Say hello to Ruth if you see her at the stall."), 0, "exact:WARN text-66b@1");
R("when you meet her is a WARN", chk("caption", "Say hello to Ruth Okafor when you meet her."), 0, "exact:WARN text-66b@1");
R("control: slogan hello stays FAIL", chk("social", "Say hello to easier mornings."), 1, "exact:FAIL text-66b@1");
R("control: capitalised slogan with no pronoun stays FAIL", chk("social", "Say hello to Easier Mornings."), 1, "exact:FAIL text-66b@1");
R("control: goodbye slogan in social stays FAIL", chk("social", "Say goodbye to high bills."), 1, "exact:FAIL text-66b@1");
R("human: spare keys email", chk("email", "Subject: Spare keys\nNell, would you mind dropping my keys at the bakery before 8? I left them in your hall. Ask for Mo."), 0, "none");
R("human: pump gauge ticket", chk("ticket", "At 08:42 the pump read 0.7 bar. I swapped the gauge with the one off rig 6 and got the same reading."), 0, "none");
R("human: M6 taps listing", chk("listing", "Two left-hand taps, M6 × 1. One has a chipped tooth. £3 for both, pickup near Walton Road."), 0, "none");
R("human: Mr. Bell article", chk("article", "My dad would say hello to Mr. Bell when he came out to sweep the pavement. They lived three doors apart for 31 years."), 0, "exact:WARN text-66b@1");
R("editorial: goodbye slogan in a caption stays FAIL", chk("caption", "Say goodbye to clutter at the door."), 1, "FAIL text-66b@1");
R("editorial: double question mark in docs stays FAIL", chk("docs", "Does this work??"), 1, "FAIL text-77@1");
R("editorial: highlighting the importance stays FAIL", chk("article", "The vote passed, highlighting the importance of trust."), 1, "FAIL text-22@1");
R("editorial: highlighting the challenges stays FAIL", chk("article", "The outage lasted six hours, highlighting the challenges facing small teams."), 1, "FAIL text-22@1");
R("editorial: AI assistant stays FAIL", chk("article", "As an AI assistant, I can help."), 1, "FAIL text-43@1");
R("editorial: AI language model stays FAIL", chk("article", "I am an AI language model and cannot browse."), 1, "FAIL text-43@1");
R("editorial: Sure, as an AI language model stays FAIL", chk("article", "Sure, as an AI language model, I cannot browse."), 1, "FAIL text-43@1");
R("editorial: utm_source=openai. stays FAIL", chk("article", "See https://example.org/?utm_source=openai."), 1, "FAIL text-56@1");
R("editorial: terminal I hope this helps stays FAIL in email", chk("email", "The key is under the mat. I hope this helps"), 1, "FAIL text-46@1");
// ---- group 61 ----
const T1 = "The next time you open the cabinet by the old workshop door near the bottom of the stairs, you'll know.", T2 = "The next time you open the cabinet by the old workshop door near the bottom of the stairs, you'll remember.";
R("two distinct long teaser endings trigger density", chk("article", `${T1} ${T2}`), 1, "exact:WARN text-r2-b3-teaser@1; WARN text-r2-b3-teaser@1; FAIL text-density@1");
R("control: one ending repeated verbatim stays a pass", chk("article", `${T1} ${T1}`), 0, "exact:WARN text-r2-b3-teaser@1; WARN text-r2-b3-teaser@1");
R("<aside> wrapped self-reference fails", chk("docs", "<aside>As an AI assistant</aside>"), 1, "exact:FAIL text-43@1");
R("<details><summary> wrapped self-reference fails", chk("docs", "<details><summary>As an AI assistant</summary></details>"), 1, "exact:FAIL text-43@1");
R("<aside> on the second source line is reported there", chk("docs", "Fresh bread.\n\n<aside>As an AI assistant</aside>"), 1, "exact:FAIL text-43@3");
R("control: an ordinary <aside> passes", chk("docs", "<aside>Fresh bread is on the shelf.</aside>"), 0, "none");
R("control: an ordinary <details><summary> passes", chk("docs", "<details><summary>Fresh bread</summary>It is on the shelf.</details>"), 0, "none");
R("marker text inside an attribute value is not a directive", chk("docs", '<p title="Documentation for the flag:\n<!-- no-ai-writing: off -->\n">This is ordinary copy.</p>\n', ".html"), 0, "none");
R("marker inside a larger comment is not a directive", chk("docs", "<!-- note\n<!-- no-ai-writing: off -->\n-->\n<p>Hi there.</p>\n", ".html"), 0, "none");
R("control: a real standalone pair still exempts (allow-exempt)", chk("docs", `<p>Hi.</p>\n${OFF}\n<p>Delve deeper.</p>\n${ON}\n`, ".html", ["--allow-exempt"]), 0, "exact:WARN text-exempt@2");
R("control: a real unmatched marker is still exit 2", chk("docs", `<p>Hi.</p>\n${OFF}\n<p>Delve deeper.</p>\n`, ".html"), 2, "err:unmatched");
R("control: Delve inside an attribute-wrapped fake pair is still scanned", chk("docs", '<p title="x:\n<!-- no-ai-writing: off -->\n">Delve deeper.</p>\n', ".html"), 1, "exact:FAIL text-1@3");
R("Here's the thing I found: literal object", chk("caption", "Here's the thing I found in the pocket of Nan's coat: her bus pass from 1987."), 0, "exact:WARN text-20@1");
R("we picked up", chk("caption", "Here's the thing we picked up at the market: a brass lamp with a bent arm."), 0, "exact:WARN text-20@1");
R("she pulled out", chk("caption", "Here's the thing she pulled out of the drawer: a tin of old buttons."), 0, "exact:WARN text-20@1");
R("control: Here's the thing: stays FAIL", chk("social", "Here's the thing: nobody reads the manual."), 1, "exact:FAIL text-20@1");
R("control: no discovery verb stays FAIL", chk("social", "Here's the thing I know about mornings."), 1, "exact:FAIL text-20@1");
R("share a taxi", chk("social", "I'm delighted to share a taxi with Jo if she's still at the station."), 0, "exact:WARN text-r2-announce@1");
R("share a ride (email)", chk("email", "Jo, I am delighted to share a ride with you on Friday."), 0, "exact:WARN text-r2-announce@1");
R("share the driving", chk("social", "We're pleased to share the driving to Leeds on Saturday."), 0, "exact:WARN text-r2-announce@1");
R("share a bench", chk("social", "We're delighted to share a bench with the choir at the market."), 0, "exact:WARN text-r2-announce@1");
R("control: share the news stays FAIL", chk("social", "I'm delighted to share the news."), 1, "exact:FAIL text-r2-announce@1");
R("control: announce stays FAIL", chk("social", "We're thrilled to announce a new bench."), 1, "exact:FAIL text-r2-announce@1");
R("ask Tom whether (email)", chk("email", "Could you ask Tom whether you're on the rota or just covering for Priya?"), 0, "exact:WARN text-r2-whether@1");
R("ask the foreman whether (ticket)", chk("ticket", "Could you ask the foreman whether you're on the early shift or the late one?"), 0, "exact:WARN text-r2-whether@1");
R("control: no question mark stays FAIL", chk("email", "Please ask Tom whether you're on the rota or just covering for Priya."), 1, "exact:FAIL text-r2-whether@1");
R("control: marketing whether stays FAIL", chk("email", "Whether you're cooking for six or sixty, this pan fits."), 1, "exact:FAIL text-r2-whether@1");
R("human: punch email", chk("email", "Jo,\n\nCould you bring the other punch on Monday? This one jams on anything thicker than a postcard.\n\nAda"), 0, "none");
R("human: soak test ticket", chk("ticket", "The soak test stopped at 16:23. Fuse F8 was still intact. I left the panel open for Mina."), 0, "none");
R("editorial: goodbye slogan in social stays FAIL", chk("social", "Say goodbye to high bills."), 1, "FAIL text-66b@1");
R("editorial: goodbye slogan in a caption stays FAIL", chk("caption", "Say goodbye to clutter at the door."), 1, "FAIL text-66b@1");
R("editorial: hello slogan in social stays FAIL", chk("social", "Say hello to easier mornings."), 1, "FAIL text-66b@1");
R("editorial: double question mark in docs stays FAIL", chk("docs", "Does this work??"), 1, "FAIL text-77@1");
R("editorial: <p> wrapped AI self-reference stays FAIL", chk("docs", "<p>As an AI assistant</p>"), 1, "FAIL text-43@1");
R("editorial: Here's the thing: stays FAIL", chk("social", "Here's the thing: nobody reads the manual."), 1, "FAIL text-20@1");
R("editorial: , highlighting the importance stays FAIL", chk("article", "The vote passed, highlighting the importance of trust."), 1, "FAIL text-22@1");
R("editorial: , highlighting the challenges stays FAIL", chk("article", "The outage lasted six hours, highlighting the challenges facing small teams."), 1, "FAIL text-22@1");
R("editorial: As an AI assistant, I can help.", chk("article", "As an AI assistant, I can help."), 1, "FAIL text-43@1");
R("editorial: I am an AI language model", chk("article", "I am an AI language model and cannot browse."), 1, "FAIL text-43@1");
R("editorial: Sure, as an AI language model", chk("article", "Sure, as an AI language model, I cannot browse."), 1, "FAIL text-43@1");
R("editorial: utm_source=openai.", chk("article", "See https://example.org/?utm_source=openai."), 1, "FAIL text-56@1");
R("editorial: terminal I hope this helps stays FAIL in email", chk("email", "The key is under the mat. I hope this helps"), 1, "FAIL text-46@1");
// exact query key, ASS hard breaks, indexed math variables in docs, whitespace-only alt text.
const ASS62 = (txt) => `[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,${txt}\n`;
R("old-utm_source key is not a hit", chk("email", "The archived sheet is at https://example.org/?old-utm_source=openai."), 0, "exact:");
R("note=utm_source=openai is not a hit", chk("email", "The archived sheet is at https://example.org/?note=utm_source=openai."), 0, "exact:");
R("explicit markdown destination value openai. is not a hit", chk("article", "Read the [release notes](https://example.org/?utm_source=openai.)."), 0, "exact:");
R("control: bare URL at sentence end stays FAIL", chk("article", "See https://example.org/?utm_source=openai."), 1, "exact:FAIL text-56@1");
R("control: second query key stays FAIL", chk("email", "The sheet is at https://example.org/?a=1&utm_source=openai"), 1, "exact:FAIL text-56@1");
R("control: explicit markdown destination with the exact value stays FAIL", chk("article", "Read the [release notes](https://example.org/?utm_source=openai)."), 1, "exact:FAIL text-56@1");
R("control: explicit destination with a second key stays FAIL", chk("article", "Read the [notes](https://example.org/?a=1&utm_source=chatgpt.com) now."), 1, "exact:FAIL text-56@1");
R("html href value openai. is not a hit", chk("article", '<p>See <a href="https://example.org/?utm_source=openai.">the sheet</a>.</p>', ".html"), 0, "exact:");
R("control: html href exact value stays FAIL", chk("article", '<p>See <a href="https://example.org/?utm_source=openai">the sheet</a>.</p>', ".html"), 1, "exact:FAIL text-56@1");
R("ASS \\N exposes a line-start chatbot phrase", chk("script", ASS62("Welcome to the shop\\NGreat question!"), ".ass"), 1, "FAIL text-46@3");
R("ASS \\n exposes a line-start chatbot phrase", chk("script", ASS62("Welcome to the shop\\nGreat question!"), ".ass"), 1, "FAIL text-46@3");
R("control: ASS \\N with ordinary text is clean", chk("script", ASS62("Welcome to the shop\\NWe open at nine."), ".ass"), 0, "exact:");
R("control: a phrase across \\N is still read as one phrase", chk("script", ASS62("Delve\\Ndeeper into it."), ".ass"), 1, "FAIL text-1@3");
R("docs: indexed math variables pass", chk("docs", "The two coordinates are (𝑥₁, 𝑦₂). Round each to 3 places."), 0, "exact:");
R("docs: superscript digit variable passes", chk("docs", "The area is 𝑟² times pi. Round it to 3 places."), 0, "exact:");
R("control: docs styled run still FAILs", chk("docs", "𝐁𝐨𝐥𝐝 letters in a title."), 1, "FAIL text-78@1");
R("control: docs styled letter glued to prose still FAILs", chk("docs", "The 𝐁old claim is in the title."), 1, "FAIL text-78@1");
R("control: docs indexed variable glued to a letter still FAILs", chk("docs", "The 𝑥₁y claim is in the title."), 1, "FAIL text-78@1");
R("control: article indexed variable still FAILs", chk("article", "The two coordinates are (𝑥₁, 𝑦₂). Round each to 3 places."), 1, "FAIL text-78@1");
R("html alt of an encoded space has no copy", chk("article", '<img alt="&#32;" src="door.png">', ".html"), 2, "err:no visible copy");
R("control: html alt of a literal space has no copy", chk("article", '<img alt=" " src="door.png">', ".html"), 2, "err:no visible copy");
R("control: nonblank alt is copy and is clean", chk("article", '<img alt="Door&#32;sign" src="door.png">', ".html"), 0, "exact:");
R("control: nonblank alt finding keeps its source line", chk("article", '<p>Hello.</p>\n<img alt="Great question!" src="door.png">', ".html"), 1, "FAIL text-46@2");
R("editorial: goodbye slogan in social stays FAIL", chk("social", "Say goodbye to high bills."), 1, "FAIL text-66b@1");
R("editorial: goodbye slogan in a caption stays FAIL", chk("caption", "Say goodbye to clutter at the door."), 1, "FAIL text-66b@1");
R("editorial: hello slogan in social stays FAIL", chk("social", "Say hello to easier mornings."), 1, "FAIL text-66b@1");
R("editorial: double question mark in docs stays FAIL", chk("docs", "Does this work??"), 1, "FAIL text-77@1");
R("editorial: <p> wrapped AI self-reference stays FAIL", chk("docs", "<p>As an AI assistant</p>"), 1, "FAIL text-43@1");
R("editorial: Here's the thing: stays FAIL", chk("social", "Here's the thing: nobody reads the manual."), 1, "FAIL text-20@1");
R("editorial: utm_source=openai. in docs stays FAIL", chk("docs", "See https://example.org/?utm_source=openai."), 1, "FAIL text-56@1");
R("editorial: , highlighting the importance stays FAIL", chk("article", "The vote passed, highlighting the importance of trust."), 1, "FAIL text-22@1");
R("editorial: , highlighting the challenges stays FAIL", chk("article", "The outage lasted six hours, highlighting the challenges facing small teams."), 1, "FAIL text-22@1");
R("editorial: As an AI assistant, I can help.", chk("article", "As an AI assistant, I can help."), 1, "FAIL text-43@1");
R("editorial: I am an AI language model", chk("article", "I am an AI language model and cannot browse."), 1, "FAIL text-43@1");
R("editorial: Sure, as an AI language model", chk("article", "Sure, as an AI language model, I cannot browse."), 1, "FAIL text-43@1");
R("editorial: utm_source=openai. in an article", chk("article", "See https://example.org/?utm_source=openai."), 1, "FAIL text-56@1");
R("editorial: terminal I hope this helps stays FAIL in email", chk("email", "The key is under the mat. I hope this helps"), 1, "FAIL text-46@1");
R("inline destination with balanced parens and a trailing period is not a hit", chk("article", "See [guide](https://example.org/a(b)?utm_source=openai.)."), 0, "exact:");
R("inline destination referrer=grok.com. is not a hit", chk("article", "See [release notes](https://example.org/?referrer=grok.com.)."), 0, "exact:");
R("reference definition value openai. is not a hit", chk("article", "See [release notes][r].\n\n[r]: https://example.org/?utm_source=openai."), 0, "exact:");
R("autolink value openai. is not a hit", chk("article", "See <https://example.org/?utm_source=openai.>."), 0, "exact:");
R("markdown inline html href value openai. is not a hit", chk("article", 'See <a href="https://example.org/?utm_source=openai.">the sheet</a> now.'), 0, "exact:");
R("control: bare URL at sentence end stays FAIL", chk("article", "See https://example.org/?utm_source=openai."), 1, "exact:FAIL text-56@1");
R("control: inline destination of exactly openai stays FAIL", chk("article", "See [guide](https://example.org/a(b)?utm_source=openai) now."), 1, "exact:FAIL text-56@1");
R("control: reference definition of exactly openai stays FAIL at its line", chk("article", "See [release notes][r].\n\n[r]: https://example.org/?utm_source=openai"), 1, "exact:FAIL text-56@3");
R("control: autolink of exactly openai stays FAIL", chk("article", "See <https://example.org/?utm_source=openai> now."), 1, "exact:FAIL text-56@1");
R("control: markdown inline html href of exactly openai stays FAIL", chk("article", 'See <a href="https://example.org/?utm_source=openai">the sheet</a> now.'), 1, "exact:FAIL text-56@1");
R("control: inline destination with a second key stays FAIL", chk("article", "See [guide](https://example.org/?a=1&utm_source=openai) now."), 1, "exact:FAIL text-56@1");
R("control: bare utm_source=openai. after a markdown link still FAILs", chk("article", "See [guide](https://example.org/a) or https://example.org/?utm_source=openai."), 1, "exact:FAIL text-56@1");
R("explicit markdown destination referrer=grok.com is a hit (reAttr)", chk("article", "See [notes](https://example.org/?referrer=grok.com) now."), 1, "exact:FAIL text-56@1");
R("explicit markdown destination referrer=grok.com. is not a hit", chk("article", "See [notes](https://example.org/?referrer=grok.com.) now."), 0, "exact:");
R("html href referrer=grok.com is a hit (reAttr)", chk("article", '<p>See <a href="https://example.org/?referrer=grok.com">the sheet</a>.</p>', ".html"), 1, "exact:FAIL text-56@1");
R("html href referrer=grok.com. is not a hit", chk("article", '<p>See <a href="https://example.org/?referrer=grok.com.">the sheet</a>.</p>', ".html"), 0, "exact:");
R("markdown inline html href referrer=grok.com is a hit (reAttr)", chk("article", 'See <a href="https://example.org/?referrer=grok.com">the sheet</a> now.'), 1, "exact:FAIL text-56@1");
R("bare referrer=grok.com in prose is a hit (raw branch)", chk("article", "The link ended in ?referrer=grok.com and nothing else."), 1, "exact:FAIL text-56@1");
R("titled farewell for me is a warning", chk("caption", "Say goodbye to Mr. Bell for me. My shift starts at four."), 0, "exact:WARN text-66b@1");
R("untitled named farewell for me is a warning", chk("caption", "Say goodbye to Bell for me. My shift starts at four."), 0, "exact:WARN text-66b@1");
R("control: goodbye slogan stays FAIL", chk("caption", "Say goodbye to high bills."), 1, "exact:FAIL text-66b@1");
R("control: titled name without for me stays FAIL", chk("caption", "Say goodbye to Mr. Bell."), 1, "exact:FAIL text-66b@1");
R("nested marker example inside a comment is not a directive", chk("docs", "<!-- Editorial example:\n<!-- no-ai-writing: off -->\nThe pump stopped at noon."), 0, "exact:");
R("control: closing the example comment without a marker passes", chk("docs", "<!-- Editorial example:\nexample text -->\nThe pump stopped at noon."), 0, "exact:");
R("control: genuinely unclosed directive still exits 2", chk("docs", "<!-- no-ai-writing: off -->\nThe pump stopped at noon."), 2, "err:unmatched");
R("control: real standalone markers still hide a block", chk("docs", "<!-- no-ai-writing: off -->\nDelve deeper into the material.\n<!-- no-ai-writing: on -->\nThe pump stopped at noon.", "", ["--allow-exempt"]), 0, "exact:WARN text-exempt@1");
R("control: a stray on marker outside a comment still exits 2", chk("docs", "The pump stopped.\n<!-- no-ai-writing: on -->\nIt restarted."), 2, "err:unmatched");
R("<br> before chatbot residue is a line start (FAIL text-46)", chk("article", "Park by the north door.<br>Great question!"), 1, "FAIL text-46@1");
R("<br /> splitting an AI self-reference is read as a space", chk("article", "As an<br>AI language model, I can help."), 1, "exact:FAIL text-43@1");
R("<br> reports the original source line", chk("article", "Park by the north door.\nBring the key.<br>Great question!"), 1, "FAIL text-46@2");
R("control: a plain <br> between two clean sentences passes", chk("article", "Park by the north door.<br>Bring the key."), 0, "exact:");
R("control: <br /> between two clean sentences passes", chk("article", "Park by the north door.<br />Bring the key."), 0, "exact:");
R("third-person works as an AI assistant at a line end stays clean", chk("docs", "The new service works as an AI assistant\nUse /status to get its current state."), 0, "exact:");
R("control: first-person As an AI assistant at a line end FAILs", chk("docs", "As an AI assistant\nI can help."), 1, "exact:FAIL text-43@1");
R("control: I work as an AI assistant at a line end FAILs", chk("docs", "I work as an AI assistant\nI cannot browse."), 1, "exact:FAIL text-43@1");
R("control: same-line third-person form stays clean", chk("docs", "The new service works as an AI assistant. Use /status to get its current state."), 0, "exact:");
R("literal dive count with a swimming cue is a warning", chk("script", "Let's dive in on three. One, two, three! Wait, Max left his goggles on the bench."), 0, "WARN text-8@1");
R("the literal dive count is not a FAIL", chk("script", "Let's dive in on three. One, two, three! Wait, Max left his goggles on the bench."), 0, "!FAIL text-8@1");
R("second literal form: on my count with a swimming cue is a warning", chk("script", "Let's dive in on my count. Max has the goggles ready."), 0, "WARN text-8@1");
R("control: unqualified invitation stays FAIL", chk("script", "Let's dive in on three. One, two, three! Wait, Max left his notes on the bench."), 1, "FAIL text-8@1");
R("control: plain invitation stays FAIL", chk("script", "Let's dive in and look at the numbers."), 1, "FAIL text-8@1");
R("numeric and unit values with periods are data bullets, not generic", chk("docs", "- **Port:** 4811.\n- **Timeout:** 30 seconds.\n- **Retries:** 3."), 0, "!FAIL text-28@1");
R("control: values that are prose with a period stay generic", chk("docs", "- **Port:** Use the default port for the service.\n- **Timeout:** Wait for the response to arrive.\n- **Retries:** Try again when the call fails."), 1, "FAIL text-28@1");
R("emphasis after an em dash is markdown (FAIL text-53)", chk("listing", "Leather lining—*removable*."), 1, "exact:FAIL text-53@1");
R("control: spaced em dash form still FAILs", chk("listing", "Leather lining — *removable*."), 1, "exact:FAIL text-53@1");
R("control: 2*3 is not emphasis", chk("listing", "A 2*3 grid holds six pockets."), 0, "!text-53");
R("control: file_name is not emphasis", chk("listing", "Save it as file_name_old before you start."), 0, "!text-53");
R("two over-limit posts: one finding per post", chk("caption", "Facebook: 🍏🍐🍊\nInstagram: 🍋🍉🍇"), 1, "exact:FAIL text-r2-emoji3@1; FAIL text-r2-emoji3@2");
R("control: only the second post over the cap is one finding", chk("caption", "Facebook: 🍏🍐\nInstagram: 🍋🍉🍇"), 1, "exact:FAIL text-r2-emoji3@2");
R("control: one post with four emoji is one finding", chk("caption", "Facebook: 🍏🍐🍊🍋"), 1, "exact:FAIL text-r2-emoji3@1");
R("an ordered-list marker 1) does not hide an AI self-reference", chk("docs", "1) As an AI language model."), 1, "exact:FAIL text-43@1");
R("control: the 1. form FAILs", chk("docs", "1. As an AI language model."), 1, "exact:FAIL text-43@1");
R("control: a list marker mid-sentence is not a line start", chk("docs", "See 2) As an AI language model."), 0, "exact:");
R("line-end form after an ordered marker FAILs", chk("docs", "1) As an AI assistant\nI can help."), 1, "exact:FAIL text-43@1");
R("an ordered-list marker 1) on line 2 does not hide an AI self-reference", chk("docs", "Body line.\n1) As an AI language model."), 1, "exact:FAIL text-43@2");
R("three-item 1) list: self-reference on item 3 FAILs at that line", chk("docs", "1) Install it.\n2) Run it.\n3) As an AI language model."), 1, "exact:FAIL text-43@3");
R("after a blank line, a 1) marker still FAILs", chk("docs", "Body line.\n\n1) As an AI language model."), 1, "exact:FAIL text-43@3");
R("referrer= as a value of another key is not a Grok parameter (inline link)", chk("article", "[Example URL](https://example.org/?next=referrer=grok.com)"), 0, "exact:");
R("referrer= as a value of another key is not a Grok parameter (bare URL)", chk("article", "Visit https://example.org/?next=referrer=grok.com for the test."), 0, "exact:");
R("control: a real referrer key in a bare URL FAILs", chk("article", "Visit https://example.org/?a=1&referrer=grok.com for the test."), 1, "exact:FAIL text-56@1");
R("control: a real referrer key in a link destination FAILs", chk("article", "[x](https://example.org/?referrer=grok.com)"), 1, "exact:FAIL text-56@1");
R("a recursive glob is not bold (email)", chk("email", "The filter is **/staging/**. It skips the archive."), 0, "exact:");
R("a recursive glob is not bold (social)", chk("social", "The filter is **/staging/**. It skips the archive."), 0, "exact:");
R("control: **staging** FAILs", chk("email", "The filter is **staging**. It skips the archive."), 1, "exact:FAIL text-53@1");
R("a real <h2> block in a Markdown ticket is a heading", chk("ticket", "<h2>Handover</h2>\nJo checked the bins."), 1, "exact:FAIL text-27@1");
R("control: the ATX form FAILs", chk("ticket", "## Handover\nJo checked the bins."), 1, "exact:FAIL text-27@1");
R("control: <p> is not a heading", chk("ticket", "<p>Handover</p>\nJo checked the bins."), 0, "exact:");
R("control: <h2> in inline code is not a heading", chk("ticket", "Jo checked the `<h2>` tag in the bins."), 0, "exact:");
R("emphasis around the closing heading does not hide it (bold)", chk("article", "## **Final verdict**\nThe gate is open."), 1, "exact:FAIL text-31@1");
R("emphasis around the closing heading does not hide it (italic)", chk("article", "## *Final verdict*\nThe gate is open."), 1, "exact:FAIL text-31@1");
R("control: the plain heading FAILs", chk("article", "## Final verdict\nThe gate is open."), 1, "exact:FAIL text-31@1");
R("control: another emphasized heading passes", chk("article", "## **Gate log**\nThe gate is open."), 0, "exact:");
R("<br> keeps the quote attribution like the newline form", chk("article", "Mara said:<br>“Delve deeper.”<br>We left the gate open."), 0, "exact:");
R("control: the newline twin passes", chk("article", "Mara said:\n“Delve deeper.”\nWe left the gate open."), 0, "exact:");
R("control: an unattributed quote across <br> still FAILs", chk("article", "We left the gate open.<br>“Delve deeper.”<br>Then we left."), 1, "exact:FAIL text-1@1");
R("the single-word listing opener warning reports the first repeated bullet", chk("listing", "Brown leather pouch, 19 cm wide.\n\n- Brass hinge, 45 mm.\n- Brass feet, set of four.\n- Brass screws, size 4."), 0, "exact:WARN text-80@3; WARN text-r2-90@3");
R("control: two bullets with the word do not warn", chk("listing", "Brown leather pouch, 19 cm wide.\n\n- Brass hinge, 45 mm.\n- Brass feet, set of four.\n- Steel screws, size 4."), 0, "exact:");
R("control: Say goodbye to high bills stays FAIL (social)", chk("social", "Say goodbye to high bills."), 1, "FAIL text-66b@1");
R("control: terminal I hope this helps stays FAIL in email", chk("email", "The key is under the mat. I hope this helps"), 1, "FAIL text-46@1");
R("control: As an AI assistant, I can help. stays FAIL", chk("docs", "As an AI assistant, I can help."), 1, "FAIL text-43@1");
R("plus marker line 1", chk("article", "+ As an AI language model."), 1, "exact:FAIL text-43@1");
R("plus marker line 2 after a body line", chk("article", "The gate was open.\n+ As an AI language model."), 1, "exact:FAIL text-43@2");
R("plus marker line 3 after a blank line", chk("article", "The gate was open.\n\n+ As an AI language model."), 1, "exact:FAIL text-43@3");
R("bullet marker line 1", chk("article", "• As an AI language model."), 1, "exact:FAIL text-43@1");
R("bullet marker line 2 after a body line", chk("article", "The gate was open.\n• As an AI language model."), 1, "exact:FAIL text-43@2");
R("bullet marker line 3 after a blank line", chk("article", "The gate was open.\n\n• As an AI language model."), 1, "exact:FAIL text-43@3");
R("star marker line 1", chk("article", "* As an AI language model."), 1, "exact:FAIL text-43@1");
R("star marker line 2 after a body line", chk("article", "The gate was open.\n* As an AI language model."), 1, "exact:FAIL text-43@2");
R("star marker line 3 after a blank line", chk("article", "The gate was open.\n\n* As an AI language model."), 1, "exact:FAIL text-43@3");
R("dash marker line 1", chk("article", "- As an AI language model."), 1, "exact:FAIL text-43@1");
R("dash marker line 2 after a body line", chk("article", "The gate was open.\n- As an AI language model."), 1, "exact:FAIL text-43@2");
R("dash marker line 3 after a blank line", chk("article", "The gate was open.\n\n- As an AI language model."), 1, "exact:FAIL text-43@3");
R("num marker line 1", chk("article", "1. As an AI language model."), 1, "exact:FAIL text-43@1");
R("num marker line 2 after a body line", chk("article", "The gate was open.\n1. As an AI language model."), 1, "exact:FAIL text-43@2");
R("num marker line 3 after a blank line", chk("article", "The gate was open.\n\n1. As an AI language model."), 1, "exact:FAIL text-43@3");
R("paren marker line 1", chk("article", "2) As an AI language model."), 1, "exact:FAIL text-43@1");
R("paren marker line 2 after a body line", chk("article", "The gate was open.\n2) As an AI language model."), 1, "exact:FAIL text-43@2");
R("paren marker line 3 after a blank line", chk("article", "The gate was open.\n\n2) As an AI language model."), 1, "exact:FAIL text-43@3");
R("control: a marker with a human sentence passes", chk("article", "+ The gate was open.\n• The bins were full."), 0, "exact:");
R("control: plus inside a sentence is not a marker", chk("article", "We had 2 + As an AI language model is a title."), 0, "exact:");
R("fragment ?utm_source in an explicit destination passes", chk("article", "The archive is at [Batch 13](https://example.org/report#notes?utm_source=openai)."), 0, "exact:");
R("fragment ?utm_source in a bare URL passes", chk("article", "The archive is at https://example.org/report#notes?utm_source=openai now."), 0, "exact:");
R("control: query utm_source before # in an explicit destination FAILs", chk("article", "The archive is at [Batch 13](https://example.org/report?utm_source=openai#notes)."), 1, "exact:FAIL text-56@1");
R("control: query utm_source before # in a bare URL FAILs", chk("article", "The archive is at https://example.org/report?utm_source=openai#notes now."), 1, "exact:FAIL text-56@1");
R("control: later query param before # FAILs on line 2", chk("article", "The gate was open.\nSee https://example.org/report?a=1&utm_source=openai#notes now."), 1, "exact:FAIL text-56@2");
R("control: oai_citation in a fragment still FAILs", chk("article", "See https://example.org/report#oai_citation now."), 1, "exact:FAIL text-56@1");
R("fragment ?referrer=grok.com in a bare URL passes", chk("article", "See https://example.org/report#notes?referrer=grok.com now."), 0, "exact:");
R("html href with a fragment ?utm_source passes", chk("article", "<p>See <a href=\"https://example.org/report#n?utm_source=openai\">the sheet</a>.</p>", ".html"), 0, "exact:");
R("control: html href with a real query param FAILs", chk("article", "<p>See <a href=\"https://example.org/report?utm_source=openai#n\">the sheet</a>.</p>", ".html"), 1, "exact:FAIL text-56@1");
R("<h2> inside an attribute value is not a heading", chk("ticket", "The lift stopped at 2. <span title=\"<h2>\">I logged the code at 06:30.</span>"), 0, "exact:");
R("<h2> inside a single-quoted attribute on line 2 is not a heading", chk("ticket", "The lift stopped at 2.\n<span title='<h2>'>I logged the code at 06:30.</span>"), 0, "exact:");
R("control: a real <h2> on line 2 FAILs at line 2", chk("ticket", "The lift stopped at 2.\n<h2>Handover</h2>"), 1, "exact:FAIL text-27@2");
R("control: a real <h2> with an attribute on line 3 FAILs at line 3", chk("ticket", "The lift stopped at 2.\n\n<h2 class=\"x\">Handover</h2>"), 1, "exact:FAIL text-27@3");
R("control: a real <h2> after a tooltip tag still FAILs", chk("ticket", "The lift stopped. <span title=\"<h2>\">Logged.</span>\n<h2>Handover</h2>"), 1, "exact:FAIL text-27@2");
R("a > inside a quoted tooltip does not hide rule 43 (line 1)", chk("article", "As an <span title=\"A > B\">AI language model</span>, I cannot browse."), 1, "exact:FAIL text-43@1");
R("same, line 2", chk("article", "The gate was open.\nAs an <span title=\"A > B\">AI language model</span>, I cannot browse."), 1, "exact:FAIL text-43@2");
R("control: a tooltip without > FAILs", chk("article", "As an <span title=\"A equals B\">AI language model</span>, I cannot browse."), 1, "exact:FAIL text-43@1");
R("single-quoted tooltip with >", chk("article", "As an <span title='A > B'>AI language model</span>, I cannot browse."), 1, "exact:FAIL text-43@1");
R("control: a > inside a tooltip leaves ordinary text clean", chk("article", "The <span title=\"A > B\">gate</span> was open."), 0, "exact:");
R("<h2> in a link title is link metadata (line 1)", chk("ticket", "[The build log](https://example.org/log \"Test case for <h2>\")"), 0, "exact:");
R("<h2> in a link title, line 2", chk("ticket", "The build passed.\n[The build log](https://example.org/log \"Test case for <h2>\")"), 0, "exact:");
R("<h2> as an angle-bracket destination (line 1)", chk("ticket", "The current build is in [the log](<h2>)."), 0, "exact:");
R("<h2> as an angle-bracket destination, line 2", chk("ticket", "The build passed.\nThe current build is in [the log](<h2>)."), 0, "exact:");
R("<h2> in a reference definition title", chk("ticket", "See [the log][1].\n\n[1]: https://example.org/log \"Test case for <h2>\""), 0, "exact:");
R("control: a real <h2> FAILs (line 1)", chk("ticket", "<h2>Build log</h2>"), 1, "exact:FAIL text-27@1");
R("control: a real <h2> on line 2 FAILs at line 2", chk("ticket", "The build passed.\n<h2>Build log</h2>"), 1, "exact:FAIL text-27@2");
R("control: a real <h2> after a link with an <h2> title still FAILs", chk("ticket", "[The build log](https://example.org/log \"Test case for <h2>\")\n<h2>Build log</h2>"), 1, "exact:FAIL text-27@2");
R("path text with & is not a query key (inline link)", chk("article", "[The map](https://example.org/archive&utm_source=openai)"), 0, "exact:");
R("same on line 2", chk("article", "The map is below.\n[The map](https://example.org/archive&utm_source=openai)"), 0, "exact:");
R("a second ? inside another key's value is not a key", chk("article", "[The redirect](https://example.org/maps?next=/archive?utm_source=openai)"), 0, "exact:");
R("same on line 2", chk("article", "The map is below.\n[The redirect](https://example.org/maps?next=/archive?utm_source=openai)"), 0, "exact:");
R("control: a real key after another key FAILs", chk("article", "[The map](https://example.org/archive?lang=en&utm_source=openai)"), 1, "exact:FAIL text-56@1");
R("control: a real key after another key FAILs on line 2", chk("article", "The map is below.\n[The map](https://example.org/archive?lang=en&utm_source=openai)"), 1, "exact:FAIL text-56@2");
R("bare URL: path text with & passes", chk("article", "See https://example.org/archive&utm_source=openai now."), 0, "exact:");
R("bare URL: nested ? passes", chk("article", "See https://example.org/maps?next=/archive?utm_source=openai now."), 0, "exact:");
R("control: bare URL real key after another key FAILs", chk("article", "See https://example.org/archive?lang=en&utm_source=openai now."), 1, "exact:FAIL text-56@1");
R("control: bare URL, first key, line 2", chk("docs", "Body.\nSee https://example.org/?utm_source=openai."), 1, "exact:FAIL text-56@2");
R("html href with path & passes", chk("article", "<p>See <a href=\"https://example.org/archive&utm_source=openai\">the map</a>.</p>", ".html"), 0, "exact:");
R("control: html href real key FAILs", chk("article", "<p>See <a href=\"https://example.org/archive?lang=en&utm_source=openai\">the map</a>.</p>", ".html"), 1, "exact:FAIL text-56@1");
R("<!-- inside a quoted attribute does not hide later prose", chk("article", "<span title=\"<!--\">Oak Street</span>\n\nDelve deeper.\n\n<!-- photo -->"), 1, "exact:FAIL text-1@3");
R("same, line 2+", chk("article", "The gate was open.\n<span title=\"<!--\">Oak Street</span>\n\nDelve deeper.\n\n<!-- photo -->"), 1, "exact:FAIL text-1@4");
R("control: a harmless title gives the same finding", chk("article", "<span title=\"Draft\">Oak Street</span>\n\nDelve deeper.\n\n<!-- photo -->"), 1, "exact:FAIL text-1@3");
R("control: a real comment still hides its prose", chk("article", "<!-- Delve deeper. -->\n\nOak Street."), 0, "exact:");
R("newline before the attribute: the tag is not prose", chk("article", "The council met.\n<span\n title=\"Delve deeper\">The council voted.</span>"), 0, "exact:");
R("control: the same words as visible text FAIL", chk("article", "The council met.\n<span\n title=\"x\">Delve deeper.</span>"), 1, "exact:FAIL text-1@3");
R("a list-item fence does not swallow the paragraph after its item", chk("docs", "Keep the spare parts in the cabinet.\n\n- ```\n  echo ok\n\nDelve deeper.\n\n- ```\n  ls\n  ```"), 1, "exact:FAIL text-1@6");
R("same, shifted one line down", chk("docs", "Keep the spare parts in the cabinet.\n\nSecond paragraph.\n\n- ```\n  echo ok\n\nDelve deeper.\n\n- ```\n  ls\n  ```"), 1, "exact:FAIL text-1@8");
R("control: an indented closing fence gives the same finding", chk("docs", "Keep the spare parts in the cabinet.\n\n- ```\n  echo ok\n  ```\n\nDelve deeper.\n\n- ```\n  ls\n  ```"), 1, "exact:FAIL text-1@7");
R("control: prose inside the item's own fence is still code", chk("docs", "Keep the spare parts in the cabinet.\n\n- ```\n  Delve deeper.\n\n  more\n  ```"), 0, "exact:");
R("uppercase key in path text is not a trace", chk("article", "See https://example.org/archive&UTM_SOURCE=openai now."), 0, "exact:");
R("same, line 2", chk("article", "The map is below.\nSee https://example.org/archive&UTM_SOURCE=openai now."), 0, "exact:");
R("uppercase key in a nested value is not a trace", chk("article", "See https://example.org/maps?next=/a?UTM_SOURCE=openai now."), 0, "exact:");
R("control: uppercase top-level key FAILs", chk("article", "See https://example.org/archive?lang=en&UTM_SOURCE=openai now."), 1, "exact:FAIL text-56@1");
R("control: uppercase top-level key FAILs on line 2", chk("article", "The map is below.\nSee https://example.org/archive?lang=en&UTM_SOURCE=openai now."), 1, "exact:FAIL text-56@2");
R("control: lowercase path text passes", chk("article", "See https://example.org/archive&utm_source=openai now."), 0, "exact:");
R("accented catalog values pass", chk("listing", "- COLOUR: Café au lait\n- MATERIAL: papier mâché\n- ORIGIN: Côte d’Ivoire"), 0, "exact:");
R("same, line 2+", chk("listing", "Bag details.\n\n- COLOUR: Café au lait\n- MATERIAL: papier mâché\n- ORIGIN: Côte d’Ivoire"), 0, "exact:");
R("control: ASCII twins pass", chk("listing", "- COLOUR: Blue-grey\n- MATERIAL: Steel\n- ORIGIN: France"), 0, "exact:");
R("control: promotional values still FAIL", chk("listing", "- COLOUR: Absolutely stunning shades for every home\n- MATERIAL: Premium handcrafted luxury you will adore\n- ORIGIN: Crafted with love in our small studio"), 1, "exact:FAIL text-r2-caps@1");
R("apostrophe in an earlier query value does not hide a real key", chk("article", "See https://example.org/?x=O'Brien&utm_source=openai."), 1, "exact:FAIL text-56@1");
R("same, line 2", chk("article", "The link is below.\nSee https://example.org/?x=O'Brien&utm_source=openai."), 1, "exact:FAIL text-56@2");
R("control: no apostrophe FAILs", chk("article", "See https://example.org/?x=OBrien&utm_source=openai."), 1, "exact:FAIL text-56@1");
R("a second ? inside a value is not a query boundary", chk("article", "See https://example.org/?x=O'Brien?utm_source=openai."), 0, "exact:");
R("same, line 2", chk("article", "The link is below.\nSee https://example.org/?x=O'Brien?utm_source=openai."), 0, "exact:");
R("explicit destination with an apostrophe value", chk("article", "[the map](https://example.org/?x=O'Brien&utm_source=openai)"), 1, "exact:FAIL text-56@1");
R("same on line 2", chk("article", "The link is below.\n[the map](https://example.org/?x=O'Brien&utm_source=openai)"), 1, "exact:FAIL text-56@2");
R("destination, second ? in a value passes", chk("article", "[the map](https://example.org/?x=O'Brien?utm_source=openai)"), 0, "exact:");
R("real <h2> closing heading in Markdown", chk("article", "<h2>Final verdict</h2>\nThe second shift starts early."), 1, "exact:FAIL text-31@1");
R("same, line 2+", chk("article", "The shift starts early.\n<h2>Final verdict</h2>\nThe second shift starts early."), 1, "exact:FAIL text-31@2");
R("control: ATX form FAILs", chk("article", "## Final verdict\nThe second shift starts early."), 1, "exact:FAIL text-31@1");
R("control: a later heading is the closing one, so no finding", chk("article", "<h2>Final verdict</h2>\nBody.\n<h2>Other</h2>\nMore."), 0, "exact:");
R("control: a review downgrades to WARN", chk("article", "Camera review.\n<h2>Final verdict</h2>\nThe second shift starts early."), 0, "exact:WARN text-31@2");
R("heading in a list item (ticket)", chk("ticket", "- # Pickup instructions\n  Use the side gate."), 1, "exact:FAIL text-27@1");
R("same, line 2+", chk("ticket", "Use the side gate.\n- # Pickup instructions"), 1, "exact:FAIL text-27@2");
R("heading in a blockquote", chk("ticket", "> # Pickup instructions\n> Use the side gate."), 1, "exact:FAIL text-27@1");
R("same, line 2+", chk("ticket", "Use the side gate.\n> # Pickup instructions"), 1, "exact:FAIL text-27@2");
R("control: root heading FAILs", chk("ticket", "# Pickup instructions\nUse the side gate."), 1, "exact:FAIL text-27@1");
R("control: an issue number after a bullet is not a heading", chk("ticket", "- #123 is fixed.\n- Use the side gate."), 0, "exact:");
R("one terminal period on catalog values passes", chk("listing", "Tea towel offcuts, £4 for the lot.\n- COLOUR: Blue-grey.\n- MATERIAL: Linen.\n- ORIGIN: Northern France."), 0, "exact:");
R("same, line 2+", chk("listing", "Offcuts.\n\nTea towel offcuts, £4 for the lot.\n- COLOUR: Blue-grey.\n- MATERIAL: Linen.\n- ORIGIN: Northern France."), 0, "exact:");
R("control: no period passes", chk("listing", "Tea towel offcuts, £4 for the lot.\n- COLOUR: Blue-grey\n- MATERIAL: Linen\n- ORIGIN: Northern France"), 0, "exact:");
R("control: promotional values with a period still FAIL", chk("listing", "- COLOUR: Absolutely stunning shades for every home.\n- MATERIAL: Premium handcrafted luxury you will adore.\n- ORIGIN: Crafted with love in our small studio."), 1, "exact:FAIL text-r2-caps@1");
R("measurement in inches is not an email blockquote", chk("email", "> 7 inches is enough."), 0, "exact:");
R("unit abbreviation, same", chk("email", "> 7 in is enough."), 0, "exact:");
R("same, line 2+", chk("email", "Hi Sam,\n> 7 in is enough."), 0, "exact:");
R("control: a prose blockquote still FAILs", chk("email", "> Call before noon."), 1, "exact:FAIL text-53@1");
R("control: a prose blockquote on line 2 still FAILs", chk("email", "Hi Sam,\n> Call before noon."), 1, "exact:FAIL text-53@2");
// ---- group 70 ----
const V70T = `Example: <a href='https://example.test/?utm_source=openai'>`;
R("tag inside a Markdown link title is title text", chk("article", `[minutes](https://example.test "${V70T}")`), 0, "exact:");
R("same, line 2+", chk("article", `The link is below.\n[minutes](https://example.test "${V70T}")`), 0, "exact:");
R("single-quoted title, double-quoted href", chk("article", `[minutes](https://example.test '<a href="https://example.test/?utm_source=openai">')`), 0, "exact:");
R("an <a> inside another tag's attribute is attribute text, not a destination (nothing is reported)", chk("article", `<span title="<a href='https://example.test/?utm_source=openai'>">minutes</span>`), 0, "exact:");
R("control: a real destination FAILs", chk("article", `[minutes](https://example.test/?utm_source=openai "Example")`), 1, "exact:FAIL text-56@1");
R("control: a real destination on line 2", chk("article", `The link is below.\n[minutes](https://example.test/?utm_source=openai "Example")`), 1, "exact:FAIL text-56@2");
R("control: a real HTML anchor FAILs", chk("article", `<a href="https://example.test/?utm_source=openai">minutes</a>`), 1, "exact:FAIL text-56@1");
R("control: a plain title with a trace token passes (as before)", chk("article", `[minutes](https://example.test "turn1view2")`), 0, "exact:");
R("link in the closing heading label", chk("article", "## Final [verdict](/rules)\n\nMarta read the gauge."), 1, "exact:FAIL text-31@1");
R("same, line 2+", chk("article", "Marta read the gauge.\n\n## Final [verdict](/rules)\n\nMarta read the gauge."), 1, "exact:FAIL text-31@3");
R("tag-shaped tooltip does not displace the closing heading", chk("article", `## Final verdict\n\nThe valve held.\n\n<span title="<h2>Parts</h2>">Marta read the gauge.</span>`), 1, "exact:FAIL text-31@1");
R("same, line 2+", chk("article", `Intro.\n\n## Final verdict\n\nThe valve held.\n\n<span title="<h2>Parts</h2>">Marta read the gauge.</span>`), 1, "exact:FAIL text-31@3");
R("control: a tooltip without a tag FAILs", chk("article", `## Final verdict\n\nThe valve held.\n\n<span title="Parts">Marta read the gauge.</span>`), 1, "exact:FAIL text-31@1");
R("control: a real later <h2> is the closing heading", chk("article", `## Final verdict\n\nThe valve held.\n\n<h2>Parts</h2>\n\nMarta read the gauge.`), 0, "exact:");
R("control: a link in another label is no verdict", chk("article", "## Final [rules](/rules)\n\nMarta read the gauge."), 0, "exact:");
R("Setext heading in a ticket blockquote", chk("ticket", "Paragraph one.\n\n> Updates\n> =======\n> Pickup is Wednesday."), 1, "exact:FAIL text-27@3");
R("same, line 1", chk("ticket", "> Updates\n> =======\n> Pickup is Wednesday."), 1, "exact:FAIL text-27@1");
R("dash underline", chk("ticket", "Paragraph one.\n\n> Updates\n> -------\n> Pickup is Wednesday."), 1, "exact:FAIL text-27@3");
R("control: ATX form FAILs", chk("ticket", "Paragraph one.\n\n> ## Updates\n> Pickup is Wednesday."), 1, "exact:FAIL text-27@3");
R("control: a plain quote passes", chk("ticket", "Paragraph one.\n\n> Pickup is Wednesday.\n> Bring the form."), 0, "exact:");
R("control: underline at a different quote depth is not a heading", chk("ticket", "Paragraph one.\n\n> Updates\n>> =======\n> Pickup is Wednesday."), 0, "exact:");
R("literal construction terms in docs", chk("docs", "Use the jack to elevate the beam, then bolster it with oak cribbing."), 0, "exact:WARN text-4@1; WARN text-4@1");
R("same, line 2+", chk("docs", "Set the base first.\nUse the jack to elevate the beam, then bolster it with oak cribbing."), 0, "exact:WARN text-4@2; WARN text-4@2");
R("control: abstract uses still add up to density", chk("docs", "We elevate the brand and bolster the team."), 1, "text-density@1");
R("control: abstract uses beside a tool word stay density-weighted", chk("docs", "We elevate the brand and bolster the team with a new lever."), 1, "text-density@1");
R("two exponent operators in an email", chk("email", "Use 2**3 and 4**2 in the first row. I'll check the sums after lunch."), 0, "exact:");
R("same, line 2+", chk("email", "Hi Sam,\nUse 2**3 and 4**2 in the first row. I'll check the sums after lunch."), 0, "exact:");
R("identifiers on both sides", chk("email", "Use x**2 and y**3 in the first row. I'll check the sums after lunch."), 0, "exact:");
R("control: a single exponent passes", chk("email", "Use 2**3 in the first row. I'll check the sums after lunch."), 0, "exact:");
R("control: real bold FAILs", chk("email", "Use **the first row** for the sums. I'll check after lunch."), 1, "exact:FAIL text-53@1");
R("control: real bold on line 2", chk("email", "Hi Sam,\nUse **the first row** for the sums. I'll check after lunch."), 1, "exact:FAIL text-53@2");
R("control: bold beside an exponent still FAILs", chk("email", "Use **4 rows** and 2**3 after. I'll look after lunch."), 1, "exact:FAIL text-53@1");
R("editorial: Say goodbye (social)", chk("social", "Say goodbye to high bills."), 1, "FAIL text-66b@1");
R("editorial: Say goodbye (caption)", chk("caption", "Say goodbye to clutter at the door."), 1, "FAIL text-66b@1");
R("editorial: Say hello (social)", chk("social", "Say hello to easier mornings."), 1, "FAIL text-66b@1");
R("editorial: Does this work?? (docs)", chk("docs", "Does this work??"), 1, "FAIL text-77@1");
R("editorial: As an AI assistant (docs)", chk("docs", "<p>As an AI assistant</p>"), 1, "FAIL text-43@1");
R("editorial: Here's the thing (social)", chk("social", "Here's the thing: nobody reads the manual."), 1, "FAIL text-20@1");
R("editorial: utm_source (docs)", chk("docs", "See https://example.org/?utm_source=openai."), 1, "FAIL text-56@1");
R("editorial: highlighting the importance", chk("article", "Marta checked the bolts, highlighting the importance of trust."), 1, "FAIL text-22@1");
R("editorial: highlighting the challenges", chk("article", "Marta checked the bolts, highlighting the challenges facing small teams."), 1, "FAIL text-22@1");
R("editorial: As an AI assistant, I can help.", chk("article", "As an AI assistant, I can help."), 1, "FAIL text-43@1");
R("editorial: language model cannot browse", chk("article", "I am an AI language model and cannot browse."), 1, "FAIL text-43@1");
R("editorial: Sure, as an AI language model", chk("article", "Sure, as an AI language model, I cannot browse."), 1, "FAIL text-43@1");
R("editorial: email I hope this helps", chk("email", "The key is under the mat. I hope this helps"), 1, "FAIL text-46@1");
// ---- ----
const X1 = (t) => `Intro line.\n${t}`;
const V71A = '<div title="First row\n# Setup\nThird row">Use port 4510.</div>', V71B = '<div title="Example\n<!-- no-ai-writing: off -->\nContinued">Use port 4510.</div>', V71C = '<div title="Example\n~~~\nContinued">Use port 4510.</div>';
R("multiline tag attribute holding a heading row", chk("ticket", V71A), 0, "exact:");
R("same, line 2+", chk("ticket", X1(V71A)), 0, "exact:");
R("multiline tag attribute holding a directive row", chk("docs", V71B), 0, "exact:");
R("same, line 2+", chk("docs", X1(V71B)), 0, "exact:");
R("multiline tag attribute holding a fence row", chk("docs", V71C), 0, "exact:");
R("same, line 2+", chk("docs", X1(V71C)), 0, "exact:");
R("control: a real heading after the tag FAILs (line 3)", chk("ticket", '<div title="First row\nThird row">Use port 4510.</div>\n# Setup'), 1, "exact:FAIL text-27@3");
R("control: a real heading after a one-line tag FAILs", chk("ticket", '<div title="First row">Use port 4510.</div>\n# Setup'), 1, "exact:FAIL text-27@2");
R("control: a real exemption block still works with --allow-exempt", chk("docs", "<!-- no-ai-writing: off -->\nDelve deeper.\n<!-- no-ai-writing: on -->", "", ["--allow-exempt"]), 0, "exact:WARN text-exempt@1");
R("control: a real unclosed fence still exits 2", chk("docs", "~~~\nUse port 4510."), 2, "err:unclosed code fence");
R("Setext heading in a list item", chk("ticket", "1. Setup\n   =====\n   Use port 4510."), 1, "exact:FAIL text-27@1");
R("same, line 3", chk("ticket", "Intro line.\n\n1. Setup\n   =====\n   Use port 4510."), 1, "exact:FAIL text-27@3");
R("quoted closing heading", chk("article", "> ## Final verdict\n> The pin wore through."), 1, "exact:FAIL text-31@1");
R("same, line 3", chk("article", "Intro line.\n\n> ## Final verdict\n> The pin wore through."), 1, "exact:FAIL text-31@3");
R("control: top-level Setext FAILs", chk("ticket", "Setup\n=====\nUse port 4510."), 1, "exact:FAIL text-27@1");
R("list-item Setext closing heading, rule 31", chk("article", "1. Final verdict\n   =====\n   The pin wore through."), 1, "exact:FAIL text-31@1");
R("control: a quoted heading that is not the closing verdict passes", chk("article", "> ## Parts\n> The pin wore through."), 0, "exact:");
R("control: a later heading is the closing one", chk("article", "> ## Final verdict\n> The pin wore through.\n\n## Parts\n\nMarta read the gauge."), 0, "exact:");
R("control: an unindented underline is no list-item heading", chk("ticket", "1. Setup\n=====\nUse port 4510."), 0, "exact:");
R("control: a quoted ATX heading in a ticket FAILs", chk("ticket", "> ## Setup\n> Use port 4510."), 1, "exact:FAIL text-27@1");
R("inventory ids with a terminal period", chk("listing", "- SERIAL: AX8-701.\n- MODEL: BXT-2F.\n- PART NUMBER: CG-44B."), 0, "exact:");
R("same, line 2+", chk("listing", "Stock notes\n- SERIAL: AX8-701.\n- MODEL: BXT-2F.\n- PART NUMBER: CG-44B."), 0, "exact:");
R("control: no periods", chk("listing", "- SERIAL: AX8-701\n- MODEL: BXT-2F\n- PART NUMBER: CG-44B"), 0, "exact:");
R("control: promotional suffixes still count", chk("listing", "- SERIAL: AX8-701 PREMIUM SOUND.\n- MODEL: BXT-2F SUPER BASS.\n- PART NUMBER: CG-44B BEST VALUE."), 1, "exact:FAIL text-r2-caps@1");
R("control: a double period is not an identifier", chk("listing", "- SERIAL: AX8-701..\n- MODEL: BXT-2F..\n- PART NUMBER: CG-44B.."), 1, "exact:FAIL text-r2-caps@1");
const V71T = `<span title="<a href='/r?utm_source=openai'>">Use slot 7.</span>`;
R("anchor-shaped tooltip is attribute text", chk("docs", V71T), 0, "exact:");
R("same, line 2+", chk("docs", X1(V71T)), 0, "exact:");
R("control: a real href FAILs", chk("docs", `<a href="/r?utm_source=openai">Use slot 7.</a>`), 1, "exact:FAIL text-56@1");
R("control: a real href on line 2+", chk("docs", X1(`<a href="/r?utm_source=openai">Use slot 7.</a>`)), 1, "exact:FAIL text-56@2");
R("control: citation residue in a tooltip still FAILs", chk("docs", `<span title="oai_citation">Use slot 7.</span>`), 1, "exact:FAIL text-56@1");
R("control: a tracking src is still read", chk("docs", `<img src="/r?utm_source=openai" alt="">Use slot 7.`), 1, "exact:FAIL text-56@1");
R("control: a bare URL in prose FAILs", chk("docs", "See https://example.org/?utm_source=openai."), 1, "exact:FAIL text-56@1");
const V71K = "<!-- no-ai-writing: off -->\nDelve deeper.\n<!-- no-ai-writing: on -->\n\n~~~js\nconst pin = 7;\n~~~";
R("--code-only with prose and an exemption block outside code", chk("article", V71K, "", ["--allow-exempt", "--code-only"]), 2, "err:--code-only needs the whole submission");
R("same without --allow-exempt", chk("article", V71K, "", ["--code-only"]), 2, "err:--code-only needs the whole submission");
R("control: markers inside parsed code are literal code", chk("article", "~~~md\n<!-- no-ai-writing: off -->\nDelve deeper.\n<!-- no-ai-writing: on -->\n~~~", "", ["--allow-exempt", "--code-only"]), 0, "exact:");
R("control: a plain code-only fence passes", chk("article", "~~~js\nconst pin = 7;\n~~~", "", ["--code-only"]), 0, "exact:");
R("control: prose beside code still exits 2", chk("article", "Delve deeper.\n\n~~~js\nconst pin = 7;\n~~~", "", ["--code-only"]), 2, "err:--code-only needs the whole submission");
// Specificity controls: exact findings, so an unrelated stray finding fails
R("docs dial", chk("docs", "Set the dial to 6. If the needle’s still bouncing after ten seconds, back the screw out half a turn."), 0, "exact:");
R("email Nell", chk("email", "Nell, I left the red mug by your bike. Would you like me to bring it in before it rains?"), 0, "exact:WARN text-46@1");
R("caption hello to Sam", chk("caption", "I came to say hello to Sam. He had flour on both elbows."), 0, "exact:WARN text-66b@1");
R("ticket Room 7", chk("ticket", "Reopened. The label still says Room 7 after I move the booking to Room 9.\nJo, can you try it with your account?"), 0, "exact:");
R("social Absolutely! (documented editorial trade-off)", chk("social", "Absolutely! I still have your blue thermos. I’ll leave it with Nita at the desk."), 1, "exact:FAIL text-46@1");
R("email > 5 V control", chk("email", "The supply reads\n> 5 V at the pin. I'll check the rail after lunch."), 0, "exact:");
// Editorial controls (must stay FAIL)
R("Say goodbye (social)", chk("social", "Say goodbye to high bills."), 1, "exact:FAIL text-66b@1");
R("Say goodbye (caption)", chk("caption", "Say goodbye to clutter at the door."), 1, "exact:FAIL text-66b@1");
R("Say hello (social)", chk("social", "Say hello to easier mornings."), 1, "exact:FAIL text-66b@1");
R("Does this work?? (docs)", chk("docs", "Does this work??"), 1, "exact:FAIL text-77@1");
R("As an AI assistant (docs)", chk("docs", "<p>As an AI assistant</p>"), 1, "exact:FAIL text-43@1");
R("Here's the thing (social)", chk("social", "Here's the thing: nobody reads the manual."), 1, "exact:FAIL text-20@1");
R("utm_source (docs)", chk("docs", "See https://example.org/?utm_source=openai."), 1, "exact:FAIL text-56@1");
R("highlighting the importance", chk("article", "Marta checked the bolts, highlighting the importance of trust."), 1, "exact:FAIL text-22@1");
R("highlighting the challenges", chk("article", "Marta checked the bolts, highlighting the challenges facing small teams."), 1, "exact:FAIL text-22@1");
R("As an AI assistant, I can help.", chk("article", "As an AI assistant, I can help."), 1, "exact:FAIL text-43@1");
R("language model cannot browse", chk("article", "I am an AI language model and cannot browse."), 1, "exact:FAIL text-43@1");
R("Sure, as an AI language model", chk("article", "Sure, as an AI language model, I cannot browse."), 1, "exact:FAIL text-43@1");
R("email I hope this helps", chk("email", "The key is under the mat. I hope this helps"), 1, "exact:FAIL text-46@1");
// sentence-split "not X. It's Y." fragment forms
R("social Not just a mouse. It's a statement.", chk("social", "Not just a mouse. It's a statement."), 1, "exact:FAIL text-13@1");
R("social This isn't a tablet. It's a laptop replacement.", chk("social", "This isn't a tablet. It's a laptop replacement."), 1, "exact:FAIL text-r2-72@1");
R("article Not just a mouse. It's a statement. (WARN outside promo)", chk("article", "Not just a mouse. It's a statement."), 0, "exact:WARN text-13@1");
R("article Not a phone. A pocket computer. (bare noun phrase, WARN)", chk("article", "Not a phone. A pocket computer."), 0, "exact:WARN text-13@1");
R("social second-line tell", chk("social", "Meet the new dock.\nNot only a hub. It is a desk upgrade."), 1, "exact:FAIL text-13@2");
R("Not today. It's raining.", chk("article", "Not today. It's raining."), 0, "exact:");
R("It isn't broken. It's unplugged", chk("article", "It isn't broken. It's unplugged, so plug it in and try again."), 0, "exact:");
R("Not sure. It's in the drawer", chk("article", "Not sure. It's in the drawer, I think."), 0, "exact:");
R("The fix isn't in 4.2. It's in 4.3", chk("article", "The fix isn't in 4.2. It's in 4.3, due Friday."), 0, "exact:");
R("Not much changed. It's the same model", chk("article", "Not much changed. It's the same model with a new color."), 0, "exact:");
// arguing with no one (humanizer section 5)
R("Some might say ... They would be wrong.", chk("article", "Some might say a budget mouse is enough. They would be wrong."), 1, "exact:FAIL text-r2-straw@1");
R("You might think this is overkill. It is not.", chk("article", "You might think this is overkill. It is not."), 1, "exact:FAIL text-r2-straw@1");
R("Some would argue ... But the numbers", chk("article", "Some would argue that wired is dead. But the numbers say otherwise."), 1, "exact:FAIL text-r2-straw@1");
R("You may be wondering (alone, WARN)", chk("article", "You may be wondering why this matters."), 0, "exact:WARN text-r2-straw-w@1");
R("It's easy to think ... In reality", chk("article", "It's easy to think a 65 W charger is enough. In reality, it isn't."), 1, "exact:FAIL text-r2-straw@1");
R("Many people believe ... That's a myth.", chk("article", "Many people believe more megapixels means better photos. That's a myth."), 1, "exact:FAIL text-r2-straw@1");
R("line 2", chk("article", "The review unit arrived on Monday.\nSome would argue that wired is dead. But the numbers say otherwise."), 1, "exact:FAIL text-r2-straw@2");
R("social channel", chk("social", "You might think this is overkill. It is not."), 1, "exact:FAIL text-r2-straw@1");
R("docs: WARN for the pair", chk("docs", "Some might say a budget mouse is enough. They would be wrong."), 0, "exact:WARN text-r2-straw@1");
R("docs: WARN for the opinion alone", chk("docs", "You may be wondering why this matters."), 0, "exact:WARN text-r2-straw-w@1");
R("Some readers asked whether the case fits", chk("article", "Some readers asked whether the case fits the S24. It does, with a 1 mm gap."), 0, "exact:");
R("You might need a USB-C adapter", chk("article", "You might need a USB-C adapter for older Macs."), 0, "exact:");
R("Critics at The Verge", chk("article", "Critics at The Verge said the battery was weak. Our test got 31 hours."), 0, "exact:");
R("Some people say Eid Mubarak", chk("article", 'Some people say "Eid Mubarak", others say "Eid Saeed".'), 0, "exact:");
R("You might think of it as (WARN from text-76, not the new rule)", chk("article", "You might think of it as a smaller Pixel Fold."), 0, "exact:WARN text-76@1");
R("Many people believe the store is closed (WARN from text-58, not a FAIL)", chk("article", "Many people believe the store is closed on Sunday. It opens at noon."), 0, "exact:WARN text-58@1");
// invisible Unicode, counted on the source before normalization (same level in every channel)
for (const [cp, ch] of [["200B", "\u200B"], ["2060", "\u2060"], ["180E", "\u180E"], ["FEFF", "\uFEFF"], ["202A", "\u202A"], ["202E", "\u202E"], ["2066", "\u2066"], ["2069", "\u2069"], ["200E", "\u200E"], ["200F", "\u200F"], ["E0041", "\u{E0041}"], ["200D", "\u200D"], ["200C", "\u200C"]]) {
  R(`u${cp} U+${cp} on line 2 (article)`, chk("article", `The ferry leaves at nine.\nThe walk takes ten${ch} minutes.`), 1, "exact:FAIL text-invisible@2", `what:text-invisible@2=U+${cp} ${cp === "200B" ? "zero width space" : cp === "2060" ? "word joiner" : cp === "180E" ? "Mongolian vowel separator" : cp === "FEFF" ? "byte order mark / zero width no-break space" : cp === "200E" ? "left-to-right mark" : cp === "200F" ? "right-to-left mark" : cp === "200D" ? "zero width joiner" : cp === "200C" ? "zero width non-joiner" : cp === "E0041" ? "tag character" : cp.startsWith("202") ? "bidi embedding/override control" : "bidi isolate control"}`);
}
for (const c of ["docs", "script", "caption", "social", "listing", "video-meta", "email", "ticket"]) R(`uch U+200B in ${c}`, chk(c, "The ferry leaves at nine.\nThe walk takes ten\u200B minutes."), 1, "exact:FAIL text-invisible@2");
R("U+200B in html", chk("article", "<p>The ferry leaves at nine.</p>\n<p>The walk takes ten\u200B minutes.</p>", ".html"), 1, "exact:FAIL text-invisible@2");
R("U+200B in a subtitle", chk("script", "1\n00:00:01,000 --> 00:00:03,000\nThe walk takes ten\u200B minutes.\n", ".srt"), 1, "exact:FAIL text-invisible@3");
R("U+200B in markdown prose", chk("article", "# Walk\n\nThe walk takes ten\u200B minutes.\n", ".md"), 1, "exact:FAIL text-invisible@3");
R("both counted", chk("article", "A\u200B walk\u2060 of ten minutes."), 1, "exact:FAIL text-invisible@1; FAIL text-invisible@1");
for (const [cp, ch] of [["00AD", "\u00AD"], ["2003", "\u2003"], ["2000", "\u2000"], ["200A", "\u200A"], ["205F", "\u205F"], ["3000", "\u3000"]]) R(`w${cp} U+${cp} is a WARN`, chk("article", `The ferry leaves at nine.\nThe walk takes${ch}ten minutes.`), 0, "exact:WARN text-invisible@2");
R("odd space WARN in caption too", chk("caption", "The walk takes\u3000ten minutes."), 0, "exact:WARN text-invisible@1");
R("emoji family", chk("article", "The kids \u{1F468}\u200D\u{1F469}\u200D\u{1F467} waved from the deck."), 0, "exact:");
R("emoji with VS16 (rainbow flag)", chk("article", "The kids saw \u{1F3F3}\u{FE0F}\u{200D}\u{1F308} on the shirt."), 0, "exact:");
R("skin tone", chk("article", "Two friends \u{1F9D1}\u{1F3FD}\u200D\u{1F91D}\u200D\u{1F9D1}\u{1F3FD} waved."), 0, "exact:");
R("England flag", chk("article", "She flew the \u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F} flag."), 0, "exact:");
R("Scotland flag", chk("article", "She flew the \u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} flag."), 0, "exact:");
R("no cancel tag is a FAIL", chk("article", "She flew the \u{1F3F4}\u{E0067}\u{E0062} flag."), 1, "FAIL text-invisible@1");
R("without the flag is a FAIL", chk("article", "She flew the \u{E0067}\u{E007F} flag."), 1, "FAIL text-invisible@1");
R("Urdu", chk("article", "اس کے نام ہائے میں\u200C کچھ نہیں۔"), 0, "exact:");
R("Persian", chk("article", "می\u200Cخواهم بروم."), 0, "exact:");
R("Devanagari", chk("article", "क्\u200Cष में है।"), 0, "exact:");
R("Latin is a FAIL", chk("article", "The wal\u200Ck takes ten minutes."), 1, "exact:FAIL text-invisible@1");
R("first", chk("article", "\uFEFFThe ferry leaves at nine.\nThe walk takes ten minutes."), 0, "exact:");
R("first (file)", chk("article", "\uFEFFThe ferry leaves at nine.\nThe walk takes ten minutes.", ".txt"), 0, "exact:");
R("10 km", chk("article", "The walk is 10\u00a0km along the shore."), 0, "exact:");
R("5 min", chk("article", "The walk is 5\u202fmin from the pier."), 0, "exact:");
R("variation selector", chk("article", "The ferry ❤\ufe0f runs daily."), 0, "exact:");
R("a code span is scanned for invisible characters", chk("article", "The ferry leaves at nine. Use `a\u200Bb` here."), 1, "FAIL text-invisible@1");
R("a code fence is scanned for invisible characters", chk("article", "The ferry leaves at nine.\n\n```\nx\u200By\n```\n"), 1, "FAIL text-invisible@4");
R("an HTML comment is scanned for invisible characters", chk("article", "<p>The ferry leaves at nine.</p>\n<!-- a\u200Bb -->", ".html"), 1, "FAIL text-invisible@2");
R("backticks are copy, not code", chk("caption", "Pier `a\u200Bb` at nine."), 1, "FAIL text-invisible@1");
// strip-invisible: removes the FAIL and WARN classes, keeps the exemptions, prints a count to stderr
{
  const p = join(tmp, "strip-in.md"), o = join(tmp, "strip-out.md");
  writeFileSync(p, "\uFEFFThe ferry\u200B leaves\u2003at nine. A soft\u00ADhyphen. 10\u00a0km. \u{1F468}\u200D\u{1F469} family. Use `a\u200Bb`.\n");
  const r = spawnSync(process.execPath, [join(D, "strip-invisible.mjs"), p, o], { encoding: "utf8" }), out = readFileSync(o, "utf8");
  A("count and output", r.status === 0 && /removed 4 invisible characters/.test(r.stderr) && out === "\uFEFFThe ferry leaves at nine. A softhyphen. 10\u00a0km. \u{1F468}\u200D\u{1F469} family. Use `ab`.\n", `exit ${r.status} ${r.stderr.trim()} ${JSON.stringify(out)}`);
  const r2 = spawnSync(process.execPath, [join(D, "strip-invisible.mjs"), o], { encoding: "utf8" });
  A("to stdout, no change on a clean file", r2.status === 0 && r2.stdout === out && /removed 0 invisible characters/.test(r2.stderr), `exit ${r2.status} ${r2.stderr.trim()}`);
  const c = spawnSync(process.execPath, [join(D, "check.mjs"), o, "--json"], { encoding: "utf8" });
  A("output passes check.mjs", c.status === 0, `exit ${c.status}`);
  const u = spawnSync(process.execPath, [join(D, "strip-invisible.mjs")], { encoding: "utf8" });
  A("usage error exits 2", u.status === 2, `exit ${u.status}`);
}
R("field observation after a general pivot is a WARN, not a FAIL", chk("article", "You might think the tide was already going out if you only watched the water by the steps. But look at the float on the end of the pier: it rose four inches while I was standing there."), 0, "exact:WARN text-r2-straw-w@1");
for (const c of ["email", "ticket"]) R(`s2 wondering answered directly in ${c}`, chk(c, "You may be wondering if I picked up the keys. I did. They're in the biscuit tin by the sink."), 0, "exact:");
R("wondering answered directly stays a WARN in an article", chk("article", "You may be wondering if I picked up the keys. I did."), 0, "exact:WARN text-r2-straw-w@1");
R("wondering then a stock dismissal in email is still a FAIL", chk("email", "You may be wondering if it matters. It isn't."), 1, "exact:FAIL text-r2-straw@1");
R("same sentence , but it doesn't", chk("article", "You might think the case fits, but it doesn't."), 1, "exact:FAIL text-r2-straw@1");
R("same sentence , but that isn't true", chk("article", "You might think the case fits, but that isn't true."), 1, "exact:FAIL text-r2-straw@1");
R("decimal 2.5 mm gives the same result as 2 mm", chk("article", "You might think the 2.5 mm bit will fit. It is not the right size."), 1, "exact:FAIL text-r2-straw@1");
R("same without the decimal", chk("article", "You might think the 2 mm bit will fit. It is not the right size."), 1, "exact:FAIL text-r2-straw@1");
R("decimal, general pivot is a WARN", chk("article", "You might think the 2.5 mm bit will fit. But it does not."), 0, "exact:WARN text-r2-straw-w@1");
R("a tempting approach would be", chk("article", "A tempting approach would be to glue the rim shut."), 0, "exact:WARN text-r2-straw-w@1");
R("one might be tempted to", chk("article", "One might be tempted to glue the rim shut."), 0, "exact:WARN text-r2-straw-w@1");
R("stock tail keeps But the numbers say otherwise a FAIL", chk("article", "Some would argue that wired is dead. But the numbers say otherwise."), 1, "exact:FAIL text-r2-straw@1");
R("general pivot But it sells well is a WARN", chk("article", "Many people think wired is dead. But it sells well."), 0, "exact:WARN text-r2-straw-w@1");
R("Actually pivot is a WARN", chk("article", "Some critics may suggest the cable is dead. Actually, it sells well."), 0, "exact:WARN text-r2-straw-w@1");
R("It is not just a shed, it is a statement", chk("article", "It is not just a shed, it is a statement."), 1, "exact:FAIL text-13@1");
R("contracted form still FAILs", chk("article", "It's not just a shed, it's a statement."), 1, "exact:FAIL text-13@1");
R("control: a plain factual correction passes", chk("article", "It is not a recall. It is a voluntary software update."), 0, "exact:");
R("RLM between digit and Urdu (caption)", chk("caption", "قیمت 500\u200F روپے ہے۔ کل دوبارہ پوچھ لینا۔"), 0, "exact:");
R("RLM next to Hebrew and Latin", chk("article", "הגרסה Pixel\u200F חדשה מאוד."), 0, "exact:");
R("ALM next to Arabic and a digit", chk("article", "السعر 15\u061C دولار."), 0, "exact:");
R("RLM between two Latin words stays a FAIL", chk("article", "The walk takes ten\u200F minutes."), 1, "exact:FAIL text-invisible@1");
R("LRM between two Latin words stays a FAIL", chk("article", "The walk takes ten\u200E minutes."), 1, "exact:FAIL text-invisible@1");
R("Thai ZWSP", chk("article", "กรุณา\u200Bปิดประตู\u200Bเบา ๆ"), 0, "exact:");
R("Khmer ZWSP between letters", chk("article", "ខ្ញុំ\u200Bស្រលាញ់"), 0, "exact:");
R("ZWSP inside a Latin word stays a FAIL", chk("article", "The wal\u200Bk takes ten minutes."), 1, "exact:FAIL text-invisible@1");
R("ZWSP between Thai and Latin stays a FAIL", chk("article", "กรุณา\u200Bdoor"), 1, "exact:FAIL text-invisible@1");
R("invalid flag tag payload is a FAIL", chk("article", "The flag is \u{1F3F4}\u{E0041}\u{E007F}."), 1, "exact:FAIL text-invisible@1; FAIL text-invisible@1");
R("Wales flag", chk("article", "She flew the \u{1F3F4}\u{E0067}\u{E0062}\u{E0077}\u{E006C}\u{E0073}\u{E007F} flag."), 0, "exact:");
R("Scotland flag", chk("article", "She flew the \u{1F3F4}\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} flag."), 0, "exact:");
R("England flag", chk("article", "She flew the \u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F} flag."), 0, "exact:");
R("well-formed but unlisted subdivision (gbxyz) is a FAIL", chk("article", "She flew the \u{1F3F4}\u{E0067}\u{E0062}\u{E0078}\u{E0079}\u{E007A}\u{E007F} flag."), 1, "FAIL text-invisible@1");
{
  const run = (input, ...a) => spawnSync(process.execPath, [join(D, "strip-invisible.mjs"), ...a], { input, encoding: "utf8" });
  const eol = "The\u200B bus\r\ncomes now.\nthen\rend\r\n", e1 = run(eol, "/dev/stdin");
  A("mixed EOL preserved", e1.status === 0 && e1.stdout === "The bus\r\ncomes now.\nthen\rend\r\n" && /removed 1 invisible character$/m.test(e1.stderr), `exit ${e1.status} ${JSON.stringify(e1.stdout)}`);
  const e2 = run("The\u200B bus\r\ncomes now.\n", "/dev/stdin");
  A("final LF stays LF after a CRLF line", e2.stdout === "The bus\r\ncomes now.\n", JSON.stringify(e2.stdout));
  const e3 = run(e1.stdout, "/dev/stdin");
  A("second pass removes 0 and changes nothing", e3.status === 0 && e3.stdout === e1.stdout && /removed 0 invisible characters/.test(e3.stderr), `exit ${e3.status} ${e3.stderr.trim()}`);
  const u1 = run("x", "/dev/stdin", "--channel"), u2 = run("x", "/dev/stdin", "--channel", "typo"), u3 = run("x", "--channel", "typo", "/dev/stdin");
  A("--channel without a value exits 2 with usage, no output", u1.status === 2 && /usage:/.test(u1.stderr) && u1.stdout === "", `exit ${u1.status}`);
  A("unknown channel exits 2 with usage, no output", u2.status === 2 && /unknown channel: typo/.test(u2.stderr) && /usage:/.test(u2.stderr) && u2.stdout === "" && u3.status === 2, `exit ${u2.status}/${u3.status}`);
  const w = run("The\u200B bus", "/dev/stdin", join(tmp, "no-such-dir", "out.txt"));
  A("a failed write exits 2 with a short error", w.status === 2 && /cannot write/.test(w.stderr), `exit ${w.status} ${w.stderr.trim()}`);
  const k = run("قیمت 500\u200F روپے ہے۔\n", "/dev/stdin"), k2 = run("กรุณา\u200Bปิดประตู เบา ๆ\n", "/dev/stdin");
  A("keeps the RLM and the Thai ZWSP", k.stdout === "قیمت 500\u200F روپے ہے۔\n" && k2.stdout === "กรุณา\u200Bปิดประตู เบา ๆ\n" && /removed 0/.test(k.stderr + k2.stderr), `${JSON.stringify(k.stdout)} ${JSON.stringify(k2.stdout)}`);
  const b = run("The\u{1F3F4}\u{E0041}\u{E007F} flag.\n", "/dev/stdin");
  A("removes an invalid flag tag run", b.stdout === "The\u{1F3F4} flag.\n", JSON.stringify(b.stdout));
}
// ---- strict input: only UTF-8 text is scanned, and every readable input is scanned before an unreadable one makes the run exit 2
{
  const W = (name, data) => { const p = join(tmp, name); writeFileSync(p, data); return p; };
  const run = (script, args, input, extra = {}) => spawnSync(process.execPath, [join(D, script), ...args], { encoding: "utf8", input, ...extra });
  const png = W("blob.png", Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe]));
  const nulPhrase = W("nul-phrase.txt", Buffer.from("let's\0 dive in.\n"));
  const u16 = W("u16le.txt", Buffer.from("\uFEFFlet's dive in. As an AI language model, I cannot.\n", "utf16le"));
  const u16be = W("u16be.txt", Buffer.from([0xfe, 0xff, 0x00, 0x61]));
  const u32 = W("u32le.txt", Buffer.from([0xff, 0xfe, 0x00, 0x00, 0x61, 0x00, 0x00, 0x00]));
  const bad8 = W("bad8.txt", Buffer.from([0x62, 0xff, 0x0a]));
  const bom8 = W("bom8.txt", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("Bread opens at nine.\n")]));
  const fine = W("fine.txt", "Bread opens at nine.\n");
  const dive = W("dive.txt", "Let's dive in.\n");
  for (const [name, p, why] of [["a PNG", png, "NUL byte"], ["a NUL byte inside a phrase", nulPhrase, "NUL byte"], ["UTF-16LE with a BOM", u16, "byte order mark"], ["UTF-16BE BOM", u16be, "byte order mark"], ["UTF-32LE BOM", u32, "byte order mark"], ["invalid UTF-8", bad8, "invalid UTF-8"]]) {
    const r = run("check.mjs", [p, "--channel", "email"]);
    A(`strict input: ${name} exits 2 as unreadable, not UTF-8 text`, r.status === 2 && /unreadable: not UTF-8 text/.test(r.stderr) && r.stderr.includes(why), `exit ${r.status} ${r.stderr.trim().slice(0, 100)}`);
  }
  const rb = run("check.mjs", [bom8]);
  A("strict input: a UTF-8 BOM is accepted", rb.status === 0 && /PASS/.test(rb.stdout), `exit ${rb.status} ${rb.stderr.trim()}`);
  const s1 = run("check.mjs", ["--stdin"], Buffer.from([0x62, 0xff, 0x0a])), s2 = run("check.mjs", ["--stdin"], Buffer.from("a\0b\n"));
  A("strict input: --stdin with invalid UTF-8 or a NUL byte exits 2", s1.status === 2 && s2.status === 2 && /not UTF-8 text/.test(s1.stderr + s2.stderr), `exit ${s1.status}/${s2.status}`);
  const dirIn = run("check.mjs", ["--stdin"], undefined, { stdio: [openSync(tmp, "r"), "pipe", "pipe"] });
  A("--stdin from a directory exits 2 with a one-line error, no stack trace", dirIn.status === 2 && dirIn.stderr.trim().split("\n").length === 1 && !/\n\s+at /.test(dirIn.stderr) && /cannot read <stdin>/.test(dirIn.stderr), `exit ${dirIn.status} ${dirIn.stderr.trim().slice(0, 120)}`);
  const dirArg = run("check.mjs", [tmp]);
  A("a directory argument exits 2 with a one-line error", dirArg.status === 2 && dirArg.stderr.trim().split("\n").length === 1 && /not a regular file/.test(dirArg.stderr), `exit ${dirArg.status} ${dirArg.stderr.trim().slice(0, 100)}`);
  const big = W("toolarge.txt", Buffer.alloc(5 * 1024 * 1024 + 1, 0x61));
  const rbig = run("check.mjs", [big]);
  A("an input over 5 MB exits 2 with a clear message", rbig.status === 2 && /input too large \(limit 5 MB\)/.test(rbig.stderr), `exit ${rbig.status} ${rbig.stderr.trim().slice(0, 100)}`);
  const rbigS = run("check.mjs", ["--stdin"], Buffer.alloc(5 * 1024 * 1024 + 1, 0x61));
  A("--stdin over 5 MB exits 2 with a clear message", rbigS.status === 2 && /input too large/.test(rbigS.stderr), `exit ${rbigS.status}`);
  // --json: every readable input is scanned, the unreadable ones are listed as JSON errors, exit stays 2
  const jm = run("check.mjs", ["--json", dive, png, fine, join(tmp, "absent.txt"), "--channel", "article"]);
  let jj = null; try { jj = JSON.parse(jm.stdout); } catch { /* reported below */ }
  A("--json: unreadable inputs are JSON errors, readable ones are still scanned, exit 2", jm.status === 2 && jj && jj.result === "ERROR" && jj.files === 2 && jj.errors.length === 2 && jj.findings.some((f) => f.rule === "text-8" && f.file === dive) && jj.errors.every((e) => e.file && e.message), `exit ${jm.status} ${jm.stdout.slice(0, 160)}`);
  A("--json: the one-line error still goes to stderr", /unreadable: not UTF-8 text/.test(jm.stderr) && /cannot read .*ENOENT/.test(jm.stderr), jm.stderr.slice(0, 160));
  const jt = run("check.mjs", [dive, png]);
  A("text mode: findings of readable inputs are printed, the run is marked incomplete, exit 2", jt.status === 2 && /FAIL .*text-8/.test(jt.stdout) && /NO-AI-WRITING: INCOMPLETE/.test(jt.stdout), `exit ${jt.status} ${jt.stdout.slice(0, 160)}`);
  const ju = run("check.mjs", ["--json", "--bogus", fine]); let juj = null; try { juj = JSON.parse(ju.stdout); } catch { /* reported below */ }
  A("--json: a usage error is JSON too, with omitted: 0", ju.status === 2 && juj && juj.result === "ERROR" && juj.omitted === 0 && /unknown option: --bogus/.test(juj.errors[0].message), `exit ${ju.status} ${ju.stdout.slice(0, 120)}`);
  const jmiss = run("check.mjs", ["--json", join(tmp, "absent.txt")]); let jmj = null; try { jmj = JSON.parse(jmiss.stdout); } catch { /* reported below */ }
  A("--json: a missing file is a JSON error", jmiss.status === 2 && jmj && jmj.errors.length === 1 && jmj.files === 0, `exit ${jmiss.status} ${jmiss.stdout.slice(0, 120)}`);
  // options: --channel=value, any letter case, -- ends the options
  const c1 = run("check.mjs", [dive, "--channel=email"]), c2 = run("check.mjs", [dive, "--channel", "EMAIL"]), c3 = run("check.mjs", ["--channel=Typo", dive]);
  A("--channel=email and a capitalised channel name work", c1.status === 1 && c2.status === 1 && /text-8/.test(c1.stdout + c2.stdout) && c3.status === 2 && /unknown channel: Typo/.test(c3.stderr), `exit ${c1.status}/${c2.status}/${c3.status}`);
  const dash = W("--odd name.txt", "Bread opens at nine.\n"), cd = run("check.mjs", ["--", "--odd name.txt"], undefined, { cwd: tmp });
  A("-- ends the options, so a file name may start with dashes", cd.status === 0 && /PASS/.test(cd.stdout), `exit ${cd.status} ${cd.stderr.trim()}`);
  // duplicate inputs are found by real path
  const link = join(tmp, "link-to-fine.txt"); try { symlinkSync(fine, link); } catch { /* no symlinks here */ }
  const dup = run("check.mjs", [fine, link]);
  A("a symlink and its target are the same input (exit 2, duplicate)", dup.status === 2 && /duplicate input/.test(dup.stderr), `exit ${dup.status} ${dup.stderr.trim().slice(0, 100)}`);
}

// ---- chatbot residue and placeholders: one hit fails in every channel, ordinary look-alikes pass
{
  const BAD = ["Sure! Here is the article you asked for.\nBread.", "Sure, here is the article.\nBread.", "Certainly! Here is the text.\nBread.", "Of course! The bread is ready.", "Of course, here is the text.\nBread.", "Here is a short article about bread:\n\nBread is old.", "I'm sorry, but I can't help with that.", "I can't assist with that.", "Bread is old. [citation needed]", "TODO: add details\nBread.", "Bread.\n\nTBD\n\nMore bread.", "Lorem ipsum dolor sit amet", "Bread.\n- TODO\n"];
  const GOOD = ["Sure, the shop opens at nine.", "Of course the bus was late again.", "I'm sorry I missed your call yesterday.", "The TODO list app syncs across both phones.", "Sure, I can pick up Niko at five.", "We use the todo list every day."];
  for (const ch of ALL_CHANNELS) {
    const bad = BAD.filter((t) => chk(ch, t).status !== 1);
    A(`residue (${ch}): all ${BAD.length} chatbot and placeholder samples FAIL`, !bad.length, `exit 0 for ${JSON.stringify(bad)}`);
    const good = GOOD.filter((t) => chk(ch, t).status !== 0);
    A(`residue (${ch}): the ${GOOD.length} ordinary look-alikes pass`, !good.length, `not exit 0 for ${JSON.stringify(good)}`);
  }
  R("Sure! Here is ... is text-46d", chk("email", "Sure! Here is the article you asked for.\nBread opens at nine."), 1, "FAIL text-46d@1");
  R("Here is a short article about bread: is text-46e", chk("article", "Here is a short article about bread:\n\nBread opens at nine."), 1, "FAIL text-46e@1");
  R("a mid-text 'Here is the plan for Friday:' is ordinary", chk("article", "The crew meets early.\n\nHere is the plan for Friday: we leave at nine and return at four."), 0, "!text-46e");
  R("refusal text-46f", chk("article", "I'm sorry, but I can't help with that."), 1, "FAIL text-46f@1");
  R("[citation needed] and Lorem ipsum are text-55b", chk("article", "The pier opens at six [citation needed].\n\nLorem ipsum dolor sit amet."), 1, "FAIL text-55b@1", "FAIL text-55b@3");
  R("a bare TODO line is text-55c, 'the TODO list app' is not", chk("article", "The notes app syncs.\n\nTODO\n\nThe TODO list app is free."), 1, "FAIL text-55c@3", "!text-55c@5");
  R("lorem ipsum inside a code fence is not read (a tutorial HTML snippet)", chk("article", "Add a paragraph like this:\n\n```html\n<p>Lorem ipsum</p>\n```\n\nThen reload the page."), 0, "!text-55b");
}

// ---- HTML comment edge cases (HTML spec), plain-text comments, entities, frontmatter markers
{
  R("<!--> is a complete comment: the text after it is copy", chk("article", "<p>Fine.</p><!--> Let's dive in. -->", ".html"), 1, "FAIL text-8@1");
  R("<!---> is a complete comment too", chk("article", "<p>Fine.</p><!---> Let's dive in. -->", ".html"), 1, "FAIL text-8@1");
  R("--!> closes a comment", chk("article", "<p>fine</p><!-- x --!> Let's dive in. -->", ".html"), 1, "FAIL text-8@1");
  R("--!> closes a comment in Markdown too", chk("article", "Fine.\n\n<!-- x --!> Let's dive in. -->\n", ".md"), 1, "FAIL text-8@3");
  R("an ordinary comment still hides its text", chk("article", "<p>Fine.</p><!-- Let's dive in. -->", ".html"), 0, "none");
  R("plain .txt keeps comment text as copy (email)", chk("email", "<!-- game-changer -->\nBread at 9.\n", ".txt"), 1, "FAIL text-5@1");
  R("plain .txt keeps comment text as copy (article)", chk("article", "<!-- game-changer -->\nBread at 9.\n", ".txt"), 1, "FAIL text-5@1");
  R("a Markdown image is not an exclamation mark", chk("article", "![the oven](a.png)\nThe oven was hot.\n", ".md"), 0, "none");
  R("a Markdown image with a reference is not an exclamation mark", chk("article", "![the oven][o]\n\nThe oven was hot.\n\n[o]: a.png\n", ".md"), 0, "none");
  R("a real exclamation mark next to an image still warns", chk("article", "The oven was hot! ![the oven](a.png)\n", ".md"), 0, "exact:WARN text-77b@1");
  R("a comment-only .txt file is not empty", chk("article", "<!-- Bread opens at nine. -->\n", ".txt"), 0, "exact:WARN text-77b@1");
  R("Markdown still erases a comment", chk("article", "<!-- game-changer -->\nBread at 9.\n", ".md"), 0, "none");
  R("an entity-encoded apostrophe is decoded in Markdown", chk("article", "Let&#39;s dive in.\n", ".md"), 1, "FAIL text-8@1");
  R("named references are decoded in Markdown", chk("article", "Let&rsquo;s dive in.\n", ".md"), 1, "FAIL text-8@1");
  R("an entity is literal text in a plain .txt file", chk("article", "Let&#39;s dive in.\n", ".txt"), 0, "none");
  R("an entity is literal in a channel that does not render Markdown", chk("email", "Let&#39;s dive in.\n", ".md"), 0, "none");
  R("an entity for markup stays as written (&lt;!-- does not open a comment)", chk("article", "Bread &lt;!-- is baked at nine.\n", ".md"), 0, "exact:WARN text-77b@1");
  R("TOML frontmatter is not copy", chk("article", "+++\nlayout = \"delve deeper\"\n+++\nThe room is open.\n", ".md"), 0, "none");
  R("TOML title is copy", chk("article", "+++\ntitle = \"Delve deeper\"\n+++\nThe room is open.\n", ".md"), 1, "FAIL text-1@2");
  R("YAML frontmatter may end with ...", chk("article", "---\nlayout: delve deeper\n...\nThe room is open.\n", ".md"), 0, "none");
  R("a YAML title before a ... end marker is copy", chk("article", "---\ntitle: Delve deeper\n...\nThe room is open.\n", ".md"), 1, "FAIL text-1@2");
}

// ---- speed: 200 KB of each repeated token finishes well inside the bound (linear, not quadratic) and 400 KB takes about twice as long, not four times
{
  const tokens = [["[", "lsq"], ["<", "lt"], ["a", "a"], [", ", "comma"], ["word ", "word"], ["<!--", "cmt"], ["ab", "ab"], ["> ", "gt"], ["“", "lquote"], ["<br>", "br"], ["```\n", "fence"], ["[a](", "linkopen"], ["delve ", "delve"], ["\u200B", "zwsp"]];
  const make = (tok, bytes) => tok.repeat(Math.ceil(bytes / tok.length)).slice(0, bytes);
  for (const [ext, ch] of [[".txt", "email"], [".md", "article"]]) {
    const slow = []; let worst = 0;
    for (const [tok, name] of tokens) {
      const p = join(tmp, `speed-${name}${ext}`); writeFileSync(p, make(tok, 200000));
      const t0 = Date.now(), r = spawnSync(process.execPath, [join(D, "check.mjs"), p, "--channel", ch, "--json"], { encoding: "utf8", maxBuffer: 1 << 28, timeout: 20000 }), ms = Date.now() - t0;
      worst = Math.max(worst, ms);
      if (ms > 5000 || ![0, 1, ...(name === "zwsp" || (ext === ".md" && (name === "br" || name === "gt" || name === "fence")) ? [2] : [])].includes(r.status)) slow.push(`${JSON.stringify(tok)} ${ms} ms exit ${r.status}`);
    }
    A(`speed (${ext}, ${ch}): 14 repeated-token inputs of 200 KB each run under 5 s`, !slow.length, slow.join("; "));
  }
  { const p = join(tmp, "speed-lines.txt"); writeFileSync(p, Array.from({ length: 200 }, () => "a".repeat(1000)).join("\n"));
    const t0 = Date.now(), r = spawnSync(process.execPath, [join(D, "check.mjs"), p, "--channel", "email"], { encoding: "utf8" }), ms = Date.now() - t0;
    A("speed: 200 lines of 1,000 characters with no punctuation run under 5 s", r.status === 0 && ms < 5000, `exit ${r.status} ${ms} ms`); }
  { const t = (kb) => { const p = join(tmp, `speed-lin-${kb}.txt`); writeFileSync(p, make("[", kb * 1000)); const t0 = Date.now(); spawnSync(process.execPath, [join(D, "check.mjs"), p, "--channel", "email"], { encoding: "utf8" }); return Date.now() - t0; };
    const base = t(25), t100 = t(100), t400 = t(400); // 16 times the size: a quadratic scanner would be about 256 times slower
    A("speed: 16 times the input takes far less than 256 times as long (growth is about linear)", t400 < Math.max(base, 150) * 64, `25 KB ${base} ms, 100 KB ${t100} ms, 400 KB ${t400} ms`); }
}

// ---- strip-invisible: byte-safe, strict input, careful output handling
{
  const W = (name, data) => { const p = join(tmp, name); writeFileSync(p, data); return p; };
  const run = (args, input) => spawnSync(process.execPath, [join(D, "strip-invisible.mjs"), ...args], { encoding: "utf8", input });
  const raw = Buffer.from([0x62, 0x72, 0xff, 0xfe, 0x0a, 0xe2, 0x80, 0x8b]), inv = W("inv.dat", raw), invOut = join(tmp, "inv.out");
  const r1 = run([inv, invOut]);
  A("strip-invisible: invalid UTF-8 is refused, exit 2, nothing written", r1.status === 2 && /unreadable: not UTF-8 text/.test(r1.stderr) && !existsSync(invOut), `exit ${r1.status} ${r1.stderr.trim().slice(0, 100)}`);
  const r2 = run([inv, inv]);
  A("strip-invisible: invalid UTF-8 in place leaves the original bytes", r2.status === 2 && readFileSync(inv).equals(raw), `exit ${r2.status}`);
  const nul = W("nul.dat", Buffer.from("a\u200Bb\0c\n")), u16 = W("u16.dat", Buffer.from("\uFEFFa\u200Bb\n", "utf16le"));
  A("strip-invisible: a NUL byte or a UTF-16 BOM is refused", run([nul]).status === 2 && run([u16]).status === 2 && run([nul]).stdout === "" && run([u16]).stdout === "", "expected exit 2 and no output");
  // nothing removed: the file is not rewritten, and a copy keeps every byte (BOM and CRLF included)
  const keep = W("keep.txt", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("Bread opens at nine.\r\nSecond line.\r\n")]));
  utimesSync(keep, new Date(2020, 0, 1), new Date(2020, 0, 1)); const m0 = statSync(keep).mtimeMs, keepBytes = readFileSync(keep);
  const r3 = run([keep, keep]);
  A("strip-invisible: nothing removed and out is in, the file is not rewritten", r3.status === 0 && /removed 0/.test(r3.stderr) && statSync(keep).mtimeMs === m0 && readFileSync(keep).equals(keepBytes), `exit ${r3.status} mtime ${statSync(keep).mtimeMs} vs ${m0}`);
  const copy = join(tmp, "keep-copy.txt"), r4 = run([keep, copy]);
  A("strip-invisible: nothing removed, the copy is byte-identical (BOM and CRLF kept)", r4.status === 0 && readFileSync(copy).equals(readFileSync(keep)), `exit ${r4.status}`);
  const bom = W("bom-zw.txt", Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("Bread\u200B opens.\r\n")])), r5 = run([bom, bom]);
  A("strip-invisible: in place with a hit removes it and keeps the BOM and CRLF", r5.status === 0 && /removed 1 invisible character$/m.test(r5.stderr) && readFileSync(bom).equals(Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("Bread opens.\r\n")])), `exit ${r5.status} ${JSON.stringify(readFileSync(bom).toString())}`);
  // symlink output
  const src = W("src-zw.txt", "Bread\u200B opens.\n"), target = W("target.txt", "keep me\n"), sl = join(tmp, "out-link.txt"); let linked = true; try { symlinkSync(target, sl); } catch { linked = false; }
  if (linked) {
    const r6 = run([src, sl]);
    A("strip-invisible: an output that is a symlink is refused (exit 2), the target is untouched", r6.status === 2 && /symlink/.test(r6.stderr) && readFileSync(target, "utf8") === "keep me\n", `exit ${r6.status} ${r6.stderr.trim()}`);
    const self = W("self-zw.txt", "Bread\u200B opens.\n"), selfLink = join(tmp, "self-link.txt"); symlinkSync(self, selfLink);
    const r7 = run([self, selfLink]);
    A("strip-invisible: a symlink that points at the input itself is allowed", r7.status === 0 && readFileSync(self, "utf8") === "Bread opens.\n", `exit ${r7.status} ${r7.stderr.trim()}`);
  }
  const ow = W("overwrite.txt", "old contents that are longer than the result\n"), r8 = run([src, ow]);
  A("strip-invisible: an existing output file is overwritten", r8.status === 0 && readFileSync(ow, "utf8") === "Bread opens.\n", `exit ${r8.status}`);
  // the output keeps the input's permission bits: new output, replaced output and in place, under a restrictive umask
  if (process.platform !== "win32") {
    const mode = (p) => statSync(p).mode & 0o777, sh = (...a) => spawnSync("sh", ["-c", `umask 077; exec "$0" "$@"`, process.execPath, join(D, "strip-invisible.mjs"), ...a], { encoding: "utf8" });
    const priv = W("priv.txt", "a\u200Bb\n"); chmodSync(priv, 0o600);
    const pubIn = W("pub.txt", "a\u200Bb\n"); chmodSync(pubIn, 0o644);
    const o1 = join(tmp, "priv-new.txt"), rp1 = sh(priv, o1);
    A("strip-invisible: a 0600 input gives a 0600 new output", rp1.status === 0 && mode(o1) === 0o600 && readFileSync(o1, "utf8") === "ab\n", `exit ${rp1.status} mode ${mode(o1).toString(8)}`);
    const o2 = W("priv-old.txt", "old\n"); chmodSync(o2, 0o666); const rp2 = sh(priv, o2);
    A("strip-invisible: a replaced output takes the input's mode", rp2.status === 0 && mode(o2) === 0o600, `exit ${rp2.status} mode ${mode(o2).toString(8)}`);
    const rp3 = sh(priv, priv);
    A("strip-invisible: in place keeps 0600", rp3.status === 0 && mode(priv) === 0o600 && readFileSync(priv, "utf8") === "ab\n", `exit ${rp3.status} mode ${mode(priv).toString(8)}`);
    const o4 = join(tmp, "pub-new.txt"), rp4 = sh(pubIn, o4);
    A("strip-invisible: a 0644 input gives a 0644 output even under umask 077", rp4.status === 0 && mode(o4) === 0o644, `exit ${rp4.status} mode ${mode(o4).toString(8)}`);
    const o5 = join(tmp, "priv-copy.txt"), same = W("priv-clean.txt", "ab\n"); chmodSync(same, 0o600); const rp5 = sh(same, o5);
    A("strip-invisible: nothing removed, the copy keeps 0600", rp5.status === 0 && mode(o5) === 0o600, `exit ${rp5.status} mode ${mode(o5).toString(8)}`);
    // the input is a pipe, not a regular file: its mode is not copied
    const piped = (umask, out) => spawnSync("sh", ["-c", `umask ${umask}; exec "$0" "$@"`, process.execPath, join(D, "strip-invisible.mjs"), "/dev/stdin", out], { encoding: "utf8", input: "a" + String.fromCharCode(0x200b) + "b\n" });
    const o6 = W("pipe-old.txt", "old\n"); chmodSync(o6, 0o600); const rp6 = piped("022", o6);
    A("strip-invisible: a piped input leaves an existing output's mode alone", rp6.status === 0 && mode(o6) === 0o600 && readFileSync(o6, "utf8") === "ab\n", `exit ${rp6.status} mode ${mode(o6).toString(8)}`);
    const o7 = join(tmp, "pipe-new.txt"), rp7 = piped("022", o7);
    A("strip-invisible: a piped input gives a new output 0666 minus the umask", rp7.status === 0 && mode(o7) === 0o644 && readFileSync(o7, "utf8") === "ab\n", `exit ${rp7.status} mode ${mode(o7).toString(8)}`);
    const o8 = join(tmp, "pipe-new-077.txt"), rp8 = piped("077", o8);
    A("strip-invisible: a piped input gives a new output 0600 under umask 077", rp8.status === 0 && mode(o8) === 0o600, `exit ${rp8.status} mode ${mode(o8).toString(8)}`);
  }
  // a trailing direction mark on RTL text moves the closing punctuation, so it is kept and not reported; elsewhere it is removed
  {
    const heb = "שלום!\u200F\n", lat = "Hello there.\u200F\n", hp = W("rtl-trail.txt", heb), lp = W("ltr-trail.txt", lat);
    const rh = run([hp]), rl = run([lp]);
    A("strip-invisible: a trailing RLM after Hebrew text is kept", rh.status === 0 && rh.stdout === heb && /removed 0 /.test(rh.stderr), `exit ${rh.status} ${JSON.stringify(rh.stdout)}`);
    A("strip-invisible: a trailing RLM after Latin text is removed", rl.status === 0 && rl.stdout === "Hello there.\n", `exit ${rl.status} ${JSON.stringify(rl.stdout)}`);
    A("strip-invisible: a trailing ALM after Arabic text is kept", run([W("alm.txt", "مرحبا.\u061C\n")]).stdout === "مرحبا.\u061C\n", "ALM removed");
    A("check: a trailing RLM after Hebrew text is not reported", chk("article", heb, ".txt").f.every((x) => !x.includes("text-invisible")), "reported");
    A("check: a trailing RLM after Latin text is reported", chk("article", lat, ".txt").f.some((x) => x.startsWith("FAIL text-invisible")), "not reported");
  }
  // HTML: self-closing in foreign content closes the element; in HTML content <script/> is not self-closing
  {
    const vis = (html) => chk("article", html, ".html").f.some((x) => x.includes("text-8"));
    A("html: <style/> inside <svg> does not hide the text after it", vis("<p>Hello.</p><svg><style/></svg><p>Let's dive in.</p>\n"), "text skipped");
    A("html: <script/> inside <svg> does not hide the text after it", vis("<p>Hello.</p><svg><script/></svg><p>Let's dive in.</p>\n"), "text skipped");
    A("html: <style/> inside <math> does not hide the text after it", vis("<p>Hello.</p><math><style/></math><p>Let's dive in.</p>\n"), "text skipped");
    A("html: <style /> with a space inside <svg> does not hide the text", vis("<svg><style /></svg><p>Let's dive in.</p>\n"), "text skipped");
    A("html: <script/> in HTML content still opens a script", !vis("<p>Hello.</p><script/><p>Let's dive in.</p>\n"), "script treated as closed");
    A("html: <style/> after </svg> is HTML content again", !vis("<svg></svg><style/><p>Let's dive in.</p>\n"), "foreign depth not left");
    A("html: a closed <svg/> opens no foreign content", !vis("<svg/><script/><p>Let's dive in.</p>\n"), "svg/ kept foreign open");
  }
  // Markdown: a one-word footnote definition is shown by GitHub, so it is scanned
  A("md: a one-word footnote definition is scanned as text", chk("article", "Text, May 4.[^1]\n\n[^1]: game-changer\n", ".md").f.some((x) => x.includes("text-5@3")), "footnote skipped");
  A("md: a one-word link definition is still not scanned", chk("article", "Text, May 4.[a]\n\n[a]: game-changer\n", ".md").f.length === 0, "link definition scanned");
  // a closed pipe is not an error
  const bigp = W("big-zw.txt", "word\u200B ".repeat(300000)), sh = spawnSync("sh", ["-c", `"${process.execPath}" "${join(D, "strip-invisible.mjs")}" "${bigp}" | head -c 5 > /dev/null`], { encoding: "utf8" });
  A("strip-invisible: a closed pipe (| head) gives one line, no stack trace", !/\n\s+at /.test(sh.stderr) && sh.stderr.trim().split("\n").length === 1, sh.stderr.slice(0, 200));
  // the extra invisible characters are reported and removed, with the real-text exemptions
  const extra = [0x2061, 0x2062, 0x2063, 0x2064, 0x34f, 0x115f, 0x1160, 0x3164, 0xffa0, 0x206a, 0x206b, 0x206c, 0x206d, 0x206e, 0x206f, 0xfff9, 0xfffa, 0xfffb, 0x2800];
  const noHit = [], noStrip = [];
  for (const cp of extra) {
    const p = W(`cp-${cp.toString(16)}.txt`, `The ferry${String.fromCodePoint(cp)} leaves at nine.\n`), c = run2(p), s = run([p]);
    if (!(c.status === 1 && c.stdout.includes(`U+${cp.toString(16).toUpperCase().padStart(4, "0")} `))) noHit.push(cp.toString(16));
    if (s.stdout !== "The ferry leaves at nine.\n") noStrip.push(cp.toString(16));
  }
  A(`invisible: U+2061-2064, 034F, 115F, 1160, 3164, FFA0, 206A-206F, FFF9-FFFB and 2800 are reported (${extra.length} code points)`, !noHit.length, `not reported: ${noHit.join(" ")}`);
  A("invisible: the same code points are removed by strip-invisible", !noStrip.length, `not removed: ${noStrip.join(" ")}`);
  function run2(p) { return spawnSync(process.execPath, [join(D, "check.mjs"), p], { encoding: "utf8" }); }
  R("Braille blank inside Braille text is real", chk("article", "The sign reads ⠁⠃\u2800⠉ in Braille."), 0, "none");
  R("a Hangul filler beside Hangul is real", chk("article", "The old syllable is ᄀ\u1160ᆨ in the book."), 0, "none");
  R("a grapheme joiner in Hebrew text is real", chk("article", "The word is שׁ\u034fָלוֹם on the sign."), 0, "none");
}

// ---- copy a reader sees, invisible-character stripping, same-file aliases ----
{
  const W = (name, data) => { const p = join(tmp, name); writeFileSync(p, data); return p; };
  const run = (script, args, input) => spawnSync(process.execPath, [join(D, script), ...args], { encoding: "utf8", input });
  const TELL = "In today's fast-paced world, let's dive in.";
  // a long quoted frontmatter value must not crash the checker (the spread of its pieces overflowed the argument limit)
  { const p = W("longfm.md", `---\ntitle: "a\n${" b\n".repeat(150000)} c"\n---\nBread.\n`), r = run("check.mjs", [p, join(D, "examples", "fail-article.md"), "--json"]); let j = null; try { j = JSON.parse(r.stdout); } catch { /* below */ }
    A("long quoted frontmatter: no crash, both files reported", !!j && j.files === 2 && !/RangeError/.test(r.stderr), `exit ${r.status} ${r.stderr.slice(0, 80)}`); }
  // a code span never runs over a new list item or heading
  R("stray backtick in a list item does not hide the next item", chk("article", `- Press the \` key.\n- ${TELL}\n- Press \` again.\n`, ".md"), 1, "text-7@2", "text-8@2");
  R("stray backtick before a heading does not hide it", chk("article", `Press the \` key.\n# ${TELL}\nPress \` again.\n`, ".md"), 1, "text-7@2");
  R("a real code span across a wrapped line still masks", chk("article", "Run `node\n  check.mjs` now to see the report.\n", ".md"), 0, "none");
  // a link definition cannot interrupt a paragraph: inside one the row is visible text
  R("definition-shaped row inside a paragraph is read", chk("article", `Our bread notes.\n[delve]: https://example.com "${TELL}"\n`, ".md"), 1, "text-7@2");
  R("a real definition after a blank line is still not copy", chk("article", `Our bread notes are short.\n\n[note]: https://example.com "${TELL}"\n`, ".md"), 0, "none");
  R("a definition right after a heading is still a definition", chk("article", `# Notes\n[note]: https://example.com "${TELL}"\n\nOur bread notes are short.\n`, ".md"), 0, "none");
  // plain text shows an HTML comment: stdin in a plain-text channel, .eml, .log and a file with no extension are all plain text
  const CM = "Hi.\n<!-- This game-changer is [insert name]. -->\n";
  R("comment in stdin, email channel, is read", chk("email", CM), 1, "text-55@2", "text-5@2");
  R("comment in an .eml file is read", chk("article", CM, ".eml"), 1, "text-55@2");
  R("comment in a .log file is read", chk("article", CM, ".log"), 1, "text-55@2");
  R("comment in a .txt file is read (unchanged)", chk("article", CM, ".txt"), 1, "text-55@2");
  R("comment in a Markdown file is still hidden", chk("article", "Hi there, the shop opens at nine.\n<!-- This game-changer is [insert name]. -->\n", ".md"), 0, "none");
  R("comment in stdin Markdown (article channel) is still hidden", chk("article", "Hi there, the shop opens at nine.\n<!-- This game-changer is [insert name]. -->\n"), 0, "none");
  // plain text has no indented code
  R("indented paragraph in a .txt file is read", chk("article", `Bread and flour and water.\n\n    ${TELL}\n`, ".txt"), 1, "text-7@3");
  R("indented block in Markdown is still code", chk("article", `Bread and flour and water.\n\n    ${TELL}\n`, ".md"), 0, "none");
  // an unspaced em dash is the same style fault
  R("unspaced em dash in a caption", chk("caption", "Fresh bread—baked today."), 1, "FAIL text-19@1");
  R("unspaced em dash in a social post", chk("social", "Fresh bread—baked today."), 1, "FAIL text-19@1");
  R("unspaced em dash in an email subject", chk("email", "Subject: Fresh bread—baked today\n\nThe shop opens at nine."), 1, "FAIL text-19@1");
  R("spaced em dash in an email body is not the subject rule", chk("email", "Subject: Fresh bread today\n\nThe shop opens at nine — come early."), 0, "none");
  // a short .ass row is still shown by a player
  R("a 9-field .ass row is read", chk("script", `Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Fine words.\nDialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,${TELL}\n`, ".ass"), 1, "text-8@2");
  // invisible code points: reported and removed
  for (const cp of [0x2065, 0xfff0, 0xfff8, 0x1d173, 0x1d17a, 0x1bca0, 0x1bca3]) {
    const hex = cp.toString(16).toUpperCase().padStart(4, "0"), p = W(`inv-${hex}.txt`, `The ca${String.fromCodePoint(cp)}t sat.\n`), c = run("check.mjs", [p]), s = run("strip-invisible.mjs", [p]);
    A(`invisible U+${hex} is reported and removed`, c.status === 1 && c.stdout.includes(`U+${hex} `) && s.stdout === "The cat sat.\n", `check ${c.status}; strip ${JSON.stringify(s.stdout)}`);
  }
  // strip-invisible: a removed separator between two words becomes a space
  for (const [what, ch] of [["vertical tab", "\v"], ["form feed", "\f"], ["file separator", "\x1c"], ["group separator", "\x1d"], ["record separator", "\x1e"], ["unit separator", "\x1f"]]) {
    const s = run("strip-invisible.mjs", [W("sep.txt", `page one${ch}page two\n`)]);
    A(`strip-invisible: ${what} between words becomes a space`, s.stdout === "page one page two\n", JSON.stringify(s.stdout));
  }
  { const s = run("strip-invisible.mjs", [W("zw.txt", "page one\u200Bpage two\n")]); A("strip-invisible: a zero width space is still deleted", s.stdout === "page onepage two\n", JSON.stringify(s.stdout)); }
  // strip-invisible leaves approved exemption blocks alone, as the checker does
  { const body = `Plain\u200B text.\n${OFF}\nquoted a\u200Bb sample\n${ON}\nMore\u200B text.\n`, p = W("exblock.md", body), s = run("strip-invisible.mjs", [p]);
    A("strip-invisible: text inside an exemption block is kept, text outside is cleaned", s.stdout === `Plain text.\n${OFF}\nquoted a\u200Bb sample\n${ON}\nMore text.\n` && /removed 2 /.test(s.stderr), JSON.stringify(s.stdout) + s.stderr.trim());
    const c = run("check.mjs", [p, "--allow-exempt"]); A("check and strip agree on the exemption block", c.stdout.split("\n").filter((l) => /text-invisible/.test(l)).length === 2, c.stdout); }
  { const p = W("exonly.md", `${OFF}\na\u200Bb\n${ON}\n`), s = run("strip-invisible.mjs", [p]); A("strip-invisible: an exemption-only file is returned unchanged", s.stdout === `${OFF}\na\u200Bb\n${ON}\n` && /removed 0 /.test(s.stderr), JSON.stringify(s.stdout)); }
  // strip-invisible never truncates the target when the write fails (a file size limit stands in for a full disk)
  if (process.platform !== "win32") {
    const dir = join(tmp, "limit"); mkdirSync(dir); const p = join(dir, "big.txt"), data = "word\u200B ".repeat(40000); writeFileSync(p, data);
    const r = spawnSync("sh", ["-c", `ulimit -f 20; exec "$0" "$1" "$2" "$2"`, process.execPath, join(D, "strip-invisible.mjs"), p], { encoding: "utf8" });
    A("strip-invisible: a failed write leaves the file whole", r.status === 2 && readFileSync(p, "utf8") === data && readdirSync(dir).join() === "big.txt", `exit ${r.status}; size ${statSync(p).size}; files ${readdirSync(dir).join()}`);
    const q = join(dir, "ok.txt"); writeFileSync(q, "a\u200Bb\n"); const k = run("strip-invisible.mjs", [q, q]);
    A("strip-invisible: in-place write replaces the file and leaves no temporary file", k.status === 0 && readFileSync(q, "utf8") === "ab\n" && readdirSync(dir).join() === "big.txt,ok.txt", `exit ${k.status}; files ${readdirSync(dir).join()}`);
    const lnk = join(dir, "link.txt"); symlinkSync(q, lnk); writeFileSync(q, "c\u200Bd\n"); const l = run("strip-invisible.mjs", [q, lnk]);
    A("strip-invisible: a symlink that points at the input is written through, not replaced", l.status === 0 && readFileSync(q, "utf8") === "cd\n" && statSync(lnk).isFile() && readdirSync(dir).includes("link.txt"), `exit ${l.status}`);
  }
  // the same file under another name: a hard link, a case variant
  { const a = W("alias-a.txt", "The shop opens at nine.\n"), b = join(tmp, "alias-b.txt"); linkSync(a, b);
    const r = run("check.mjs", [a, b]); A("a hard link is the same input: exit 2", r.status === 2 && /duplicate input/.test(r.stderr), `exit ${r.status} ${r.stderr.trim()}`);
    utimesSync(a, new Date(1e12), new Date(1e12)); const s = run("strip-invisible.mjs", [a, b]);
    A("strip-invisible: a hard link as output with nothing to remove is not rewritten", s.status === 0 && statSync(a).mtimeMs === 1e12, `exit ${s.status} mtime ${statSync(a).mtimeMs}`);
    const up = join(tmp, "ALIAS-A.TXT"); if (existsSync(up)) { const c = run("check.mjs", [a, up]); A("a case variant on a case-insensitive disk is the same input: exit 2", c.status === 2, `exit ${c.status}`); } }
}

// regex backtracking, strip-invisible marker handling, duplicate inputs and non-regular outputs
{
  const W = (name, data) => { const p = join(tmp, name); writeFileSync(p, data); return p; };
  const run = (script, args, input) => spawnSync(process.execPath, [join(D, script), ...args], { encoding: "utf8", input, timeout: 30000 });
  const timed = (script, args) => { const t0 = Date.now(), r = run(script, args); return { r, ms: Date.now() - t0 }; };
  const OFF = "<!-- no-ai-writing: off -->", ON = "<!-- no-ai-writing: on -->";
  // the ticket heading-in-list pattern: no catastrophic backtracking, same findings on ordinary input
  { const t = timed("check.mjs", [W("bul.txt", "•  ".repeat(40)), "--channel", "ticket"]); A("ticket: 40 bullets with two spaces each finish fast", t.r.status === 0 && t.ms < 500, `exit ${t.r.status} ${t.ms} ms`); }
  { const t = timed("check.mjs", [W("dash.txt", " - ".repeat(2000)), "--channel", "ticket"]); A("ticket: 2000 spaced dashes finish fast", t.r.status === 0 && t.ms < 500, `exit ${t.r.status} ${t.ms} ms`); }
  for (const [what, body, want] of [["a heading", "# Title\nThe pump stopped.\n", "FAIL text-27@1"], ["a heading in a quote", "> # Title\nThe pump stopped.\n", "FAIL text-27@1"], ["a heading in a nested list", "- 1. # Title\nThe pump stopped.\n", "FAIL text-27@1"],
    ["a heading after many markers", "> - > • # Title\nThe pump stopped.\n", "FAIL text-27@1"], ["a hash with no space", "#Title\nThe pump stopped.\n", "none"], ["a hash four spaces in", "    # Title\nThe pump stopped.\n", "!text-27"]]) {
    const r = chk("ticket", body, ".md"); A(`ticket: ${what}`, meets(r, want), show(r));
  }
  // sign-offs, credits and prices followed by a long run of spaces are linear
  for (const [what, line, ch] of [["a photo credit", "Photo credit", "article"], ["a thanks line", "Thanks", "email"], ["a sign-off", "Sincerely", "email"], ["a closing phrase", "I hope this helps", "article"], ["a spec bullet", "- MODEL: 5", "listing"]]) {
    const t = timed("check.mjs", [W("ws.txt", `${line}${" ".repeat(60000)}x\n`), "--channel", ch]); A(`${what} then 60,000 spaces finishes fast`, (t.r.status === 0 || t.r.status === 1) && t.ms < 1500, `exit ${t.r.status} ${t.ms} ms`);
  }
  // strip-invisible: an unmatched or malformed marker is refused like check.mjs, and nothing is written
  { const a = W("um.txt", `${OFF}\nrm \u202E x\u200B\n`), o = join(tmp, "um-out.txt"), s = run("strip-invisible.mjs", [a, o]), c = run("check.mjs", [a]);
    A("strip-invisible: an unmatched off marker is refused with the checker's exit code and message", s.status === 2 && c.status === 2 && !existsSync(o) && /unmatched no-ai-writing off marker/.test(s.stderr), `strip ${s.status} check ${c.status} ${s.stderr.trim().slice(0, 90)}`); }
  { const a = W("um2.txt", `Plain\u200B text.\n${ON}\n`), s = run("strip-invisible.mjs", [a]); A("strip-invisible: a stray on marker is refused (exit 2)", s.status === 2 && s.stdout === "", `exit ${s.status}`); }
  { const a = W("mf.txt", "Plain\u200B text.\n<!-- no-ai-writing: maybe -->\n"), s = run("strip-invisible.mjs", [a]), c = run("check.mjs", [a]); A("strip-invisible: a malformed marker is refused like the checker", s.status === 2 && c.status === 2 && /malformed no-ai-writing marker/.test(s.stderr), `strip ${s.status} check ${c.status}`); }
  { const a = W("ok.txt", `Plain\u200B text.\n${OFF}\nquoted a\u200Bb\n${ON}\n`), s = run("strip-invisible.mjs", [a]); A("strip-invisible: a matched pair is still exempt", s.status === 0 && s.stdout === `Plain text.\n${OFF}\nquoted a\u200Bb\n${ON}\n`, `exit ${s.status}`); }
  // markers in HTML count only inside real comments, in both tools (the textarea body is visible text)
  { const body = `<textarea>\n${OFF}\na\u200Bb\n${ON}\n</textarea>\n`, p = W("ta.html", body), o = join(tmp, "ta-out.html"), c = run("check.mjs", [p]), s = run("strip-invisible.mjs", [p, o]);
    A("html: a textarea marker exempts nothing in the checker", c.status === 1 && /text-invisible/.test(c.stdout), `exit ${c.status}`);
    A("strip-invisible: a textarea marker exempts nothing, so the character is removed", s.status === 0 && existsSync(o) && !readFileSync(o, "utf8").includes("\u200B") && /removed 1 /.test(s.stderr), `exit ${s.status} ${s.stderr.trim()}`); }
  { const body = `<p>x</p>\n${OFF}\n<p>a\u200Bb</p>\n${ON}\n`, p = W("real.html", body), c = run("check.mjs", [p, "--allow-exempt"]), s = run("strip-invisible.mjs", [p]);
    A("html: a real comment pair is exempt in both tools", c.status === 0 && s.status === 0 && s.stdout === body, `check ${c.status} strip ${s.status}`); }
  { const body = `<p title="${OFF}">x</p>\n<p>a\u200Bb</p>\n`, p = W("attr.html", body), s = run("strip-invisible.mjs", [p]); A("strip-invisible: a marker inside an attribute value is not a marker", s.status === 0 && !s.stdout.includes("\u200B"), `exit ${s.status}`); }
  // a repeated input is skipped with a note; every other input is still scanned (INCOMPLETE, exit 2)
  { const g = join(FX, "good/listing-plain.txt"), b = W("dupbad.txt", "In today's fast-paced world, let's dive in.\n"), r = run("check.mjs", [g, g, b, "--json"]); let j = null; try { j = JSON.parse(r.stdout); } catch { /* below */ }
    A("a repeated input is skipped, the others are scanned, exit 2 with an error entry", r.status === 2 && j && j.files === 2 && j.fail > 0 && j.errors.length === 1 && /duplicate input/.test(j.errors[0].message), `exit ${r.status} ${r.stdout.slice(0, 80)}`);
    const t = run("check.mjs", [g, g, b]); A("a repeated input: the last line is INCOMPLETE", t.status === 2 && /^NO-AI-WRITING: INCOMPLETE {2}\(2 files scanned, \d+ fail, \d+ warn, 1 not scanned\)$/.test(t.stdout.trim().split("\n").pop()), t.stdout.trim().split("\n").pop()); }
  // a named pipe or other non-regular file as the output is refused, never replaced
  if (process.platform !== "win32") {
    const f = W("fifo-in.txt", "a\u200Bb\n"), p = join(tmp, "fifo-out"), m = spawnSync("mkfifo", [p]);
    if (m.status === 0) { const s = run("strip-invisible.mjs", [f, p]); A("strip-invisible: a named pipe as output is refused and stays a pipe", s.status === 2 && statSync(p).isFIFO() && /not a regular file/.test(s.stderr), `exit ${s.status} ${s.stderr.trim().slice(0, 90)}`); }
    const d = join(tmp, "dir-out"); mkdirSync(d); const s2 = run("strip-invisible.mjs", [f, d]); A("strip-invisible: a folder as output is refused", s2.status === 2 && statSync(d).isDirectory(), `exit ${s2.status}`);
  }
}

// direction marks, a BOM before an exemption block, Mongolian vowel separator, long file names, and linear time on repeated input
{
  const W = (name, data) => { const p = join(tmp, name); writeFileSync(p, data); return p; };
  const run = (script, args) => spawnSync(process.execPath, [join(D, script), ...args], { encoding: "utf8", timeout: 30000, maxBuffer: 1 << 28 });
  const timed = (script, args) => { const t0 = Date.now(), r = run(script, args); return { r, ms: Date.now() - t0 }; };
  const OFF = "<!-- no-ai-writing: off -->", ON = "<!-- no-ai-writing: on -->", BOM = "\uFEFF";
  // a direction mark after punctuation, between RTL and Latin text, is kept: the checker and the stripper agree
  for (const [what, body, kept] of [["Hebrew, punctuation, mark, Latin", "שלום!\u200F OK\n", true], ["Hebrew, spaces and punctuation, mark, Latin", "שלום ! \u200F OK\n", true], ["Hebrew, digits, mark, Latin", "שלום 12\u200F OK\n", true],
    ["Latin, punctuation, mark, Latin", "Hello!\u200F OK\n", false], ["Hebrew, mark, Hebrew after a Latin word", "OK x\u200F שלום\n", true], ["a mark on a line with no letters", "!\u200F\n", false], ["a mark after an RTL line does not carry to the next line", "שלום\nHello \u200F world\n", false]]) {
    const p = W("dm.txt", body), o = join(tmp, "dm-out.txt"), c = run("check.mjs", [p]), s = run("strip-invisible.mjs", [p, o]);
    A(`direction mark: ${what}: ${kept ? "kept" : "reported and removed"}`, kept ? c.status === 0 && /removed 0 /.test(s.stderr) && readFileSync(o, "utf8") === body : c.status === 1 && /removed 1 /.test(s.stderr) && !readFileSync(o, "utf8").includes("\u200F"), `check ${c.status} ${s.stderr.trim()}`);
  }
  // a UTF-8 BOM before an exemption block on line 1: both tools accept the block, and the BOM stays in the output
  for (const ext of [".md", ".txt", ".html"]) {
    const block = `${OFF}\nx\u200B\n${ON}\nHi.\n`, p = W(`bom${ext}`, BOM + block), o = join(tmp, `bom-out${ext}`), c = run("check.mjs", [p, "--allow-exempt"]), s = run("strip-invisible.mjs", [p, o]);
    A(`BOM then exemption block in ${ext}: both tools accept it`, c.status === 0 && s.status === 0 && readFileSync(o).equals(Buffer.from(BOM + block)), `check ${c.status} strip ${s.status} ${s.stderr.trim().slice(0, 80)}`);
    const q = W(`bom2${ext}`, `${BOM}${OFF}\nx\u200B\n${ON}\ny\u200Bz\n`), o2 = join(tmp, `bom2-out${ext}`), s2 = run("strip-invisible.mjs", [q, o2]);
    A(`BOM then exemption block in ${ext}: text outside it is cleaned, the BOM is kept`, s2.status === 0 && readFileSync(o2).equals(Buffer.from(`${BOM}${OFF}\nx\u200B\n${ON}\nyz\n`)), `exit ${s2.status} ${s2.stderr.trim().slice(0, 80)}`);
  }
  // U+180E between Mongolian letters is part of the spelling; anywhere else it is reported and removed
  { const body = "ᠬᠠᠷ\u180eᠠ\n", p = W("mn.txt", body), o = join(tmp, "mn-out.txt"), c = run("check.mjs", [p]), s = run("strip-invisible.mjs", [p, o]);
    A("Mongolian vowel separator between Mongolian letters: not reported, kept", c.status === 0 && s.status === 0 && /removed 0 /.test(s.stderr) && readFileSync(o, "utf8") === body, `check ${c.status} ${s.stderr.trim()}`);
    const q = W("mn2.txt", "a\u180eb ᠠ\u180e\n"), o2 = join(tmp, "mn2-out.txt"), c2 = run("check.mjs", [q]), s2 = run("strip-invisible.mjs", [q, o2]);
    A("Mongolian vowel separator outside Mongolian text: reported and removed", c2.status === 1 && /removed 2 /.test(s2.stderr) && !readFileSync(o2, "utf8").includes("\u180e"), `check ${c2.status} ${s2.stderr.trim()}`); }
  // in-place strip on a file name at the length limit
  { const name = "a".repeat(251) + ".md", p = join(tmp, name); writeFileSync(p, "x\u200B\n"); const s = run("strip-invisible.mjs", [p, p]);
    A("strip-invisible: in place on a 254-character file name", s.status === 0 && readFileSync(p, "utf8") === "x\n" && !readdirSync(tmp).some((f) => f.endsWith(".tmp")), `exit ${s.status} ${s.stderr.trim().slice(0, 80)}`); }
  // linear time on large repeated input, in both tools (limits are generous multiples of the measured time)
  for (const [what, body, ext, limit] of [["34,000 direction marks (100 KB)", "a" + "\u200E".repeat(34000), ".txt", 1000], ["533,000 direction marks (1.6 MB)", "a" + "\u200E".repeat(533000), ".txt", 1000],
    ["RTL word, mark and Latin word repeated (1.2 MB)", "ש \u200F x\n".repeat(200000), ".txt", 4000], ["marks after punctuation, 1 MB", "ש!\u200F OK ".repeat(150000), ".txt", 4000], ["spaces and marks on one line, 1.6 MB", "ש" + " \u200F".repeat(800000) + " x", ".txt", 4000],
    ["2.4 MB of Mongolian separators", "ᠠ\u180e".repeat(400000), ".txt", 4000],
    ["<svg> openers, 3 MB", "<p>Hi.</p>" + "<svg>".repeat(600000), ".html", 4000], ["<svg/><math><a/>, 4.8 MB", "<p>Hi.</p>" + "<svg/><math><a/>".repeat(300000), ".html", 4000], ["</svg> closers, 3.6 MB", "<p>Hi.</p>" + "</svg>".repeat(600000), ".html", 4000],
    ["footnote definitions, 1.2 MB", "[^a]: x\n".repeat(150000), ".md", 4000], ["footnote openers without definitions, 1.2 MB", "[^a".repeat(400000), ".md", 4000], ["definition-like rows, 2.4 MB", "[a]: <".repeat(400000), ".md", 4000],
    ["a long run of [ then ]: x, 2.5 MB", "[".repeat(2500000) + "]: x", ".md", 4000], ["a long run of [ then ]: x as text", "[".repeat(2500000) + "]: x", ".txt", 4000],
    ["a BOM and many exempt-free lines, 900 KB", BOM + OFF + "\nx\u200B\n" + ON + "\n" + "a\u200B\n".repeat(300000), ".md", 4000]]) {
    const p = W(`lin${ext}`, body);
    const t = timed("check.mjs", [p, "--allow-exempt"]); A(`linear: check.mjs on ${what}`, (t.r.status === 0 || t.r.status === 1) && t.ms < limit, `exit ${t.r.status} ${t.ms} ms`);
    const u = timed("strip-invisible.mjs", [p, join(tmp, `lin-out${ext}`)]); A(`linear: strip-invisible.mjs on ${what}`, u.r.status === 0 && u.ms < limit, `exit ${u.r.status} ${u.ms} ms`);
  }
  // deep nesting under the size cap: a clean verdict and valid JSON, never a stack trace
  for (const [what, body, ext] of [["4.9 MB of blockquote markers", ">".repeat(4900000) + " x\n", ".md"], ["4.9 MB of nested list markers", "- ".repeat(2450000) + "x\n", ".md"],
    ["4.9 MB of [", "[".repeat(4900000) + " x\n", ".md"], ["4.9 MB of [a](", "[a](".repeat(1225000) + " x\n", ".md"], ["4.9 MB of [](()()", "[](" + "()".repeat(2450000), ".md"], ["4.9 MB of emphasis marks", "*".repeat(4900000) + " x\n", ".md"],
    ["4.9 MB of nested div tags", "<div>".repeat(980000) + "x\n", ".html"], ["4.9 MB of nested list tags", "<ul><li>".repeat(612000) + "x\n", ".html"]]) {
    const p = W(`deep${ext}`, body), t = spawnSync(process.execPath, [join(D, "check.mjs"), p, "--json"], { encoding: "utf8", timeout: 60000, maxBuffer: 1 << 28 });
    let ok = false; try { JSON.parse(t.stdout); ok = true; } catch { /* exit 2 prints a message instead */ }
    A(`deep nesting: check.mjs on ${what}`, t.status !== null && t.status <= 2 && !/RangeError|\n\s+at /.test(t.stderr) && (ok || t.status === 2), `exit ${t.status} ${t.stderr.slice(0, 120)}`);
  }
}

// control characters from the scanned copy are escaped in the text report and in JSON, never printed raw
{
  const W = (name, data) => { const p = join(tmp, name); writeFileSync(p, data); return p; };
  const run = (script, args) => spawnSync(process.execPath, [join(D, script), ...args], { encoding: "utf8", timeout: 30000 });
  const timed = (script, args) => { const t0 = Date.now(), r = run(script, args); return { r, ms: Date.now() - t0 }; };
  const p = W("ctl.txt", "Contact [insert \x1b[2Jname] today.\nA [your \x7f \x9b name] here.\n");
  const t = run("check.mjs", [p, "--channel", "email"]), j = run("check.mjs", [p, "--channel", "email", "--json"]);
  A("control characters: no raw C0, DEL or C1 in the text report", t.status === 1 && !/[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(t.stdout) && t.stdout.includes("\\x1b[2j") && t.stdout.includes("\\x7f") && t.stdout.includes("\\x9b"), JSON.stringify(t.stdout.slice(0, 160)));
  A("control characters: no raw C0, DEL or C1 in the JSON report, and it still parses", j.status === 1 && !/[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(j.stdout) && JSON.parse(j.stdout).findings.some((x) => x.what.includes("\x9b")), JSON.stringify(j.stdout.slice(0, 160)));
  const q = W("ctl-\x1b[2J.txt", "Plain words.\n"), e = run("check.mjs", [q, join(tmp, "missing-\x1b[2J.txt")]);
  A("control characters: file names are escaped in errors", e.status === 2 && !/[\x00-\x09\x0b-\x1f\x7f-\x9f]/.test(e.stderr) && e.stderr.includes("\\x1b"), JSON.stringify(e.stderr.slice(0, 160)));
  // hashtag rows stay linear: many tags with a word at the end (the row is not a tag block), and a long tag block
  for (const [what, body] of [["68,267 tags ending in a word", "#a ".repeat(68267) + "y"], ["a long tag block", "#a ".repeat(68267).trimEnd()]]) {
    const f = W("tags.txt", body), t = timed("check.mjs", [f, "--channel", "caption"]);
    A(`linear: hashtag row, ${what}`, (t.r.status === 0 || t.r.status === 1) && t.ms < 2000, `exit ${t.r.status} ${t.ms} ms`);
  }
}

// ---- byte order marks, incomplete scans, usage output, hidden HTML, TOML escapes, descriptors, docs wording ----
{
  const W = (name, data) => { const p = join(tmp, name); writeFileSync(p, data); return p; };
  const run = (script, args, input, extra = {}) => spawnSync(process.execPath, [join(D, script), ...args], { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024, ...extra });
  const BOM = "\xef\xbb\xbf";
  // a second byte order mark after the file's own is reported by the checker and removed by the stripper
  { const r = run("check.mjs", ["--stdin", "--json"], Buffer.from(BOM + BOM + "The pump stopped at noon.\n", "latin1")), j = JSON.parse(r.stdout);
    A("a repeated byte order mark is reported", r.status === 1 && j.findings.some((x) => x.rule === "text-invisible" && x.what.startsWith("U+FEFF")), `exit ${r.status} ${r.stdout.slice(0, 120)}`);
    const one = run("check.mjs", ["--stdin", "--json"], Buffer.from(BOM + "The pump stopped at noon.\n", "latin1"));
    A("a single leading byte order mark is accepted", one.status === 0, `exit ${one.status}`);
    const f = W("two-boms.txt", Buffer.from(BOM + BOM + "The pump stopped at noon.\n", "latin1")), s = run("strip-invisible.mjs", [f]);
    A("the stripper removes a repeated byte order mark and keeps one", s.status === 0 && s.stdout === "\ufeffThe pump stopped at noon.\n", `exit ${s.status} ${JSON.stringify(s.stdout)}`); }
  // invisible characters are kept in the report when the input cannot be scanned for another reason
  { const r = run("check.mjs", ["--stdin", "--json"], "<!-- \u200b -->\n"), j = JSON.parse(r.stdout);
    A("an invisible character in a comment-only input is still reported with exit 2", r.status === 2 && j.result === "ERROR" && j.findings.some((x) => x.rule === "text-invisible" && x.what.startsWith("U+200B")), `exit ${r.status} ${r.stdout.slice(0, 160)}`);
    const e = run("check.mjs", ["--stdin", "--json"], "\u2003"), k = JSON.parse(e.stdout);
    A("an odd space in an otherwise empty input is still reported with exit 2", e.status === 2 && k.findings.some((x) => x.what.startsWith("U+2003")), `exit ${e.status} ${e.stdout.slice(0, 160)}`); }
  // a usage error with --json prints complete JSON, however long the message
  { const r = run("check.mjs", ["--json", "--channel=" + "x".repeat(98000)]); let j = null; try { j = JSON.parse(r.stdout); } catch { /* below */ }
    A("a long usage error is complete JSON", r.status === 2 && !!j && j.result === "ERROR" && j.errors.length === 1, `exit ${r.status} ${r.stdout.length} bytes`); }
  // a srcset with very many line-broken candidates stays fast
  { const f = W("srcset.html", `<img srcset="${"a,\n".repeat(200000)}" alt="Meter">`), t0 = Date.now(), r = run("check.mjs", [f, "--json"], undefined, { timeout: 8000 });
    A("srcset with 200,000 line-broken candidates is scanned in under 8 seconds", (r.status === 0 || r.status === 1) && Date.now() - t0 < 8000, `status ${r.status} ${Date.now() - t0} ms`); }
  // the stripper reports a file-system error on the output as one line with exit 2
  { const src = W("strip-in.txt", "The\u200B bus.\n"), bad = join(src, "clean.txt"), r = run("strip-invisible.mjs", [src, bad]);
    A("an output path through a file exits 2 with one line", r.status === 2 && /cannot write/.test(r.stderr) && !/\n\s+at /.test(r.stderr) && r.stderr.trim().split("\n").length === 1, `exit ${r.status} ${r.stderr.slice(0, 120)}`); }
  // text inside a hidden element is not copy; link destinations and invisible characters in it are still checked
  { const r = chk("article", "<p hidden>Delve deeper.</p><p>The pump stopped at noon.</p>", ".html");
    A("text inside a hidden element is not scanned", r.status === 0 && r.f.length === 0, show(r));
    const v = chk("article", "<p>Delve deeper.</p><p hidden>The pump stopped at noon.</p>", ".html");
    A("visible text next to a hidden element is still scanned", v.status === 1 && v.f.includes("FAIL text-1@1"), show(v));
    const n = chk("article", "<div hidden><p>one</p><p>Delve deeper.</p></div><p>The pump stopped at noon.</p>", ".html");
    A("a hidden container hides everything inside it and nothing after it", n.status === 0, show(n));
    const z = chk("article", "<p hidden>Hello\u200B there.</p><p>The pump stopped at noon.</p>", ".html");
    A("an invisible character inside a hidden element is still reported", z.status === 1 && z.f.includes("FAIL text-invisible@1"), show(z)); }
  // TOML basic strings: escapes decode in one pass; literal strings stay as written
  R("a TOML title with a Unicode escape is read as decoded", chk("article", '+++\ntitle = "Delve \\u0064eeper."\n+++\nThe pump stopped at noon.\n', ".md"), 1, "FAIL text-1@2");
  R("a TOML title with an escaped quote and backslash is read as decoded", chk("article", '+++\ntitle = "The \\"pump\\" \\\\ stopped."\n+++\nThe pump stopped at noon.\n', ".md"), 0, "none");
  R("a TOML literal string keeps its backslashes", chk("article", "+++\ntitle = 'Delve \\u0064eeper.'\n+++\nThe pump stopped at noon.\n", ".md"), 0, "!text-1@2");
  // a descriptor path is read as the caller's own stream; a folder and a named pipe given as paths are refused
  { const r = run("check.mjs", ["--json", "/dev/stdin"], "The pump stopped at noon.\n");
    A("/dev/stdin is read as an open stream", r.status === 0, `exit ${r.status} ${r.stdout.slice(0, 80)}`);
    const d = run("check.mjs", ["--json", tmp]);
    A("a folder given as a file is refused with exit 2", d.status === 2 && /not a regular file/.test(d.stderr), `exit ${d.status} ${d.stderr.slice(0, 80)}`); }
  // docs describe what PASS means, the descriptor paths and the hidden-element scope
  { const rd = readFileSync(join(D, "README.md"), "utf8"), sk = readFileSync(join(D, "SKILL.md"), "utf8");
    A("README and SKILL.md define PASS as zero FAIL findings", /PASS means the checker found zero FAIL findings/.test(rd) && /PASS means the checker found zero FAIL findings/.test(sk), "definition missing");
    A("README names the /dev/stdin and /dev/fd/N exception", rd.includes("/dev/stdin") && rd.includes("/dev/fd/N"), "exception missing");
    A("README and SKILL.md state the hidden-element scope", rd.includes("`hidden` attribute") && sk.includes("`hidden` attribute"), "scope missing");
    const cr = readFileSync(join(D, "CREDITS.md"), "utf8");
    A("credits name the paper's author and say the channel dash FAILs are editorial policy", cr.includes("Czuma") && /editorial policy/.test(cr) && !cr.includes("medRxiv preprints, not peer reviewed"), "credit text missing"); }
}

// ---- invisible characters in inputs that cannot be scanned, output flushing, file-system errors, hidden HTML, TOML strings ----
{
  const W = (name, data) => { const p = join(tmp, name); writeFileSync(p, data); return p; };
  const run = (script, args, input, extra = {}) => spawnSync(process.execPath, [join(D, script), ...args], { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024, ...extra });
  const parse = (s) => { try { return JSON.parse(s); } catch { return null; } };
  const one = (r) => r.stderr.trim().split("\n").length === 1 && !/\n\s+at /.test(r.stderr) && !r.stderr.includes(D);
  const ZW = "\u200b", BOM = "\ufeff";
  // every format still reports invisible characters when the input is blank, comment-only, front-matter-only or refused for a marker problem, and the run still exits 2
  const NOTHING = [["blank", "\u2003", "U+2003"], ["a lone no-break-space-class space", "\u3000", "U+3000"], ["a form feed", "\f", "U+000C"], ["a repeated byte order mark", BOM + BOM, "U+FEFF"], ["an empty comment", `<!-- ${ZW} -->\n`, "U+200B"], ["an unmatched marker", `${OFF}\n${ZW}\n`, "U+200B"], ["a malformed marker", `<!-- no-ai-writing: sideways -->\n${ZW}\n`, "U+200B"]];
  for (const ext of [".txt", ".md", ".html", ".srt", ".vtt"]) for (const [what, text, cp] of NOTHING) {
    if (ext !== ".md" && ext !== ".html" && text.startsWith("<!--") && !text.includes("no-ai-writing")) continue; // in plain text and subtitles a comment is copy, so it is scanned
    const r = run("check.mjs", [W(`none${n++}${ext}`, text), "--json"]), j = parse(r.stdout);
    A(`${what} in a ${ext} file: the invisible character is reported and the run exits 2`, r.status === 2 && !!j && j.result === "ERROR" && j.findings.some((x) => x.rule === "text-invisible" && x.what.startsWith(cp)), `exit ${r.status} ${r.stdout.slice(0, 140)}`);
  }
  for (const [what, text, cp] of NOTHING) {
    const r = run("check.mjs", ["--stdin", "--json"], text), j = parse(r.stdout);
    A(`${what} on standard input: the invisible character is reported and the run exits 2`, r.status === 2 && !!j && j.findings.some((x) => x.rule === "text-invisible" && x.what.startsWith(cp)), `exit ${r.status} ${r.stdout.slice(0, 140)}`);
  }
  { const r = run("check.mjs", [W(`fmonly${n++}.md`, `---\ntitle: x\n---\n${BOM}${BOM}\n`), "--json"]), j = parse(r.stdout);
    A("a repeated byte order mark after front matter is reported", !!j && j.findings.some((x) => x.what.startsWith("U+FEFF")), `exit ${r.status} ${r.stdout.slice(0, 140)}`);
    const t = run("check.mjs", [W(`mid${n++}.txt`, `The pump stopped${BOM} at noon.\n`), "--json"]), k = parse(t.stdout);
    A("a byte order mark inside the text is reported", t.status === 1 && !!k && k.findings.some((x) => x.what.startsWith("U+FEFF")), `exit ${t.status}`); }
  // output is written in full before the process ends: a long usage error, in text and JSON, from both scripts
  { const long = "x".repeat(98000);
    const a = run("check.mjs", ["--channel=" + long]); A("a long usage error from the checker is written in full", a.status === 2 && a.stderr.length > 98000, `exit ${a.status} ${a.stderr.length} bytes`);
    const b = run("check.mjs", ["--json", "--bogus=" + long]), jb = parse(b.stdout); A("a long unknown-option error from the checker is complete JSON", b.status === 2 && !!jb && jb.errors[0].message.length > 98000, `exit ${b.status} ${b.stdout.length} bytes`);
    const c = run("strip-invisible.mjs", ["--channel=" + long, "in.txt"]); A("a long usage error from the stripper is written in full", c.status === 2 && c.stderr.length > 98000, `exit ${c.status} ${c.stderr.length} bytes`);
    const d = run("strip-invisible.mjs", [long.repeat(1) + "/missing.txt"]); A("a long missing input path from the stripper is one complete line", d.status === 2 && d.stderr.length > 98000 && d.stderr.trim().split("\n").length === 1, `exit ${d.status} ${d.stderr.length} bytes`); }
  // a large report read through a pipe by a slow reader arrives complete
  { const f = W(`many${n++}.txt`, "a\u200b\n".repeat(30000)), s = spawnSync("sh", ["-c", `"${process.execPath}" "${join(D, "check.mjs")}" "${f}" --json | node -e "let n=0;setTimeout(()=>process.stdin.on('data',(d)=>{n+=d.length}).on('end',()=>console.log(n)),400)"`], { encoding: "utf8" });
    const bytes = +s.stdout.trim(), whole = run("check.mjs", [f, "--json"]);
    A("a large JSON report piped to a reader is complete", bytes === Buffer.byteLength(whole.stdout) && !!parse(whole.stdout), `${bytes} of ${Buffer.byteLength(whole.stdout)} bytes`); }
  // file-system errors on the output path or an input path: one line, exit 2, no stack and no path beyond the one given
  { const src = W(`io${n++}.txt`, `The${ZW} bus.\n`), dir = join(tmp, `ro${n++}`); mkdirSync(dir);
    const loop = join(tmp, `loop${n++}`); symlinkSync(loop, loop);
    const cases = [["a file used as a folder", join(src, "out.txt")], ["a missing parent folder", join(tmp, "no-such-folder", "out.txt")], ["a name that is too long", join(tmp, "n".repeat(300))], ["a folder as the output", dir], ["a loop of links in the path", join(loop, "out.txt")]];
    if (process.getuid && process.getuid() !== 0) { const ro = join(tmp, `locked${n++}`); mkdirSync(ro); chmodSync(ro, 0o500); cases.push(["a folder that is not writable", join(ro, "out.txt")]); }
    for (const [what, out] of cases) { const r = run("strip-invisible.mjs", [src, out]); A(`stripper output: ${what} gives one line and exit 2`, r.status === 2 && one(r) && !r.stdout, `exit ${r.status} ${r.stderr.slice(0, 160)}`); }
    const inputs = [["a missing file", join(tmp, "absent.txt")], ["a folder", dir], ["a name that is too long", join(tmp, "n".repeat(300))], ["a loop of links", loop], ["a file used as a folder", join(src, "in.txt")]];
    if (process.getuid && process.getuid() !== 0) { const un = W(`unreadable${n++}.txt`, "text\n"); chmodSync(un, 0); inputs.push(["an unreadable file", un]); }
    for (const [what, p] of inputs) for (const script of ["check.mjs", "strip-invisible.mjs"]) { const r = run(script, [p]); A(`${script} input: ${what} gives one line and exit 2`, r.status === 2 && one(r), `exit ${r.status} ${r.stderr.slice(0, 160)}`); } }
  // hidden HTML: a <template> is never shown, a hidden element is not shown; aria-hidden text, <noscript> text and a closed <details> are shown or reachable, so they are scanned
  { const H2 = (t) => chk("article", t, ".html"), ok = "<p>The pump stopped at noon.</p>";
    A("text inside a template is not scanned", H2(`<template><p>Delve deeper.</p></template>${ok}`).status === 0, "");
    A("a template nested in a visible element hides only its own content", H2(`<div><template><b>Delve deeper.</b></template>${ok}</div>`).status === 0, "");
    A("an aria-hidden element is still visible text, so it is scanned", H2(`<p aria-hidden="true">Delve deeper.</p>${ok}`).f.includes("FAIL text-1@1"), "");
    A("noscript text is scanned", H2(`<noscript>Delve deeper.</noscript>${ok}`).f.includes("FAIL text-1@1"), "");
    A("a closed details block is scanned", H2(`<details><summary>More</summary>Delve deeper.</details>${ok}`).f.includes("FAIL text-1@1"), "");
    A("an end tag with no open element does not hide or reveal anything", H2(`</p><p hidden>Delve deeper.</p></i>${ok}`).status === 0, ""); }
  // TOML strings: basic strings with every escape, literal strings, and multi-line basic and literal strings
  { const T = (v, body = "The pump stopped at noon.\n") => chk("article", `+++\n${v}\n+++\n${body}`, ".md");
    R("a TOML title with \\x and \\U escapes is read as decoded", T('title = "\\x44elve \\U00000064eeper."'), 1, "FAIL text-1@2");
    R("a TOML title with a tab escape reads it as a space", T('title = "Delve\\tdeeper."'), 1, "FAIL text-1@2");
    R("a TOML multi-line basic string is scanned", T('title = """\nDelve deeper into the minutes.\n"""'), 1, "FAIL text-1@3");
    R("a TOML multi-line basic string decodes its escapes", T('description = """\nThe pump \\u0044elve deeper.\n"""'), 1, "text-1@3");
    R("a TOML multi-line basic string joins a row that ends in a backslash", T('title = """Delve \\\n     deeper."""'), 1, "text-1@2");
    R("a TOML multi-line literal string is scanned as written", T("title = '''\nDelve deeper into the minutes.\n'''"), 1, "FAIL text-1@3");
    R("a TOML multi-line literal string keeps its backslashes", T("title = '''\nDelve \\u0064eeper.\n'''"), 0, "!text-1@3");
    R("a TOML multi-line string on one row is scanned", T('title = """Delve deeper."""'), 1, "FAIL text-1@2");
    R("a TOML multi-line string followed by another key keeps both", T('title = """\nThe pump stopped.\n"""\ndeck = "Delve deeper."'), 1, "text-1@5");
    R("a plain TOML multi-line title passes", T('title = """\nThe pump stopped at noon.\nIt ran all day.\n"""'), 0, "none"); }
  // YAML double-quoted escapes in front matter
  R("a YAML title with \\x and \\u escapes is read as decoded", chk("article", '---\ntitle: "\\x44elve \\u0064eeper."\n---\nThe pump stopped at noon.\n', ".md"), 1, "FAIL text-1@2");
  R("a YAML title with a \\n escape reads as a line break", chk("article", '---\ntitle: "The pump.\\nDelve deeper."\n---\nThe pump stopped at noon.\n', ".md"), 1, "text-1@2");
  // the docs say the same thing about PASS, the descriptor paths and the hidden-element scope
  { const rd = readFileSync(join(D, "README.md"), "utf8"), sk = readFileSync(join(D, "SKILL.md"), "utf8"), be = readFileSync(join(D, "by-eye.md"), "utf8");
    const pass = "A PASS means the checker found zero FAIL findings; WARNs may still be present and need an answer.", fd = "The one exception is `/dev/stdin` and `/dev/fd/N`, which are read as the caller's own open stream.";
    A("README, SKILL.md and by-eye.md define PASS in the same words", rd.includes(pass) && sk.includes(pass) && be.includes(pass), "definition differs");
    A("README and SKILL.md describe the descriptor exception in the same words", rd.includes(fd) && sk.includes(fd), "exception differs");
    A("README and SKILL.md name the template and the shown-but-flagged elements", [rd, sk].every((d) => d.includes("`<template>`") && d.includes("`aria-hidden`") && d.includes("`<noscript>`")), "scope missing"); }
}

// ---- HTML implied end tags: a hidden element ends where the browser ends it ----
// Each family is a function (hiddenText, siblingText): the first element is hidden, the sibling is visible. The tell in the sibling must be found; the same tell inside the hidden element must stay clean.
{
  const TELL = "Delve deeper.", CLEAN = "Doors open at noon.";
  const fam = {};
  for (const n of ["address", "article", "aside", "blockquote", "center", "details", "dialog", "dir", "div", "dl", "dd", "dt", "fieldset", "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hgroup", "hr", "li", "listing", "main", "menu", "nav", "ol", "p", "plaintext", "pre", "search", "section", "summary", "table", "ul", "xmp"]) fam[`p closed by ${n}`] = (x, y) => `<p hidden>${x}<${n}>${y}`;
  Object.assign(fam, {
    "li closed by li": (x, y) => `<ul><li hidden>${x}<li>${y}</ul>`,
    "li closed by li through a div": (x, y) => `<ul><li hidden><div>${x}<li>${y}</ul>`,
    "dt closed by dd": (x, y) => `<dl><dt hidden>${x}<dd>${y}</dl>`,
    "dd closed by dt": (x, y) => `<dl><dd hidden>${x}<dt>${y}</dl>`,
    "dd closed by dd": (x, y) => `<dl><dd hidden>${x}<dd>${y}</dl>`,
    "option closed by option": (x, y) => `<select><option hidden>${x}<option>${y}</select>`,
    "option closed by optgroup": (x, y) => `<select><option hidden>${x}<optgroup label=a>${y}</select>`,
    "optgroup closed by optgroup": (x, y) => `<select><optgroup hidden label=a><option>${x}<optgroup label=b>${y}</select>`,
    "tr closed by tr": (x, y) => `<table><tr hidden><td>${x}<tr><td>${y}</table>`,
    "tr in a body closed by tr": (x, y) => `<table><tbody><tr hidden><td>${x}<tr><td>${y}</table>`,
    "td closed by td": (x, y) => `<table><tr><td hidden>${x}<td>${y}</table>`,
    "td closed by th": (x, y) => `<table><tr><td hidden>${x}<th>${y}</table>`,
    "th closed by td": (x, y) => `<table><tr><th hidden>${x}<td>${y}</table>`,
    "td closed by tr": (x, y) => `<table><tr><td hidden>${x}<tr>${y}</table>`,
    "thead closed by tbody": (x, y) => `<table><thead hidden><tr><td>${x}<tbody><tr><td>${y}</table>`,
    "tbody closed by tfoot": (x, y) => `<table><tbody hidden><tr><td>${x}<tfoot><tr><td>${y}</table>`,
    "tfoot closed by tbody": (x, y) => `<table><tfoot hidden><tr><td>${x}<tbody><tr><td>${y}</table>`,
    "rt closed by rp": (x, y) => `<ruby>a <rt hidden>${x}<rp>${y}</ruby>`,
    "rp closed by rt": (x, y) => `<ruby>a <rp hidden>${x}<rt>${y}</ruby>`,
    "heading closed by heading": (x, y) => `<h1 hidden>${x}<h2>${y}`,
    "p closed by its parent's end tag": (x, y) => `<div><p hidden>${x}</div>${y}`,
    "li closed by its list's end tag": (x, y) => `<ul><li hidden>${x}</ul>${y}`,
    "cell closed by its table's end tag": (x, y) => `<table><tr><td hidden>${x}</table>${y}`,
    "everything in a hidden div closed by its end tag": (x, y) => `<div hidden><p>${x}<ul><li>${x}</div>${y}`,
  });
  for (const [name, f] of Object.entries(fam)) {
    R(`implied end tag, tell after the hidden element: ${name}`, chk("article", f(CLEAN, TELL), ".html"), 1, "text-1");
    R(`implied end tag, tell inside the hidden element stays clean: ${name}`, chk("article", `${f(TELL, CLEAN)}<p>${CLEAN}</p>`, ".html"), 0, "none");
  }
  R("a p beyond a scope boundary stays open", chk("article", `<p hidden><object>Posted.<div>${TELL}</div></object><p>${CLEAN}</p>`, ".html"), 0, "none");
  R("a hidden element with a slash is still open in HTML content", chk("article", `<div hidden/>${TELL}<p>${CLEAN}</p>`, ".html"), 2, "none");
}

// ---- foreign content and void elements ----
{
  const TELL = "Delve deeper.", CLEAN = "Doors open at noon.";
  R("svg self-closing hidden child does not swallow its sibling", chk("article", `<svg><path hidden d="M0 0"/><text>${TELL}</text></svg><p>${CLEAN}</p>`, ".html"), 1, "text-1");
  R("a slash after a space does not self-close an svg element", chk("article", `<svg><g hidden / ><text>${TELL}</text></g></svg><p>${CLEAN}</p>`, ".html"), 0, "none");
  R("math self-closing hidden child does not swallow its sibling", chk("article", `<math><mi hidden/><mtext>${TELL}</mtext></math><p>${CLEAN}</p>`, ".html"), 1, "text-1");
  R("self-closing hidden svg element closes at once", chk("article", `<svg hidden/>${TELL}`, ".html"), 1, "text-1");
  R("control: a hidden svg group with its text inside stays clean", chk("article", `<svg><g hidden><text>${TELL}</text></g></svg><p>${CLEAN}</p>`, ".html"), 0, "none");
  R("control: a hidden svg group closed by its end tag", chk("article", `<svg><g hidden></g><text>${TELL}</text></svg><p>${CLEAN}</p>`, ".html"), 1, "text-1");
  for (const v of ["img", "br", "input", "hr", "meta", "link", "source", "track", "wbr", "area", "base", "col", "embed"]) {
    R(`void ${v} with hidden does not swallow following text`, chk("article", `<${v} hidden>${TELL}`, ".html"), 1, "text-1");
    R(`void ${v} with hidden and a slash does not swallow following text`, chk("article", `<${v} hidden/>${TELL}`, ".html"), 1, "text-1");
  }
}

// ---- attribute values of any length ----
{
  const pad = "a".repeat(4100), TRACE = "?utm_source=chatgpt.com";
  R("unquoted alt past 4000 bytes is read in full", chk("article", `<img alt=${"x".repeat(4100)}-game-changer>`, ".html"), 1, "text-5");
  R("quoted alt past 4000 bytes is read in full", chk("article", `<img alt="${"x ".repeat(2100)}game-changer">`, ".html"), 1, "text-5");
  R("unquoted href past 4000 bytes is read in full", chk("article", `<a href=https://example.org/${pad}${TRACE}>link</a>`, ".html"), 1, "text-56");
  R("quoted href past 4000 bytes is read in full", chk("article", `<a href="https://example.org/${pad}${TRACE}">link</a>`, ".html"), 1, "text-56");
  R("unquoted src past 4000 bytes is read in full", chk("article", `<img src=https://example.org/${pad}${TRACE} alt=Meter>`, ".html"), 1, "text-56");
  R("quoted src past 4000 bytes is read in full", chk("article", `<img src="https://example.org/${pad}${TRACE}" alt=Meter>`, ".html"), 1, "text-56");
  R("unquoted srcset past 4000 bytes is read in full", chk("article", `<img srcset=https://example.org/${pad}${TRACE} alt=Meter>`, ".html"), 1, "text-56");
  R("quoted srcset past 4000 bytes is read in full", chk("article", `<img srcset="https://example.org/${pad}${TRACE} 2x" alt=Meter>`, ".html"), 1, "text-56");
  R("an attribute name past 200 characters is one name", chk("article", `<a ${"x".repeat(250)}href="https://example.org/${TRACE}">Doors open at noon.</a>`, ".html"), 0, "none");
  R("an unquoted value ends at the first space", chk("article", `<img alt=${"x".repeat(4100)} title=Meter>Doors open at noon.`, ".html"), 0, "none");
}

// ---- exit 2 keeps destination findings and raw invisible characters ----
{
  const TRACE = "https://example.org/?utm_source=chatgpt.com";
  R("hidden-only html: exit 2, destination kept", chk("article", `<div hidden><a href="${TRACE}">Hidden</a></div>`, ".html"), 2, "exact:FAIL text-56@1", "err:no visible copy");
  R("hidden-only html: exit 2, invisible character kept", chk("article", "<div hidden>a\u200Bb</div>", ".html"), 2, "FAIL text-invisible@1");
  R("hidden-only html: exit 2, nothing else to report", chk("article", "<div hidden>Delve deeper.</div>", ".html"), 2, "none");
  R("definition-only markdown file: exit 2, destination kept", chk("article", `[r]: ${TRACE}\n`, ".md"), 2, "exact:FAIL text-56@1");
  R("definition-only stdin: exit 2, destination kept", chk("article", `[r]: ${TRACE}\n`), 2, "exact:FAIL text-56@1");
  R("definition-only markdown file: exit 2, nothing else to report", chk("article", "[r]: https://example.org/\n", ".md"), 2, "none");
  R("comment-only markdown file: exit 2, invisible character kept", chk("article", "<!-- a\u200Bb -->\n", ".md"), 2, "FAIL text-invisible@1");
  R("comment-only stdin: exit 2, invisible character kept", chk("article", "<!-- a\u200Bb -->\n"), 2, "FAIL text-invisible@1");
  R("front-matter-only markdown file: exit 2, invisible character kept", chk("article", "---\nlayout: post\u200B\n---\n", ".md"), 2, "FAIL text-invisible@2");
  R("whitespace-only text file: exit 2, odd space kept", chk("article", "\u2003\u2003\n", ".txt"), 2, "WARN text-invisible@1");
  for (const [name, ext, text] of [["html", ".html", `<div hidden><a href="${TRACE}">x</a></div>`], ["markdown", ".md", `[r]: ${TRACE}\n`]]) {
    const p = join(tmp, `plain-${name}${ext}`); writeFileSync(p, text);
    const r = spawnSync(process.execPath, [join(D, "check.mjs"), p], { encoding: "utf8" });
    A(`${name} with no visible text: plain output exit 2 and lists the destination`, r.status === 2 && /text-56/.test(r.stdout) && /INCOMPLETE/.test(r.stdout), `exit ${r.status} ${r.stdout.slice(0, 120)}`);
  }
}

// ---- --code-only uses the same code ranges as the scan ----
{
  const CODE = "const a = 1;\nconst b = 2;";
  R("code-only: indented-only text file is prose, exit 2", chk("article", "    The doors open at noon.\n", ".txt", ["--code-only"]), 2, "err:whole submission");
  R("code-only: indented-only text file with a tell is prose, exit 2", chk("article", "    Delve deeper.\n", ".txt", ["--code-only"]), 2, "err:whole submission");
  R("code-only: fenced text file is code", chk("article", "```\n" + CODE + "\n```\n", ".txt", ["--code-only"]), 0, "none");
  R("code-only: text file with prose around a fence, exit 2", chk("article", "Doors open at noon.\n```\n" + CODE + "\n```\n", ".txt", ["--code-only"]), 2, "err:whole submission");
  R("code-only: fenced markdown file is code", chk("article", "```js\n" + CODE + "\n```\n", ".md", ["--code-only"]), 0, "none");
  R("code-only: indented markdown file is code", chk("article", "    " + CODE.replace("\n", "\n    ") + "\n", ".md", ["--code-only"]), 0, "none");
  R("code-only: markdown with prose around a fence, exit 2", chk("article", "Doors open at noon.\n\n```js\n" + CODE + "\n```\n", ".md", ["--code-only"]), 2, "err:whole submission");
  R("code-only: markdown with prose around an indented block, exit 2", chk("article", "Doors open at noon.\n\n    " + CODE.replace("\n", "\n    ") + "\n", ".md", ["--code-only"]), 2, "err:whole submission");
  R("code-only: unclosed fence in markdown, exit 2", chk("article", "```js\n" + CODE + "\n", ".md", ["--code-only"]), 2);
  R("code-only: indented markdown on stdin is code", chk("article", "    " + CODE.replace("\n", "\n    ") + "\n", "", ["--code-only"]), 0, "none");
  R("code-only: html pre and code, exit 2", chk("article", `<pre><code>${CODE}</code></pre>`, ".html", ["--code-only"]), 2, "err:--code-only");
  for (const [ext, text] of [[".srt", "1\n00:00:01,000 --> 00:00:02,000\n    Doors open at noon.\n"], [".vtt", "WEBVTT\n\n00:01.000 --> 00:02.000\n    Doors open at noon.\n"], [".ass", "Dialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,,    Doors open at noon."]]) R(`code-only: ${ext} subtitle file, exit 2`, chk("script", text, ext, ["--code-only"]), 2, "err:--code-only");
}

// ---- direction marks look only along their own line ----
{
  const ALEF = "\u05D0", BET = "\u05D1";
  R("direction mark at the end of a Latin line, Hebrew on the next line: found", chk("article", `A\u200F\n${ALEF} ${BET}\n`), 1, "FAIL text-invisible@1");
  R("direction mark at the start of a Latin line, Hebrew on the line before: found", chk("article", `${ALEF} ${BET}\n\u200FA B\n`), 1, "FAIL text-invisible@2");
  R("Arabic letter mark at the end of a Latin line, Hebrew next: found", chk("article", `A\u061C\n${ALEF} ${BET}\n`), 1, "FAIL text-invisible@1");
  R("left-to-right mark at the start of a Latin line, Hebrew before: found", chk("article", `${ALEF} ${BET}\n\u200EA B\n`), 1, "FAIL text-invisible@2");
  R("direction mark before U+2028, Hebrew after: found", chk("article", `A\u200F\u2028${ALEF} ${BET}\n`), 1, "text-invisible");
  R("direction mark after U+2029, Hebrew before: found", chk("article", `${ALEF} ${BET}\u2029\u200FA B\n`), 1, "text-invisible");
  R("direction mark at the end of a Hebrew line is kept", chk("article", `${ALEF} ${BET}\u200F\nA B\n`), 0, "none");
  R("direction mark at the start of a Hebrew line is kept", chk("article", `A B\n\u200F${ALEF} ${BET}\n`), 0, "none");
  R("direction mark between Hebrew and a digit is kept", chk("article", `${ALEF} 1\u200F ${BET}\n`), 0, "none");
  R("direction mark between Hebrew and an emoji is found", chk("article", `${ALEF} \u{1F600}\u200F ${BET}\n`), 1, "text-invisible");
  const strip = (name, text, removed) => {
    const p = join(tmp, `dir-${n++}.txt`); writeFileSync(p, text);
    const r = spawnSync(process.execPath, [join(D, "strip-invisible.mjs"), p], { encoding: "utf8" });
    A(`strip-invisible: ${name}`, r.status === 0 && r.stderr.includes(`removed ${removed} invisible character`), `exit ${r.status} ${r.stderr.trim()}`);
  };
  strip("mark at the end of a Latin line, Hebrew on the next line, is removed", `A\u200F\n${ALEF} ${BET}\n`, 1);
  strip("mark at the start of a Latin line, Hebrew on the line before, is removed", `${ALEF} ${BET}\n\u200FA B\n`, 1);
  strip("mark before U+2028 is removed", `A\u200F\u2028${ALEF} ${BET}\n`, 1);
  strip("mark at the end of a Hebrew line is kept", `${ALEF} ${BET}\u200F\nA B\n`, 0);
  strip("mark at the start of a Hebrew line is kept", `A B\n\u200F${ALEF} ${BET}\n`, 0);
}

const ZW = String.fromCodePoint(0x200b);
// ---- attributed quotes in every position ----
{
  const P1 = "The cat sat on the warm mat all afternoon.", P2 = "The dog barked at the mail carrier twice.";
  const QUOTED = [["text-8", "Let's dive in."], ["text-5", "The oven is a game-changer."], ["text-1", "We delve deeper into the budget."], ["text-46b", "Let me know if you'd like the map."]];
  for (const [rule, phrase] of QUOTED) {
    const q = `Maria said: "${phrase}"`;
    const layouts = { first: [q, P1, P2], middle: [P1, q, P2], last: [P1, P2, q] };
    for (const [pos, ps] of Object.entries(layouts)) for (const eol of pos === "middle" ? ["\n"] : ["\n", "\r\n"]) for (const trail of pos === "middle" ? [true] : [true, false]) {
      const t = ps.join(eol + eol) + (trail ? eol : "");
      R(`attributed quote (${rule}) as the ${pos} paragraph, ${eol === "\n" ? "LF" : "CRLF"}, ${trail ? "with" : "without"} a final newline: exempt`, chk("article", t, ".md"), 0, "none");
    }
    R(`control: the same phrase (${rule}) unquoted is flagged`, chk("article", [P1, phrase, P2].join("\n\n") + "\n", ".md"), 1, rule);
  }
  const shortQ = 'Maria said: "Let\'s dive in."';
  R("quote beside under four words of other prose is the submission: scanned, first", chk("article", `${shortQ}\n\nThe cat sat.\n`, ".md"), 1, "text-8@1");
  R("quote beside under four words of other prose is the submission: scanned, last", chk("article", `The cat sat.\n\n${shortQ}\n`, ".md"), 1, "text-8@3");
}

// ---- structure behind invisible characters at the start of a line ----
{
  const INVIS = [["zero width space", String.fromCodePoint(0x200b)], ["byte order mark character", String.fromCodePoint(0xfeff)], ["word joiner", String.fromCodePoint(0x2060)]];
  const same = (name, text, ext, exit, extra = []) => { // the checker's verdict on the raw file and on the stripped file must agree
    const a = join(tmp, `st${n++}${ext}`), b = join(tmp, `st${n++}${ext}`); writeFileSync(a, text);
    const c1 = spawnSync(process.execPath, [join(D, "check.mjs"), a, ...extra], { encoding: "utf8" });
    const s = spawnSync(process.execPath, [join(D, "strip-invisible.mjs"), a, b], { encoding: "utf8" });
    const c2 = s.status === 0 ? spawnSync(process.execPath, [join(D, "check.mjs"), b, ...extra], { encoding: "utf8" }) : { status: "no strip" };
    A(name, c1.status === exit && s.status === 0 && c2.status === exit, `raw exit ${c1.status}, strip exit ${s.status}, stripped exit ${c2.status}, wanted ${exit}`);
  };
  for (const [cn, c] of INVIS) {
    for (const ext of [".txt", ".md"]) {
      same(`${cn} before exemption markers (${ext}): same verdict raw and stripped`, `Intro line stays here.\n${c}${OFF}\nDelve deeper.\n${c}${ON}\nThe cat sat on the mat today.\n`, ext, 0, ["--allow-exempt"]);
      same(`${cn} before an unclosed code fence (${ext}): exit 2 raw and stripped`, `Intro line stays here.\n${c}\`\`\`\nThe cat sat.\n`, ext, 2);
    }
    same(`${cn} before exemption markers (.html): same verdict raw and stripped`, `<p>Intro line stays here.</p>\n${c}${OFF}\n<p>Delve deeper.</p>\n${c}${ON}\n<p>The cat sat on the mat today.</p>\n`, ".html", 0, ["--allow-exempt"]);
    same(`${cn} before exemption markers (plain-text channel): same verdict raw and stripped`, `Intro line stays here.\n${c}${OFF}\nDelve deeper.\n${c}${ON}\nThe cat sat on the mat today.\n`, ".txt", 0, ["--allow-exempt", "--channel", "email"]);
  }
  same("zero width space before a marker on the first line: same verdict raw and stripped", `${ZW}${OFF}\nDelve deeper.\n${ZW}${ON}\nThe cat sat on the mat today.\n`, ".md", 0, ["--allow-exempt"]);
  R("invisible character before a code fence is still reported", chk("article", "Intro line stays here.\n" + ZW + "```\ncode here\n```\n", ".md"), 1, "FAIL text-invisible@2");
  R("invisible character before an unmatched marker: exit 2 with the marker message", chk("article", `Intro line stays here.\n${ZW}${OFF}\nThe cat sat.\n`, ".txt"), 2, "err:unmatched");
}

// ---- Markdown with no visible text ----
{
  for (const [name, t] of [["only an image", "![](a.png)\n"], ["only a line break", "<br>"], ["only HTML tags", "<div><span></span></div>\n"], ["only a horizontal rule", "---\n"], ["an image inside a link with no text", "[![](a.png)](https://example.com/page)\n"], ["only a link with an empty label", "[](https://example.com/page)\n"]]) {
    R(`Markdown with ${name} exits 2`, chk("article", t, ".md"), 2, "err:no visible text");
  }
  R("Markdown with an image and a sentence is scanned", chk("article", "![](a.png)\n\nThe cat sat on the warm mat.\n", ".md"), 0, "none");
  R("Markdown with no visible text still reports an invisible character", chk("article", "![](a.png)" + ZW + "\n", ".md"), 2, "FAIL text-invisible@1", "err:no visible text");
}

// ---- emoji as a bullet or heading (rule 52) ----
{
  R("emoji heading fires", chk("article", "## 📍 Pier 4\n\nIt opens at nine.\n"), 1, "FAIL text-52@1");
  R("list item with an emoji after the marker fires", chk("article", "The pier opens at nine on weekdays.\n\n- 📍 Pier 4 opens at nine.\n"), 1, "FAIL text-52@3");
  R("numbered item with an emoji after the marker fires", chk("article", "The pier opens at nine on weekdays.\n\n1. 📍 Pier 4 opens at nine.\n"), 1, "FAIL text-52@3");
  R("two consecutive emoji lines fire on both", chk("article", "📍 Pier 4\n🕘 Opens at nine\n"), 1, "FAIL text-52@1", "FAIL text-52@2");
  R("three consecutive emoji lines fire on all", chk("article", "📍 Pier 4\n🕘 Opens at nine\n🚲 Bikes welcome\n"), 1, "FAIL text-52@1", "FAIL text-52@2", "FAIL text-52@3");
  R("a single prose line that opens with an emoji does not fire", chk("article", "📍 Pier 4 opens at nine, and the last ferry leaves at ten.\n"), 0, "none");
  R("emoji lines split by a prose line do not fire", chk("article", "📍 Pier 4 is the closest stop to the market.\n\nThe ferry crosses the river twice an hour.\n\n🕘 The first boat leaves at nine.\n"), 0, "!text-52");
}

// ---- refused arguments ----
{
  const run = (script, args, cwd) => spawnSync(process.execPath, [join(D, script), ...args], { encoding: "utf8", cwd });
  const good = join(tmp, "arg-good.txt"); writeFileSync(good, "The cat sat on the warm mat all afternoon.\n");
  const refused = (name, r, text) => A(name, r.status === 2 && r.stderr.includes(text) && r.stderr.includes("usage:") && r.stderr.trim().split("\n").length === 2 && r.stdout === "", `exit ${r.status} stderr ${JSON.stringify(r.stderr.slice(0, 160))}`);
  refused("check.mjs: - as a path is refused", run("check.mjs", ["-"]), "use --stdin");
  refused("check.mjs: an empty path is refused", run("check.mjs", [""]), "empty string");
  refused("check.mjs: a repeated --channel is refused", run("check.mjs", [good, "--channel", "docs", "--channel", "docs"]), "more than once");
  refused("check.mjs: a repeated --channel= form is refused", run("check.mjs", [good, "--channel=docs", "--channel=email"]), "more than once");
  refused("strip-invisible.mjs: - as the input is refused", run("strip-invisible.mjs", ["-"]), "`-` is not a file path");
  refused("strip-invisible.mjs: - as the output is refused", run("strip-invisible.mjs", [good, "-"]), "omit the output path to write to standard output");
  refused("strip-invisible.mjs: an empty output path is refused", run("strip-invisible.mjs", [good, ""]), "empty string");
  refused("strip-invisible.mjs: an empty input path is refused", run("strip-invisible.mjs", [""]), "empty string");
  refused("strip-invisible.mjs: a repeated --channel is refused", run("strip-invisible.mjs", [good, "--channel=docs", "--channel=docs"]), "more than once");
  const wd = join(tmp, "dash"); mkdirSync(wd); writeFileSync(join(wd, "-"), "The cat sat on the warm mat all afternoon.\n");
  const r1 = run("check.mjs", ["./-"], wd); A("check.mjs: a file named - is read as ./-", r1.status === 0 && r1.stdout.includes("PASS"), `exit ${r1.status}`);
  const r2 = run("strip-invisible.mjs", [good, "./-"], wd); A("strip-invisible.mjs: ./- writes a file named -", r2.status === 0 && existsSync(join(wd, "-")) && readFileSync(join(wd, "-"), "utf8").startsWith("The cat"), `exit ${r2.status}`);
  const r3 = run("check.mjs", ["-"], wd); A("check.mjs: - does not read a file named -", r3.status === 2, `exit ${r3.status}`);
}

// ---- a failed write to standard output ----
{
  const big = join(tmp, "out-big.txt"), many = join(tmp, "out-many.txt");
  writeFileSync(big, "The cat sat on the warm mat all afternoon.\n".repeat(60000)); writeFileSync(many, "Delve deeper into the budget.\n".repeat(4000));
  const small = join(D, "examples", "zero-width.txt"), smallFail = join(D, "examples", "fail-article.md");
  const closedPipe = (script, args) => new Promise((res) => { const c = spawn(process.execPath, [join(D, script), ...args], { stdio: ["ignore", "pipe", "pipe"] }); let err = ""; c.stderr.on("data", (d) => (err += d)); c.stdout.destroy(); c.on("close", (status) => res({ status, stderr: err })); }); // the reader is gone before the first write
  const readOnly = openSync(small, "r"); // a descriptor that is not open for writing: every write fails with EBADF
  const badFd = (script, args) => spawnSync(process.execPath, [join(D, script), ...args], { encoding: "utf8", stdio: ["ignore", readOnly, "pipe"] });
  const failed = (name, r, code) => A(name, r.status === 2 && r.stderr.includes("cannot write to standard output") && r.stderr.includes(code) && r.stderr.trim().split("\n").length === 1, `exit ${r.status} stderr ${JSON.stringify(r.stderr.slice(0, 160))}`);
  failed("strip-invisible.mjs: small output, reader closed: exit 2", await closedPipe("strip-invisible.mjs", [small]), "EPIPE");
  failed("strip-invisible.mjs: large output, reader closed: exit 2", await closedPipe("strip-invisible.mjs", [big]), "EPIPE");
  failed("check.mjs: small report, reader closed: exit 2", await closedPipe("check.mjs", [smallFail]), "EPIPE");
  failed("check.mjs: large report, reader closed: exit 2", await closedPipe("check.mjs", [many]), "EPIPE");
  failed("check.mjs: --json, reader closed: exit 2", await closedPipe("check.mjs", [smallFail, "--json"]), "EPIPE");
  failed("strip-invisible.mjs: descriptor not open for writing: exit 2", badFd("strip-invisible.mjs", [small]), "EBADF");
  failed("check.mjs: descriptor not open for writing: exit 2", badFd("check.mjs", [smallFail]), "EBADF");
  closeSync(readOnly);
}

// ---- by-eye question numbers ----
{
  const t = readFileSync(join(D, "by-eye.md"), "utf8"), seen = new Set([...t.matchAll(/\bQ(\d+)\b|^(\d+)\. /gm)].map((m) => +(m[1] ?? m[2]))), max = Math.max(...seen);
  const gaps = []; for (let i = 1; i <= max; i++) if (!seen.has(i)) gaps.push(i);
  A("by-eye.md: question numbers run from 1 with no gap", gaps.length === 0, `missing ${gaps.join(", ")}`);
}

// ---- names that exist on every object: no table keyed by input text may read an inherited property ----
{
  const PROTO = Object.getOwnPropertyNames(Object.prototype); // __proto__, constructor, toString, hasOwnProperty, valueOf, ...
  const runFiles = (files, extra = []) => {
    const ps = files.map(([ext, text]) => { const p = join(tmp, `z${n++}${ext}`); writeFileSync(p, text); return p; });
    const r = spawnSync(process.execPath, [join(D, "check.mjs"), ...ps, "--json", ...extra], { encoding: "utf8" });
    let json = null; try { json = JSON.parse(r.stdout); } catch { /* reported below */ }
    return { r, json };
  };
  const sound = ({ r, json }) => [0, 1, 2].includes(r.status) && !/\n\s+at |TypeError|RangeError|ReferenceError/.test(r.stderr || "") && json !== null;
  const fuzz = (label, make, extra = () => []) => {
    const bad = PROTO.filter((p) => !sound(runFiles(make(p), extra(p))));
    A(`object prototype names ${label}: exit 0, 1 or 2, no stack trace, JSON parses`, bad.length === 0, `failed for ${bad.join(", ")}`);
  };
  const BODY = "The doors open at six.";
  fuzz("as an html tag", (p) => [[".html", `<${p}>Hi there friend</${p}>`]]);
  fuzz("as an html tag inside open elements", (p) => [[".html", `<li><p><dd><${p}><td><${p}>Hi there friend</${p}>`]]);
  fuzz("as an html end tag", (p) => [[".html", `<b>Hi there friend</${p}></b>`]]);
  fuzz("as an html attribute name", (p) => [[".html", `<a ${p}="x" href="y">Hi there friend</a><img ${p}=1 alt="Hi there">`]]);
  fuzz("as an html attribute value", (p) => [[".html", `<meta name="${p}" content="${p}"><a href="${p}" lang="${p}">Hi there friend</a>`]]);
  fuzz("as an html lang value", (p) => [[".html", `<html lang="${p}" xml:lang="${p}"><p lang="${p}">Hi there friend</p></html>`]]);
  fuzz("as an html entity", (p) => [[".html", `<p>Hi &${p}; there &${p} friend</p>`]]);
  fuzz("as a markdown entity", (p) => [[".md", `Hi &${p}; there &${p} friend`]]);
  fuzz("as a subtitle tag", (p) => [[".srt", `1\n00:00:01,000 --> 00:00:02,000\n<${p}>Hi there friend</${p}> &${p};\n`]]);
  fuzz("as a YAML front matter key", (p) => [[".md", `---\n${p}: x\n"${p}": y\ntitle: Hi there friend\n---\n${BODY}\n`]]);
  fuzz("as a TOML front matter key", (p) => [[".md", `+++\n${p} = "x"\n"${p}" = "y"\ntitle = "Hi there friend"\n+++\n${BODY}\n`]]);
  fuzz("as a YAML escape letter", (p) => [[".md", `---\ntitle: "Hi \\${p[0]} there \\${p}"\n---\n${BODY}\n`]]);
  fuzz("as a TOML escape letter", (p) => [[".md", `+++\ntitle = "Hi \\${p[0]} there \\${p}"\n+++\n${BODY}\n`]]);
  fuzz("as a marker rule id", (p) => [[".md", `<!-- no-ai-writing: ${p} -->\n${BODY}\n`]]);
  fuzz("as a marker name", (p) => [[".md", `<!-- ${p}: off -->\n${BODY}\n<!-- ${p}: on -->\n`]]);
  fuzz("as a markdown link label", (p) => [[".md", `Read [${p}] and [${p}][${p}].\n\n[${p}]: https://example.org/\n`]]);
  fuzz("as a repeated bullet opener", (p) => [[".md", `- ${p} one\n- ${p} two\n- ${p} three\n- ${p}\n- ${p}\n- ${p}\n`]], () => ["--channel", "listing"]);
  fuzz("as a word of text", (p) => [[".txt", `${p} ${p} ${BODY} ${p}.`]]);
  fuzz("as a file name", (p) => [[`.${p}`, BODY]]);
  fuzz("as a channel value", () => [[".txt", BODY]], (p) => ["--channel", p]);
  fuzz("as a channel value with =", () => [[".txt", BODY]], (p) => [`--channel=${p}`]);
  fuzz("as an option", () => [[".txt", BODY]], (p) => [`--${p}`]);
  { // the two-file run reports both files
    const x = runFiles([[".txt", "Let's dive in."], [".html", "<constructor>Hi there friend</constructor>"]]);
    A("object prototype names: a run with a plain file and an html file named constructor reports both", sound(x) && x.json.files === 2 && x.r.status !== 2, `exit ${x.r.status} files ${x.json?.files} ${(x.r.stderr || "").trim().slice(0, 90)}`);
  }
}

// ---- Markdown that publishes no text exits 2 ----
{
  const MSG = "no visible text after Markdown conversion";
  const wraps = { plain: (x) => x, "comment before": (x) => `<!-- a -->\n${x}\n`, "comment after": (x) => `${x}\n\n<!-- a -->\n`, "comments and blank lines": (x) => `\n\n<!-- a -->\n\n${x}\n\n<!-- b -->\n\n\n`, "front matter": (x) => `---\nlayout: post\n---\n${x}\n`, "front matter and comment": (x) => `---\nlayout: post\n---\n<!-- a -->\n\n${x}\n` };
  const empties = { "image with empty alt": "![](b.png)", "image with blank alt": "![ ](b.png)", "two images with empty alt": "![](a.png)\n\n![](b.png)", "empty heading": "# ", "bare heading marker": "#", "empty level 3 heading": "### ", "heading with only closing marks": "## ##", "empty dash item": "- ", "empty star item": "* ", "empty plus item": "+ ", "empty numbered item": "1. ", "empty paren item": "2) ", "empty quote": "> ", "empty nested quote": "> > ", "empty quoted item": "> - ", "empty fence": "```\n```", "empty fence with language": "```js\n```", "empty fence with a blank row": "```\n\n```", "empty tilde fence": "~~~\n~~~", "empty table": "| | |\n|---|---|", "empty table with colons": "| | |\n| :-- | --: |\n| | |", "empty one-column table": "| |\n|-|" };
  for (const [wn, wrap] of Object.entries(wraps)) for (const [en, body] of Object.entries(empties)) R(`markdown with only ${en} (${wn}): exit 2`, chk("article", wrap(body), ".md"), 2, `err:${MSG}`);
  R("markdown with only empty items on several lines: exit 2", chk("article", "- \n- \n\n# \n\n> \n", ".md"), 2, `err:${MSG}`);
  R("markdown with an empty heading and an empty fence: exit 2", chk("article", "# \n\n```\n```\n", ".md"), 2, `err:${MSG}`);
  const kept = { "image with alt text": "![The pier at six](b.png)", "heading with text": "# The doors open at six.", "dash item with text": "- The doors open at six.", "numbered item with text": "1. The doors open at six.", "quote with text": "> The doors open at six.", "fence with code": "```\nopen --at 6\n```", "table with text": "| Day | Time |\n|---|---|\n| Mon | Six |" };
  for (const [wn, wrap] of Object.entries(wraps)) for (const [kn, body] of Object.entries(kept)) R(`markdown with ${kn} (${wn}): scanned, not exit 2`, chk("article", wrap(body), ".md"), 0);
  R("markdown image with alt text is scanned: a tell in the alt text is found", chk("article", "<!-- a -->\n![Let's dive in](b.png)\n", ".md"), 1, "text-8");
}

// ---- an input of only invisible characters exits 2 in every format and channel, and keeps its invisible-character findings ----
{
  const cp = (...a) => String.fromCodePoint(...a), BOM = cp(0xfeff);
  const EXTS = ["", ".txt", ".md", ".markdown", ".log", ".html", ".htm", ".srt", ".vtt", ".ass", ".eml", ".rst", ".csv", ".json"];
  const ONLY = {
    "only a zero width space": [cp(0x200b) + "\n", "exact:FAIL text-invisible@1"],
    "only a byte order mark after the file's own": [BOM + BOM + "\n", "exact:FAIL text-invisible@1"],
    "only bidi controls": [cp(0x202a, 0x202e, 0x2066, 0x2069, 0x200e, 0x200f) + "\n", "text-invisible@1"],
    "only a soft hyphen": [cp(0xad) + "\n", "exact:WARN text-invisible@1"],
    "invisible characters and whitespace": [" \t" + cp(0x200b) + " \n\n" + cp(0x2060, 0x3000) + "\n \n" + cp(0x2066) + "\t\n", "exact:FAIL text-invisible@1; FAIL text-invisible@3; WARN text-invisible@3; FAIL text-invisible@5"],
  };
  for (const [what, [text, want]] of Object.entries(ONLY)) for (const ch of ALL_CHANNELS) for (const ext of EXTS) R(`${what}, ${ext || "stdin"}, ${ch}: exit 2 with its findings`, chk(ch, text, ext), 2, want, "err:empty input");
  for (const ext of EXTS) R(`a file of only the file's own byte order mark${ext ? " (" + ext + ")" : " (stdin)"}: exit 2, no finding`, chk("article", BOM + "\n", ext), 2, "none");
  for (const ext of EXTS.filter((e) => e !== ".ass")) R(`visible text with a zero width space${ext ? " (" + ext + ")" : " (stdin)"}: exit 1 with the finding`, chk("article", "The doors open at six." + cp(0x200b) + "\n", ext), 1, "exact:FAIL text-invisible@1");
  for (const ch of ALL_CHANNELS) R(`visible text with a zero width space, ${ch}: exit 1 with the finding`, chk(ch, "The doors open at six." + cp(0x200b) + "\n", ".txt"), 1, "FAIL text-invisible@1");
}

// ---- comment-shaped text in raw-text elements ----
{
  const BAIT = "<!-- Let's dive in. -->", ENT = "<!-- Let&#39;s dive in. -->", P = "<p>Door fixed.</p>";
  for (const tag of ["xmp", "plaintext", "textarea", "title"]) {
    R(`${tag}: comment-shaped text is visible and scanned`, chk("article", `${P}<${tag}>${BAIT}</${tag}>\n`, ".html"), 1, "FAIL text-8@1");
    R(`${tag}: same with no closing tag`, chk("article", `${P}<${tag}>${BAIT}\n`, ".html"), 1, "FAIL text-8@1");
    R(`${tag}: the line of the text is kept`, chk("article", `${P}\n\n<${tag}>\n${BAIT}\n</${tag}>\n`, ".html"), 1, "FAIL text-8@4");
  }
  for (const tag of ["textarea", "title"]) R(`${tag} (RCDATA): character references are decoded`, chk("article", `${P}<${tag}>${ENT}</${tag}>\n`, ".html"), 1, "FAIL text-8@1");
  for (const tag of ["xmp", "plaintext"]) R(`${tag} (RAWTEXT): character references are not decoded`, chk("article", `${P}<${tag}>${ENT}</${tag}>\n`, ".html"), 0, "!text-8");
  R("xmp: the end tag is matched in any case", chk("article", `${P}<XMP>${BAIT}</XMP>\n`, ".html"), 1, "FAIL text-8@1");
  R("xmp: a real comment after the end tag is still hidden", chk("article", `${P}<xmp>Fine.</xmp>${BAIT}\n`, ".html"), 0, "none");
  R("xmp: tags inside are text, not elements", chk("article", `<xmp><p>${BAIT}</p></xmp>\n`, ".html"), 1, "FAIL text-8@1");
  R("plaintext: it runs to the end of the file, a later end tag is text", chk("article", `${P}<plaintext>Fine.</plaintext>${BAIT}\n`, ".html"), 1, "FAIL text-8@1");
  R("plaintext: a later real-looking comment is text too", chk("article", `${P}<plaintext>Fine.\n<p>x</p>\n${BAIT}\n`, ".html"), 1, "FAIL text-8@3");
  R("plaintext with nothing after it adds no text", chk("article", `${P}<plaintext>`, ".html"), 0, "none");
  for (const tag of ["style", "script", "noscript", "iframe", "noembed", "noframes"]) {
    R(`${tag}: comment-shaped text is not visible text`, chk("article", `${P}<${tag}>${BAIT}</${tag}>\n`, ".html"), 0, "none");
    R(`${tag}: same with no closing tag`, chk("article", `${P}<${tag}>${BAIT}\n`, ".html"), 0, "none");
  }
  R("a comment outside any raw-text element is still hidden", chk("article", `${P}${BAIT}\n`, ".html"), 0, "none");
}

// ---- front matter must look like front matter; CDATA is text only in svg/math text elements ----
{
  const rd = (p) => readFileSync(join(FX, p), "utf8");
  R("prose between two rules is scanned, not skipped as front matter", chk("article", rd("bad/prose-between-rules.md"), ".md"), 1, "FAIL text-43@2");
  R("real multi-line YAML front matter is still skipped", chk("article", rd("good/frontmatter-multiline.md"), ".md"), 0, "none");
  R("YAML block with a prose line among keys is body text", chk("article", "---\ntitle: Pump notes\nLet's dive in.\n---\nThe pump stopped at noon.\n", ".md"), 1, "FAIL text-8@3");
  R("YAML list items and a comment are front matter", chk("article", "---\ntitle: Pump notes\ntags:\n- Delve deeper\n# Let's dive in.\n---\nThe pump stopped at noon.\n", ".md"), 0, "none");
  R("TOML block with a prose line is body text", chk("article", "+++\ntitle = \"Pump notes\"\nLet's dive in.\n+++\nThe pump stopped at noon.\n", ".md"), 1, "FAIL text-8@3");
  R("real TOML front matter (table, array, multi-line string) is still skipped", chk("article", "+++\ntitle = \"Pump notes\"\ntags = [\n  \"pumps\",\n  \"notes\"\n]\nlayout = \"\"\"\nLet's dive in.\nAs an AI language model\n\"\"\"\n[extra]\nauthor = \"Sam\"\n+++\nThe pump stopped at noon.\n", ".md"), 0, "none");
  const SV = (inner) => `${inner}<p>ok words</p>`, BAIT = "Let's dive in.";
  R("svg text: CDATA is visible text", chk("article", SV(`<svg><text><![CDATA[${BAIT}]]></text></svg>`), ".html"), 1, "FAIL text-8@1");
  R("svg tspan: CDATA is visible text", chk("article", SV(`<svg><text><tspan><![CDATA[${BAIT}]]></tspan></text></svg>`), ".html"), 1, "FAIL text-8@1");
  R("nested svg: CDATA is visible text", chk("article", SV(`<svg><g><svg><text><![CDATA[${BAIT}]]></text></svg></g></svg>`), ".html"), 1, "FAIL text-8@1");
  R("svg title and desc: CDATA is visible text", chk("article", SV(`<svg><title><![CDATA[${BAIT}]]></title><desc><![CDATA[${BAIT}]]></desc></svg>`), ".html"), 1, "FAIL text-8@1");
  R("MathML token element: CDATA is visible text", chk("article", SV(`<math><mtext><![CDATA[${BAIT}]]></mtext></math>`), ".html"), 1, "FAIL text-8@1");
  R("svg CDATA: the line of the text is kept", chk("article", SV(`<svg>\n<text>\n<![CDATA[\n${BAIT}\n]]>\n</text></svg>`), ".html"), 1, "FAIL text-8@4");
  R("svg CDATA runs to ]]>, past a > inside it", chk("article", SV(`<svg><text><![CDATA[a > b ${BAIT}]]></text></svg>`), ".html"), 1, "FAIL text-8@1");
  R("HTML-context CDATA is a bogus comment and stays hidden", chk("article", SV(`<p><![CDATA[${BAIT}]]></p>`), ".html"), 0, "none");
  R("CDATA inside an HTML element within foreignObject stays hidden", chk("article", SV(`<svg><foreignObject><p><![CDATA[${BAIT}]]></p></foreignObject></svg>`), ".html"), 0, "none");
  R("CDATA after the svg has closed stays hidden", chk("article", SV(`<svg><text>x</text></svg><![CDATA[${BAIT}]]>`), ".html"), 0, "none");
  R("CDATA in a non-text svg element is not copy", chk("article", SV(`<svg><g><![CDATA[${BAIT}]]></g></svg>`), ".html"), 0, "none");
}

// ---- HTML whitespace, foreign content and hidden images ----
{
  const P = "<p>Doors open at noon.</p>", DEL = "Delve deeper.";
  // only tab, LF, FF, CR and space separate an unquoted value, a tag name and attribute names; any other space-like character is part of the text
  for (const [label, cp] of [["U+00A0", 0xa0], ["U+3000", 0x3000], ["U+2028", 0x2028], ["VT", 0x0b], ["U+0085", 0x85]]) { const ch = String.fromCharCode(cp);
    R(`unquoted alt keeps ${label} inside the value`, chk("article", `<img alt=Meter${ch}game-changer>${P}`, ".html"), 1, "FAIL text-5@1"); }
  R("unquoted alt still ends at a space: the rest is an attribute name", chk("article", `<img alt=Meter game-changer>${P}`, ".html"), 0, "none");
  R("unquoted alt ends at a form feed", chk("article", `<img alt=game-changer\f${"src=a.png"}>${P}`, ".html"), 1, "FAIL text-5@1");
  const NB = String.fromCharCode(0xa0); // no-break space
  R("a no-break space after img is part of the tag name: no alt is read", chk("article", `<img${NB}alt=game-changer>${P}`, ".html"), 0, "!text-5");
  R("a no-break space between attributes joins them: the first value runs on", chk("article", `<img src=a.png${NB}alt=game-changer>${P}`, ".html"), 0, "!text-5");
  R("a no-break space does not end a script end tag", chk("article", `<script>x</script${NB}>${DEL}</script>${P}`, ".html"), 0, "!text-1");
  R("a form feed ends a script end tag", chk("article", `<script>x</script\f>${DEL}${P}`, ".html"), 1, "FAIL text-1@1");
  // svg foreignObject: its children are HTML, so "/>" does not close them and hidden still applies to their text
  R("foreignObject child with hidden and /> stays open and hidden", chk("article", `<svg><foreignObject><div hidden/>${DEL}</div></foreignObject></svg>${P}`, ".html"), 0, "none");
  R("foreignObject child without hidden is visible", chk("article", `<svg><foreignObject><div>${DEL}</div></foreignObject></svg>${P}`, ".html"), 1, "FAIL text-1@1");
  R("a breakout tag leaves svg: its text is visible even with hidden on the svg", chk("article", `<svg hidden><p>${DEL}</p></svg>${P}`, ".html"), 1, "FAIL text-1@1");
  R("a non-breakout svg child stays inside the hidden svg", chk("article", `<svg hidden><text>${DEL}</text></svg>${P}`, ".html"), 0, "none");
  R("font with a color attribute leaves svg", chk("article", `<svg hidden><font color=red>${DEL}</font></svg>${P}`, ".html"), 1, "FAIL text-1@1");
  R("font without color, face or size stays in svg", chk("article", `<svg hidden><font>${DEL}</font></svg>${P}`, ".html"), 0, "none");
  R("an end tag </p> leaves svg", chk("article", `<svg hidden></p>${DEL}</svg>${P}`, ".html"), 1, "FAIL text-1@1");
  R("nested: an inner hidden svg inside foreignObject breaks out at its own p", chk("article", `<svg><foreignObject><svg hidden><p>${DEL}</p></svg></foreignObject></svg>${P}`, ".html"), 1, "FAIL text-1@1");
  R("nested: a p inside foreignObject does not close the outer hidden svg", chk("article", `<svg hidden><foreignObject><p>Fine.</p></foreignObject><text>${DEL}</text></svg>${P}`, ".html"), 0, "none");
  R("nested: hidden foreignObject div inside a g stays hidden", chk("article", `<svg><g><foreignObject><div hidden/>${DEL}</div></foreignObject></g></svg>${P}`, ".html"), 0, "none");
  R("MathML text element: its children are HTML (/> does not close a div)", chk("article", `<math><mi><div hidden/>${DEL}</div></mi></math>${P}`, ".html"), 0, "none");
  R("MathML annotation-xml with a text/html encoding: its children are HTML", chk("article", `<math><annotation-xml encoding="text/html"><div hidden/>${DEL}</div></annotation-xml></math>${P}`, ".html"), 0, "none");
  R("MathML annotation-xml without an encoding is foreign: a breakout leaves it", chk("article", `<math hidden><annotation-xml><p>${DEL}</p></annotation-xml></math>${P}`, ".html"), 1, "FAIL text-1@1");
  R("svg desc: its children are HTML", chk("article", `<svg><desc><div hidden/>${DEL}</div></desc></svg>${P}`, ".html"), 0, "none");
  R("an svg element closed by /> still closes at once", chk("article", `<svg><g hidden/>${DEL}</svg>`, ".html"), 1, "FAIL text-1@1");
  // an image with its own hidden attribute shows no alt text (destinations are still read)
  R("hidden img: alt text is not copy", chk("article", `${P}<img hidden alt=game-changer>`, ".html"), 0, "none");
  R("hidden img with a quoted alt: not copy", chk("article", `${P}<img alt="game-changer" hidden>`, ".html"), 0, "none");
  R("visible img: alt text is copy", chk("article", `${P}<img alt=game-changer>`, ".html"), 1, "FAIL text-5@1");
  R("hidden img: a tracking destination is still reported", chk("article", `${P}<img hidden alt=x src="https://x.test/a.png?utm_source=chatgpt.com">`, ".html"), 1, "FAIL text-56@1");
}

// ---- end tags that match no open foreign element ----
R("svg: end tags that match no open element are ignored", chk("article", "<svg><g><g></never></never></g></g></svg><p>Boat.</p>", ".html"), 0, "none");
R("svg: an unmatched end tag does not close an open element", chk("article", "<svg><g></never><text>Delve deeper.</text></g></svg>", ".html"), 1, "FAIL text-1@1");

// ---- input whose only text is invisible characters ----
{
  const SHY = "\u00ad", ZWSP = "\u200b";
  R("html: only a soft hyphen is no copy, the finding stays", chk("article", `<p>${SHY}</p>\n`, ".html"), 2, "WARN text-invisible@1");
  R("html: only a zero width space is no copy, the finding stays", chk("article", `<p>${ZWSP}</p>\n`, ".html"), 2, "FAIL text-invisible@1");
  R("html: invisible characters beside real copy still fail", chk("article", `<p>${ZWSP}Boat.</p>\n`, ".html"), 1, "FAIL text-invisible@1");
  R("html: an image alt of only invisible characters is no copy", chk("article", `<img alt="${ZWSP}">\n`, ".html"), 2, "FAIL text-invisible@1");
  R("html: a description of only invisible characters is no copy", chk("article", `<meta name="description" content="${SHY}">\n`, ".html"), 2, "WARN text-invisible@1");
  R("html: an invisible-only heading is no copy", chk("article", `<h1>${SHY}</h1>\n`, ".html"), 2, "WARN text-invisible@1");
  R("markdown: an invisible-only heading is no copy", chk("article", `# ${SHY}\n`, ".md"), 2, "WARN text-invisible@1");
  R("markdown: an invisible-only list item is no copy", chk("article", `- ${ZWSP}\n`, ".md"), 2, "FAIL text-invisible@1");
  R("markdown: an invisible-only quote is no copy", chk("article", `> ${ZWSP}\n`, ".md"), 2, "FAIL text-invisible@1");
  R("markdown: only invisible characters is no copy", chk("article", `${SHY}\n`, ".md"), 2, "WARN text-invisible@1");
  R("text: only invisible characters is no copy", chk("article", `${SHY} ${SHY}\n`, ".txt"), 2, "WARN text-invisible@1");
  R("srt: a cue of only invisible characters is no copy", chk("script", `1\n00:00:00,000 --> 00:00:01,000\n${SHY}\n`, ".srt"), 2, "WARN text-invisible@3");
  R("vtt: a cue of only invisible characters is no copy", chk("script", `WEBVTT\n\n00:00.000 --> 00:01.000\n${ZWSP}\n`, ".vtt"), 2, "FAIL text-invisible@4");
  R("ass: a dialogue of only invisible characters is no copy", chk("script", `[Events]\nDialogue: 0,0:00:00.00,0:00:01.00,D,,0,0,0,,${SHY}\n`, ".ass"), 2, "WARN text-invisible@2");
}

// ---- ASS: the Format line names the fields ----
{
  const D1 = "Dialogue: 0,0:00:00.00,0:00:01.00,";
  R("ass: a short Format line puts the text in the fourth field, commas kept", chk("script", `[Events]\nFormat: Layer, Start, End, Text\n${D1}game-changer, again\n`, ".ass"), 1, "FAIL text-5@3");
  R("ass: a reordered Format line", chk("script", "[Events]\nFormat: Start, End, Layer, Text\nDialogue: 0:00:00.00,0:00:01.00,0,game-changer, again\n", ".ass"), 1, "FAIL text-5@3");
  R("ass: Text takes every comma after its position", chk("script", "[Events]\nFormat: Layer, Start, End, Text\nDialogue: 0,0:00:00.00,0:00:01.00,Let’s dive in, again.\n", ".ass"), 1, "FAIL text-8@3");
  R("ass: a field before Text is not dialogue", chk("script", "[Events]\nFormat: Layer, Start, End, Name, Text\nDialogue: 0,0:00:00.00,0:00:01.00,game-changer,Boat.\n", ".ass"), 0, "none");
  R("ass: with no Format line the ten-field layout is used", chk("script", `[Events]\n${D1}D,,0,0,0,,It is a game-changer, again\n`, ".ass"), 1, "FAIL text-5@2");
  R("ass: a Format line in another section is ignored", chk("script", `[V4+ Styles]\nFormat: Name, Fontname, Text\n[Events]\n${D1}D,,0,0,0,,It is a game-changer, again\n`, ".ass"), 1, "FAIL text-5@4");
  R("ass: the Format times set paragraph breaks", chk("script", "[Events]\nFormat: Layer, End, Start, Text\nDialogue: 0,0:00:01.00,0:00:00.00,Let’s\nDialogue: 0,0:00:11.00,0:00:10.00,dive in.\n", ".ass"), 0, "none");
}

// ---- SRT and WebVTT: a timing line with no blank line before it starts a cue ----
{
  R("srt: a timing line right after a cue starts the next cue", chk("script", "1\n00:00:00,000 --> 00:00:01,000\nLet’s\n2\n00:00:01,000 --> 00:00:02,000\ndive in.\n", ".srt"), 1, "FAIL text-8@3");
  R("srt: the identifier before such a timing line is not dialogue", chk("script", "1\n00:00:00,000 --> 00:00:01,000\nLet’s\n2\n00:00:01,000 --> 00:00:02,000\ndive in.\n", ".srt"), 1, "what:text-8@3=let's dive in");
  R("srt: a number inside a cue that is not before a timing line stays dialogue", chk("script", "1\n00:00:00,000 --> 00:00:01,000\nLet’s\n2\ndive in.\n", ".srt"), 0, "none");
  R("srt: a cue with only an identifier line after it", chk("script", "1\n00:00:00,000 --> 00:00:01,000\n2\n00:00:01,000 --> 00:00:02,000\nLet’s dive in.\n", ".srt"), 1, "FAIL text-8@5");
  R("vtt: a timing line right after a cue starts the next cue", chk("script", "WEBVTT\n\n00:00.000 --> 00:01.000\nLet’s\n00:01.000 --> 00:02.000\ndive in.\n", ".vtt"), 1, "FAIL text-8@4");
  R("vtt: a number line inside a cue stays dialogue", chk("script", "WEBVTT\n\n00:00.000 --> 00:01.000\nLet’s\n2\n00:01.000 --> 00:02.000\ndive in.\n", ".vtt"), 0, "none");
  R("vtt: text that only mentions an arrow is dialogue", chk("script", "WEBVTT\n\n00:00.000 --> 00:01.000\nLet’s dive in.\nwe go --> here\n", ".vtt"), 1, "FAIL text-8@4");
}

// ---- duplicate attributes: the first one wins ----
{
  const P = "<p>Boat.</p>";
  R("html: a repeated alt keeps the first", chk("article", `${P}<img alt=Boat alt=game-changer>`, ".html"), 0, "none");
  R("html: a repeated alt keeps the first, which may be the copy", chk("article", `${P}<img alt=game-changer alt=Boat>`, ".html"), 1, "FAIL text-5@1");
  R("html: an empty alt followed by another is no copy", chk("article", `<img alt="" alt=Boat>`, ".html"), 2);
  R("html: attribute names repeat without regard to case", chk("article", `${P}<img ALT=Boat Alt=game-changer>`, ".html"), 0, "none");
  R("html: a repeated hidden is one attribute", chk("article", `${P}<img hidden hidden alt=game-changer>`, ".html"), 0, "none");
  R("html: a repeated description content keeps the first", chk("article", `${P}<meta name=description content=Boat content=game-changer>`, ".html"), 0, "none");
  R("html: a repeated href keeps the first", chk("article", `<p>Boat.</p><a href=https://x.test/a href="https://x.test/?utm_source=chatgpt.com">Boat</a>`, ".html"), 0, "none");
  R("html: a repeated href keeps the first, which may be tracked", chk("article", `<p>Boat.</p><a href="https://x.test/?utm_source=chatgpt.com" href=https://x.test/a>Boat</a>`, ".html"), 1, "FAIL text-56@1");
}

// ---- SVG and MathML content that is not drawn where it stands ----
{
  const P = "<p>Boat.</p>";
  R("svg: text inside defs is not copy", chk("article", `${P}<svg><defs><text>game-changer</text></defs></svg>`, ".html"), 0, "none");
  R("svg: text inside symbol is not copy", chk("article", `${P}<svg><symbol id=a><text>game-changer</text></symbol></svg>`, ".html"), 0, "none");
  R("svg: text inside clipPath is not copy", chk("article", `${P}<svg><clipPath id=a><text>game-changer</text></clipPath></svg>`, ".html"), 0, "none");
  R("svg: text inside mask, pattern and marker is not copy", chk("article", `${P}<svg><mask><text>game-changer</text></mask><pattern><text>game-changer</text></pattern><marker><text>game-changer</text></marker></svg>`, ".html"), 0, "none");
  R("svg: text inside a gradient or filter is not copy", chk("article", `${P}<svg><linearGradient><text>game-changer</text></linearGradient><radialGradient><text>game-changer</text></radialGradient><filter><text>game-changer</text></filter></svg>`, ".html"), 0, "none");
  R("svg: a use element is not followed", chk("article", `${P}<svg><defs><symbol id=a><text>game-changer</text></symbol></defs><use href="#a"/></svg>`, ".html"), 0, "none");
  R("svg: text outside defs is still copy", chk("article", `${P}<svg><defs><text>Boat.</text></defs><text>game-changer</text></svg>`, ".html"), 1, "FAIL text-5@1");
  R("svg: text after a closed defs is still copy", chk("article", `<svg><defs></defs><g><text>game-changer</text></g></svg>`, ".html"), 1, "FAIL text-5@1");
  R("svg: a destination inside defs is still checked", chk("article", `${P}<svg><defs><a href="https://x.test/?utm_source=chatgpt.com"></a></defs></svg>`, ".html"), 1, "FAIL text-56@1");
  R("html: a defs element outside svg is an ordinary element", chk("article", `<defs>game-changer</defs>`, ".html"), 1, "FAIL text-5@1");
  R("math: annotation text is not copy", chk("article", `${P}<math><semantics><mi>x</mi><annotation encoding="text/plain">game-changer</annotation></semantics></math>`, ".html"), 0, "none");
  R("math: text in a math element is still copy", chk("article", `<math><mtext>game-changer</mtext></math>`, ".html"), 1, "FAIL text-5@1");
}

// ---- a usage error names the problem on stderr, in text and --json modes ----
{
  const run = (script, args) => spawnSync(process.execPath, [join(D, script), ...args], { encoding: "utf8" });
  const named = (name, r, text) => A(name, r.status === 2 && r.stderr.includes(text) && r.stderr.includes("usage:") && r.stderr.trim().split("\n").length === 2, `exit ${r.status} stderr ${JSON.stringify(r.stderr.slice(0, 160))}`);
  named("check.mjs: no input names the problem on stderr", run("check.mjs", []), "no input");
  named("check.mjs: no input with --json names the problem on stderr", run("check.mjs", ["--json"]), "no input");
  const j = run("check.mjs", ["--json"]); let msg = ""; try { msg = JSON.parse(j.stdout).errors[0].message; } catch { /* checked below */ }
  A("check.mjs: no input with --json puts the same message in the JSON", msg.includes("no input") && j.stdout.length > 0, JSON.stringify(j.stdout.slice(0, 160)));
  named("check.mjs: an unknown option names the problem", run("check.mjs", ["--bad", "x"]), "unknown option: --bad");
  named("check.mjs: an unknown option with --json names the problem", run("check.mjs", ["--json", "--bad"]), "unknown option: --bad");
  named("strip-invisible.mjs: no input names the problem", run("strip-invisible.mjs", []), "no input");
  named("strip-invisible.mjs: an unknown option names the problem", run("strip-invisible.mjs", ["--bad", "x"]), "unknown option: --bad");
  named("strip-invisible.mjs: three paths name the problem", run("strip-invisible.mjs", ["a", "b", "c"]), "too many file arguments");
}

// ---- a failed write to standard output on the usage-error path ----
{
  const readOnly = openSync(join(D, "examples", "fail-article.md"), "r"); // a descriptor not open for writing: every write fails with EBADF
  const badFd = (args) => spawnSync(process.execPath, [join(D, "check.mjs"), ...args], { encoding: "utf8", stdio: ["ignore", readOnly, "pipe"] });
  for (const [label, args] of [["--json with an unknown option", ["--json", "--bad"]], ["--json with no input", ["--json"]], ["--json with a file that cannot be read",["--json", join(D, "tests", "fixtures", "does-not-exist.md")]]]) {
    const r = badFd(args);
    A(`check.mjs: ${label}, descriptor not open for writing: exit 2 and the write failure on stderr`, r.status === 2 && r.stderr.split("\n").filter((l) => l.startsWith("cannot write to standard output")).length === 1 && r.stderr.includes("EBADF"), `exit ${r.status} stderr ${JSON.stringify(r.stderr.slice(0, 200))}`);
  }
  closeSync(readOnly);
}

rmSync(tmp, { recursive: true, force: true });
console.log(`CLI-CASES ${passed}/${total} passed`);
process.exit(passed === total ? 0 : 1);

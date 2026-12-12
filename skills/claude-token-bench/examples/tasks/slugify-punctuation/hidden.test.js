import assert from "node:assert/strict";
import { test } from "node:test";
import { slugify } from "./slugify.js";

test("collapses punctuation and spaces", () => {
  assert.equal(slugify("  Hello,   World!  "), "hello-world");
  assert.equal(slugify("Version 2.0: what's new?"), "version-2-0-what-s-new");
});

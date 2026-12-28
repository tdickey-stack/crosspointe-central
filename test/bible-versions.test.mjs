import assert from "node:assert/strict";
import test from "node:test";
import {versionGroups, ESV} from "../src/bible-versions.mjs";

const editions = [
  {id: 2692, language_tag: "en", abbreviation: "NASB2020", title: "New American Standard Bible"},
  {id: 111, language_tag: "en", abbreviation: "NIV", title: "New International Version"},
  {id: 4, language_tag: "es", abbreviation: "RVR", localized_title: "Reina Valera"},
];

test("ESV is visible near the current version, and each version appears once", () => {
  const groups = versionGroups(editions, "en", [2692, 42], "");
  assert.deepEqual(groups.recent, [editions[0]]);
  assert.deepEqual(groups.featured, [ESV, editions[1]]);
  assert.deepEqual(groups.others, []);
  assert.deepEqual(versionGroups([], "en", [], " esV ").others, [ESV]);
});

test("filter by language, localized title, English title or abbreviation", () => {
  assert.deepEqual(versionGroups(editions, "es", ["ESV"], "reina").others, [editions[2]]);
  assert.deepEqual(versionGroups(editions, "en", ["ESV"], "english standard").recent, [ESV]);
  assert.deepEqual(versionGroups(editions, "en", [], "NASB").others, [editions[0]]);
  assert.deepEqual(versionGroups(editions, "es", ["ESV"], "ESV"), {recent: [], featured: [], others: []});
});

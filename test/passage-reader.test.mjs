import test from "node:test";
import assert from "node:assert/strict";
import {createRequire} from "node:module";
import {buildSync} from "esbuild";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {parsePassage} from "../functions/scripture.js";
import {
  chapterReference, fetchPassage, passagePreference, passageSections,
  readPassagePreference, savePassagePreference,
} from "../src/passage-reader.mjs";

function sections(input) {
  return passageSections(parsePassage(input));
}

function esvResponse(count) {
  return {ok: true, json: async () => ({
    copyright: "Fixture copyright",
    verses: Array.from({length: count}, (_, i) => ({number: i + 1, text: "Fixture " + (i + 1)})),
  })};
}

test("Acts 21:27–22:22 fetches only two ESV chapters and includes both endpoints", async () => {
  const calls = [];
  const controller = new AbortController();
  const result = await fetchPassage({
    sections: sections("ACT.21.27-22.22"), version: "ESV", signal: controller.signal,
    fetchImpl: async (url, options) => {
      assert.equal(options.cache, "no-store");
      assert.equal(options.signal, controller.signal);
      calls.push(url);
      return esvResponse(url.endsWith("=21") ? 40 : 30);
    },
  });
  assert.deepEqual(calls, [
    "/api/bible-chapter?version=ESV&book=ACT&chapter=21",
    "/api/bible-chapter?version=ESV&book=ACT&chapter=22",
  ]);
  assert.equal(result[0].copyright, "Fixture copyright");
  assert.deepEqual(result.map(row => row.verses.map(v => v.number)), [
    Array.from({length: 14}, (_, i) => i + 27),
    Array.from({length: 22}, (_, i) => i + 1),
  ]);
});

test("single verses, full chapters and intervening chapters keep their boundaries", async () => {
  for (const [input, expected] of [
    ["John 3:3", [[3]]],
    ["John 3:2–4", [[2, 3, 4]]],
    ["Psalm 1", [[1, 2, 3, 4]]],
    ["Psalm 1–2", [[1, 2, 3, 4], [1, 2, 3, 4]]],
    ["John 1:4-3:1", [[4], [1, 2, 3, 4], [1]]],
  ]) {
    const result = await fetchPassage({
      sections: sections(input), version: "ESV", fetchImpl: async () => esvResponse(4),
    });
    assert.deepEqual(result.map(row => row.verses.map(v => v.number)), expected, input);
  }
});

test("YouVersion resolves the first endpoint in the selected edition only when needed", () => {
  const [first, last] = sections("Acts 21:27–22:22");
  assert.equal(chapterReference(first), null);
  assert.equal(chapterReference(first, [{passage_id: "ACT.22.90"}]), null);
  const start = {passage_id: "ACT.21.27"};
  assert.equal(chapterReference(first, [{passage_id: "ACT.21.40"}]), null);
  assert.equal(chapterReference(first, [start, {passage_id: "ACT.21.40"}]), "ACT.21.27-40");
  assert.equal(chapterReference(first, [start, {passage_id: "ACT.21.38-39"}]), "ACT.21.27-39");
  assert.equal(chapterReference(last, [{passage_id: "ACT.22.21"}]), null);
  assert.equal(chapterReference(last), "ACT.22.1-22");
  for (const [input, expected] of [
    ["Acts 9:10–19", ["ACT.9.10-19"]],
    ["Psalm 1", ["PSA.1"]],
    ["John 3:16", ["JHN.3.16"]],
    ["Acts 1:1–3:1", ["ACT.1", "ACT.2", "ACT.3.1"]],
  ]) assert.deepEqual(sections(input).map(section => chapterReference(section)), expected);
});

test("ESV rejects nonempty excerpts missing either requested endpoint", async () => {
  for (const input of ["John 3:16–176", "John 3:16–4:176"]) {
    await assert.rejects(fetchPassage({
      sections: sections(input), version: "ESV", fetchImpl: async () => esvResponse(36),
    }), /isn’t available/);
  }
  const data = await esvResponse(36).json();
  data.verses = data.verses.filter(v => v.number !== 16);
  await assert.rejects(fetchPassage({
    sections: sections("John 3:16–18"), version: "ESV",
    fetchImpl: async () => ({ok: true, json: async () => data}),
  }), /isn’t available/);
});

test("ESV errors retain the display limit and never present a partial or empty passage", async () => {
  const options = {version: "ESV", sections: sections("Haggai 1–2")};
  await assert.rejects(fetchPassage({...options, fetchImpl: async url => url.endsWith("=1") ?
    esvResponse(4) : {ok: false, json: async () => ({code: "ESV_DISPLAY_LIMIT", error: "Restricted"})}}),
  {limit: true, message: "Restricted"});
  await assert.rejects(fetchPassage({...options, fetchImpl: async () => esvResponse(251)}), {limit: true});
  await assert.rejects(fetchPassage({...options, sections: sections("John 1:50"),
    fetchImpl: async () => esvResponse(4)}), /isn’t available/);
  await assert.rejects(fetchPassage({...options, fetchImpl: async () => {
    throw new Error("private");
  }}), {message: "We couldn’t load ESV. Try again or choose another translation."});
});

function installStorage(t, entries = []) {
  const store = new Map(entries);
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  Object.defineProperty(globalThis, "localStorage", {configurable: true, value: {
    getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, value),
  }});
  return store;
}

test("the devotional defaults to ESV, remembers localized editions and leaves Bible settings alone", t => {
  const standalone = [
    ["central-reader-translation", '{"version":"","youVersionId":2692}'],
    ["central-everyday-bible-position-v1", '{"book":"PSA","chapter":"17"}'],
  ];
  const store = installStorage(t, standalone);
  assert.deepEqual(readPassagePreference(), {id: "ESV", abbreviation: "ESV", language: "en", recent: ["ESV"]});
  const spanish = {id: 4, abbreviation: "RVR", language: "es", recent: ["ESV", 111]};
  savePassagePreference({...spanish, text: "Do not store", chapter: 4});
  assert.deepEqual(readPassagePreference(), {...spanish, recent: [4, "ESV", 111]});
  assert.deepEqual([...store].slice(0, 2), standalone);
  assert.equal(store.size, 3);
  assert.doesNotMatch([...store.values()][2], /Do not store|chapter/);
  assert.deepEqual(savePassagePreference({id: "ESV", recent: [4, "ESV", 111]}),
      {id: "ESV", abbreviation: "ESV", language: "en", recent: ["ESV", 4, 111]});
});

test("invalid or unsupported editions fall back to ESV", () => {
  for (const id of ["NIV", "111", 0, -1, 2.2, null, "constructor"]) {
    assert.equal(passagePreference({id, abbreviation: "BAD", language: "en"}).id, "ESV");
  }
  assert.deepEqual(passagePreference({id: 111, abbreviation: "NIV", language: "en",
    recent: ["NIV", 111, "ESV", 111, 4, 2692]}).recent, [111, "ESV", 4]);
});

test("reader screens share the devotional choice independently of Sunday and everyday reading", t => {
  const store = installStorage(t, [
    ["central-reader-translation", '{"version":"ESV"}'],
    ["central-everyday-bible-position-v1", '{"book":"PSA","chapter":"17"}'],
  ]);
  const bundle = buildSync({
    entryPoints: ["src/youversion-reader.jsx"], bundle: true, write: false, format: "cjs",
    platform: "node", external: ["react", "react-dom"], loader: {".css": "empty"},
  });
  const module = {exports: {}};
  new Function("require", "module", "exports", bundle.outputFiles[0].text)(
      createRequire(import.meta.url), module, module.exports);
  const {PassageReader, PassageTranslation, ScriptureReader} = module.exports;
  const render = (component, options = {}) => renderToStaticMarkup(
      createElement(component, {appKey: "fixture", ...options}));
  const passage = parsePassage("Acts 21:27-22:22");
  const first = render(PassageReader, {passage});
  assert.match(first, /<h2>Acts 21:27–22:22<\/h2>/);
  assert.match(first, /Loading ESV/);
  assert.doesNotMatch(first, /Chapters in this passage/);
  assert.match(render(PassageReader, {passage: parsePassage("Haggai 1-2")}), /Chapters in this passage/);
  savePassagePreference({id: 111, abbreviation: "NIV", language: "en"});
  assert.match(render(PassageTranslation), /currently NIV/);
  assert.match(render(PassageReader, {passage}), /Loading translation/);
  assert.match(render(PassageReader, {passage, appKey: ""}), /Loading ESV/);
  assert.match(render(ScriptureReader, {everyday: true}), /value="PSA" selected/);
  assert.match(render(ScriptureReader, {reference: "John 3:16"}), /value="JHN" selected/);
  assert.equal(store.size, 3);
});

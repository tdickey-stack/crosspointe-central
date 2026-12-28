import assert from "node:assert/strict";
import {test} from "node:test";
import {readChapter} from "../functions/bible-providers.js";

const params = {reserve: async () => true, book: "1CO", chapter: 3, apiBibleKey: "a", esvKey: "b"};
const response = (body) => ({ok: true, status: 200, json: async () => body});
const marker = (number) => ({name: "verse", attrs: {number}});
const word = (text) => ({type: "text", text});
const para = (...items) => ({name: "para", items});
const versions = ["KJV", "NKJV", "NLT", "CSB"];

test("API.Bible discovers only licensed editions, and keeps inline and ranged text", async () => {
  const urls = [];
  const fetchImpl = async (url, opts) => {
    assert.equal(opts.headers["api-key"], "a");
    assert.equal(opts.headers.Authorization, undefined);
    assert.equal(opts.redirect, "error");
    assert.ok(opts.signal instanceof AbortSignal);
    urls.push(url);
    if (url.endsWith("bibles?language=eng")) {
      return response({data: versions.map((version) => ({
        id: version + "-01", abbreviation: version === "KJV" ? "engKJV" : version,
      }))});
    }
    const bibleId = url.split("/")[5];
    return response({
      data: {bibleId, id: "1CO.3", copyright: "Notice", content: [
        para(marker("1"), word("T"), {name: "char", items: [word("est")]},
            {name: "note", items: [word("omit")]}),
        para(word("line"), marker("2-3"), word("second")),
      ]},
      meta: {fumsToken: "tracking"},
    });
  };
  const results = await Promise.all(versions.map((version) =>
    readChapter({...params, version, fetchImpl})));
  assert.equal(urls.length, 5);
  for (const [idx, result] of results.entries()) {
    assert.ok(urls.some((url) => url.includes("/" + versions[idx] + "-01/chapters/1CO.3?")));
    assert.deepEqual(result, {verses: [
      {number: 1, text: "Test line"}, {number: "2-3", text: "second"},
    ], copyright: "Notice", trackingId: "tracking"});
  }
});

test("ESV sends the correct key and returns notices and numbered paragraphs", async () => {
  const fetchImpl = async (url, opts) => {
    assert.equal(new URL(url).searchParams.get("q"), "1 Corinthians 3");
    assert.equal(opts.headers.Authorization, "Token b");
    assert.equal(opts.headers["api-key"], undefined);
    return response({passages: ["[1] fixture\n[2] mock (ESV)"]});
  };
  const result = await readChapter({...params, version: "ESV", fetchImpl});
  assert.deepEqual(result.verses, [{number: 1, text: "fixture"}, {number: 2, text: "mock"}]);
  assert.match(result.copyright, /500 verses/);
});

test("ESV chapters over the display limit never go upstream", async () => {
  for (const book of ["HAG", "OBA", "JUD", "2JN", "3JN", "PHM"]) {
    await assert.rejects(readChapter({...params, version: "ESV", book,
      chapter: book === "HAG" ? 2 : 1, fetchImpl: assert.fail}), {code: "ESV_DISPLAY_LIMIT"});
  }
});

test("NET sends no credentials, normalizes numbers and includes attribution", async () => {
  const fetchImpl = async (url, opts) => {
    assert.equal(new URL(url).searchParams.get("passage"), "1 Corinthians 3");
    assert.deepEqual(opts.headers, {Accept: "application/json"});
    return response([{chapter: "3", verse: "2", text: "mock"}]);
  };
  const result = await readChapter({...params, version: "NET", fetchImpl});
  assert.deepEqual(result.verses, [{number: 2, text: "mock"}]);
  assert.match(result.copyright, /Biblical Studies Press/);
});

test("Missing licenses, missing keys, malformed data and failures fail safely", async () => {
  const attempt = (fetchImpl, overrides) =>
    readChapter({...params, version: "CSB", fetchImpl, ...overrides});
  await assert.rejects(attempt(assert.fail, {apiBibleKey: ""}), {code: "VERSION_UNAVAILABLE"});
  await assert.rejects(attempt(() => response({data: [{abbreviation: "NLT", id: "n"}]})),
      {code: "VERSION_UNAVAILABLE"});
  await assert.rejects(attempt(() => ({status: 429})), {code: "PROVIDER_LIMIT"});
  await assert.rejects(attempt(() => response({passages: ["unexpected"]}), {version: "ESV"}),
      {code: "PROVIDER_ERROR"});
  await assert.rejects(attempt(() => {throw new Error("secret");}),
      {message: "PROVIDER_ERROR"});
});

test("NET disambiguates a single-chapter reference and rejects a mismatched chapter", async () => {
  let reference;
  const fetchImpl = async (url) => {
    reference = new URL(url).searchParams.get("passage");
    return response([{chapter: 2, verse: 1, text: "wrong chapter"}]);
  };
  await assert.rejects(readChapter({...params, version: "NET", book: "JUD",
    chapter: 1, fetchImpl}), {code: "PROVIDER_ERROR"});
  assert.equal(reference, "Jude 1:1-25");
});

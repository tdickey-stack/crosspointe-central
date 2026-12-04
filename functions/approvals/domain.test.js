/* eslint-disable require-jsdoc, max-len */
import assert from "node:assert/strict";
import test from "node:test";
import {dueDate, normalizeReviewers, validateAnchor, validateContent, validateAssets} from "./domain.js";

test("dates, reviewer duplicates, and website scheme validate at server boundary", () => {
  assert.equal(dueDate("2028-02-29"), "2028-02-29");
  for (const value of ["2026-02-29", "2026-13-01", "bad"]) assert.throws(() => dueDate(value), {code: "invalid_date"});
  assert.throws(() => normalizeReviewers([{email: "ALICE@example.com"}, {email: "alice@example.com"}]), {code: "duplicate_reviewer"});
  for (const url of ["javascript:alert(1)", "http://example.com", "https://user:pass@example.com"]) assert.throws(() => validateContent("webpage", {url, assetIds: ["image"]}), {code: "invalid_url"});
  assert.throws(() => validateAssets("image", ["image"], [{id: "other", contentType: "image/png"}]), {code: "invalid_assets"});
  assert.throws(() => validateAssets("image", ["image"], [{id: "image", contentType: "video/mp4"}]), {code: "asset_type_mismatch"});
});

test("anchors bind exact immutable text, normalized positions, PDF page count, and actual video duration", () => {
  const version = {text: "Hello world", assetIds: ["asset"]};
  assert.deepEqual(validateAnchor({kind: "pin", assetId: "asset", x: 0, y: 1, page: 2}, version, [{id: "asset", pageCount: 2}], "pdf"), {kind: "pin", assetId: "asset", x: 0, y: 1, page: 2});
  assert.throws(() => validateAnchor({kind: "pin", assetId: "asset", x: 0, y: 1, page: 3}, version, [{id: "asset", pageCount: 2}], "pdf"), {code: "invalid_anchor"});
  assert.throws(() => validateAnchor({kind: "pin", assetId: "asset", x: -1, y: 1, page: 1}, version, [{id: "asset"}], "image"), {code: "invalid_anchor"});
  assert.throws(() => validateAnchor({kind: "pin", assetId: "other", x: 0, y: 1, page: 1}, version, [{id: "asset"}], "image"), {code: "invalid_anchor"});
  assert.deepEqual(validateAnchor({kind: "time", seconds: 59.5}, version, [{duration: 60}], "video"), {kind: "time", seconds: 59.5});
  assert.throws(() => validateAnchor({kind: "time", seconds: 60.1}, version, [{duration: 60}], "video"), {code: "invalid_anchor"});
  assert.throws(() => validateAnchor({kind: "time", seconds: Infinity}, version, [{duration: 60}], "video"), {code: "invalid_anchor"});
  assert.deepEqual(validateAnchor({kind: "text", start: 6, end: 11, quote: "world"}, version, [], "copy"), {kind: "text", start: 6, end: 11, quote: "world"});
  assert.throws(() => validateAnchor({kind: "text", start: 6, end: 11, quote: "Hello"}, version, [], "copy"), {code: "invalid_anchor"});
});

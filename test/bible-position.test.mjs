import test from "node:test";
import assert from "node:assert/strict";
import {readPosition, savePosition} from "../src/bible-position.mjs";
const counts = {GEN: 50, JHN: 21, PSA: 150};

test("personal reading survives Sunday tabs without storing Scripture or notes", t => {
  const store = new Map();
  t.after(() => {delete globalThis.localStorage;});
  globalThis.localStorage = {getItem: k => store.get(k), setItem: (k, v) => store.set(k, v)};
  const everyday = {everyday: true};
  const sunday = {container: {}, reference: "John 3"};
  savePosition(everyday, {book:"PSA",chapter:"119",text:"fixture"}, counts);
  assert.equal(readPosition(sunday, counts), null);
  savePosition(sunday, {book:"JHN",chapter:"4"}, counts);
  assert.deepEqual(readPosition(sunday, counts), {book:"JHN",chapter:"4"});
  assert.equal(readPosition({...sunday, reference:"John 5"}, counts), null);
  assert.deepEqual(readPosition(everyday, counts), {book:"PSA",chapter:"119"});
  assert.deepEqual([...store.values()], ['{"book":"PSA","chapter":"119"}']);
});
test("invalid or unavailable local storage cannot break the reader", t => {
  t.after(() => {delete globalThis.localStorage;});
  for (const value of ["{", "null", '{"book":"JHN","chapter":"22"}',
    '{"book":"constructor","chapter":"1"}']) {
    globalThis.localStorage = {getItem: () => value};
    assert.equal(readPosition({everyday:true}, counts), null);
    savePosition({everyday:true}, {book:"GEN",chapter:"1"}, counts);
  }
});

import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {transformSync} from "esbuild";
import React from "react";
import {renderToStaticMarkup} from "react-dom/server";
import * as devotionals from "../src/sermon-links/devotionals.mjs";

const source = new URL("../src/sermon-links/DevotionalArtwork.jsx", import.meta.url);
const {code} = transformSync(readFileSync(source, "utf8"), {loader:"jsx", format:"cjs"});
const cover = "https://example.org/cover.webp";
const file = {type:"image/png", size:12, dataUrl:"data:image/png;base64,abc="};

class Reader {
  readAsDataURL(file) {
    this.result = file.dataUrl;
    this.onload();
  }
  abort() { this.onabort(); }
}

// Capture the handlers from the rendered control without a browser or a live upload.
function picker({artwork = "", disabled = false, upload = async () => ({imageUrl:cover})} = {}) {
  const calls = [], changes = [], busy = [];
  let input, drop, remove, effect;
  const react = {...React,
    useEffect(fn) { effect = fn; },
    createElement(type, props, ...children) {
      if (type === "input") input = props.onChange;
      if (props?.onDrop) drop = props.onDrop;
      if (props?.["aria-label"] === "Remove cover image") remove = props.onClick;
      return React.createElement(type, props, ...children);
    },
  };
  const module = {exports:{}};
  const imports = {react, "./devotionals.mjs":devotionals};
  new Function("module", "require", "FileReader", code)(module, id => imports[id], Reader);
  const html = renderToStaticMarkup(React.createElement(module.exports.DevotionalArtwork, {
    artwork, disabled, setBusy:value => busy.push(value), onChange:url => changes.push(url),
    request:body => {calls.push(body); return upload();},
  }));
  return {html, calls, changes, busy, remove, unmount:effect(),
    choose:files => input({currentTarget:{files}}),
    drop:files => drop({preventDefault() {}, dataTransfer:{files}}),
  };
}

test("cover picker explains dimensions and preserves existing images", () => {
  const blank = picker();
  assert.match(blank.html, /type="file".*accept="image\/jpeg,image\/png,image\/webp"/);
  assert.match(blank.html, /2056 × 765 px.*10 MB.*right half.*title.*thumbnails/);
  assert.doesNotMatch(blank.html, /Remove|Replace|type="url"/);
  for (const artwork of [cover, "/devotionals/unashamed.webp"]) {
    const existing = picker({artwork});
    assert.ok(existing.html.includes('src="'+artwork+'"'));
    assert.match(existing.html, /Replace image/);
    existing.remove();
    assert.deepEqual(existing.changes, [""]);
    assert.deepEqual(existing.calls, []);
  }
  assert.doesNotMatch(picker({artwork:"//bad.example/cover"}).html, /bad\.example/);
});

test("choosing or dropping a file only changes the cover once the upload succeeds", async () => {
  for (const method of ["choose", "drop"]) {
    const view = picker();
    await view[method]([file]);
    assert.deepEqual(view.calls, [{action:"uploadDevotionalArtwork", dataUrl:file.dataUrl}]);
    assert.deepEqual(view.busy, ["Uploading cover…", ""]);
    assert.deepEqual(view.changes, [cover]);
  }
  const invalid = picker({artwork:cover, upload:async () => ({imageUrl:"javascript:alert(1)"})});
  await invalid.choose([file]);
  assert.deepEqual(invalid.changes, []);
  assert.equal(invalid.busy.at(-1), "");
});

test("invalid selections, disabled drops and late responses leave the draft alone", async () => {
  const view = picker();
  for (const files of [[], [file, file], [{...file, size:0}], [{...file, type:"image/gif"}],
    [{...file, size:10 * 1024 * 1024 + 1}]]) await view.choose(files);
  assert.deepEqual(view.calls, []);
  const viewer = picker({disabled:true});
  await viewer.drop([file]);
  assert.deepEqual(viewer.calls, []);
  const {promise, resolve} = Promise.withResolvers();
  const pending = picker({upload:() => promise});
  const result = pending.choose([file]);
  await pending.drop([file]);
  assert.equal(pending.calls.length, 1);
  pending.unmount();
  resolve({imageUrl:cover});
  await result;
  assert.deepEqual(pending.changes, []);
  assert.deepEqual(pending.busy, ["Uploading cover…", ""]);
});

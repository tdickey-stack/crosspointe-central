import assert from "node:assert/strict";
import test from "node:test";
import {uploadCentralArtwork} from "../central-artwork.js";
import {createSermonLinksApi} from "./sermon-links.js";

const editor = {active: true, pageAccess: {keywordManager: "edit"}};
const action = "uploadDevotionalArtwork";
const dataUrl = "data:image/png;base64,iVBORw0KGgo=";

async function upload(uploadArtwork, {
  user = editor, authorization = "Bearer staff", method = "POST",
  path = "/api/sermon-links", body = {action, dataUrl},
} = {}) {
  const ref = {get: async () => ({data: () => user})};
  const handler = createSermonLinksApi({
    db: {collection: () => ({doc: () => ref})},
    verifyToken: async (token) => ({
      uid: "signed-in-user", approvalsGuest: token === "guest",
    }),
    uploadArtwork,
  });
  const response = {
    code: 200,
    set() {},
    status(code) {
      this.code = code;
      return this;
    },
    json(value) {
      return {status: this.code, value};
    },
  };
  return handler({path, method, headers: {authorization}, body}, response);
}

test("only an authenticated editor can upload a devotional cover", async () => {
  let calls = 0;
  const store = async () => calls++;
  for (const [input, status] of [
    [{method: "GET"}, 405],
    [{path: "/api/devotionals"}, 405],
    [{authorization: ""}, 401],
    [{authorization: "Bearer guest"}, 401],
    [{user: {...editor, active: false}}, 403],
  ]) {
    assert.equal((await upload(store, input)).status, status);
  }
  for (const keywordManager of ["none", "view", "propose"]) {
    const user = {active: true, pageAccess: {keywordManager, planner: "edit"}};
    assert.equal((await upload(store, {user})).status, 403);
  }
  assert.equal(calls, 0);
});

test("uses the signed-in editor and returns only the cover URL", async () => {
  const imageUrl = "https://example.org/cover.webp";
  const calls = [];
  const result = await upload(async (args) => {
    calls.push(args);
    return {imageUrl, storagePath: "private/path"};
  }, {body: {action, dataUrl, uid: "spoofed", section: "hubSettings"}});
  assert.deepEqual(calls, [{uid: "signed-in-user", dataUrl}]);
  assert.deepEqual(result, {status: 200, value: {imageUrl}});
});

test("rejects malformed files and hides storage failures", async () => {
  const store = ({uid, dataUrl}) => uploadCentralArtwork({
    actor: {uid}, section: "devotionals", dataUrl,
  });
  for (const input of [null, "https://example.org", dataUrl]) {
    const result = await upload(store, {body: {action, dataUrl: input}});
    assert.equal(result.status, 400);
    assert.match(result.value.error, /JPEG, PNG, or WebP/);
  }
  const failure = await upload(async () => {
    throw new Error("private storage detail");
  });
  assert.equal(failure.status, 503);
  assert.match(failure.value.error, /cover/);
  assert.doesNotMatch(failure.value.error, /private/);
});

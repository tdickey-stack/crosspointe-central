import assert from "node:assert/strict";
import test, {mock} from "node:test";
import {accessGuidance, parseThumbnailSecret, thumbnailToken}
  from "../functions/livestream-thumbnail/oauth.js";
import {createThumbnailAdmin} from "../functions/livestream-thumbnail/settings.js";

test("valid secrets retain JSON.parse semantics, including escapes and whitespace", () => {
  for (const text of [
    '  {"client_id":" abc ","client_secret":"a\\"b","refresh_token":"\\u0041\\\\b"}\r\n',
    '{"client_id":"first","client_id":"last","extra":[null,42,true]}',
  ]) {
    assert.deepEqual(parseThumbnailSecret(text), JSON.parse(text));
  }
});

// The marker precedes the first invalid character, or marks an unexpected EOF.
for (const [name, marked, hint] of [
  ["unquoted key", '{\n  |CanaryField:"CanaryValue"}', /quot/i],
  ["unquoted value", '{"client_id": |CanaryValue}', /quot/i],
  ["missing comma", '{"client_id":"CanaryValue"\r\n  |"CanaryField":"x"}', /comma/i],
  ["missing colon", '{"CanaryField" |"CanaryValue"}', /colon/i],
  ["trailing comma", '{\n  "client_id":"CanaryValue",\n|}', /comma/i],
  ["line break in value", '{"client_secret":"CanaryValue|\nmore"}', /line break|newline|one line|control/i],
  ["trailing content", '{"CanaryField":"CanaryValue"} |CanaryExtra', /after|extra|end|trailing|one object/i],
  ["curly quotes", '{|“CanaryField”:“CanaryValue”}', /quot/i],
  ["invisible prefix", '|\uFEFF{"CanaryField":"CanaryValue"}', /invisible|remove/i],
  ["Markdown fence", '|```json\n{"CanaryField":"CanaryValue"}\n```', /fence|Markdown/i],
  ["unexpected EOF", '{"refresh_token":"CanaryValue"|', /clos|brace|end|\}/i],
  ["unterminated string", '{"refresh_token":"CanaryValue|', /quot/i],
  ["bad escape", '{"CanaryField":"CanaryValue\\|q"}', /escap|backslash/i],
  ["bad Unicode escape", '{"CanaryField":"CanaryValue\\u12|X4"}', /escap|hex|unicode/i],
]) {
  test("secret guidance identifies " + name + " without quoting input", () => {
    const [before, after] = marked.split("|");
    const lines = before.split("\n");
    const location = "line " + lines.length + ", column " + (lines.at(-1).length + 1);
    assert.throws(() => parseThumbnailSecret(before + after), (error) => {
      const message = accessGuidance(error);
      assert.equal(message, error.message);
      assert.doesNotMatch(message, /Canary/i);
      assert.match(message, new RegExp(location + "\\b", "i"));
      assert.match(message, hint);
      return true;
    });
  });
}

test("the admin check returns safe JSON guidance before any OAuth request", async () => {
  const read = async () => parseThumbnailSecret('{"CanaryField":"CanaryValue"\n  "client_id":"x"}');
  const send = mock.fn();
  const handler = createThumbnailAdmin({
    actorFor: async () => ({live: true, permission: "admin"}),
    authorize: (channelId) => thumbnailToken(channelId, read, send),
  });
  const res = {set() {}, status(code) {this.code = code; return this;}, json(body) {return body;}};
  const body = await handler({method: "POST", body: {action: "check"}}, res);
  assert.equal(res.code, 409);
  assert.deepEqual(Object.keys(body), ["error"]);
  assert.match(body.error, /line 2, column 3\b/i);
  assert.match(body.error, /comma/i);
  assert.doesNotMatch(body.error, /Canary/i);
  assert.equal(send.mock.callCount(), 0);
});

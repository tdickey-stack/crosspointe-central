import assert from "node:assert/strict";
import {createKeywordLink} from "./keyword-activity.js";

// Exercise the real redirect without counting an open or visiting the site.
export async function resolveSocialLink(db, link) {
  assert.match(link, /^https:\/\/central\.crosspointe\.tv\/k\/[su][\w-]{8}$/);
  const res = {set(name, value) {
    this[name] = value;
    return this;
  }, status(code) {
    assert.equal(code, 302);
    return this;
  }, end() {}};
  await createKeywordLink(db)({method: "HEAD", get: () => "",
    path: new URL(link).pathname}, res);
  return res.Location;
}

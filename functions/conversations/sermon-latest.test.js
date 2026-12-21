import test from "node:test";
import assert from "node:assert/strict";
import {createLatestRedirect, latestResolver, watchUrl} from
  "./sermon-latest.js";
import {playlist} from "./sermon-videos.js";

test("parallel requests share a lookup and refresh after three minutes",
    async () => {
      let calls = 0;
      let clock = 100;
      const first = {videoId: "aBC_-456789"};
      const second = {videoId: "abcdefghijk"};
      const resolve = latestResolver(async () => {
        calls++;
        if (calls === 2) throw new Error("offline");
        return calls === 1 ? first : second;
      }, () => clock);
      assert.deepEqual(await Promise.all([resolve(), resolve()]),
          [first, first]);
      assert.equal(await resolve(), first);
      assert.equal(calls, 1);
      clock += 180001;
      await assert.rejects(resolve());
      assert.equal(await resolve(), second);
      assert.equal(calls, 3);
    });

test("Clearstream link redirects only to a verified watch URL or playlist",
    async () => {
      const video = {videoId: "abcdefghijk"};
      const call = async (method, latest) => {
        const res = {set(key, value) {
          this[key] = value;
          return this;
        }, status(code) {
          this.code = code;
          return this;
        }, end() {}};
        await createLatestRedirect(latest)({method,
          query: {url: "https://example.org"}}, res);
        assert.equal(res["Cache-Control"], "no-store");
        return res;
      };
      for (const method of ["HEAD", "GET"]) {
        const res = await call(method, async () => video);
        assert.equal(res.code, 302);
        assert.equal(res.Location, watchUrl(video));
      }
      for (const load of [async () => ({videoId: "bad?query"}),
        async () => Promise.reject(new Error())]) {
        assert.equal((await call("GET", load)).Location,
            "https://www.youtube.com/playlist?list=" + playlist);
      }
      assert.equal((await call("POST", async () => video)).code, 405);
    });

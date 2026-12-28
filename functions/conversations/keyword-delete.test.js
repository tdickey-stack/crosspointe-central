import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createKeywordSetup} from "./keyword-create.js";
import {createKeywordLink} from "./keyword-activity.js";

const env = {KEYWORD_SMS_CREATION: "true",
  REPORTING_CLEARSTREAM_ACCOUNT_ID: "99"};
const number = "+14053744740";
const keyword = "LUNCH";
const review = {action: "reviewSmsDelete", keyword};
const create = {action: "createSms", keyword, confirm: keyword, revision: 1,
  shortenLink: true};
const remove = ({id, number, version}) => ({action: "deleteSms", keyword,
  confirm: keyword, id, number, version});

function response() {
  return {code: 200, set(key, value) {
    this[key] = value;
    return this;
  }, status(code) {
    this.code = code;
    return this;
  }, json(data) {
    this.body = data;
    return this;
  }, end() {}};
}

function fixture(db) {
  const state = {allowed: true, calls: [], texts: [], deletes: 0, next: 17};
  const fetchImpl = async (url, init) => {
    state.calls.push(init.method);
    assert.ok(url.startsWith("https://api.getclearstream.com/v1/"));
    if (url.includes("keywords?")) {
      const data = state.item ? [state.item] : [];
      return Response.json({data, count: data.length, total: data.length,
        current_page: 1, pages: 1});
    }
    if (url.endsWith("/numbers")) {
      return Response.json({data: [{number, default: true,
        type: "longcode", can_send_texts: true}]});
    }
    if (init.method === "POST") {
      const reply = JSON.parse(init.body);
      state.texts.push(reply.autoresponse_body);
      state.item = {name: keyword, id: state.next++, longcode: number,
        opt_in: {enabled: false}, workflow: {header: reply.autoresponse_header,
          steps: [{action: {type: "autoresponse", text: reply.autoresponse_body,
            setting: "ALWAYS"}}]}};
      return Response.json({data: state.item});
    }
    assert.ok(url.endsWith("/keywords/" + state.item.id));
    if (init.method === "DELETE") {
      state.deletes++;
      if (state.timeout) throw Error("Timed out");
      state.item = null;
      return Response.json({deleted: true, name: keyword});
    }
    if (state.revoke) state.allowed = false;
    return Response.json({data: state.item});
  };
  const handle = createKeywordSetup({db, env, fetchImpl,
    authorize: async () => state.allowed, apiKey: () => "fixture"});
  state.run = async (body, code = 200) => {
    const res = response();
    await handle({method: "POST", body}, res);
    assert.equal(res.code, code, JSON.stringify(res.body));
    return res.body;
  };
  return state;
}

test("delete and review reject unauthorized or malformed requests",
    async () => {
      const f = fixture({});
      const request = remove({id: 17, number, version: "v".repeat(43)});
      f.allowed = false;
      await f.run(review, 403);
      await f.run(request, 403);
      f.allowed = true;
      await f.run({...review, keyword: "../"}, 400);
      await f.run({...request, confirm: "DINNER"}, 400);
      await f.run({...request, action: "reviewSmsDelete"}, 400);
      await f.run({...request, deleteWorkflow: true}, 400);
      assert.deepEqual(f.calls, []);
    });

const local = /^127\.0\.0\.1:\d+$/.test(
    process.env.FIRESTORE_EMULATOR_HOST || "");
test("confirmed deletion affects one number and reuse keeps old SMS links",
    {skip: !local}, async (t) => {
      const {initializeApp, deleteApp} = await import("firebase-admin/app");
      const {getFirestore} = await import("firebase-admin/firestore");
      const app = initializeApp({projectId: "demo-sms-" +
        randomUUID().slice(0, 8)}, randomUUID());
      const db = getFirestore(app);
      t.after(async () => {
        await db.terminate();
        await deleteApp(app);
      });
      const f = fixture(db);
      const ref = db.collection("centralSocialWorkflows").doc(keyword);
      const claim = db.collection("centralKeywordSmsSetups").doc(keyword);
      const form = {keyword, revision: 1, kind: "form", active: true,
        message: "Join us for lunch!",
        url: "https://crosspointetv.churchcenter.com/people/forms/123"};
      await ref.set(form);
      await f.run(create);
      const {choices} = await f.run(review);
      assert.equal(choices.length, 1);
      assert.deepEqual(choices[0].steps, ["autoresponse"]);
      assert.equal(choices[0].number, number);
      const request = remove(choices[0]);
      await f.run({...request, number: "+15555555555"}, 409);
      f.revoke = true;
      await f.run(request, 403);
      assert.equal(f.deletes, 0);
      f.allowed = true;
      f.revoke = false;
      assert.deepEqual(await f.run(request),
          {status: "deleted", keyword, id: 17});
      assert.equal(f.deletes, 1);
      assert.deepEqual((await ref.get()).data(), form);
      assert.equal((await claim.get()).data().status, "deleted");
      await f.run(create, 409);
      const updated = {...form, url: form.url + "4", revision: 2};
      await ref.set(updated);
      await f.run({...create, revision: 2});
      assert.equal(f.texts.length, 2);
      assert.notEqual(f.texts[0], f.texts[1]);
      for (const [i, target] of [form.url, updated.url].entries()) {
        const res = response();
        const link = f.texts[i].split(" ").pop();
        await createKeywordLink(db)({method: "GET",
          path: new URL(link).pathname}, res);
        assert.equal(res.Location, target);
      }
      const second = remove((await f.run(review)).choices[0]);
      f.timeout = true;
      assert.equal((await f.run(second, 503)).status, "verify-manually");
      await f.run(second, 409);
      assert.equal(f.deletes, 2);
      assert.equal((await claim.get()).data().status, "verified");
    });

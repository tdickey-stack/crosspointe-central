import assert from "node:assert/strict";
import test from "node:test";

import {createPrintModeHandler} from "./function.js";

test("Print Mode rejects unsupported methods before auth", async () => {
  const response = createResponse_();
  const handler = createPrintModeHandler({});

  await handler({method: "DELETE", headers: {}}, response);

  assert.equal(response.statusCode, 405);
  assert.deepEqual(response.body, {error: "Method not allowed."});
});

test("Print Mode GET preserves Firestore paths and response", async () => {
  const requestedPaths = [];
  const firestore = {
    doc: (path) => {
      requestedPaths.push(path);
      if (path === "centralAdmin/root/users/user-1") {
        return {
          get: async () => createSnapshot_({
            active: true,
            pageAccess: {bulletin: "view"},
            displayName: "Print User",
          }),
        };
      }
      if (path === "centralAdmin/root/public/bulletinMode") {
        return {
          get: async () => createSnapshot_(null),
        };
      }
      throw new Error("Unexpected document path: " + path);
    },
  };
  const response = createResponse_();
  const handler = createPrintModeHandler({
    admin: createAdmin_(),
    firestore,
    allowedAdminEmails: [],
    allowedAdminEmailDomains: ["crosspointe.tv"],
    getFirestoreRoomRulesOverride: async () => ({
      shouldOverride: false,
      items: [],
    }),
    getFirestoreCampaignsOverride: async () => ({
      shouldOverride: true,
      items: [{id: "campaign-1"}],
    }),
    getFirestoreServeNeedsOverride: async () => ({
      shouldOverride: true,
      items: [{id: "serve-1"}],
    }),
    getDefaultRoomRules: () => [{id: "default-room-rule"}],
    planningCenter: {
      getCached: async (roomRules) => {
        assert.deepEqual(roomRules, [{id: "default-room-rule"}]);
        return {
          data: {
            events: {today: [], upcoming: []},
            featuredEvent: null,
          },
          status: "cached",
          fetchedAtMs: 123,
        };
      },
    },
  });

  await handler({
    method: "GET",
    headers: {authorization: "Bearer valid-token"},
    query: {},
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["Cache-Control"], "no-store");
  assert.equal(response.body.ok, true);
  assert.deepEqual(response.body.events, {today: [], upcoming: []});
  assert.deepEqual(response.body.content.campaigns, [{id: "campaign-1"}]);
  assert.deepEqual(response.body.content.serveNeeds, [{id: "serve-1"}]);
  assert.deepEqual(response.body.sync, {
    status: "cached",
    fetchedAtMs: 123,
  });
  assert.equal(response.body.config.bulletinLayout, "classic");
  assert.deepEqual(requestedPaths, [
    "centralAdmin/root/users/user-1",
    "centralAdmin/root/public/bulletinMode",
  ]);
});

test("Print Mode POST preserves settings and audit write paths", async () => {
  const documentWrites = [];
  const auditWrites = [];
  const firestore = {
    doc: (path) => {
      if (path === "centralAdmin/root/users/user-1") {
        return {
          get: async () => createSnapshot_({
            active: true,
            pageAccess: {settings: "admin"},
            displayName: "Print User",
          }),
        };
      }
      if (path === "centralAdmin/root/public/bulletinMode") {
        return {
          set: async (value) => documentWrites.push({path, value}),
        };
      }
      throw new Error("Unexpected document path: " + path);
    },
    collection: (path) => ({
      add: async (value) => auditWrites.push({path, value}),
    }),
  };
  const response = createResponse_();
  const admin = createAdmin_();
  const handler = createPrintModeHandler({
    admin,
    firestore,
    allowedAdminEmails: [],
    allowedAdminEmailDomains: ["crosspointe.tv"],
  });

  await handler({
    method: "POST",
    headers: {authorization: "Bearer valid-token"},
    body: {
      serviceDate: "2026-07-26",
      printFormat: "full-page",
      bulletinLayout: "scannable",
      layout3: null,
      giving: {enabled: true},
      showCutLine: true,
      campaignDescriptionOverrides: [{
        id: "campaign-1",
        description: "Short campaign copy.",
      }],
      serveNeedDescriptionOverrides: [{
        id: "serve-1",
        description: "",
      }],
      events: [{id: "event-1", title: "Event"}],
    },
  }, response);

  assert.equal(response.statusCode, 200);
  assert.equal(documentWrites.length, 1);
  assert.equal(
      documentWrites[0].path,
      "centralAdmin/root/public/bulletinMode",
  );
  assert.equal(documentWrites[0].value.serviceDate, "2026-07-26");
  assert.equal(documentWrites[0].value.bulletinLayout, "scannable");
  assert.equal(documentWrites[0].value.showCutLine, true);
  assert.equal(response.body.config.bulletinLayout, "scannable");
  assert.deepEqual(documentWrites[0].value.campaignDescriptionOverrides, [{
    id: "campaign-1",
    description: "Short campaign copy.",
  }]);
  assert.deepEqual(documentWrites[0].value.serveNeedDescriptionOverrides, [{
    id: "serve-1",
    description: "",
  }]);
  assert.equal(documentWrites[0].value.updatedByUid, "user-1");
  assert.equal(
      documentWrites[0].value.updatedByEmail,
      "person@crosspointe.tv",
  );
  assert.deepEqual(
      documentWrites[0].value.updatedAt,
      {serverTimestamp: true},
  );
  assert.equal(auditWrites.length, 1);
  assert.equal(auditWrites[0].path, "centralAdmin/root/auditLog");
  assert.equal(auditWrites[0].value.action, "saveBulletinMode");
  assert.equal(auditWrites[0].value.itemCount, 1);
});

test("GET and POST preserve selections regardless of custom size", async () => {
  const saved = {
    bulletinLayout: "scannable",
    campaignIds: ["campaign-1", "campaign-2"],
    serveNeedIds: ["serve-1", "serve-2"],
    fallbackBlocks: [{
      id: "compact",
      title: "Compact",
      size: 1,
      includeOnFront: true,
    }],
  };
  const writes = [];
  const handler = createPrintModeHandler({
    admin: createAdmin_(),
    firestore: {
      doc: (path) => ({
        get: async () => createSnapshot_(
            path === "centralAdmin/root/users/user-1" ?
              {active: true, pageAccess: {bulletin: "admin"}} : saved,
        ),
        set: async (value) => writes.push(value),
      }),
      collection: () => ({add: async () => {}}),
      runTransaction: runTransaction_,
    },
    allowedAdminEmailDomains: ["crosspointe.tv"],
    getFirestoreRoomRulesOverride: async () => ({shouldOverride: false}),
    getFirestoreCampaignsOverride: async () => ({shouldOverride: false}),
    getFirestoreServeNeedsOverride: async () => ({shouldOverride: false}),
    getDefaultRoomRules: () => [],
    planningCenter: {
      getCached: async () => ({
        data: {events: [], featuredEvent: null},
        status: "cached",
        fetchedAtMs: 123,
      }),
    },
  });
  const response = createResponse_();
  await handler({
    method: "GET",
    headers: {authorization: "Bearer valid-token"},
  }, response);

  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.body.config.campaignIds, saved.campaignIds);
  assert.deepEqual(response.body.config.serveNeedIds, saved.serveNeedIds);
  assert.equal(response.body.config.fallbackBlocks[0].includeOnFront, true);
  assert.equal(writes.length, 0);

  const postResponse = createResponse_();
  await handler({
    method: "POST",
    headers: {authorization: "Bearer valid-token"},
    body: saved,
  }, postResponse);

  assert.equal(postResponse.statusCode, 200);
  assert.equal(writes.length, 1);
  assert.deepEqual(writes[0].campaignIds, saved.campaignIds);
  assert.deepEqual(writes[0].serveNeedIds, saved.serveNeedIds);
  assert.equal(writes[0].fallbackBlocks[0].includeOnFront, true);
});

test("Print Mode POST preserves fields omitted by stale clients", async (t) => {
  const existingLayout3 = {items: [
    {key: "campaign:campaign-1", side: "front", size: 2},
    {key: "event:event-1", side: "back", size: 1},
  ]};
  const cases = [
    {
      name: "omitted Layout 3 arrangement",
      body: {serviceDate: "2026-07-26", bulletinLayout: "classic"},
      expectedBulletinLayout: "classic",
      expectedLayout3: existingLayout3,
    },
    {
      name: "explicit null Layout 3 arrangement",
      body: {serviceDate: "2026-07-26", layout3: null},
      expectedBulletinLayout: "readable",
      expectedLayout3: null,
    },
    {
      name: "both migration-sensitive fields omitted",
      body: {serviceDate: "2026-07-26"},
      expectedBulletinLayout: "readable",
      expectedLayout3: existingLayout3,
    },
  ];

  for (const scenario of cases) {
    await t.test(scenario.name, async () => {
      const documentWrites = [];
      let settingsReads = 0;
      const firestore = {
        doc: (path) => {
          if (path === "centralAdmin/root/users/user-1") {
            return {
              get: async () => createSnapshot_({
                active: true,
                pageAccess: {settings: "admin"},
              }),
            };
          }
          if (path === "centralAdmin/root/public/bulletinMode") {
            return {
              get: async () => {
                settingsReads += 1;
                return createSnapshot_({
                  bulletinLayout: "readable",
                  layout3: existingLayout3,
                });
              },
              set: async (value) => documentWrites.push(value),
            };
          }
          throw new Error("Unexpected document path: " + path);
        },
        collection: () => ({
          add: async () => {},
        }),
        runTransaction: runTransaction_,
      };
      const response = createResponse_();
      const handler = createPrintModeHandler({
        admin: createAdmin_(),
        firestore,
        allowedAdminEmails: [],
        allowedAdminEmailDomains: ["crosspointe.tv"],
      });

      await handler({
        method: "POST",
        headers: {authorization: "Bearer valid-token"},
        body: scenario.body,
      }, response);

      assert.equal(response.statusCode, 200);
      assert.equal(settingsReads, 1);
      assert.equal(documentWrites.length, 1);
      assert.equal(
          documentWrites[0].bulletinLayout,
          scenario.expectedBulletinLayout,
      );
      assert.deepEqual(
          documentWrites[0].layout3,
          scenario.expectedLayout3,
      );
      assert.equal(
          response.body.config.bulletinLayout,
          scenario.expectedBulletinLayout,
      );
      assert.deepEqual(
          response.body.config.layout3,
          scenario.expectedLayout3,
      );
    });
  }
});

test("POST respects Generosity across client versions", async (t) => {
  const amounts = {
    monthlyBudget: 100,
    monthToDateGiving: 200,
    annualBudget: 300,
    yearToDateGiving: 400,
  };
  for (const [name, enabled, expected, expectedReads] of [
    ["omitted", undefined, false, 1],
    ["non-boolean", "false", false, 1],
    ["explicitly enabled", true, true, 0],
    ["explicitly disabled", false, false, 0],
  ]) {
    await t.test(name, async () => {
      let reads = 0;
      let written;
      const firestore = {
        doc: (path) => path === "centralAdmin/root/users/user-1" ? {
          get: async () => createSnapshot_({
            active: true, pageAccess: {settings: "admin"},
          }),
        } : {
          get: async () => {
            reads += 1;
            return createSnapshot_({giving: {enabled: false}});
          },
          set: async (value) => {
            written = value;
          },
        },
        collection: () => ({add: async () => {}}),
        runTransaction: runTransaction_,
      };
      const handler = createPrintModeHandler({
        admin: createAdmin_(), firestore, allowedAdminEmails: [],
        allowedAdminEmailDomains: ["crosspointe.tv"],
      });
      const response = createResponse_();
      await handler({
        method: "POST", headers: {authorization: "Bearer valid-token"},
        body: {
          bulletinLayout: "classic", layout3: null,
          giving: {...amounts, enabled},
        },
      }, response);
      assert.equal(response.statusCode, 200);
      assert.equal(reads, expectedReads);
      assert.deepEqual(written.giving, {...amounts, enabled: expected});
      assert.deepEqual(response.body.config.giving, written.giving);
    });
  }
});

test("POST retries preservation using the latest snapshot", async () => {
  let attempts = 0;
  let committed;
  const settingsRef = {};
  const firestore = {
    doc: (path) => path === "centralAdmin/root/users/user-1" ? {
      get: async () => createSnapshot_({
        active: true, pageAccess: {settings: "admin"},
      }),
    } : settingsRef,
    collection: () => ({add: async () => {}}),
    runTransaction: async (callback) => {
      let result;
      for (const enabled of [true, false]) {
        attempts += 1;
        let pending;
        result = await callback({
          get: async (ref) => {
            assert.equal(ref, settingsRef);
            return createSnapshot_({giving: {enabled}});
          },
          set: (ref, value) => {
            assert.equal(ref, settingsRef);
            pending = value;
          },
        });
        if (attempts === 2) committed = pending;
      }
      return result;
    },
  };
  const response = createResponse_();
  const handler = createPrintModeHandler({
    admin: createAdmin_(), firestore, allowedAdminEmails: [],
    allowedAdminEmailDomains: ["crosspointe.tv"],
  });
  await handler({
    method: "POST", headers: {authorization: "Bearer valid-token"},
    body: {
      bulletinLayout: "classic", layout3: null,
      giving: {monthlyBudget: 100},
    },
  }, response);
  assert.equal(response.statusCode, 200);
  assert.equal(attempts, 2);
  assert.equal(committed.giving.enabled, false);
  assert.equal(committed.giving.monthlyBudget, 100);
  assert.deepEqual(response.body.config.giving, committed.giving);
});

async function runTransaction_(callback) {
  return callback({
    get: (ref) => ref.get(),
    set: (ref, value) => ref.set(value),
  });
}

function createAdmin_() {
  return {
    auth: () => ({
      verifyIdToken: async () => ({
        uid: "user-1",
        email: "person@crosspointe.tv",
        name: "Print User",
      }),
    }),
    firestore: {
      FieldValue: {
        serverTimestamp: () => ({serverTimestamp: true}),
      },
    },
  };
}

function createSnapshot_(data) {
  const value = data && typeof data === "object" ? data : null;
  return {
    exists: !!value,
    data: () => value,
    get: (key) => value && value[key],
  };
}

function createResponse_() {
  return {
    statusCode: 0,
    body: null,
    headers: {},
    set(key, value) {
      this.headers[key] = value;
      return this;
    },
    status(value) {
      this.statusCode = value;
      return this;
    },
    json(value) {
      this.body = value;
      return this;
    },
  };
}

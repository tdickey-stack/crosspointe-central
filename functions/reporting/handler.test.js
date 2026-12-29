/* eslint-disable require-jsdoc, max-len */

import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";

import {createReportingHandler} from "./handler.js";
import {MAX_SAVE_ENTRIES, STEWARDSHIP_BOARD, WHOLE_CHURCH_BOARD} from "./model.js";
import {MemoryReportingFirestore} from "./testing/memory-firestore.js";

const profilePath = "centralAdmin/root/users/";
const metricPath = "centralReportingMetrics/";
const observationPath = "centralReportingObservations/";
const sunday = "2026-11-29";

function fixture(handlerOptions = {}) {
  const profiles = {
    admin: {reporting: "admin", scoreboard: "view", reportingFinance: "admin"},
    editor: {reporting: "edit", reportingFinance: "view"},
    viewer: {scoreboard: "view"},
    denied: {settings: "admin", reportingFinance: "admin"},
    inactive: {reporting: "admin"},
    unverified: {reporting: "admin"},
    mismatch: {reporting: "admin"},
  };
  const firestore = new MemoryReportingFirestore(Object.fromEntries(
      Object.entries(profiles).map(([uid, pageAccess]) => [
        profilePath + uid, {
          active: uid !== "inactive",
          email: uid + "@example.test",
          pageAccess,
        },
      ]),
  ));
  const auth = {
    async verifyIdToken(token, checkRevoked) {
      assert.equal(checkRevoked, true);
      if (token === "revoked") throw new Error("Revoked token");
      return {
        uid: token,
        email: (token === "mismatch" ? "other" : token) + "@example.test",
        email_verified: token !== "unverified",
      };
    },
  };
  const handler = createReportingHandler({firestore, auth, ...handlerOptions});
  async function request(token, {method = "GET", year = "2026", body, origin} = {}) {
    const result = {headers: {}};
    await handler({
      headers: token ? {authorization: "Bearer " + token, origin} : {},
      method, query: {year}, body,
    }, {
      set(key, value) {
        result.headers[key] = value;
        return this;
      },
      status(status) {
        result.status = status;
        return this;
      },
      json(value) {
        result.body = value;
        return this;
      },
    });
    return result;
  }
  const post = (token, body) => request(token, {method: "POST", body});
  const save = (token, ...entries) => post(token, {action: "save", entries});
  return {firestore, request, post, save};
}

function row(metricId, value, options = {}) {
  return {metricId, value, date: sunday, source: "Manual",
    expectedRevision: 0, ...options};
}

const customMetric = {
  name: "Volunteer check-ins",
  ministry: "Student Ministry",
  cadence: "weekly",
  unit: "count",
  boards: ["student ministry", "whole church", "Student Ministry"],
  featured: false,
};

test("requires a verified, active Central account with workspace access", async () => {
  const {request, save} = fixture();

  for (const token of [undefined, "revoked"]) {
    assert.equal((await request(token)).status, 401);
  }
  for (const token of ["denied", "inactive", "unverified", "mismatch", "absent"]) {
    assert.equal((await request(token)).status, 403);
  }

  const viewer = await request("viewer");
  assert.equal(viewer.status, 200);
  assert.equal(viewer.headers["Cache-Control"], "no-store");
  assert.deepEqual(viewer.body.observations, []);
  assert.deepEqual(viewer.body.access, {
    view: true, reportingView: false, scoreboardView: true,
    edit: false, finance: false, financeEdit: false, manage: false,
  });
  assert.equal((await save("viewer", row("first-service", 1))).status, 403);
  assert.equal((await request("viewer", {year: "2026,2027"})).status, 400);
  const method = await request("viewer", {method: "PATCH"});
  assert.equal(method.status, 405);
  assert.equal(method.headers.Allow, "GET, POST");
});

test("derives attendance only when components exist on the same Sunday", async () => {
  const {request, save, firestore} = fixture();

  const begun = await save("editor", row("first-service", 0),
      row("second-service", 132),
      row("children", 3, {date: "2026-11-22"}),
      row("baptisms", 53, {date: "2026-12-04"}),
      row("first-service", 8, {date: "2025-11-30"}));
  assert.deepEqual(begun.body, {added: 5, changed: 0, skipped: 0});
  const first = (await request("viewer")).body;
  assert.equal(first.observations.some((item) => item.metricId === "total-sunday"), false);
  assert.deepEqual(first.observations.find((item) => item.metricId === "combined-worship"),
      {metricId: "combined-worship", date: sunday, value: 132,
        source: "Calculated", revision: 0});
  assert.equal(first.observations.find((item) => item.metricId === "baptisms").value, 53);
  assert.equal(first.observations.some((item) => item.date.startsWith("2025")), false);

  assert.equal((await save("editor", row("children", 12))).status, 200);
  const complete = (await request("viewer")).body.observations;
  assert.equal(complete.find((item) => item.metricId === "total-sunday").value, 144);
  for (const id of ["combined-worship", "total-sunday"]) {
    assert.equal((await save("editor", row(id, 300))).status, 400);
    assert.equal(firestore.records.has(observationPath + id + "_" + sunday), false);
  }
});

test("enforces finance read and write grants on definitions and observations", async () => {
  const {request, save, firestore} = fixture();
  const money = row("offering-ytd", 892.31);

  const forbidden = await save("editor", row("first-service", 4), money);
  assert.equal(forbidden.status, 403);
  assert.equal(forbidden.body.code, "reporting-finance-required");
  assert.equal(firestore.records.has(observationPath + "first-service_" + sunday), false);
  assert.equal((await save("admin", money, row("offering", -12.4))).status, 200);

  const viewer = (await request("viewer")).body;
  assert.equal(viewer.metrics.some((metric) => metric.boards.includes(STEWARDSHIP_BOARD)), false);
  assert.deepEqual(viewer.observations, []);
  const editor = (await request("editor")).body;
  assert.equal(editor.access.finance, true);
  assert.equal(editor.access.financeEdit, false);
  assert.equal(editor.observations.find((record) => record.metricId === "offering-ytd").value, 892.31);
  assert.equal(editor.observations.find((record) => record.metricId === "offering").value, -12.4);
  const offering = editor.metrics.find(({id}) => id === "offering");
  assert.equal(offering.name, "Weekly Giving");
  assert.equal(offering.featured, true);
  assert.deepEqual(offering.boards, [WHOLE_CHURCH_BOARD, STEWARDSHIP_BOARD]);
});

test("promotes legacy board labels without changing stored metric placements or readings", async () => {
  const {request, post, save, firestore} = fixture();
  const legacyOffering = {
    name: "Weekly Offering", ministry: "Finance", boards: ["Finance"],
    featured: false, revision: 3,
  };
  firestore.records.set(metricPath + "offering", legacyOffering);
  assert.equal((await save("admin", row("offering", 16, {source: "Prior report"}))).status, 200);

  const name = "Donor visits";
  const digest = createHash("sha256").update(JSON.stringify(["finance", name.toLowerCase()])).digest("hex");
  const id = "custom-" + digest.slice(0, 32);
  firestore.records.set(metricPath + id, {
    ...customMetric, id, name, ministry: "Finance",
    boards: ["Finance", "Stewardship", WHOLE_CHURCH_BOARD], revision: 1,
  });
  assert.equal((await save("admin", row(id, 3))).status, 200);

  const viewer = (await request("viewer")).body;
  assert.equal(viewer.metrics.some((metric) => metric.id === id), false);
  assert.deepEqual(viewer.observations, []);
  const {metrics, observations} = (await request("editor")).body;
  assert.deepEqual(metrics.find(({id}) => id === "offering"), {
    ...legacyOffering, id: "offering", name: "Weekly Giving",
    ministry: STEWARDSHIP_BOARD, boards: [STEWARDSHIP_BOARD],
    cadence: "weekly", unit: "currency",
  });
  const legacyCustom = metrics.find((metric) => metric.id === id);
  assert.equal(legacyCustom.ministry, STEWARDSHIP_BOARD);
  assert.deepEqual(legacyCustom.boards, [STEWARDSHIP_BOARD, WHOLE_CHURCH_BOARD]);
  assert.equal(observations.find(({metricId}) => metricId === id).value, 3);
  assert.deepEqual(observations.find(({metricId}) => metricId === "offering"), {
    metricId: "offering", date: sunday, value: 16, source: "Prior report", revision: 1,
  });
  assert.deepEqual(firestore.records.get(metricPath + "offering"), legacyOffering);

  for (const duplicateName of [name, "Weekly Offering", "Weekly Giving"]) {
    const response = await post("admin", {
      action: "metric",
      metric: {...customMetric, ministry: STEWARDSHIP_BOARD, name: duplicateName},
    });
    assert.equal(response.status, 409);
  }
});

test("keeps idempotent source history and atomically rejects stale corrections", async () => {
  const {save, firestore} = fixture();
  const id = observationPath + "first-service_" + sunday;
  assert.equal((await save("editor", row("first-service", 7))).status, 200);
  const reimport = await save("editor", row("first-service", 7, {source: "Archive"}));
  assert.deepEqual(reimport.body, {added: 0, changed: 0, skipped: 1});
  assert.equal(firestore.records.get(id).source, "Manual");
  assert.equal(firestore.records.has(id + "/history/2"), false);

  const correction = row("first-service", 8, {source: "Checked tally", expectedRevision: 1});
  assert.deepEqual((await save("editor", correction)).body, {added: 0, changed: 1, skipped: 0});
  assert.equal(firestore.records.get(id + "/history/1").value, 7);
  assert.equal(firestore.records.get(id + "/history/2").value, 8);
  assert.equal(firestore.records.get(id + "/history/2").updatedByUid, "editor");

  const stale = await save("editor", row("second-service", 25), {...correction, value: 9});
  assert.equal(stale.status, 409);
  assert.deepEqual(stale.body.details, {metricId: "first-service", date: sunday, revision: 2});
  assert.equal(firestore.records.has(observationPath + "second-service_" + sunday), false);
  assert.equal(firestore.records.get(id).value, 8);

  const responses = await Promise.all([10, 11].map((value) =>
    save("editor", row("first-service", value, {expectedRevision: 2}))));
  assert.deepEqual(responses.map((result) => result.status).sort(), [200, 409]);
  assert.equal(firestore.records.get(id).revision, 3);
  assert.ok(firestore.retries > 0);
});

test("validates dates, values, and batch bounds before writing", async () => {
  const {save, firestore} = fixture();
  const invalid = [
    [row("first-service", 1.5)],
    [row("first-service", -1)],
    [row("first-service", "1")],
    [row("first-service", 1, {date: "2026-11-28"})],
    [row("baptisms", 1, {date: "2026-02-29"})],
    [row("first-service", 1, {expectedRevision: undefined})],
    [row("first-service", 1, {source: ""})],
    [row("offering", 1.005)],
    [row("unknown", 1)],
    [row("first-service", 1), row("first-service", 2)],
    Array.from({length: MAX_SAVE_ENTRIES + 1}, () => row("baptisms", 1)),
  ];

  for (const batch of invalid) {
    assert.equal((await save("admin", ...batch)).status, 400, JSON.stringify(batch[0]));
  }
  assert.equal([...firestore.records.keys()].some((key) => key.startsWith(observationPath)), false);
});

test("uses deterministic custom metric identity and manages board placement by revision", async () => {
  const {request, post, save} = fixture();
  const create = (token, metric = customMetric) => post(token, {action: "metric", metric});
  assert.equal((await create("editor")).status, 403);
  assert.equal((await create("admin", {...customMetric, cadence: "daily"})).status, 400);
  const coachOnly = await create("admin", {
    name: "Volunteer follow-ups", ministry: "Groups", cadence: "weekly", unit: "count",
  });
  assert.equal(coachOnly.status, 200);
  assert.equal(coachOnly.body.metric.featured, false);
  assert.deepEqual(coachOnly.body.metric.boards, []);
  const first = await create("admin", {...customMetric, id: "baptisms", derived: true});
  assert.equal(first.status, 200);
  const {metric} = first.body;
  assert.match(metric.id, /^custom-/);
  assert.equal(metric.derived, undefined);
  assert.deepEqual(metric.boards, ["student ministry", WHOLE_CHURCH_BOARD]);
  assert.equal((await create("admin", {
    ...customMetric, name: "VOLUNTEER  CHECK-INS", ministry: "student ministry",
  })).status, 409);
  assert.notEqual((await create("admin", {
    ...customMetric, ministry: "Guest Services", boards: [],
  })).body.metric.id, metric.id);
  assert.equal((await save("editor", row(metric.id, 17, {date: "2026-12-02"}))).status, 200);

  const placement = (id, options) => post("admin", {
    action: "placement", metricId: id, featured: true,
    boards: [WHOLE_CHURCH_BOARD], expectedRevision: 1, ...options,
  });
  assert.equal((await placement(metric.id)).body.metric.revision, 2);
  assert.equal((await placement(metric.id, {featured: false})).status, 409);
  const builtin = await placement("first-service", {
    expectedRevision: 0, boards: ["Worship"],
  });
  assert.equal(builtin.body.metric.revision, 1);
  const items = (await request("viewer")).body.metrics;
  assert.deepEqual(items.find((item) => item.id === "first-service").boards, ["Worship"]);
});

test("retains finance protection after a metric is removed from the Stewardship board", async () => {
  const {request, post, save} = fixture();
  const create = await post("admin", {
    action: "metric", metric: {...customMetric, boards: ["finance"]},
  });
  assert.equal(create.status, 200);
  assert.deepEqual(create.body.metric.boards, [STEWARDSHIP_BOARD]);
  const {id} = create.body.metric;
  assert.equal((await save("admin", row(id, 5))).status, 200);
  const moved = await post("admin", {
    action: "placement", metricId: id,
    featured: true, boards: ["Whole Church"], expectedRevision: 1,
  });
  assert.equal(moved.status, 200);
  assert.equal(moved.body.metric.finance, true);
  const viewer = (await request("viewer")).body;
  assert.equal(viewer.metrics.some((metric) => metric.id === id), false);
  assert.equal(viewer.observations.some((record) => record.metricId === id), false);
});

test("ministry leaders feature their own measures independently while history and restricted measures stay protected", async () => {
  const {firestore, post, request, save} = fixture();
  const profile = firestore.records.get(profilePath + "editor");
  profile.pageAccess.scoreboard = "edit";
  profile.scoreboardMinistries = ["groups", "Stewardship"];
  const change = (uid, opts = {}) => post(uid, {action: "features", metricId: "group-memberships",
    expectedRevision: 0, ministry: false, church: true, ...opts});
  assert.equal((await change("viewer")).status, 403);
  assert.equal((await change("editor", {metricId: "first-service"})).status, 403);
  assert.equal((await change("editor", {metricId: "offering"})).status, 403);
  assert.equal((await change("editor", {church: "true"})).status, 400);
  assert.equal((await save("editor", row("group-memberships", 72))).status, 200);
  const first = await change("editor");
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.metric.scoreboardFeatures, {ministry: false, church: true});
  assert.equal((await change("editor")).body.metric.revision, 1);
  assert.equal((await change("editor", {ministry: true})).status, 409);
  assert.equal((await change("editor", {expectedRevision: 1, church: false})).status, 200);
  const report = (await request("viewer")).body;
  assert.deepEqual(report.metrics.find((m) => m.id === "group-memberships").scoreboardFeatures,
      {ministry: false, church: false});
  assert.equal(report.observations.find((r) => r.metricId === "group-memberships").value, 72);
  const legacy = await post("admin", {action: "placement", metricId: "group-memberships",
    expectedRevision: 2, featured: true, boards: ["Groups"]});
  assert.equal(legacy.status, 200);
  assert.ok(!legacy.body.metric.scoreboardFeatures);
});

test("creates an empty board, reserves its name and restricts setup to reporting admins", async () => {
  const {request, post} = fixture();
  const create = {action: "boardCreate", label: "  Guest   Services "};
  assert.equal((await post("viewer", create)).status, 403);
  const saved = await post("admin", create);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.board, {label: "Guest Services", revision: 1, explicit: true, items: []});
  assert.deepEqual((await request("viewer")).body.boardConfigs, [saved.body.board]);
  assert.equal((await post("admin", {...create, label: "Guest SERVICES"})).status, 409);
  assert.equal((await post("admin", {...create, label: "worship"})).status, 409);
});

test("persists permitted layout cells and protects finance visibility and concurrent edits", async () => {
  const {request, post} = fixture();
  const cell = {id: "panel:attendance", x: 0, y: 0, w: 4, h: 2};
  const financial = {id: "metric:offering", x: 4, y: 0, w: 2, h: 1};
  const layout = {action: "boardLayout", label: WHOLE_CHURCH_BOARD, expectedRevision: 0, items: [cell, financial]};
  assert.equal((await post("viewer", layout)).status, 403);
  const saved = await post("admin", layout);
  assert.equal(saved.status, 200);
  assert.deepEqual(saved.body.board.items, layout.items);
  assert.deepEqual((await request("viewer")).body.boardConfigs[0].items, [cell]);
  assert.equal((await post("admin", layout)).status, 409);
  for (const items of [[{...cell, x: 6}], [cell, cell], [{...cell, id: "metric:made-up"}]]) {
    assert.equal((await post("admin", {...layout, expectedRevision: 1, items})).status, 400);
  }
});

test("only reporting admins can list workflows and configure a verified source for a scoreboard", async () => {
  const record = {id: "123", type: "Workflow", attributes: {name: "Next steps", archived_at: null}};
  let calls = 0;
  const {post, request} = fixture({fetchWorkflowPage: async (href) => {
    calls++;
    return new URL(href).pathname.endsWith("/123") ? {data: record} :
      {data: [record], meta: {count: 1, total_count: 1}};
  }});
  const add = {action: "workflowTracking", workflowId: "123", outcome: "removed", ministry: "Connections"};
  for (const token of ["viewer", "editor"]) {
    assert.equal((await post(token, {action: "workflowOptions"})).status, 403);
    assert.equal((await post(token, add)).status, 403);
  }
  assert.equal(calls, 0);
  assert.deepEqual((await post("admin", {action: "workflowOptions"})).body.workflows, [{id: "123", name: "Next steps"}]);
  const response = await post("admin", add);
  assert.equal(response.status, 200);
  const {metric} = response.body;
  assert.equal(metric.featured, true);
  assert.equal(metric.workflowTracking.workflowName, "Next steps");
  assert.equal(metric.workflowTracking.outcome, "removed");
  assert.deepEqual(metric.boards, ["Connections"]);
  assert.equal((await post("admin", add)).status, 409);
  assert.equal((await post("admin", {...add, workflowId: "123/other"})).status, 400);
  assert.equal((await post("admin", {...add, outcome: "updated"})).status, 400);
  const paused = {action: "workflowTrackingEnabled", metricId: metric.id, expectedRevision: 1, enabled: false};
  assert.equal((await post("editor", paused)).status, 403);
  assert.equal((await post("admin", paused)).body.metric.workflowTracking.enabled, false);
  assert.equal((await request("admin")).body.metrics.find((m) => m.id === metric.id).workflowTracking.enabled, false);
});

test("observation notes and special markers survive imports and use revision checks", async () => {
  const {save, request} = fixture();
  assert.equal((await save("editor", row("first-service", 0, {
    source: "Imported", note: "  First line\nSecond line  ", special: true,
  }), row("second-service", 12), row("children", 3))).status, 200);
  const observations = (await request("viewer")).body.observations;
  let first = observations.find((item) => item.metricId === "first-service");
  assert.equal(first.value, 0);
  assert.equal(first.note, "First line\nSecond line");
  assert.equal(first.special, true);
  assert.equal(observations.find((item) => item.metricId === "total-sunday").value, 15);
  assert.equal((await save("editor", row("first-service", 0, {source: "Another import"}))).status, 200);
  assert.equal((await save("editor", row("first-service", 0, {
    expectedRevision: 1, source: "Manual", note: "Updated", special: false,
  }))).status, 200);
  first = (await request("viewer")).body.observations.find((item) => item.metricId === "first-service");
  assert.equal(first.revision, 2);
  assert.equal(first.source, "Imported");
  assert.equal(first.note, "Updated");
  assert.equal("special" in first, false);
  assert.equal((await save("editor", row("first-service", 0, {
    expectedRevision: 1, note: "Stale",
  }))).status, 409);
  assert.equal((await save("editor", row("first-service", 1, {
    expectedRevision: 2, source: "Correction",
  }))).status, 200);
  first = (await request("viewer")).body.observations.find((item) => item.metricId === "first-service");
  assert.equal(first.note, "Updated");
  assert.equal((await save("editor", row("first-service", 1, {
    expectedRevision: 3, note: "",
  }))).status, 200);
  first = (await request("viewer")).body.observations.find((item) => item.metricId === "first-service");
  assert.equal("note" in first, false);
  assert.equal("special" in first, false);
});

test("validates observation metadata and retains finance write restrictions", async () => {
  const {save, request} = fixture();
  for (const entry of [
    row("first-service", 1, {note: 3}),
    row("first-service", 1, {note: "x".repeat(1001)}),
    row("first-service", 1, {special: "true"}),
    row("children", 1, {special: true}),
    row("children", 1, {special: false}),
  ]) {
    assert.equal((await save("editor", entry)).status, 400);
  }
  assert.equal((await save("viewer", row("first-service", 1, {note: "note"}))).status, 403);
  assert.equal((await save("editor", row("offering", 1, {note: "note"}))).status, 403);
  assert.equal((await save("admin", row("offering", 1, {note: "restricted context"}))).status, 200);
  assert.doesNotMatch(JSON.stringify((await request("viewer")).body), /restricted context/);
  assert.equal((await request("editor")).body.observations[0].note, "restricted context");
});

test("special services support independent creation, editing, filtering and removal", async () => {
  const {post, request, save} = fixture();
  const id = "e9f2577f-091c-4b6a-9a01-3de451d3f901";
  const otherId = "e9f2577f-091c-4b6a-9a01-3de451d3f902";
  const priorId = "e9f2577f-091c-4b6a-9a01-3de451d3f903";
  const service = {id, expectedRevision: 0, date: sunday, name: "  Christmas Eve  ",
    time: "18:30", attendance: 0, note: "  Welcome\nEveryone  "};
  const write = (token, value) => post(token, {action: "service", service: value});
  assert.equal((await write("viewer", service)).status, 403);
  const created = await write("editor", service);
  assert.equal(created.status, 200);
  assert.equal(created.body.service.id, id);
  assert.equal(created.body.service.revision, 1);
  assert.equal(created.body.service.name, "Christmas Eve");
  assert.equal(created.body.service.attendance, 0);
  assert.equal((await write("editor", {...service, id: otherId, name: "Evening", time: ""})).status, 200);
  assert.equal((await write("editor", {...service, id: priorId, date: "2025-12-24"})).status, 200);
  assert.equal((await save("editor", row("first-service", 5), row("second-service", 6), row("children", 7))).status, 200);
  let report = (await request("viewer")).body;
  assert.equal(report.services.length, 2);
  assert.equal(report.observations.find((item) => item.metricId === "total-sunday").value, 18);
  const publicService = report.services.find((item) => item.id === id);
  assert.equal(publicService.note, "Welcome\nEveryone");
  assert.equal("updatedByUid" in publicService, false);
  assert.equal("createdByUid" in publicService, false);
  assert.equal((await request("viewer", {year: "2025"})).body.services.length, 1);
  const edited = await write("editor", {...service, expectedRevision: 1, attendance: 42});
  assert.equal(edited.status, 200);
  assert.equal(edited.body.service.revision, 2);
  assert.equal((await write("editor", {...service, expectedRevision: 1, attendance: 43})).status, 409);
  assert.equal((await write("editor", {id, expectedRevision: 2, removed: true})).status, 200);
  report = (await request("viewer")).body;
  assert.equal(report.services.some((item) => item.id === id), false);
  assert.equal(report.services.some((item) => item.id === otherId), true);
});

test("special service writes validate inputs and authorization", async () => {
  const {post} = fixture();
  const valid = {id: "e9f2577f-091c-4b6a-9a01-3de451d3f904", expectedRevision: 0,
    date: "2026-12-24", name: "Christmas", time: "", attendance: 100};
  const write = (service, token = "editor") => post(token, {action: "service", service});
  for (const changes of [
    {id: "bad"}, {expectedRevision: 1}, {date: "2026-02-30"}, {name: " "},
    {name: "x".repeat(81)}, {time: "24:00"}, {time: "6:30"},
    {attendance: -1}, {attendance: 1.5}, {attendance: "5"},
    {note: 1}, {note: "x".repeat(1001)},
  ]) {
    const response = await write({...valid, ...changes});
    assert.ok([400, 409].includes(response.status), JSON.stringify(changes));
  }
  assert.equal((await write(valid, "viewer")).status, 403);
  assert.equal((await write(valid)).status, 200);
});

test("active giving units use Stewardship permissions and allow dated zero snapshots", async () => {
  const {save, request} = fixture();
  const id = "active-donors";
  const reading = row(id, 0, {date: "2026-11-30"});
  assert.equal((await save("editor", reading)).status, 403);
  assert.equal((await save("admin", reading)).status, 200);
  assert.equal((await request("editor")).body.observations[0].value, 0);
  const publicView = (await request("viewer")).body;
  assert.ok(!publicView.metrics.some((metric) => metric.id === id));
  assert.deepEqual(publicView.observations, []);
});

test("only the designated reporting admin on Central can manage TikTok", async () => {
  const env = {};
  const {request, firestore} = fixture({env});
  const action = (uid, origin = "https://central.crosspointe.tv") => request(uid,
      {method: "POST", body: {action: "tiktok", operation: "status"}, origin});
  assert.equal((await request("admin")).body.tiktokAdmin, undefined);
  assert.equal((await action("admin")).status, 403);
  env.REPORTING_TIKTOK_ADMIN_UID = "viewer";
  assert.equal((await request("viewer")).body.tiktokAdmin, undefined);
  assert.equal((await action("viewer")).status, 403);
  assert.equal((await action("admin")).status, 403);
  env.REPORTING_TIKTOK_ADMIN_UID = "admin";
  assert.equal((await action("admin", "https://dev.example")).status, 403);
  assert.equal((await request("admin")).body.tiktokAdmin, true);
  assert.deepEqual((await action("admin")).body, {connected: false, mode: "off"});
  assert.equal(firestore.records.has("centralReportingIntegrations/tiktok"), false);
});

test("TikTok errors never return credentials to the reporting client", async () => {
  const {request} = fixture({env: {REPORTING_TIKTOK_ADMIN_UID: "admin"},
    tiktokOptions: {readSecret: async () => {
      throw new Error("private-credential");
    }}});
  const response = await request("admin", {origin: "https://central.crosspointe.tv",
    method: "POST", body: {action: "tiktok", operation: "start"}});
  assert.equal(response.status, 503);
  assert.doesNotMatch(JSON.stringify(response), /private-credential/);
});

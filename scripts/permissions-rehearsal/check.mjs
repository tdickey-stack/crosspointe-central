import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {createRequire} from "node:module";
import {initializeTestEnvironment} from "@firebase/rules-unit-testing";
import firebase from "firebase/compat/app";
import "firebase/compat/auth";
import "firebase/compat/firestore";
import {createPlannerStore} from "../../src/planner/persistence.js";
import {cloneStarterData} from "../../src/planner/seed-data.js";
import {keywordAccess} from "../../functions/conversations/keyword-analytics.js";
import {approvalActorFromClaims} from "../../functions/approvals/access.js";
import {canEditKeywords, getKeywordManagerPageAccess_} from "../../functions/conversations/keyword-access.js";
import {createReportingHandler} from "../../functions/reporting/handler.js";
import {canEditBoard} from "../../functions/reporting/board-model.js";
import {WHOLE_CHURCH_BOARD, STEWARDSHIP_BOARD} from "../../functions/reporting/model.js";
import {profiles, volunteers, managers, candidate} from "./profiles.mjs";
import team from "../../public/central-team.js";
import {updateUser, baselineRules, currentRules, promotion, annual, adminAccess, apiChecks,
  embedAccess, printAccess, emailPolicy, managedAccess, canPublishPreviewWithPermission_} from "./policy.mjs";

// Fail before initializing any SDK if the standalone emulators aren't present.
const projectId = "demo-central-roles";
const host = "127.0.0.1";
const port = 18129;
assert.equal(process.env.GCLOUD_PROJECT, projectId);
assert.equal(process.env.FIRESTORE_EMULATOR_HOST, host + ":" + port);
assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST, host + ":19129");
assert.equal(profiles.length, 10);
assert.equal(profiles.reduce((n, row) => n + Object.keys(row.pageAccess).length, 0), 217);

const requireApi = createRequire(new URL("../../functions/package.json", import.meta.url));
const {initializeApp, deleteApp} = requireApi("firebase-admin/app");
const {getAuth} = requireApi("firebase-admin/auth");
const {getFirestore, FieldValue} = requireApi("firebase-admin/firestore");
const app = initializeApp({projectId});
const auth = getAuth(app);
const store = getFirestore(app);
const reporting = createReportingHandler({firestore: store, auth});
const reviewAudit = [];
const api = apiChecks(store, auth, reviewAudit);
const adminMenu = adminAccess();
const profilePath = uid => "centralAdmin/root/users/" + uid;
const printDoc = "centralAdmin/root/public/bulletinMode";
const clients = new Map();
const stamp = () => firebase.firestore.FieldValue.serverTimestamp();
firebase.firestore.setLogLevel("silent");
let checks = 0;

async function signIn({uid, email}) {
  const password = randomUUID();
  await auth.createUser({uid, email, password, emailVerified: true});
  const client = firebase.initializeApp({projectId, apiKey: "demo-key"}, uid);
  client.auth().useEmulator("http://" + host + ":19129", {disableWarnings: true});
  const db = client.firestore();
  db.useEmulator(host, port);
  clients.set(uid, {client, db});
  const {user} = await client.auth().signInWithEmailAndPassword(email, password);
  const token = await user.getIdToken();
  const claims = await auth.verifyIdToken(token, true);
  assert.equal(claims.uid, uid);
  assert.equal(claims.email_verified, true);
  Object.assign(clients.get(uid), {claims, token});
}

async function loadRules(rules) {
  const env = await initializeTestEnvironment({projectId, firestore: {host, port, rules}});
  await env.cleanup();
}

async function seed(rows) {
  const batch = store.batch();
  for (const row of rows) batch.set(store.doc(profilePath(row.uid)), row);
  await batch.commit();
}

async function expectAccess(allowed, operation, label) {
  if (allowed) {
    try { await operation; } catch (e) { throw new Error(label + " unexpectedly denied", {cause: e}); }
  } else {
    await assert.rejects(operation, {code: "permission-denied"}, label + " should be denied");
  }
  checks++;
}

const requestFor = uid => ({headers: {authorization: "Bearer " + clients.get(uid).token}});

async function request(handler, uid, query, body) {
  const result = {};
  await handler({
    ...requestFor(uid), method: body ? "POST" : "GET", query, body,
  }, {
    set() { return this; },
    status(code) { result.status = code; return this; },
    json(data) { result.body = data; },
  });
  return result;
}
const report = (uid, body) => request(reporting, uid, {year: "2026"}, body);
const giving = date => ({action: "save", entries: [
  {metricId: "offering", date, value: 123.45, source: "Synthetic", expectedRevision: 0},
]});

async function checkReporting(uid, view, manage) {
  const {status, body} = await report(uid);
  assert.equal(status, view ? 200 : 403, uid + " reporting read " + (body.code || ""));
  if (view) {
    assert.ok(body.observations.some(row => row.metricId === "offering" && row.value === 123.45));
    assert.equal(body.access.scoreboardView, true);
    assert.equal(body.access.finance, true);
    for (const key of ["reportingView", "edit", "manage", "financeEdit"]) {
      assert.equal(body.access[key], manage, uid + " " + key);
    }
    for (const board of [WHOLE_CHURCH_BOARD, STEWARDSHIP_BOARD, "Worship"]) {
      assert.equal(canEditBoard(body.access, board), manage);
    }
  }
  if (!manage) {
    const write = await report(uid, giving("2026-10-11"));
    assert.equal(write.status, 403);
    assert.equal(write.body.code, "reporting-access-required");
    if (view) {
      for (const action of [
        {action: "boardCreate", label: "Test group"},
        {action: "boardLayout", label: WHOLE_CHURCH_BOARD, expectedRevision: 0,
          items: [{id: "metric:offering", x: 0, y: 0, w: 2, h: 1}]},
        {action: "features", metricId: "group-memberships", expectedRevision: 0, ministry: false, church: true},
      ]) assert.equal((await report(uid, action)).status, 403, action.action);
    }
  }
}

function playbook(uid) {
  return {schemaVersion: 1, level: 4, name: "Sample", campaignType: "standard",
    durationWeeks: 2, currentVersion: 1, active: true, description: "Test",
    updatedByUid: uid, createdAt: stamp(), updatedAt: stamp()};
}

function template(uid, id) {
  return {id, name: "Sample", level: 1, version: 1, meetingCount: 0, recoveryDays: 0,
    description: "Test", phases: {prep: ["Plan", "preparation", 0]},
    revision: 1, createdByUid: uid, updatedByUid: uid, createdAt: stamp(), updatedAt: stamp()};
}

async function planners(uid, phase, promo, calendar) {
  const {db} = clients.get(uid);
  const id = phase + "-" + uid;
  const check = (grant, op, action) => expectAccess(grant, op, id + " " + action);
  const get = path => db.doc(path).get({source: "server"});
  const editable = level => ["admin", "edit", "approve", "propose"].includes(level);
  for (const name of ["Campaigns", "Playbooks", "Requests"]) {
    await check(promo !== "none", get("centralPromotion" + name + "/sample"), name);
  }
  await check(editable(promo), db.doc("centralPromotionPlaybooks/" + id).set(playbook(uid)), "save promotion playbook");
  for (const name of ["Events", "Adjustments", "Templates", "Settings"]) {
    await check(calendar !== "none", get("centralAnnual" + name + "/workspace"), "annual " + name);
  }
  await check(editable(calendar), db.doc("centralAnnualTemplates/" + id).set(template(uid, id)), "save annual template");
}

const sections = ["hub", "quickLinks", "statusBanner", "thisSunday", "events",
  "resources", "nextSteps", "serveNeeds", "campaigns", "roomRules"];
function draft(key) {
  if (key === "hub") return "centralAppDraft/root/public/settings";
  if (key === "thisSunday") return "centralAppDraft/root/public/thisSunday";
  return "centralContentDraft/" + key + "/items/test";
}

async function checkProfile(original, classified) {
  const {uid, pageAccess: before} = original;
  const volunteer = volunteers.has(uid);
  const manager = managers.has(uid);
  const owner = uid === "owner";
  const {db, claims} = clients.get(uid);
  const get = path => db.doc(path).get({source: "server"});
  const row = (await get(profilePath(uid))).data();
  const p = row.pageAccess;
  const phase = classified ? "after" : "before";
  const check = (grant, op, action) => expectAccess(grant, op, phase + " " + uid + " " + action);
  const restricted = volunteer && classified;
  const menu = adminMenu(row);
  const annualLevel = restricted ? "none" : before.planner;
  assert.equal(row.accountType, classified ? volunteer ? "volunteer" : "staff" : undefined);
  assert.equal(promotion(row), before.planner);
  assert.equal(annual(row), annualLevel);
  assert.equal(menu.pages.includes("planner"), true);
  assert.equal(menu.pages.includes("annual-planner"), !restricted);
  assert.equal(menu.pages.includes("scoreboard"), manager || (classified && !volunteer));
  assert.equal(menu.reviewer, owner);
  assert.equal(p.users, owner ? "admin" : "none");
  assert.equal(p.roles, owner ? "admin" : "none");
  assert.equal(p.changeRequests, before.changeRequests);
  assert.equal(p.wayfinder, before.wayfinder);
  assert.equal(p.integrations, before.integrations);
  assert.equal(p.settings, before.settings);
  assert.equal(p.embeds, before.embeds);
  if (restricted) {
    assert.deepEqual(Object.keys(p).filter(k => p[k] !== "none"), ["planner"]);
    assert.deepEqual(menu.pages.sort(), ["domino", "notifications", "overview", "planner"]);
  }
  const keywordEdit = !restricted && ["creative", "owner", "print", "metrics", "external", "internal"].includes(uid);
  assert.equal(canEditKeywords(p), keywordEdit);
  assert.equal(menu.keyword, restricted ? "none" : keywordEdit ? "edit" : "view");
  assert.equal(getKeywordManagerPageAccess_(p), restricted ? "none" : getKeywordManagerPageAccess_(before));
  const approval = approvalActorFromClaims(claims, row);
  assert.equal(approval.isAdmin, owner || uid === "creative");
  assert.equal(approval.canCreate, approval.isAdmin);
  const req = requestFor(uid);
  const keywords = await keywordAccess(req, store, auth, {KEYWORD_SMS_CREATION: "true"});
  assert.equal(keywords.canViewKeywords, !restricted);
  assert.equal(keywords.canCreateSms, owner);
  const denial = code => ({code: uid === "external" ? "admin-email-required" : code});
  if (owner) {
    await api.brief(claims);
    await api.push(req);
    await api.team(claims);
    await api.review(claims);
  } else {
    await assert.rejects(api.brief(claims), {statusCode: 403});
    await assert.rejects(api.push(req), {statusCode: 403});
    await assert.rejects(api.team(claims), denial("admin-user-management-forbidden"));
    await assert.rejects(api.review(claims), denial("change-request-review-forbidden"));
  }
  const printView = ["owner", "print", "mixed"].includes(uid);
  for (const edit of [false, true]) {
    const options = {firestore: store, admin: {auth: () => auth},
      allowedAdminEmailDomains: emailPolicy.CENTRAL_ALLOWED_ADMIN_EMAIL_DOMAINS,
      allowedAdminEmails: emailPolicy.CENTRAL_ALLOWED_ADMIN_EMAILS};
    const embed = embedAccess(req, edit, options);
    if (owner || (!edit && uid === "mixed")) await embed;
    else await assert.rejects(embed, {code: uid === "external" ? "access-required" : "forbidden"});
    const result = printAccess(claims, edit, options);
    if (printView && (!edit || uid !== "mixed")) await result;
    else await assert.rejects(result, {code: uid === "external" ? "admin-email-required" : "bulletin-mode-forbidden"});
  }
  await check(!classified || printView, get(printDoc), "bulletin settings read");
  await check(false, db.doc(printDoc).set({updated: true}), "direct bulletin write");
  await check(false, db.doc(profilePath(uid)).update({active: false}), "self profile write");
  await check(false, get(profilePath(owner ? "reader" : "owner")), "another account");
  await check(owner, get("centralAdmin/root/roles/example"), "roles");
  await check(owner || uid === "mixed", get("centralAdmin/root/changeRequests/sample"), "queue");
  const studio = !restricted && before.studio !== "none";
  const org = "centralStudioOrganization/" + uid;
  await check(studio, get(org), "studio read");
  await check(studio, db.doc(org).set({schemaVersion: 1, folders: {test: {name: "Test", slug: "TEST"}},
    assignments: {}, change: {kind: "folder", id: "test"}}), "studio write");
  for (const key of sections) {
    assert.equal(p[key], before[key]);
    assert.equal(menu.submit(key), before[key] === "propose");
    const submit = api.submit(claims, key === "hub" ? "hubSettings" : key);
    if (before[key] === "propose") await submit;
    else await assert.rejects(submit, denial("change-request-forbidden"));
    assert.equal(menu.publish(key), owner);
    assert.equal(canPublishPreviewWithPermission_(p[key]), owner);
    await check(before[key] !== "none", get(draft(key)), key + " draft read");
    await check(owner, db.doc(draft(key)).set({sample: true}), key + " draft write");
  }
  await planners(uid, phase, before.planner, annualLevel);
  await checkReporting(uid, manager || (classified && !volunteer), manager);
}

async function volunteerWorkflow(uid) {
  const previous = globalThis.window;
  globalThis.window = {firebase};
  try {
    const planner = createPlannerStore({firestore: clients.get(uid).db, user: {uid}});
    await planner.loadWorkspace();
    const base = cloneStarterData().playbooks.find(book => book.id === "level-3-standard");
    const book = await planner.savePlaybook({...base, id: "book-" + uid, version: 0});
    const campaign = {
      id: "test-" + uid, name: "Sample event", eventDate: "2026-09-10",
      registrationDeadline: "", submittedAt: "2026-08-16T12:00:00.000Z",
      recommendedStartDate: "2026-08-23", isOnTime: true, daysLate: 0, weeksLate: 0,
      level: 3, campaignType: "standard", playbookId: book.id, playbookVersion: 1,
      durationWeeks: 3, sourceEventId: "", eventDetails: "", sampleAnnouncement: "",
      notes: "", status: "active",
    };
    await planner.saveCampaignSchedule(campaign, []);
    await planner.saveCampaignSchedule({...campaign, notes: "Edited by " + uid}, []);
    const workspace = await planner.loadWorkspace();
    assert.ok(workspace.playbookVersions.some(v => v.playbookId === book.id && v.version === 1));
    assert.equal(workspace.campaigns.find(c => c.id === campaign.id).notes, "Edited by " + uid);
  } finally {
    globalThis.window = previous;
  }
}

function checkCompatibility(rows) {
  const {normalize, user, invite} = managedAccess;
  for (const {pageAccess: grant} of rows) {
    const {annualPlanner, keywordManager, ...olderForm} = grant;
    const roundTrip = normalize(olderForm, grant);
    assert.equal(roundTrip.annualPlanner, annualPlanner);
    assert.equal(roundTrip.keywordManager, keywordManager);
    const inviteAccess = normalize(grant, undefined, grant);
    assert.equal(inviteAccess.annualPlanner, annualPlanner);
    assert.equal(inviteAccess.keywordManager, keywordManager);
  }
  const change = {planner: "edit"};
  assert.equal(normalize(change).annualPlanner, "none");
  assert.equal(normalize(change, {planner: "view"}).annualPlanner, "view");
  assert.equal(normalize(change, {planner: "none", studio: "admin"}).annualPlanner, "none");
  assert.equal(normalize(change, {studio: "approve", settings: "admin"}).annualPlanner, "approve");
  assert.equal(normalize(change, {settings: "view"}).annualPlanner, "view");
  assert.equal(normalize(change, undefined, change).annualPlanner, "edit");
  assert.equal(normalize(change, undefined, {studio: "view"}).annualPlanner, "view");
  assert.equal(normalize({...change, annualPlanner: "invalid"}).annualPlanner, "none");
  assert.equal(normalize({annualPlanner: "edit", planner: "none"}).annualPlanner, "edit");
  assert.equal(normalize({annualPlanner: "none"}, {annualPlanner: "admin"}).annualPlanner, "none");
  const revokeSettings = {settings: "none", integrations: "none", keywordManager: "none"};
  const prev = {settings: "admin", integrations: "admin", planner: "edit"};
  assert.equal(normalize(revokeSettings, prev).pushNotifications, "admin");
  assert.equal(normalize(revokeSettings, prev).smsKeywords, "admin");
  assert.equal(normalize(prev).pushNotifications, "none");
  assert.equal(normalize(prev).smsKeywords, "none");
  for (const serialize of [user, invite]) {
    const saved = serialize({id: "synthetic", data: () => ({
      accountType: "staff", reviewSections: ["hub"],
      pageAccess: {planner: "view", scoreboard: "none", reportingFinance: "none"},
    })});
    assert.equal(saved.accountType, "staff");
    assert.deepEqual(saved.reviewSections, ["hub"]);
    assert.equal(saved.pageAccess.annualPlanner, "view");
    assert.equal(saved.pageAccess.scoreboard, "view");
    assert.equal(saved.pageAccess.reportingFinance, "view");
  }
}

async function checkIndependentCapabilities(subject) {
  const req = requestFor(subject.uid);
  const {claims} = clients.get(subject.uid);
  const update = (pageAccess, metadata = {}) => seed([{...subject, pageAccess, ...metadata}]);
  const sms = env => keywordAccess(req, store, auth, env);
  const smsEnabled = {KEYWORD_SMS_CREATION: "true"};
  await update({pushNotifications: "admin", keywordManager: "edit", integrations: "admin", smsKeywords: "none"});
  await api.push(req);
  assert.equal((await sms(smsEnabled)).canCreateSms, false);
  await update({settings: "admin", pushNotifications: "none", keywordManager: "edit", smsKeywords: "admin"});
  await assert.rejects(api.push(req), {statusCode: 403});
  assert.equal((await sms(smsEnabled)).canCreateSms, true);
  assert.equal((await sms({})).canCreateSms, false);
  await update({settings: "admin", integrations: "none", keywordManager: "edit", smsKeywords: "admin"});
  assert.equal((await sms(smsEnabled)).canCreateSms, false);
  await update({settings: "admin", keywordManager: "view", smsKeywords: "admin"});
  assert.equal((await sms(smsEnabled)).canCreateSms, false);
  for (const level of ["view", "propose", "edit", "approve", "admin"]) {
    await update({planner: level, annualPlanner: "admin"});
    if (level === "approve" || level === "admin") {
      assert.equal((await api.brief(claims)).permission, level);
    } else {
      await assert.rejects(api.brief(claims), {statusCode: 403});
    }
  }

  await update({changeRequests: "approve"}, {reviewSections: ["hub"]});
  const reviewRequest = (id, decision) =>
    request(api.reviewEndpoint, subject.uid, {}, {requestId: id, decision});
  const contentRequest = (id, section) => store.doc("centralAdmin/root/changeRequests/" + id)
    .set({section, operation: "save", status: "pending"});
  await contentRequest("scopedHub", "hubSunday");
  await contentRequest("scopedEvents", "events");
  for (const decision of ["approve", "reject"]) {
    const denied = await reviewRequest("scopedEvents", decision);
    assert.equal(denied.status, 403);
    assert.equal(denied.body.code, "change-request-review-forbidden");
  }
  assert.equal((await store.doc("centralAdmin/root/changeRequests/scopedEvents").get()).get("status"), "pending");
  assert.equal((await reviewRequest("scopedHub", "reject")).status, 200);
  assert.equal(reviewAudit.at(-1).section, "hubSunday");
  assert.equal((await store.doc("centralAdmin/root/changeRequests/scopedHub").get()).exists, false);
  await update({changeRequests: "approve"}, {reviewSections: []});
  assert.equal((await reviewRequest("scopedEvents", "reject")).status, 403);
  await update({changeRequests: "approve"}, {reviewSections: null});
  assert.equal((await reviewRequest("scopedEvents", "reject")).status, 200);
  console.log("PASS  Explicit push/SMS overrides, Planner brief levels and scoped review decisions.");
}

async function checkTeamSave() {
  const manager = await api.team(clients.get("owner").claims);
  const update = updateUser(store, auth, FieldValue);
  const edit = async uid => team.member(managedAccess.user(await store.doc(profilePath(uid)).get()));
  const owner = await edit("owner");
  await assert.rejects(update(manager, {...team.payload(owner), active: false}), {code:"self-disable-forbidden"});
  await assert.rejects(update(manager, {...team.payload(owner), pageAccess: {...owner.pageAccess, users:"none"}}),
      {code:"self-demote-forbidden"});
  for (const {uid} of profiles) {
    const draft = await edit(uid);
    team.setAccount(draft, volunteers.has(uid) ? "volunteer" : "staff");
    if (volunteers.has(uid)) {
      for (const app of ["studio","annual","keyword"]) team.assign(draft, app, "");
    }
    const result = await update(manager, team.payload(draft));
    assert.equal(result.uid, uid);
    const saved = await edit(uid);
    assert.deepEqual(team.payload(saved), team.payload(draft), uid + " saved permissions");
    if (volunteers.has(uid)) await planners(uid, "editorSave", "edit", "none");
    await checkReporting(uid, !volunteers.has(uid), managers.has(uid));
  }
  console.log("PASS  Team editor to Functions to Firestore round trips, including account types and self-lockout guards.");
}

async function rehearse() {
  await loadRules(baselineRules);
  for (const row of profiles) await signIn(row);
  await seed(profiles);
  await store.doc(printDoc).set({sample: true});
  for (const [uid, date] of [["owner", "2026-10-04"], ["metrics", "2026-10-18"]]) {
    assert.equal((await report(uid, giving(date))).status, 200, uid + " synthetic giving");
  }
  for (const row of profiles) await checkProfile(row, false);
  console.log("PASS  Baseline rules and legacy permissions for 10 verified local sign-ins.");

  const candidates = profiles.map(candidate);
  assert.deepEqual(candidates.map(candidate), candidates, "fixture classification must be idempotent");
  checkCompatibility(candidates);
  console.log("PASS  Source normalizer preserves Annual, Keyword, push and SMS grants across older forms and invite payloads.");
  const mixed = profiles.find(p => p.uid === "mixed").pageAccess;
  assert.equal(canEditKeywords({...mixed, planner: "edit"}), true);
  assert.equal(canEditKeywords({...candidate(profiles.find(p => p.uid === "mixed")).pageAccess, planner: "edit"}), false);
  const restricted = candidates.filter(p => volunteers.has(p.uid));
  await seed(restricted);
  for (const row of restricted) {
    assert.equal(annual(row), "none");
    assert.ok(!adminMenu(row).pages.includes("annual-planner"));
    await planners(row.uid, "recordsOnly", "edit", "edit");
  }
  console.log("PASS  Baseline rules still allow Annual Planner with a promotion-only profile.");

  await seed(profiles);
  await loadRules(currentRules);
  for (const row of profiles) {
    assert.equal(annual(row), row.pageAccess.planner);
    assert.ok(adminMenu(row).pages.includes("annual-planner"));
    await planners(row.uid, "legacy", row.pageAccess.planner, row.pageAccess.planner);
  }
  console.log("PASS  All 10 old profiles retain both planner levels before conversion.");
  await checkTeamSave();
  await seed(candidates);
  for (const row of profiles) await checkProfile(row, true);
  for (const uid of volunteers) await volunteerWorkflow(uid);
  console.log("PASS  Both volunteers loaded the workspace, saved a versioned playbook and created, edited and reopened a campaign.");
  console.log("PASS  2 promotion-only editors, 6 read-only Scoreboard viewers with giving, 2 existing reporting managers.");
  console.log("PASS  Content scopes, read-only inbox, creative approvals, Keyword roles, Print Mode, Studio, team and brief restrictions.");

  // Use the same authenticated sessions across grants, revocation and rollback.
  const subject = profiles.find(row => row.uid === "internal");
  await checkIndependentCapabilities(subject);
  const switchTo = async (tag, pageAccess, promo, calendar, active = true) => {
    const row = {...subject, pageAccess, active};
    await seed([row]);
    if (active) {
      assert.equal(annual(row), calendar);
      assert.equal(adminMenu(row).pages.includes("annual-planner"), calendar !== "none");
      assert.equal(adminMenu(row).pages.includes("planner"), promo !== "none");
    }
    await planners(subject.uid, tag, promo, calendar);
  };
  await switchTo("inverse", {planner: "none", annualPlanner: "edit"}, "none", "edit");
  await switchTo("readOnly", {planner: "edit", annualPlanner: "view"}, "edit", "view");
  await switchTo("oldStudio", {studio: "edit"}, "edit", "edit");
  await switchTo("oldSettings", {settings: "view"}, "view", "view");
  const printRead = () => clients.get(subject.uid).db.doc(printDoc).get({source: "server"});
  await expectAccess(true, printRead(), "legacy Settings grants bulletin reads");
  // A grant alone must not give an outside account a second route to the settings.
  const guest = profiles.find(row => row.uid === "external");
  await seed([{...guest, pageAccess: {bulletin: "admin"}}]);
  await expectAccess(false, clients.get(guest.uid).db.doc(printDoc).get({source: "server"}),
      "outside account with bulletin grant");
  await assert.rejects(printAccess(clients.get(guest.uid).claims, false, {firestore: store,
    allowedAdminEmailDomains: emailPolicy.CENTRAL_ALLOWED_ADMIN_EMAIL_DOMAINS,
    allowedAdminEmails: emailPolicy.CENTRAL_ALLOWED_ADMIN_EMAILS}), {code: "admin-email-required"});
  const env = await initializeTestEnvironment({projectId, firestore: {host, port}});
  try {
    const readAs = email => env.authenticatedContext(subject.uid, email ? {email} : {})
        .firestore().doc(printDoc).get({source: "server"});
    for (const email of emailPolicy.CENTRAL_ALLOWED_ADMIN_EMAILS) {
      await expectAccess(true, readAs(email.toUpperCase()), "explicitly allowed Print Mode tester");
    }
    await expectAccess(false, readAs(null), "missing email on bulletin read");
    await expectAccess(false, readAs("example@crosspointe.tv.test"), "nonmatching bulletin domain");
    await expectAccess(false, env.unauthenticatedContext().firestore().doc(printDoc).get(),
        "anonymous bulletin read");
  } finally {
    await env.cleanup();
  }
  await seed([{...subject, pageAccess: {settings: "admin", bulletin: "none"}}]);
  await expectAccess(false, printRead(), "explicit bulletin none overrides Settings");
  const publicDoc = clients.get(subject.uid).db.doc("centralAdmin/root/public/whatsNew");
  await expectAccess(true, publicDoc.get({source: "server"}), "other public admin document");
  await switchTo("inactive", {planner: "admin", annualPlanner: "admin", bulletin: "admin"}, "none", "none", false);
  await expectAccess(false, printRead(), "inactive account with Print Mode admin");
  await store.doc(profilePath(subject.uid)).delete();
  await expectAccess(false, printRead(), "missing account on bulletin read");
  await planners(subject.uid, "missing", "none", "none");
  await seed(profiles);
  await loadRules(baselineRules);
  // This same account was denied this document under the implemented rules.
  const restored = await clients.get(subject.uid).db.doc(printDoc).get({source: "server"});
  assert.equal(restored.data().sample, true);
  for (const row of profiles) {
    assert.deepEqual((await store.doc(profilePath(row.uid)).get()).data(), row);
    await planners(row.uid, "rollback", row.pageAccess.planner, row.pageAccess.planner);
    await checkReporting(row.uid, managers.has(row.uid), managers.has(row.uid));
  }
  console.log("PASS  Independent grants, legacy fallbacks, revoked/missing accounts and original profile/rules rollback.");
  console.log("PASS ", checks, "individual Firestore allow/deny assertions plus Auth, API and client checks.");
}

try {
  await rehearse();
} finally {
  await Promise.all([...clients.values()].map(({client}) => client.delete()));
  await store.terminate();
  await deleteApp(app);
}

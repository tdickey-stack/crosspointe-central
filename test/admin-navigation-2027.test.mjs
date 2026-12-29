import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";

const adminSource = readFileSync(new URL("../public/admin.js", import.meta.url), "utf8");
const bootGuard = "if (!isAdminRoute_()) {";

// Seed a user in Admin's real state and stop before Firebase or DOM initialization.
function adminNavigation(pageAccess, active = true) {
  const window = {location: new URL("https://central.example/admin"), innerWidth: 1440};
  const source = adminSource.replace(bootGuard, `
    adminState.authLoading = false;
    adminState.user = {uid: "test-user", email: "user@example.com"};
    adminState.userDocLoaded = true;
    adminState.userDocExists = true;
    adminState.userDocData = {active, pageAccess};
    window.navigation = {
      search(query) {
        return adminSearchPages_(query, getVisibleAdminPages_()).map(page => page.id);
      },
      shortcuts(saved) {
        window.localStorage = {getItem(key) {
          if (!key.endsWith(":test-user")) throw new Error("Wrong account");
          return saved;
        }};
        return getAdminShortcuts_(getVisibleAdminPages_()).map(page => page.id);
      },
      sidebar(pageId) {
        return renderAdminSidebar_(getAdminPageById_(pageId), getVisibleAdminPages_());
      },
      apps() {
        return renderAdminApps_(getVisibleAdminPages_());
      },
      tabs(pageId) {
        return renderAdminTabs_(getAdminPageById_(pageId), getVisibleAdminPages_());
      },
    };
    return;
    ${bootGuard}`);
  assert.notEqual(source, adminSource);
  vm.runInNewContext(source, {window, URLSearchParams, active, pageAccess});
  return window.navigation;
}

function links(markup) {
  return [...markup.matchAll(/<a\b([^>]*)>/gi)].map(([, tag]) => {
    const attribute = (name) => tag.match(new RegExp(`\\s${name}="([^"]*)"`, "i"))?.[1];
    return {
      href: attribute("href"),
      page: attribute("data-admin-nav"),
      current: attribute("aria-current") || "false",
    };
  });
}

function adminLinks(markup) {
  return links(markup).filter(({href}) => /^\/admin(?:\/|$)/.test(href));
}

function assertPageLinks(actual, expected, currentPage) {
  const byHref = (left, right) => left.href.localeCompare(right.href);
  assert.deepEqual(
      actual.toSorted(byHref),
      expected.map(([page, href]) => ({
        href,
        page,
        current: page === currentPage ? "page" : "false",
      })).toSorted(byHref),
  );
}

const home = [["overview", "/admin"]];
const siteTabs = [
  ["hub", "/admin/hub"],
  ["home-promotions", "/admin/home-promotions"],
  ["quick-links", "/admin/quick-links"],
  ["status-banner", "/admin/status-banner"],
];
const sundayTabs = [
  ["sunday", "/admin/sunday"],
  ["settings-sunday-mode", "/admin/settings/sunday-mode"],
  ["settings-livestream", "/admin/settings/livestream"],
];
const ministryTabs = [
  ["next-steps", "/admin/next-steps"],
  ["serve-needs", "/admin/serve-needs"],
  ["campaigns", "/admin/campaigns"],
  ["resources", "/admin/resources"],
];
const settingsTabs = [
  ["settings", "/admin/settings"],
  ["settings-rooms", "/admin/settings/rooms"],
  ["settings-team", "/admin/settings/team"],
];
const otherPages = [
  ["events", "/admin/events"],
  ["notifications", "/admin/notifications"],
  ["integrations", "/admin/integrations"],
  ["wayfinder", "/admin/wayfinder"],
  ["change-requests", "/admin/change-requests"],
  ["bulletin", "/admin/bulletin"],
  ["devotionals", "/admin/devotionals"],
];
const apps = [
  "/annual-planner",
  "/approvals",
  "/domino",
  "/embeds",
  "/keyword-manager",
  "/planner",
  "/reporting",
  "/scoreboard",
  "/studio",
];
const allGrants = Object.fromEntries([
  "hub", "quickLinks", "statusBanner", "thisSunday", "settings", "bulletin",
  "nextSteps", "serveNeeds", "campaigns", "resources", "roomRules", "users",
  "events", "integrations", "wayfinder", "changeRequests", "planner",
  "approvals", "embeds", "keywordManager", "reporting", "scoreboard", "studio",
].map((key) => [key, "admin"]));

test("Admin pages and standalone Central apps have separate navigation", () => {
  const navigation = adminNavigation(allGrants);
  const sidebar = navigation.sidebar("settings-team");
  assertPageLinks(
      adminLinks(sidebar),
      [...home, ...siteTabs, ...sundayTabs, ...ministryTabs, ...settingsTabs, ...otherPages],
      "settings-team",
  );
  assert.ok(links(sidebar).every(({href}) => !apps.includes(href)));

  const appMenu = navigation.apps();
  assert.deepEqual(links(appMenu).map(({href}) => href).sort(), apps);
  assert.doesNotMatch(appMenu, /\sdata-admin-nav\s*(?:=|[>\s])/);
});

test("section tabs stay within the current section and mark the active page", () => {
  const navigation = adminNavigation(allGrants);
  for (const family of [siteTabs, sundayTabs, ministryTabs, settingsTabs]) {
    for (const [currentPage] of family) {
      assertPageLinks(links(navigation.tabs(currentPage)), family, currentPage);
    }
  }
  for (const [currentPage] of [...home, ...otherPages]) {
    assert.deepEqual(links(navigation.tabs(currentPage)), []);
  }
});

test("Print Mode is a direct Content destination even without Sunday access", () => {
  for (const grants of [allGrants, {bulletin: "edit"}]) {
    const menu = adminNavigation(grants);
    assert.match(menu.sidebar("bulletin"), /<a [^>]*class="ca-page"[^>]*data-admin-nav="bulletin"[^>]*aria-current="page"/);
    assert.equal(menu.tabs("bulletin"), "");
    assert.deepEqual([...menu.search("Generosity")], ["bulletin"]);
  }
  const sunday = adminNavigation({thisSunday: "edit"});
  assert.deepEqual([...sunday.search("Generosity")], []);
  assert.doesNotMatch(sunday.sidebar("sunday"), /data-admin-nav="bulletin"/);
});

test("limited access omits restricted pages and keeps reachable settings and content siblings", () => {
  const navigation = adminNavigation({
    users: "admin",
    roomRules: "view",
    quickLinks: "view",
    serveNeeds: "propose",
    wayfinder: "edit",
  });
  assertPageLinks(
      adminLinks(navigation.sidebar("quick-links")),
      [...home, siteTabs[2], ministryTabs[1], ...settingsTabs, otherPages[1]],
      "quick-links",
  );
  assertPageLinks(links(navigation.tabs("settings-rooms")), settingsTabs, "settings-rooms");
  assert.deepEqual(links(navigation.tabs("quick-links")), []);
  assert.deepEqual(links(navigation.tabs("serve-needs")), []);
  assert.deepEqual(links(navigation.apps()).map(({href}) => href), ["/domino"]);

  const roomsOnly = adminNavigation({roomRules: "view"});
  assertPageLinks(
      links(roomsOnly.tabs("settings-rooms")),
      settingsTabs.slice(0, 2),
      "settings-rooms",
  );

  const homeAndBanner = adminNavigation({hub: "edit", statusBanner: "view"});
  assertPageLinks(
      links(homeAndBanner.tabs("home-promotions")),
      [siteTabs[0], siteTabs[1], siteTabs[3]],
      "home-promotions",
  );
});

test("legacy and explicit Keyword Manager permissions govern standalone app visibility", () => {
  const legacy = adminNavigation({settings: "view"});
  assert.deepEqual(
      links(legacy.apps()).map(({href}) => href).sort(),
      ["/annual-planner", "/domino", "/embeds", "/keyword-manager", "/planner", "/studio"],
  );

  const independent = adminNavigation({planner: "none", keywordManager: "view"});
  assert.deepEqual(links(independent.apps()).map(({href}) => href), ["/keyword-manager", "/domino"]);
  assertPageLinks(
      adminLinks(independent.sidebar("overview")),
      [...home, otherPages[1], otherPages.at(-1)],
      "overview",
  );

  const revoked = adminNavigation({planner: "edit", keywordManager: "none"});
  assert.deepEqual(
      links(revoked.apps()).map(({href}) => href).sort(),
      ["/annual-planner", "/domino", "/planner"],
  );
  const inactive = adminNavigation(allGrants, false);
  assert.equal(inactive.apps(), "");
  assertPageLinks(adminLinks(inactive.sidebar("overview")), home, "overview");
  assert.deepEqual(links(inactive.tabs("settings")), []);
});

test("search ranks page names ahead of related content and includes common task terms", () => {
  const menu = adminNavigation(allGrants);
  assert.equal(menu.search(" sunday ")[0], "sunday");
  assert.equal(menu.search("SERMON artwork")[0], "sunday");
  assert.equal(menu.search("slide")[0], "hub");
  assert.equal(menu.search("YouTube thumbnail")[0], "settings-livestream");
  assert.equal(menu.search("push notifications")[0], "settings");
  assert.equal(menu.search("invite")[0], "settings-team");
  assert.equal(menu.search("Instagram")[0], "sermon-links");
  const restricted = adminNavigation({events: "view"});
  assert.deepEqual([...restricted.search("invite")], []);
  assert.deepEqual([...restricted.search("keyword")], []);
});

test("browser shortcuts retain order and never restore revoked or standalone destinations", () => {
  const menu = adminNavigation(allGrants);
  const saved = '["settings-team","sunday","studio","sunday","events","settings","hub"]';
  assert.deepEqual([...menu.shortcuts(saved)], ["settings-team", "sunday", "events", "settings"]);
  assert.deepEqual([...menu.shortcuts("{bad json")], ["hub", "sunday", "events", "bulletin"]);
  const restricted = adminNavigation({events: "edit", users: "none", studio: "edit"});
  assert.deepEqual([...restricted.shortcuts(saved)], ["events"]);
  assert.deepEqual([...adminNavigation(allGrants, false).shortcuts(saved)], []);
});

test("Domino is available to all active people and both planners are independent", () => {
  const destinations = grants => links(adminNavigation(grants).apps()).map(link => link.href).sort();
  assert.deepEqual(destinations({}), ["/domino"]);
  assert.deepEqual([...adminNavigation({}).search("domino")], ["domino"]);
  assert.deepEqual(destinations({planner:"edit", annualPlanner:"none", keywordManager:"none"}), ["/domino","/planner"]);
  assert.deepEqual(destinations({annualPlanner:"view", planner:"none"}), ["/annual-planner","/domino"]);
  assert.deepEqual(destinations({annualPlanner:"none", studio:"edit", planner:"none"}), ["/domino","/studio"]);
  assert.equal(adminNavigation({users:"view"}).search("invite").length, 0);
});

test("Devotionals is a Content page using existing keyword access", () => {
  const navigation = adminNavigation({keywordManager:"view"});
  const path = "/admin/devotionals";
  assert.ok(adminLinks(navigation.sidebar("devotionals")).some(link => link.href===path && link.current==="page"));
  assert.ok(navigation.search("bible").includes("devotionals"));
  assert.ok(!adminNavigation({keywordManager:"none", planner:"admin"}).search("bible").includes("devotionals"));
});

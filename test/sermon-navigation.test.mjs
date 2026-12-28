import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {test} from "node:test";
import vm from "node:vm";
import {centralNavigation} from "../src/sermon-links/navigation.mjs";
import {getKeywordManagerPageAccess_} from "../functions/conversations/keyword-access.js";

const read = file => readFileSync(new URL("../public/" + file, import.meta.url), "utf8");
const links = profile => centralNavigation(profile).flatMap(group => group.links.map(([,url]) => url));
test("Central menu covers the staff destinations in Admin, including Team & Permissions", () => {
  const source = read("admin.js");
  const pages = source.slice(source.indexOf("var ADMIN_PAGES ="), source.indexOf("var ADMIN_SIDEBAR_GROUPS"));
  const routes = [...pages.matchAll(/route: "([^"]+)"/g)].map(m => m[1]);
  const permissions = Array.from(pages.matchAll(/pageAccessKey: "(\w+)"/g), m => m[1]);
  const pageAccess = Object.fromEntries(permissions.map(key => [key, "admin"]));
  assert.ok(routes.includes("/admin/settings/team"));
  const visible = links({active:true, pageAccess});
  assert.deepEqual(visible.sort(), ["/", ...routes.filter(url => url !== "/keyword-manager")].sort());
});

test("staff only see the destinations granted to their account", () => {
  const pageAccess = {keywordManager:"edit", planner:"none"};
  const staff = {active:true, pageAccess};
  assert.deepEqual(links(null), ["/"]);
  assert.deepEqual(links({...staff,active:false}), ["/"]);
  assert.deepEqual(links(staff), ["/","/admin","/admin/notifications"]);
  Object.assign(pageAccess, {settings:"admin", users:"view", wayfinder:"view", scoreboard:"view"});
  const menu = links(staff);
  for (const url of ["/studio","/embeds","/admin/hub","/scoreboard"]) assert.ok(menu.includes(url));
  for (const url of ["/planner","/annual-planner","/admin/settings/team","/admin/wayfinder","/reporting"])
    assert.ok(!menu.includes(url));
  delete pageAccess.planner;
  assert.ok(links(staff).includes("/annual-planner"));
});

test("Central navigation honors keyword-only access, revocation and legacy defaults", () => {
  const context = vm.createContext({window:{location:{pathname:"/" }},document:{addEventListener(){}}});
  vm.runInContext(read("app.js"), context);
  for (const [profile, expected] of [
    [{keywordManager:"edit", planner:"none"}, "edit"],
    [{keywordManager:"none", planner:"admin"}, "none"],
    [{keywordManager:"invalid", settings:"admin"}, "none"],
    [{planner:"none", studio:"admin"}, "none"],
    [{planner:"view", settings:"admin"}, "view"],
    [{studio:"edit", settings:"none"}, "edit"],
    [{settings:"admin"}, "admin"], [{}, "none"],
  ]) {
    assert.equal(context.getCentralNavigationPermission_(profile,"keywordManager"), expected);
    assert.equal(getKeywordManagerPageAccess_(profile), expected);
  }
});

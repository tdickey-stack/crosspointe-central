import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import vm from "node:vm";
import {workspacePermission} from "../src/shared/workspace-access.mjs";

test("Annual Planner resolves its grant before any legacy fallback", () => {
  const context = vm.createContext({window: {location: {pathname: "/"}}, document: {addEventListener() {}}});
  vm.runInContext(readFileSync(new URL("../public/app.js", import.meta.url), "utf8"), context);
  for (const [pageAccess, annual, promotion] of [
    [{annualPlanner: "view", planner: "none", studio: "admin"}, "view", "none"],
    [{annualPlanner: "none", planner: "edit"}, "none", "edit"],
    [{annualPlanner: "invalid", planner: "edit"}, "none", "edit"],
    [{annualPlanner: "admin"}, "admin", "none"],
    [{planner: "propose", studio: "edit"}, "propose", "propose"],
    [{planner: "none", studio: "edit"}, "none", "none"],
    [{studio: "view", settings: "edit"}, "view", "view"],
    [{studio: "none", settings: "edit"}, "none", "none"],
    [{settings: "admin"}, "admin", "admin"],
    [{}, "none", "none"],
  ]) {
    assert.equal(workspacePermission(pageAccess, "annualPlanner"), annual);
    assert.equal(workspacePermission(pageAccess, "planner"), promotion);
    assert.equal(context.getCentralNavigationPermission_(pageAccess, "annualPlanner"), annual);
  }
});

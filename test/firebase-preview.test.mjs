import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import test from "node:test";
import {parse} from "yaml";
import {devPreviewConfig} from "../scripts/prepare-dev-preview.mjs";

const read = (path) => readFileSync(new URL("../" + path, import.meta.url), "utf8");
const config = JSON.parse(read("firebase.json"));
const dev = "refs/heads/dev";
const devOnly = "github.ref == 'refs/heads/dev'";
const mainOnly = "github.ref == 'refs/heads/main'";
const full = parse(read(".github/workflows/firebase-deploy.yml"));
const manual = parse(read(".github/workflows/firebase-hosting-deploy.yml"));

test("dev preserves the current site routes and headers without backend configuration", () => {
  assert.deepEqual(devPreviewConfig(config, dev), {
    hosting: {...config.hosting, site: "crosspointe-central"},
  });
  for (const ref of [undefined, "refs/heads/main", "refs/tags/dev", "refs/heads/dev/test"]) {
    assert.throws(() => devPreviewConfig(config, ref), /dev branch/);
  }
});

test("dev refuses different sites, frameworks, hooks and implicit backend pins", () => {
  for (const change of [
    {public: "."}, {target: "second"}, {site: "another-site"}, {source: "."},
    {predeploy: "firebase deploy"}, {postdeploy: "firebase deploy"},
    {rewrites: [{source: "/api/**", function: {functionId: "api", pinTag: true}}]},
    {rewrites: [{source: "/api/**", run: {serviceId: "api", pinTag: true}}]},
  ]) {
    assert.throws(() => devPreviewConfig({hosting: {...config.hosting, ...change}}, dev));
  }
  assert.throws(() => devPreviewConfig({hosting: [config.hosting]}, dev));
});

test("production jobs stay on main and previews cannot displace queued live deploys", () => {
  assert.deepEqual(full.on.push.branches, ["main", "dev"]);
  assert.ok("workflow_dispatch" in full.on && "workflow_dispatch" in manual.on);
  assert.deepEqual(Object.keys(full.jobs).sort(), ["deploy-live", "deploy-next-steps-pilot", "deploy-preview"]);
  for (const name of ["deploy-live", "deploy-next-steps-pilot"]) {
    assert.ok(full.jobs[name].if.startsWith(mainOnly + " && "));
  }
  assert.equal(full.jobs["deploy-preview"].if, devOnly);
  assert.equal(manual.jobs["deploy-hosting"].if, mainOnly + " || " + devOnly);
  const live = manual.jobs["deploy-hosting"].steps.filter((step) => step.if === mainOnly);
  assert.deepEqual(live.map((step) => step.run), [
    "./node_modules/.bin/firebase deploy --project crosspointe-central --only hosting --non-interactive",
  ]);
  assert.deepEqual(full.concurrency, manual.concurrency);
  assert.equal(full.concurrency.group,
    "${{ github.ref == 'refs/heads/main' && 'firebase-crosspointe-central' || 'firebase-crosspointe-central-preview' }}");
});

for (const [name, job] of [
  ["push or full dispatch", full.jobs["deploy-preview"]],
  ["Hosting dispatch", manual.jobs["deploy-hosting"]],
]) {
  test(name + " on dev authenticates only for the fixed preview command", () => {
    const steps = job.steps.filter((step) => step.if !== mainOnly);
    const auth = steps.findIndex((step) => step.uses?.startsWith("google-github-actions/auth@"));
    assert.ok(auth >= 2);
    assert.deepEqual(steps.slice(auth - 2, auth).map((step) => step.run), [
      "node --test test/firebase-preview.test.mjs",
      "node scripts/prepare-dev-preview.mjs",
    ]);
    assert.doesNotMatch(JSON.stringify([job.env, ...steps.slice(0, auth)]),
      /secrets\.|FIREBASE_FUNCTIONS_ENV|prepare-.*-release|prepare-next-steps-pilot|firebase deploy|gcloud /);
    assert.deepEqual(steps.slice(auth + 1).map((step) => step.run), [
      "./node_modules/.bin/firebase hosting:channel:deploy dev " +
      "--config .firebase.dev.generated.json --project crosspointe-central " +
      "--expires 30d --no-authorized-domains --non-interactive",
    ]);
    for (const step of steps.slice(auth - 2)) {
      assert.ok(!step.if || step.if === devOnly);
      assert.equal(step["continue-on-error"], undefined);
    }
  });
}

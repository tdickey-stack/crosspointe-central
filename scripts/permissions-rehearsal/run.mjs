// Standalone launcher. No repository Firebase config, alias or imported state.
import {spawnSync} from "node:child_process";
import {copyFileSync, mkdtempSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";

const root = resolve(import.meta.dirname, "../..");
const dir = mkdtempSync(join(tmpdir(), "central-roles-"));
const host = "127.0.0.1";
try {
  copyFileSync(join(root, "firestore.rules"), join(dir, "firestore.rules"));
  writeFileSync(join(dir, "firebase.json"), JSON.stringify({
    firestore: {rules: "firestore.rules"},
    emulators: {
      auth: {host, port: 19129}, firestore: {host, port: 18129},
      hub: {host, port: 14429}, logging: {host, port: 14529},
      ui: {enabled: false}, singleProjectMode: true,
    },
  }));
  const result = spawnSync(join(root, "node_modules/.bin/firebase"), [
    "emulators:exec", "--project", "demo-central-roles", "--config", "firebase.json",
    "--only", "auth,firestore", "--non-interactive", 'node "$REHEARSAL_ENTRY"',
  ], {
    cwd: dir, stdio: "inherit",
    env: {
      PATH: process.env.PATH, HOME: dir, XDG_CONFIG_HOME: dir, CI: "true",
      FIREBASE_EMULATORS_PATH: process.env.FIREBASE_EMULATORS_PATH ||
        join(process.env.HOME, ".cache/firebase/emulators"),
      FIREBASE_CLI_DISABLE_UPDATE_CHECK: "true",
      // The CLI can try to fetch remote metadata even with the cached emulator.
      HTTP_PROXY: "http://127.0.0.1:1",
      HTTPS_PROXY: "http://127.0.0.1:1",
      NO_PROXY: "127.0.0.1,localhost",
      no_proxy: "127.0.0.1,localhost",
      REHEARSAL_ENTRY: join(import.meta.dirname, "check.mjs"),
    },
  });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(dir, {recursive: true, force: true});
}

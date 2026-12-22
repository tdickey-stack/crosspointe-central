// Give the CLI a classic Hosting-only config next to firebase.json so
// public/ resolves identically. Never run hooks or pin backend revisions.
import {readFileSync, writeFileSync} from "node:fs";
import {pathToFileURL} from "node:url";

const staticOptions = new Set([
  "public", "ignore", "headers", "redirects", "rewrites", "cleanUrls", "trailingSlash",
]);

export function devPreviewConfig({hosting}, ref) {
  if (ref !== "refs/heads/dev") throw new Error("Expected the dev branch.");
  if (hosting?.public !== "public" || Array.isArray(hosting)) {
    throw new Error("Dev requires one static Hosting site rooted at public/.");
  }
  for (const key of Object.keys(hosting)) {
    if (!staticOptions.has(key)) throw new Error("Unsupported dev Hosting option: " + key);
  }
  for (const rewrite of hosting.rewrites ?? []) {
    // Even a channel deployment can implicitly deploy a pinned Function
    // or change a Cloud Run tag. Keep the existing unpinned API routes.
    if (rewrite.function?.pinTag || rewrite.run?.pinTag) {
      throw new Error("Dev previews cannot pin backend revisions.");
    }
  }
  return {hosting: {...hosting, site: "crosspointe-central"}};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = JSON.parse(readFileSync("firebase.json", "utf8"));
  const preview = devPreviewConfig(config, process.env.GITHUB_REF);
  writeFileSync(".firebase.dev.generated.json", JSON.stringify(preview), {flag: "wx"});
}

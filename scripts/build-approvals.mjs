import { build } from "esbuild";
import { copyFile, cp, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
const pdfjs = dirname(require.resolve("pdfjs-dist/package.json"));
const pdfAssets = join(root, "public/approvals-pdf");
await mkdir(pdfAssets, { recursive: true });

await Promise.all([
  build({
    absWorkingDir: root,
    entryPoints: ["src/approvals/main.jsx"],
    outfile: join(root, "public/approvals.js"),
    bundle: true,
    format: "esm",
    jsx: "automatic",
    minify: true,
    legalComments: "external",
    target: ["es2022"],
  }),
  copyFile(join(pdfjs, "legacy/build/pdf.worker.min.mjs"), join(root, "public/approvals-pdf.worker.mjs")),
  copyFile(join(pdfjs, "LICENSE"), join(pdfAssets, "LICENSE")),
  ...["cmaps", "standard_fonts", "wasm", "iccs"].map(name =>
    cp(join(pdfjs, name), join(pdfAssets, name), { recursive: true })
  ),
]);

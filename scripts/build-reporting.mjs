import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
await build({
  absWorkingDir: root,
  entryPoints: ['src/reporting/main.jsx'],
  outfile: 'public/reporting.js',
  bundle: true,
  format: 'iife',
  jsx: 'automatic',
  minify: true,
  legalComments: 'external',
  target: ['es2020'],
});

// An offline copy lets staff try the same screens without touching shared data.
const output = process.argv[2];
if (output) {
  const read = (file) => readFile(path.join(root, 'public', file), 'utf8');
  const [html, css, js, icon] = await Promise.all(
    ['reporting.html', 'reporting.css', 'reporting.js', 'favicon.svg'].map(
      read,
    ),
  );
  const standalone = html
    .replace('<html lang="en">', '<html lang="en" data-reporting-preview>')
    .replace(
      'href="/favicon.svg"',
      () => 'href="data:image/svg+xml,' + encodeURIComponent(icon) + '"',
    )
    .replace(
      '<link rel="stylesheet" href="/reporting.css">',
      () => '<style>' + css + '</style>',
    )
    .replace('<script defer src="/reporting.js"></script>', '')
    .replace(
      '</body>',
      () =>
        '<script>' +
        js.replace(/<\/script/gi, '<\\/script') +
        '</script></body>',
    );
  await writeFile(output, standalone);
}

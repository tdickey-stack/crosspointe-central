import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  BUILTIN_METRICS,
  isMetricDate,
  isMetricValue,
} from '../functions/reporting/model.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const fontPath = 'fonts/reporting/montserrat-v31-latin.woff2';
await build({
  absWorkingDir: root,
  entryPoints: ['src/reporting/main.jsx'],
  outfile: 'public/reporting.js',
  bundle: true,
  external: ['/' + fontPath],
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
  const font = await readFile(path.join(root, 'public', fontPath));
  const fontLicense = await read('fonts/reporting/OFL-Montserrat.txt');
  const offlineCss = css.replace('/' + fontPath, 'data:font/woff2;base64,' + font.toString('base64'));
  const archivePath = process.argv[3];
  let history = '';
  if (archivePath) {
    const relative = path.relative(
      path.join(root, 'public'),
      path.resolve(output),
    );
    if (
      relative === '' ||
      (!relative.startsWith('..' + path.sep) && relative !== '..')
    )
      throw Error(
        'Choose a private output directory outside Firebase Hosting.',
      );
    const data = JSON.parse(await readFile(archivePath, 'utf8'));
    if (!data.coverage || !Array.isArray(data.observations))
      throw Error('Missing historical records or coverage.');
    const ids = new Set();
    const observations = data.observations.map(
      ({ metricId, date, value, source }) => {
        const metric = BUILTIN_METRICS.find((m) => m.id === metricId);
        const id = metricId + '/' + date;
        if (
          !metric ||
          metric.derived ||
          !isMetricDate(metric, date) ||
          !isMetricValue(metric, value) ||
          typeof source !== 'string' ||
          !source.trim() ||
          ids.has(id)
        )
          throw Error('Invalid or duplicate historical observation: ' + id);
        ids.add(id);
        return { metricId, date, value, source, revision: 1 };
      },
    );
    const sources = {};
    for (const [year, refs] of Object.entries(data.sources || {})) {
      if (!/^\d{4}$/.test(year) || !Array.isArray(refs))
        throw Error('Invalid historical source list.');
      sources[year] = refs.map(({ title, url }) => {
        const parsed = new URL(url);
        const trusted = parsed.origin === 'https://mail.google.com'
          || (parsed.origin === 'https://docs.google.com' && parsed.pathname.startsWith('/spreadsheets/d/'))
          || (parsed.origin === 'https://groups.planningcenteronline.com' && parsed.pathname === '/groups');
        if (!trusted || parsed.username || parsed.password || typeof title !== 'string' || !title.trim()) {
          throw Error('Choose a named report from Gmail, Google Sheets, or Planning Center Groups.');
        }
        return { title, url: parsed.href };
      });
    }
    const safe = JSON.stringify({
      ...(data.creativeTrackerId && /^[\w-]{1,256}$/.test(data.creativeTrackerId)
        ? { creativeTrackerId: data.creativeTrackerId } : {}),
      coverage: data.coverage,
      sources,
      observations,
    }).replace(/</g, '\\u003c');
    history =
      '<script id="reporting-history" type="application/json">' +
      safe +
      '</script>';
  }
  const standalone = html
    .replace('<html lang="en">', '<html lang="en" data-reporting-preview>')
    .replace(
      'href="/favicon.svg"',
      () => 'href="data:image/svg+xml,' + encodeURIComponent(icon) + '"',
    )
    .replace(
      '<link rel="stylesheet" href="/reporting.css">',
      () => '<style>/*\n' + fontLicense + '*/\n' + offlineCss + '</style>',
    )
    .replace('<script defer src="/reporting.js"></script>', '')
    .replace(
      '</body>',
      () =>
        history +
        '<script>' +
        js.replace(/<\/script/gi, '<\\/script') +
        '</script></body>',
    );
  await writeFile(output, standalone);
}

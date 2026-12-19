import {build} from 'esbuild';
import {readFile, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {dirname, resolve} from 'node:path';

export async function bundle(page) {
  const here = dirname(fileURLToPath(import.meta.url));
  const {outputFiles} = await build({
    entryPoints: [resolve(here, page + (page === 'dashboard' ? '.jsx' : '.mjs'))],
    nodePaths: [resolve(here, '../../node_modules')],
    plugins: [{name: 'reporting-font', setup(builder) {
      builder.onResolve({filter: /^\/fonts\/reporting\/[\w-]+\.woff2$/},
        args => ({path: resolve(here, '../../public' + args.path)}));
    }}],
    loader: {'.woff2': 'dataurl', '.png': 'dataurl'},
    bundle: true, format: 'iife', write: false, target: 'es2020',
    minify: true, outfile: 'offline.js',
  });
  const template = await readFile(resolve(here, page + '.html'), 'utf8');
  const content = suffix => outputFiles.find(f => f.path.endsWith(suffix)).text;
  return template.replace('</head>', () => '<style>' + content('.css') + '</style></head>')
    .replace('/* DEMO */', () => content('.js').replace(/<\/script/gi, '<\\/script'));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = process.argv[2];
  if (!output?.endsWith('.html')) throw Error('Supply an output .html path for the offline preview.');
  await writeFile(output, await bundle(process.argv[3] === '--dashboard' ? 'dashboard' : 'preview'));
}

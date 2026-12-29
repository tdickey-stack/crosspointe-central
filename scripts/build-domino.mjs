import { build } from 'esbuild';

await build({
  entryPoints: ['src/domino/main.jsx'],
  outfile: 'public/domino.js',
  bundle: true,
  format: 'esm',
  jsx: 'automatic',
  minify: true,
  legalComments: 'external',
  target: ['es2020'],
});

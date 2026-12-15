import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {dirname, join, resolve} from 'node:path';
import {copyFile, mkdir, writeFile} from 'node:fs/promises';

const here=dirname(fileURLToPath(import.meta.url));
const root=resolve(here,'../../..');
const modules=resolve(process.env.CONNECT_NODE_MODULES || join(root,'node_modules'));
const {build}=createRequire(join(dirname(modules),'package.json'))('esbuild');

// Stage only reviewed runtime files. Do not send the repository or home kit to Docker.
export async function prepare(destination) {
  const out=resolve(destination);
  const app=join(out,'app');
  const web=join(app,'public');
  await mkdir(out,{recursive:false});
  await mkdir(web,{recursive:true});
  const copy=(from,to)=>copyFile(join(here,from),to);
  await copy('Dockerfile',join(out,'Dockerfile'));
  await copy('health.mjs',join(app,'health.mjs'));
  for (const name of ['index.html','app.css','app.js','admin.html','nas.html','admin.css','admin.js']) await copy('ui/'+name,join(web,name));
  await copy('scoreboard.html',join(web,'scoreboard.html'));
  await copy('../../../public/fonts/reporting/montserrat-v31-latin.woff2',join(web,'montserrat.woff2'));
  await copy('../../../public/fonts/reporting/OFL-Montserrat.txt',join(app,'OFL-Montserrat.txt'));
  await copy('../../../public/studio-assets/crosspointe-full-white.png',join(web,'crosspointe.png'));
  await build({entryPoints:[join(here,'server.mjs')],bundle:true,platform:'node',
    target:'node24',format:'esm',outfile:join(app,'server.mjs')});
  const result=await build({
    entryPoints:[join(here,'scoreboard.mjs')],nodePaths:[modules],format:'esm',
    bundle:true,target:'es2022',minify:true,legalComments:'external',
    outfile:join(web,'scoreboard.js'),write:false,
    plugins:[{name:'local-font',setup(builder){
      builder.onResolve({filter:/^\/fonts\/reporting\/montserrat-v31-latin\.woff2$/},
        ()=>({path:'/montserrat.woff2',external:true}));
    }}],
  });
  for (const file of result.outputFiles) await writeFile(file.path,file.contents);
}
if (process.argv[1]===fileURLToPath(import.meta.url)) {
  if (process.argv.length!==3) throw Error('Supply a new build directory.');
  await prepare(process.argv[2]);
}

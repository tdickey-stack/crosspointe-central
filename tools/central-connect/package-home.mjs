// Build a portable folder with no npm installation required on the test computer.
import {mkdir, copyFile, writeFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {build} from 'esbuild';
import {fileURLToPath} from 'node:url';
import {bundle} from './build-preview.mjs';

if (!process.argv[2]) throw Error('Choose a new output folder for the home test.');
const folder = resolve(process.argv[2]);
await mkdir(folder);
await mkdir(resolve(folder,'registration-ui'));
for (const name of ['admin.html','review.css','review.js']) {
  await copyFile(new URL('registration-ui/'+name,import.meta.url),resolve(folder,'registration-ui',name));
}
await copyFile(new URL('truenas/ui/admin.css',import.meta.url),resolve(folder,'registration-ui/admin.css'));
for (const file of ['Start-HTTPS-Self.command', 'Start-HTTPS-Guests.command', 'Start-HTTPS.command', 'HTTPS.md', 'Check-Hotspot.command', 'Home-Hotspot.command', 'Preview-Hotspot.command', 'sample-page.css', 'HOTSPOT.md',
  'Start-Mac.command', 'Start-Windows.cmd', 'README.md',
  'Preview-Registration.command','Preview-Returns.command','Start-HTTPS-Registration.command','Start-HTTPS-Returns.command',
  'Start-HTTPS-Accelerated.command','REGISTRATION.md',
  'Match-My-Profile.command', 'Match-My-Profile.cmd',
  'Guest-Portal.command', 'Preview.command', 'Guest-Portal.cmd', 'portal.css', 'PORTAL.md',
  'home-session.mjs', 'home-reader.mjs', 'run-home.mjs', 'start-home.mjs']) {
  await copyFile(new URL(file, import.meta.url), resolve(folder, file));
}
await writeFile(resolve(folder, 'home-bundle.html'), await bundle('home'));
await writeFile(resolve(folder, 'Central Connect Dashboard.html'), await bundle('dashboard'));
for (const [asset, name] of [
  ['../../public/studio-assets/crosspointe-full-white.png','crosspointe-full-white.png'],
  ['../../public/fonts/reporting/montserrat-v31-latin.woff2','montserrat-v31-latin.woff2'],
  ['../../public/icons/central-192.png','central-192.png'],
  ['../../public/fonts/reporting/OFL-Montserrat.txt', 'OFL-Montserrat.txt'],
]) await copyFile(new URL(asset, import.meta.url), resolve(folder, name));
await build({
  entryPoints: ['./run-portal.mjs', './run-hotspot.mjs', './run-home-https.mjs', './run-registration.mjs'].map(name => fileURLToPath(new URL(name, import.meta.url))),
  bundle: true, platform: 'node', format: 'esm', target: 'node24',
  outdir:folder, outExtension:{'.js':'.mjs'},
});

import {makeAccount} from './nas-auth.mjs';
import {writeFileSync,readFileSync} from 'node:fs';
try {
  const [username,path] = process.argv.slice(2);
  const password = readFileSync(0,'utf8');
  const account = await makeAccount(username,password);
  writeFileSync(path,JSON.stringify(account),{flag:'wx',mode:0o600});
} catch {
  console.error('Account setup failed. Use a new file and a passphrase of 15 to 128 bytes.');
  process.exitCode=1;
}

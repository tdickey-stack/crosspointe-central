import {existsSync, readFileSync} from 'node:fs';

const asset = new URL('./central-192.png', import.meta.url);
const logo = readFileSync(existsSync(asset) ? asset : new URL('../../public/icons/central-192.png', import.meta.url)).toString('base64');
const styles = readFileSync(new URL('./portal.css', import.meta.url), 'utf8');
const escape = text => String(text ?? '').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');

export function page({step, csrf, demo, hotspot, self, message, fields={}, choices={}, outcome, linked}) {
  const hidden = `<input type="hidden" name="csrf" value="${csrf}">`;
  const action = (path,label) => `<form method="post" action="/${path}">${hidden}<button class="secondary">${label}</button></form>`;
  const field = (key,label,type,autocomplete,limit) => `<label class="field">${label}
    <input name="${key}" type="${type}" autocomplete="${autocomplete}" maxlength="${limit}" value="${escape(fields[key])}" required></label>`;
  const check = (key,label,required=false) => `<label class="check"><input name="${key}" type="checkbox" value="yes" ${required?'required':''} ${choices[key]?'checked':''}><span>${label}</span></label>`;
  const registered = step === 'connected';
  const results = {mismatch:'Details did not match your own Planning Center profile.',phone:'Profile matched, but the phone connection could not be confirmed.',unavailable:'Lookup incomplete. Check your connection and People access.',match:'Existing active profile matched',new:'New sample profile created',review:self?'Couldn’t confirm a unique match. Check for shared contact details or duplicates.':'Held for review. No automatic link.'};
  const preview = hotspot ? '' : self ? '<div class="preview">Home test · Read-only People access · No messages sent</div>' : `<div class="preview">${demo?'Preview':'Home phone'} · Sample directory · No messages sent</div>`;
  const info = `<details><summary>How we use your information</summary>
    <p>${self?'Your details are checked against the active adult profile of your own Planning Center account. An exact match is checked for duplicates in CrossPointe People. No profiles or subscriptions are changed.':'CrossPointe checks your name, email and phone to find or create a profile. Shared or conflicting details need review.'}</p>
    <p>Central Connect uses a device identifier, connection times and your profile ID for attendance. It collects no browsing history or GPS location. This test clears the local link and counts when it ends. Remove the link here to clear them sooner. UniFi and Planning Center keep their own logs.</p>
    <p>For data or deletion requests, <a href="https://www.crosspointe.tv/contact" rel="noreferrer">contact CrossPointe</a>.</p>
    ${hotspot || self?'':'<p>This one-hour preview uses sample records in memory. It simulates contact verification. Nothing goes to Planning Center.</p>'}</details>`;
  const review = !hotspot && registered ? `<aside class="result"><b>Local test result</b>
    <p>${results[outcome]}<br>${linked?'Device linked for this test.':'Visit counting is off.'}</p>
    <span>Email ${choices.email?'requested':'off'} · Texts ${choices.sms?'requested':'off'}</span></aside>
    <a class="board" href="/scoreboard">View local Scoreboard →</a>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <title>CrossPointe · Guest Wi-Fi</title><style>${styles}</style></head>
    <body><main><div class="mast"><img width="38" height="38" alt="" src="data:image/png;base64,${logo}">
    <div>CrossPointe <span>Church</span></div></div>
    <section>
    <div class="eyebrow"><svg aria-hidden="true" width="19" height="16" viewBox="0 0 20 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">
      <path d="M1 5Q10 -2 19 5 M4.5 8.5Q10 4 15.5 8.5 M8 12Q10 10 12 12"/><circle cx="10" cy="15" r=".35"/></svg>
      Guest Wi-Fi</div>
    <h1>${registered?(hotspot?'You’re connected':self?(linked?'Profile matched':outcome==='match'?'Device unlinked':'No link created'):'You’re all set'):self?'Match my profile':'Welcome to CrossPointe'}</h1>
    ${message?`<p class="notice" role="alert">${escape(message)}</p>`:''}
    ${registered?`<p>${hotspot?'Enjoy your visit. You can close this window.':self?'Your read-only check is complete.':'Your test registration is complete.'}</p>
      ${review}
      ${(hotspot?choices.visits:linked)?action('unlink','Remove device link'):''}
      ${hotspot?'':action('again',self?'Check my details again':'Try another guest')}`:`
      <p>${self?'Use the name, email and phone on your CrossPointe profile. This home test only reads Planning Center.':hotspot?'Enter your details to connect. We’ll find or create your church profile.':'Try the guest form with sample details. We’ll find or create a profile in a temporary directory.'}</p>
      ${hotspot || self?'':`<details class="examples"><summary>Sample guests to try</summary>
      <p>Use <b>Jordan Taylor</b>, jordan@example.com and 615-555-0101 for an existing guest.</p>
      <p>Use <b>Alex Rivera</b>, alex@example.com and 615-555-0103 for a new guest.</p>
      <p>Try Jordan’s email with Alex’s phone for a conflict.</p></details>`}
      <form method="post" action="/connect">${hidden}
      <div class="names">${field('firstName','First name','text','given-name',100)}${field('lastName','Last name','text','family-name',100)}</div>
      ${field('email','Email address','email','email',254)}
      ${field('phone','Mobile number (US)','tel','tel',35)}
      ${check('adult','I’m 18 or older and this is my own device.',true)}
      <fieldset><legend>${hotspot?'Optional':'Optional · test only'}</legend>
      ${check('updates','Email me occasional CrossPointe news.')}
      ${check('sms','Text me occasional church updates.')}
      </fieldset>
      <div class="terms" id="attendance"><strong>Attendance reporting required</strong>
      <p>By continuing, you agree that CrossPointe may link ${self || (!hotspot && !demo)?'your test phone':demo?'the sample phone':'this device'} to your profile and count Wi-Fi connections and return visits as attendance during this one-hour test.</p></div>
      <button name="attendance" value="agree-v2" aria-describedby="attendance">${self?'Agree and check my profile':hotspot?'Agree and connect':'Agree and test registration'}</button></form>`}
      ${info}</section>${preview}</main></body></html>`;
}

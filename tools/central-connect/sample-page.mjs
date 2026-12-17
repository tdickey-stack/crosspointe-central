import {existsSync, readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {samples} from './registration-samples.mjs';

function asset(name, folder) {
  const local = new URL(name, import.meta.url);
  return readFileSync(existsSync(local) ? local : new URL('../../public/' + folder + '/' + name, import.meta.url)).toString('base64');
}
const logo = asset('crosspointe-full-white.png', 'studio-assets');
const font = asset('montserrat-v31-latin.woff2', 'fonts/reporting');
const css = readFileSync(new URL('sample-page.css', import.meta.url), 'utf8');

// The original one-phone and group modes only accept a fixed selection.
const profiles = new Map([
  ['returning', {firstName:'Jordan', lastName:'Taylor', email:'jordan@example.com', phone:'615-555-0101'}],
  ['new', {firstName:'Alex', lastName:'Rivera', email:'alex@example.com', phone:'615-555-0103'}],
]);

export function sampleContact(input) {
  const allowed = ['csrf','sample','updates','sms','adult','attendance'];
  for (const [name,value] of input) {
    if (!allowed.includes(name) || input.getAll(name).length !== 1 ||
        (['adult','updates','sms'].includes(name) && value !== 'yes')) return null;
  }
  return profiles.get(input.get('sample'));
}

const codeField = `<label class="pilot">Mac test code
    <input name="pilotCode" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required placeholder="6 digits" autocomplete="off">
  </label>`;

// This picker contains fixed test data, never directory search results.
const fillExample = `const picker=document.querySelector('#example');
picker.addEventListener('change',()=>{
  const values=picker.selectedOptions[0].dataset;
  for (const key of ['firstName','lastName','email','phone']) {
    picker.form.elements[key].value=values[key] || '';
  }
});`;
const watchPhone = `const banner=document.querySelector('#phone-state');
let busy=false;
async function checkPhone() {
  if (document.hidden || busy) return;
  busy=true;
  try {
    const response=await fetch('/status',{cache:'no-store',redirect:'error'});
    if (!response.ok) throw Error();
    if (await response.text()!==banner.dataset.state) location.replace('/');
    else banner.hidden=true;
  } catch {
    banner.hidden=false;
  } finally { busy=false; }
}
setInterval(checkPhone,3000);
document.addEventListener('visibilitychange',checkPhone);`;
const scriptPolicy = code => "; script-src 'sha256-"+createHash('sha256').update(code).digest('base64')+"'";
export const examplePolicy = scriptPolicy(fillExample);
export const watchPolicy = scriptPolicy(watchPhone)+"; connect-src 'self'";
const examplePicker = required => `<label class="contact example">Fictional guest
  <select id="example"${required?' required':''}><option value="">Choose a sample</option>
  ${samples.map(s=>`<option data-first-name="${s.firstName}" data-last-name="${s.lastName}" data-email="${s.email}" data-phone="${s.phone}">${s.firstName} ${s.lastName} · ${s.label}</option>`).join('')}
  </select></label><script>${fillExample}</script>`;

function returnControls(status,token) {
  const connected = status === 'connected';
  const intro = connected ? 'This simulated phone is online. The pass lasts 60 simulated minutes. Each second counts as one minute.' :
    status === 'expired' ? 'The simulated pass has expired. Reconnect for another pass without filling out the form again.' :
    'This simulated phone is disconnected. Reconnect to start another visit on the same pass.';
  const control = (path,label,secondary=false) =>
    `<form method="post" action="/${path}">${token}<button${secondary?' class="secondary"':''}>${label}</button></form>`;
  return `<p>${intro}</p>
    <p role="alert" id="phone-state" data-state="${status}" hidden>The saved preview is offline. Restart it on the Mac to continue.</p>
    <script>${watchPhone}</script>
    ${connected ? control('disconnect','Disconnect') : control('reconnect','Reconnect')}
    ${status!=='expired' ? control('expire','End simulated pass',true) : ''}
    <div id="terms" class="return-options"><strong>Test a different private address</strong>
      <p>Forget this simulated phone and register again. Previous visits stay on the Mac.</p>
      ${control('rotate','Use a new private address',true)}</div>
    <details class="return-options"><summary>Stop visit counting</summary>
      <p>Remove the saved phone link, registration and its visits. Fictional directory edits stay in place.</p>
      ${control('unlink','Remove this registration',true)}</details>`;
}

const homeTerms=`<div id="terms"><strong>Attendance reporting</strong>
  <p>By connecting, you agree to let the test Mac remember this device and count its Wi-Fi visits during Hogwarts tests.</p>
  <details><summary>What gets saved</summary>
  <p>This Mac saves a private device code, fictional details, choices, staff decisions and visits until reset. An encrypted UniFi reference lets us check an active pass after a restart. UniFi keeps its own logs. Ask the test operator to forget your device or reset the test.</p></details></div>`;

function contactForm({step, token, check, choices, displayOnly, registrationPreview, simulated, saved, connection, homeReturns, returning, accelerated}) {
  if (displayOnly || step === 'failed') return '';
  if (saved && connection) return returnControls(connection,token);
  if (step === 'code') return `<p>This test is for the person running Central Connect on the Mac. Enter the code shown in Terminal to continue.</p>
    <form method="post" action="/unlock" autocomplete="off">${token}${codeField}<button>Continue</button></form>`;
  if (step === 'connected') return `<p>${accelerated?'This test granted a 5-minute Wi-Fi pass. You can close this window.':simulated?'This test used simulated Wi-Fi. Your connection hasn’t changed.':'You can close this window.'}</p>
    ${simulated ? `<form method="post" action="/again">${token}<button>Try another guest</button></form>` : ''}
    ${choices.visits ? `<form method="post" action="/unlink">${token}<button class="secondary">Stop visit counting</button></form>` : ''}`;
  const acceleratedNotice = accelerated ? '<p>Each Wi-Fi pass lasts 5 real minutes. Attendance runs 10× faster, so 20 test minutes take about 2 real minutes. Use fictional profiles only.</p>' : '';
  if (returning) return `<p>${accelerated?'We recognize this device. Enter the code from the Mac to reconnect.':'We recognize this device. Enter the code from the Mac to reconnect for one hour.'}</p>
    ${acceleratedNotice}
    <form method="post" action="/connect" autocomplete="off">${token}${codeField}
    ${check('adult','I’m 18 or older and using my own device.',true)}
    <div class="return-options">${homeTerms}</div>
    <button name="attendance" value="agree-v3" aria-describedby="terms">Agree and reconnect</button></form>`;
  const fixed=saved || homeReturns;
  const field = (name,label,type,limit) => `<label class="contact">${label}
    <input type="${type}" name="${name}" maxlength="${limit}" required autocomplete="off"${fixed?' readonly':''}></label>`;
  return `<p>${accelerated?'Choose a guest sample and use the test code from the Mac.':homeReturns?'Choose a fictional guest for this one-hour Wi-Fi pass. Use the test code from the Mac.':saved?'Choose a fictional guest to simulate a phone. This preview saves visits on this Mac between runs.':registrationPreview?'Use fictional details only. Choose a sample or use an @example.com email and a phone like 615-555-0123.':'Enter your own details as they appear in Planning Center. We’ll check them using read-only access.'}</p>
    ${acceleratedNotice}
    <form method="post" action="/connect" autocomplete="off">${token}
    ${registrationPreview?examplePicker(fixed):''}
    <div class="names">${field('firstName','First name','text',100)}${field('lastName','Last name','text',100)}</div>
    ${field('email','Email address','email',254)}
    ${field('phone','US phone number','tel',35)}
    ${registrationPreview && !simulated?codeField:''}
    ${check('adult','I’m 18 or older and using my own device.',true)}
    <fieldset class="optional"><legend>Stay in touch <span>Optional · test only</span></legend>
    ${check('updates','Email me occasional church news.')}
    ${check('sms','Text me occasional church updates.')}
    </fieldset>
    ${homeReturns?homeTerms:`<div id="terms"><strong>Attendance reporting</strong>
    ${saved?`<p>By connecting, you agree to link this simulated phone to a fictional registration and count its visits.</p>
    <details><summary>What gets saved</summary><p>A cookie represents your simulated phone for up to 30 days. This Mac saves a code for the link, sample details, choices, staff decisions and visit history until reset. Reopen this page in the same browser to return. No real Wi-Fi or Planning Center data is used.</p></details>`:`
    <p>By connecting, you agree that CrossPointe may link ${simulated?'a simulated phone':'this device'} to ${registrationPreview?'a fictional profile':'your profile'} and count Wi-Fi visits on the Mac during this one-hour test.</p>
    <details><summary>How we use your information</summary>
    <p>${registrationPreview?'We check your sample details against a temporary fictional directory. Only the local reviewer can see the result. No information goes to Planning Center.':'We check for a unique match to the operator’s profile.'} The Mac keeps the device link, visit times and choices in memory until the test ends. Stop visit counting here or stop the test on the Mac to remove the link. ${registrationPreview?(simulated?'':'UniFi keeps its own logs.'):'UniFi and Planning Center keep their own logs.'}</p></details>`}</div>
    `}
    <button name="attendance" value="${homeReturns?'agree-v3':'agree-v2'}" aria-describedby="terms">Agree and connect</button></form>`;
}

export function samplePage({step, csrf, choices, message, linked, simulated, displayOnly, createdSample, secureSample, multipleGuests, selfPilot,registrationPreview,saved=false,connection,homeReturns,returning,accelerated}) {
  const connected = step === 'connected';
  const acceleratedTest = homeReturns === true && accelerated === true;
  const token = `<input type="hidden" name="csrf" value="${csrf}">`;
  const check = (name, label, required = false) => `<label class="check"><input type="checkbox" name="${name}" value="yes" ${required?'required':''} ${choices[name]?'checked':''}><span>${label}</span></label>`;
  const profilesMarkup = [...profiles].map(([id, person]) => `<label class="person">
    <input type="radio" name="sample" value="${id}" required ${(choices.sample || 'returning') === id?'checked':''}>
    <span><strong>${person.firstName} ${person.lastName}</strong><small>${person.email}</small><small>${person.phone}</small></span>
    <b>${id === 'returning' || createdSample?'Returning':'New'}</b></label>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>CrossPointe · Guest Wi-Fi</title>
    <style>@font-face{font-family:Montserrat;src:url(data:font/woff2;base64,${font}) format('woff2');font-weight:100 900;font-display:swap}${css}</style></head>
    <body><main>
    <header><div class="brand"><img alt="CrossPointe Church with a Heart" src="data:image/png;base64,${logo}"></div>
    <div class="wifi"><svg aria-hidden="true" viewBox="0 0 24 20" width="21" height="18" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M2 6Q12 -2 22 6M5.5 10Q12 4.5 18.5 10M9 14Q12 11.5 15 14"/><circle cx="12" cy="18" r=".65"/></svg>Guest Wi-Fi</div></header>
    <section>
    <div class="tag">${acceleratedTest?'Accelerated test · Hogwarts':saved?'Saved preview · Simulated Wi-Fi':selfPilot?'Home test · My profile':displayOnly?'Display only · Hogwarts':simulated?'Mac preview · Simulated Wi-Fi':multipleGuests?'Home test · Hogwarts':'Home test · One phone'}</div>
    <h1>${returning && step==='welcome'?'Welcome back':saved && connection ? (connection==='connected'?'You’re connected!':'Welcome back') : connected?(simulated?'Test complete':'You’re connected!'):'Welcome to CrossPointe'}</h1>
    ${message?'<p role="alert">'+message+'</p>':''}
    ${selfPilot || registrationPreview ? contactForm({step, token, check, choices, displayOnly, registrationPreview, simulated,saved,connection,homeReturns,returning,accelerated:acceleratedTest}) : connected?`<p>${simulated?'The simulated connection worked. Your Wi-Fi hasn’t changed.':'Enjoy your visit. You can close this window.'}</p>
       ${linked?`<form method="post" action="/unlink">${token}<button class="secondary">Remove test link</button></form>`:''}
       ${simulated?`<form method="post" action="/again">${token}<button>Try another guest</button></form>`:''}`:`
    ${displayOnly?'<p>This check shows how the branded page opens on guest Wi-Fi.</p>':''}
    ${displayOnly?'<fieldset disabled>':`<form method="post" action="/connect" autocomplete="off">${token}`}
    <fieldset><legend>Choose a fictional guest</legend>
    ${profilesMarkup}</fieldset>
    ${secureSample?codeField:''}
    ${check('adult','I’m 18 or older and using my own device.',true)}
    <fieldset class="optional"><legend>Stay in touch <span>Optional</span></legend>
    ${check('updates','Email me occasional church news.')}
    ${check('sms','Text me occasional church updates.')}
    </fieldset>
    <div id="terms"><strong>Attendance reporting</strong>
      <p>${displayOnly?'Device linking and visit counting are disabled for this display check.':`By connecting, you agree to link ${simulated?'a simulated phone':'this phone'} to the sample profile and count Wi-Fi visits locally during this one-hour test.`}</p></div>
    <button name="attendance" value="agree-v2" aria-describedby="terms"${displayOnly?' disabled':''}>${displayOnly?'Connect disabled':simulated?'Agree and test connection':'Agree and connect'}</button>
    ${displayOnly?'</fieldset>':'</form>'}`}
    <footer>${selfPilot?'No profile changes, subscriptions or messages.':'Sample profiles only. No messages or Planning Center changes.'}</footer>
    </section></main></body></html>`;
}

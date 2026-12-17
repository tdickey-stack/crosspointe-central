import {randomBytes, createHmac} from 'node:crypto';
import {normalizeContact} from './guest-match.mjs';
import {createPreviewRegistration} from './guest-registration.mjs';
import {homeSession} from './home-session.mjs';
import {examplePolicy, sampleContact, samplePage} from './sample-page.mjs';
import {privateIP} from './home-reader.mjs';
import {page} from './portal-page.mjs';
import {fictionalContact} from './registration-samples.mjs';
import {knownExample} from './return-visits.mjs';

const random = () => randomBytes(32).toString('base64url');

const single = (params, key) => params.getAll(key).length === 1 ? params.get(key) : null;
const contactKeys = ['firstName','lastName','email','phone'];
const selfFields = ['csrf',...contactKeys,'adult','attendance','updates','sms'];
const only = (input, keys) => input.size === new Set(input.keys()).size &&
  [...input.keys()].every(key => keys.includes(key));
const redirect = (res, location = '/') => res.writeHead(303, {Location: location}).end();
const fail = (res, code = 400) => res.writeHead(code, {'Content-Type':'text/plain; charset=utf-8'})
  .end('This request has expired or is unavailable. Reopen the guest Wi-Fi page.');

export async function formData(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/x-www-form-urlencoded') throw Error();
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 4096) throw Error();
  }
  return new URLSearchParams(body);
}

// One verified connection per portal instance. A redirect or browser cannot supply a
// participant ID. The device binding comes exclusively from the server settings.
export function createPortal({origin, demo = false, sample = false, device, registration, selfMatch, gateway, dashboard, preview,
  verifyPilotCode, multipleGuests = false, now = Date.now}) {
  const hotspot = Boolean(gateway.admit);
  const address = new URL(origin);
  const self = selfMatch !== undefined;
  const homeHttps = verifyPilotCode !== undefined;
  const selfPilot = self && homeHttps;
  const secureSample = sample && homeHttps;
  const homeReturns=preview?.homeReturns===true;
  if (homeReturns && (!homeHttps || !multipleGuests || !gateway.recognition || typeof preview.prepare!=='function'))
    throw Error('Invalid Hogwarts recognition');
  if (preview !== undefined && (!preview || (preview.saved && !homeReturns) || sample || self || registration !== undefined ||
      preview.simulated !== demo || (!homeReturns && typeof preview.register !== 'function') ||
      (demo ? hotspot || address.hostname !== '127.0.0.1' || gateway.peer !== '127.0.0.1' : !homeHttps)))
    throw Error('Invalid registration preview');
  if (homeHttps && (typeof verifyPilotCode !== 'function' || demo || !hotspot || !(sample || self || preview) ||
      origin !== 'https://wifi-home.crosspointe.tv:43880' || !privateIP(gateway.peer))) {
    throw Error('Invalid home HTTPS configuration');
  }
  if (selfPilot && (multipleGuests || typeof gateway.current !== 'function' || typeof gateway.withinWindow !== 'function'))
    throw Error('Invalid self-test configuration');
  if (sample && !secureSample) {
    const validHost = demo ? address.hostname === '127.0.0.1' && gateway.peer === '127.0.0.1' :
      privateIP(address.hostname) && privateIP(gateway.peer) && address.hostname !== gateway.peer;
    if (address.protocol !== 'http:' || !validHost) throw Error('Invalid portal configuration');
  }
  if ((self && (typeof selfMatch !== 'function' || demo || (hotspot && !selfPilot) || registration !== undefined)) ||
      address.origin !== origin || !device ||
      (sample && (!hotspot || self || registration !== undefined)) ||
      (hotspot && !sample && !selfPilot && !preview && (demo || address.protocol !== 'https:' || typeof registration !== 'function')) ||
      (!hotspot && address.hostname !== '127.0.0.1')) throw Error('Invalid portal configuration');
  let createdSample = false;
  const phone=homeReturns ? preview.prepare(gateway.recognition) : null;
  const returning=phone?.returning===true;
  const render = sample || selfPilot || preview ? state => samplePage({...state, simulated:demo, createdSample,
    secureSample, multipleGuests, selfPilot, homeReturns,returning,accelerated:preview?.accelerated,registrationPreview:Boolean(preview)}) : page;
  const register = preview ? null : self ? selfMatch : hotspot && !sample ? registration : createPreviewRegistration();
  const expires = now() + 3600000;
  const salt = random();
  const token = value => createHmac('sha256', salt).update(value).digest('base64url');
  const deviceToken = token(device);
  const cookie = homeHttps ? '__Host-cc_home' : preview ? 'cc_registration' : sample ? 'cc_sample' : hotspot ? '__Host-cc_portal' : self ? 'cc_self_match' : 'cc_guest_form';
  let session, binding, observe, reading, previewDevice, sequence = 0;

  function setSessionCookie(res) {
    res.setHeader('Set-Cookie', cookie + '=' + session.id +
      '; HttpOnly; SameSite=Lax; Path=/; Max-Age=3600' + (hotspot && (!sample || secureSample) ? '; Secure' : ''));
  }

  function clear() {
    binding = observe = reading = undefined;
    sequence = 0;
  }

  // Private, server-side lookup. Neither the person ID nor the device token
  // is serialized to the dashboard, guest browser or logs.
  function resolveDevice(observedDevice) {
    if (!binding || now() >= binding.expires || binding.deviceToken !== token(observedDevice)) return null;
    return {orgId: binding.orgId, personId: binding.personId};
  }

  // A link starts its own clock. No previous observations are imported.
  async function tick() {
    if (preview && !demo && previewDevice) {
      const current = previewDevice;
      let status;
      try { status = await gateway.status(); } catch { status = 'unknown'; }
      const at = now();
      if (current === previewDevice && at < expires) preview.observe(current,status,at);
      return;
    }
    const active = binding;
    if (!active || now() >= expires) return;
    let state;
    try {
      if (demo) {
        const i = sequence++ % 32;
        state = i === 24 ? 'away' : i === 29 ? 'unknown' : 'connected';
      } else {
        state = await gateway.status();
      }
    } catch { state = 'unknown'; }
    if (active !== binding || now() >= expires || !resolveDevice(device)) return;
    const at = demo ? active.created + (sequence - 1) * 60000 : now();
    if (!reading || reading.at < at) reading = observe(state, at);
  }

  async function registerAndLink(s, contact, choices, active) {
    const result = await register({contact,choices:{...choices},submittedAt:now(),active});
    if (!active()) return;
    if (sample && result?.kind === 'new') createdSample = true;
    if (self && ['mismatch','review','unavailable'].includes(result?.kind)) s.outcome = result.kind;
    if ((result?.kind === 'match' || (!self && result?.kind === 'new')) && typeof result.personId === 'string' && result.personId.trim()) {
      s.outcome = self ? 'phone' : result.kind;
      if (choices.visits && await gateway.present() && active()) {
        binding = {deviceToken,orgId:((hotspot && !sample) || self)?'2453':'sample',personId:result.personId,created:now(),expires,noticeVersion:2};
        s.outcome = result.kind;
        observe = homeSession();
        await tick();
      }
    }
  }

  async function handle(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    const peer = req.socket.remoteAddress?.replace(/^::ffff:/, '');
    if ((homeHttps && !req.socket.encrypted) || req.headers.host !== address.host || !req.url.startsWith('/') || req.url.startsWith('//') ||
        (hotspot && peer !== gateway.peer)) return fail(res, 403);
    if (now() >= expires) { clear(); session = null; return fail(res, 410); }
    const url = new URL(req.url, origin);
    if (url.origin !== origin) return fail(res, 403);
    const path = url.pathname;
    const get = req.method === 'GET';

    if (!get && (req.method !== 'POST' || req.headers.origin !== origin)) return fail(res, 403);
    if (!hotspot && !preview && get && ['/scoreboard','/reading'].includes(path)) {
      if (path === '/scoreboard') return res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}).end(dashboard);
      return res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({
        simulated: demo, result: reading || null, portal: true, linked: Boolean(binding),
      }));
    }
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'" +
      (preview ? examplePolicy : ''));
    const sid = req.headers.cookie?.split(/;\s*/).find(value => value.startsWith(cookie + '='))?.slice(cookie.length + 1);
    if (sample && demo && get && path === '/' && (!session || sid !== session.id)) {
      return redirect(res, gateway.previewEntry);
    }
    if (get && hotspot && path.startsWith('/guest/s/')) {
      if (session?.busy) return fail(res,409);
      if (!await gateway.admit({url, remoteAddress: peer}) || session?.busy) return fail(res, 403);
      if (homeHttps) {
        res.setHeader('Referrer-Policy', 'no-referrer');
        // Repeated iOS probes for the same verified connection must not
        // invalidate a form that is already open in another captive window.
        if (session) {
          if (binding || session.step !== (selfPilot ? 'code' : 'welcome')) return fail(res,409);
          setSessionCookie(res);
          return redirect(res);
        }
      }
      // A new captive redirect requires a fresh form and device authorization.
      if (session) {
        clear();
        session = null;
      }
    } else if (!(get && !hotspot && path === '/') && (!session || sid !== session.id)) {
      return fail(res, 403);
    }
    if (!session || sid !== session.id) {
      if (binding || session?.busy) return fail(res,409);
      session = {id:random(), csrf:random(), step:selfPilot?'code':'welcome',choices:{}};
      setSessionCookie(res);
    }
    const s = session;
    if (hotspot && get && path.startsWith('/guest/s/')) return redirect(res);
    if (get && path === '/') {
      if ((selfPilot || homeReturns) && s.step !== 'connected' && !gateway.withinWindow()) return fail(res,410);
      const html = render({...s, demo, hotspot, self, linked:Boolean(binding)});
      return res.writeHead(200, {'Content-Type':'text/html; charset=utf-8'}).end(html);
    }
    if (s.busy) return fail(res,409);
    s.busy = true;
    try {
      if (get) return fail(res,404);
      const input = await formData(req);
      if (single(input,'csrf') !== s.csrf || s !== session) return fail(res,403);
      s.csrf = random();
      s.message = '';
      if (selfPilot && path === '/unlock' && s.step === 'code') {
        if (!only(input,['csrf','pilotCode'])) return fail(res);
        if (!verifyPilotCode(single(input,'pilotCode'))) {
          s.message = 'Check the six-digit code on the Mac. If it expired, restart the home test.';
          return res.writeHead(422, {'Content-Type':'text/html; charset=utf-8'}).end(render(s));
        }
        // A captive probe may hold the old cookie. Only the browser that
        // supplied the operator's one-use code can submit contact details.
        s.id = random();
        s.step = 'welcome';
        setSessionCookie(res);
        return redirect(res);
      }
      if (path === '/again' && (!hotspot || (sample && demo)) && s.step === 'connected') {
        clear();
        previewDevice = undefined;
        s.step = 'welcome';
        s.choices = {};
        s.outcome = undefined;
        return redirect(res);
      }
      if (path === '/unlink' && s.step === 'connected' && s.choices.visits) {
        if (homeReturns) {
          if (!only(input,['csrf']) || !gateway.current() || !phone.remove()) return fail(res,409);
        } else if (preview) {
          preview.withdraw(previewDevice);
          previewDevice = undefined;
        }
        clear();
        s.choices.visits = false;
        if (selfPilot) s.outcome = 'removed';
        s.message = selfPilot || preview ? 'Visit counting is off for this test.' : 'Device link removed. Visit counting has stopped.';
        return redirect(res);
      }
      if (path !== '/connect' || s.step !== 'welcome') return fail(res,403);
      if (preview && !returning && !preview.available()) return fail(res,503);
      const requireCode = secureSample || (preview && homeHttps);
      const code = requireCode && single(input,'pilotCode');
      if (requireCode) input.delete('pilotCode');
      if (selfPilot || preview) {
        if (homeHttps && (!gateway.withinWindow() || !gateway.current())) return fail(res,410);
        if (!only(input,returning?['csrf','adult','attendance']:selfFields) ||
            ['updates','sms'].some(key => input.has(key) && input.get(key) !== 'yes')) return fail(res);
      }
      const checked = key => single(input,key) === 'yes';
      const fields = sample ? sampleContact(input) : Object.fromEntries(contactKeys.map(key=>[key,single(input,key)]));
      const contact = preview ? fictionalContact(fields) : normalizeContact(fields);
      const choices = {email:checked('updates'),sms:checked('sms'),visits:single(input,'attendance') === (homeReturns?'agree-v3':'agree-v2')};
      if ((!returning && (!contact || (homeReturns && !knownExample(contact)))) || !checked('adult') || !choices.visits) {
        const html = render({...s,demo,hotspot,self,fields:selfPilot || preview ? undefined : fields,choices:{...choices,sample:single(input,'sample'),updates:choices.email,adult:checked('adult')},
          message:returning ? 'Confirm you’re an adult using your own device and agree to the attendance notice.' :
            preview ? 'Choose a fictional example, confirm you’re an adult using your own device and agree to the attendance notice.' :
            sample ? 'Choose a sample guest, confirm this is your device and use the agreement button.' : !choices.visits ? 'Review the attendance notice and use the agreement button to continue.' : 'Enter your first and last name, email and 10-digit US phone number. Confirm you’re an adult using your own device.'});
        return res.writeHead(422, {'Content-Type':'text/html; charset=utf-8'}).end(html);
      }
      if (requireCode && !verifyPilotCode(code)) {
        const html = render({...s,choices:{...choices,sample:single(input,'sample'),updates:choices.email,adult:true},
          message:'Check the six-digit code on the Mac. If it expired, restart the home test.'});
        return res.writeHead(422, {'Content-Type':'text/html; charset=utf-8'}).end(html);
      }
      const active = () => s === session && now() < expires && (!(selfPilot || (preview && homeHttps)) || (gateway.current() && choices.visits));
      const reserve=homeReturns ? ()=>active() && gateway.withinWindow() && phone.reserve() : undefined;
      if (!active() || !await gateway.grant(reserve)) throw Error();
      if (!active()) return fail(res,410);
      if (homeReturns && !phone.confirm(contact,choices)) return fail(res,409);
      s.step = 'connected';
      s.choices = choices;
      if (homeReturns) return redirect(res);
      if (preview) {
        // One simulated admission per submission. The next demo guest gets
        // a new token without erasing the previous guest's attendance.
        previewDevice = demo ? random() : deviceToken;
        preview.register({device:previewDevice,contact,choices});
        if (!demo) await tick();
        return redirect(res);
      }
      s.outcome = self ? 'unavailable' : 'review';
      // Guest success, response time and withdrawal controls are independent
      // of People results. The captive sheet may close as Wi-Fi comes online.
      if (selfPilot) {
        s.matching = true;
        void registerAndLink(s, contact, choices, active).catch(() => {
          if (active()) s.outcome = 'unavailable';
        }).finally(() => { s.matching = false; });
      } else await registerAndLink(s, contact, choices, active);
      return redirect(res);
    } catch {
      if ((selfPilot || preview) && s.step !== 'connected') {
        s.step = 'failed';
        s.message = 'We couldn’t confirm Wi-Fi access. Check the Mac and UniFi before trying again.';
      } else if (s.step !== 'connected') s.message = 'We couldn’t confirm the Wi-Fi connection. Reconnect your phone and try again.';
      return redirect(res);
    } finally { s.busy = false; }
  }
  return {
    handle: (req, res) => handle(req, res).catch(() => {
      if (!res.headersSent) fail(res); else res.end();
    }),
    resolveDevice,
    // Read only on the operator's separate loopback listener.
    operatorReading() {
      if ((!sample && !selfPilot) || now() >= expires) return null;
      return {simulated:demo, linked:Boolean(binding), result:reading || null,
        stage:session?.busy ? 'checking' : session?.message && session.step === 'welcome' ? 'failed' :
          session?.step || 'waiting', outcome:session?.matching && session.choices.visits ? 'checking' : session?.outcome,
        ...(session?.step === 'connected' && {email:session.choices.email, sms:session.choices.sms})};
    },
    tick: async () => {
      if (now() >= expires) { clear(); session = null; return; }
      await tick();
    },
  };
}

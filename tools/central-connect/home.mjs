import {mountBoard} from './board.jsx';
import {homeMetrics} from './home-session.mjs';

const update = mountBoard(document.querySelector('#board'), homeMetrics);
const reading = document.querySelector('#reading');
const labels = {connected: 'Phone connected', away: 'Phone not reported on Wi-Fi',
  unknown: 'Reading unavailable. Check your home configuration or connection.'};

async function refresh() {
  try {
    const response = await fetch('/reading', {cache: 'no-store', signal: AbortSignal.timeout(4000)});
    const {simulated, result, portal, linked, stage, outcome, email, sms, lastCheck, selfPilot, windowExpired} = await response.json();
    if (stage) {
      const sample = {match:'Existing sample matched', new:'New sample created', review:'Sample needs review'};
      const self = {
        checking:'Checking your profile…',
        match:'Your profile matched. Device linked for this test.',
        mismatch:'Details did not match the token owner.',
        review:'Another visible profile shares these details. Review needed.',
        phone:'Profile matched. Could not reconfirm the phone.',
        unavailable:'People lookup incomplete. No link created.',
        removed:'Visit counting stopped.',
      };
      const checks = {
        'missing-session':'Phone reached the Mac without a valid guest session. Rejoin guest Wi-Fi.',
        'checking-redirect':'Phone reached the Mac. Checking the guest redirect…',
        'redirect-rejected':'Phone reached the Mac. Check the redirect, AP and guest identity in UniFi.',
        'redirect-accepted':'Redirect accepted. Waiting for the guest page to open.',
      };
      const status = {
        waiting:checks[lastCheck] || 'Waiting for the guest redirect.',
        code:lastCheck === 'code-locked' ? 'Code locked. Restart the test.' : 'Waiting for the Mac code on your phone.',
        welcome:selfPilot || lastCheck === 'page-opened' || simulated ? 'Guest form opened. Waiting for submission.' : checks[lastCheck],
        checking:'Checking guest access…', failed:'Access unconfirmed. Check UniFi before retrying.',
        connected:(simulated?'Simulated access':'Guest access confirmed') + ' · ' +
          ((selfPilot ? self : sample)[outcome] || 'Link unavailable') + ' · Email ' + (email?'on':'off') + ' · Texts ' + (sms?'on':'off') +
          ' (test only)',
      };
      document.querySelector('#environment').textContent = selfPilot ? 'MY PROFILE · READ-ONLY PEOPLE · HOME WI-FI' :
        simulated ? 'FICTIONAL GUEST · SIMULATED WI-FI' : 'FICTIONAL GUEST · HOME WI-FI';
      document.querySelector('.note').textContent = windowExpired && ['waiting','code','welcome'].includes(stage)
        ? 'The ten-minute sign-in window ended. Restart for a new test.'
        : status[stage] || 'Waiting for the guest form to open.';
      reading.classList.toggle('warn', stage === 'failed');
      if (!linked) {
        reading.textContent = 'No active test link. Visit counting is off.';
        update([], new Date().toISOString().slice(0, 10));
        return;
      }
    }
    if (simulated && !stage) document.querySelector('#environment').textContent = 'SIMULATION · NO ROUTER CONNECTION';
    if (portal) {
      document.querySelector('#portal').hidden = false;
      if (!linked) {
        reading.textContent = 'No phone linked. Visit counting is off.';
        update([], new Date().toISOString().slice(0, 10));
        return;
      }
    }
    if (!result) return;
    reading.classList.toggle('warn', result.status === 'unknown');
    reading.textContent = labels[result.status] + ' · ' + new Date(result.at).toLocaleTimeString() +
      (simulated ? ' · Accelerated sample' : ' · Checked every minute');
    update(result.observations, result.date);
  } catch {
    reading.textContent = 'Home session offline. Start the local server to resume.';
    reading.classList.add('warn');
    update([], new Date().toISOString().slice(0, 10));
  } finally {
    setTimeout(refresh, 2000);
  }
}
refresh();

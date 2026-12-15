// Server only. This module is deliberately outside both desktop bundles.
// A staff credential with People access must be bound to this organization.
// No API keys or access tokens are accepted from the guest form.
import {createPcoDirectory} from './pco-directory.mjs';
import {createRegistration} from './guest-registration.mjs';

export function createChurchRegistration({accessToken, verify, reserve, record, hold,
  allowCreation = false, transport = fetch}) {
  if (typeof accessToken !== 'string' || !accessToken || /\s/.test(accessToken)) throw Error('People authorization required');
  const headers = {
    Accept:'application/json',
    Authorization:'Bearer ' + accessToken,
    'X-PCO-API-Version':'2026-10-05',
    'User-Agent':'CrossPointe Central Connect (https://central.crosspointe.tv)',
  };
  const request = async ({method,path,body}) => {
    const response = await transport('https://api.planningcenteronline.com' + path, {
      method, redirect:'error', cache:'no-store', signal:AbortSignal.timeout(8000),
      headers:body ? {...headers,'Content-Type':'application/json'} : headers,
      body:body ? JSON.stringify(body) : undefined,
    });
    if (!response.ok) throw Error('Planning Center request unavailable');
    return response.json();
  };
  if (typeof verify !== 'function' || typeof reserve !== 'function') throw Error('Verification and reservations required');
  return createRegistration({
    directory:createPcoDirectory({request}), record, hold,
    verify:async contact => {
      if (await verify(contact) !== true) return false;
      const org = await request({method:'GET',path:'/people/v2'});
      return !org.errors && org.data?.type === 'Organization' && org.data.id === '2453';
    },
    reserve:async contact => allowCreation === true && await reserve(contact),
  });
}

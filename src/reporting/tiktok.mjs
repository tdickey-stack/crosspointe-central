const stateKey = 'central-reporting-tiktok-state';

export function tikTokResponse(operation, data) {
  if (operation === 'start') {
    const { url, state } = data ?? {};
    if (typeof url === 'string' && /^https:\/\/www\.tiktok\.com\/v2\/auth\/authorize\/?\?[^#]+$/.test(url)
        && typeof state === 'string' && state.trim()) {
      const params = new URL(url).searchParams;
      if (params.getAll('state').length === 1 && params.get('state') === state) return { url, state };
    }
  } else if (typeof data?.connected === 'boolean' && ['off', 'check', 'live'].includes(data.mode)
      && (data.accountId === undefined || typeof data.accountId === 'string')
      && (data.expiresAt === undefined || Number.isSafeInteger(data.expiresAt))) {
    const { connected, accountId, expiresAt, mode, revokeFailed } = data;
    return { connected, accountId, expiresAt, mode, revokeFailed: revokeFailed === true };
  }
  throw Error('Central could not confirm the TikTok connection.');
}

export function authorizeTikTok({ url, state }, browser = window) {
  browser.sessionStorage.setItem(stateKey, state);
  browser.location.assign(url);
}

export function readTikTokCallback(browser) {
  // The HTML removes the query before loading any assets. Consume it once,
  // then keep only the verified exchange in memory while staff sign in.
  const params = browser.centralTikTokReturn;
  if (!params) return;
  delete browser.centralTikTokReturn;
  const invalid = { error: 'Unable to verify this TikTok request. Start again in this tab.' };
  const state = params.get('state');
  try {
    if (!state || state !== browser.sessionStorage.getItem(stateKey)) return invalid;
    browser.sessionStorage.removeItem(stateKey);
  } catch {
    return invalid;
  }
  if (new Set(params.keys()).size !== Array.from(params).length) return invalid;
  if (params.has('error')) return { error: 'TikTok authorization was cancelled or denied.' };
  const code = params.get('code') ?? params.get('auth_code');
  if (!code?.trim() || (params.has('code') && params.has('auth_code'))) return invalid;
  return { state, code };
}

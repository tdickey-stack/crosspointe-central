import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {createLocalJWKSet, jwtVerify} from 'jose';

const issuer = 'https://api.planningcenteronline.com';
const tokenEndpoint = `${issuer}/oauth/token`;
const keysEndpoint = `${issuer}/oauth/discovery/keys`;
const random = () => randomBytes(32).toString('base64url');
const nonempty = value => typeof value === 'string' && value.length > 0;
const equal = (a, b) => {
  if (!nonempty(a) || !nonempty(b)) return false;
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function beginSignIn({clientId, redirectUri}) {
  if (!nonempty(clientId) || !nonempty(redirectUri)) throw new Error('Invalid sign-in configuration');
  const state = random(), nonce = random(), verifier = random();
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const url = new URL('/oauth/authorize', issuer);
  url.search = new URLSearchParams({client_id: clientId, redirect_uri: redirectUri, response_type: 'code', scope: 'openid', state, nonce, prompt: 'select_account', code_challenge: challenge, code_challenge_method: 'S256'}).toString();
  return {url: url.toString(), state, nonce, verifier};
}

export async function finishSignIn({clientId, clientSecret, redirectUri, code, state, pending}) {
  if (!nonempty(clientId) || !nonempty(redirectUri) || !nonempty(code) ||
      !pending || !equal(state, pending.state) || !nonempty(pending.nonce) ||
      !/^[A-Za-z0-9_-]{43}$/.test(pending.verifier || '') ||
      (clientSecret !== undefined && !nonempty(clientSecret))) throw new Error('Invalid sign-in request');
  const body = new URLSearchParams({grant_type: 'authorization_code', client_id: clientId, redirect_uri: redirectUri, code, code_verifier: pending.verifier});
  if (clientSecret !== undefined) body.set('client_secret', clientSecret);
  const tokenResponse = await fetch(tokenEndpoint, {method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), headers: {'content-type': 'application/x-www-form-urlencoded', accept: 'application/json'}, body});
  if (!tokenResponse.ok) throw new Error('Sign-in failed');
  const token = await tokenResponse.json();
  if (!nonempty(token.id_token)) throw new Error('Sign-in failed');
  const keysResponse = await fetch(keysEndpoint, {redirect: 'error', signal: AbortSignal.timeout(10000), headers: {accept: 'application/json'}});
  if (!keysResponse.ok) throw new Error('Sign-in failed');
  const jwks = createLocalJWKSet(await keysResponse.json());
  const {payload} = await jwtVerify(token.id_token, jwks, {issuer, audience: clientId, algorithms: ['RS256'], requiredClaims: ['sub', 'exp', 'iat', 'nonce', 'organization_id']});
  const now = Math.floor(Date.now() / 1000);
  const orgId = String(payload.organization_id);
  if ((payload.azp !== undefined && payload.azp !== clientId) ||
      (Array.isArray(payload.aud) && payload.aud.length > 1 && payload.azp !== clientId) ||
      !['string', 'number'].includes(typeof payload.organization_id) ||
      !equal(payload.nonce, pending.nonce) || !Number.isSafeInteger(payload.iat) || payload.iat > now + 60 ||
      !Number.isSafeInteger(payload.exp) || payload.exp <= payload.iat ||
      orgId !== '2453' || typeof payload.sub !== 'string' || !/^[1-9][0-9]*$/.test(payload.sub) ||
      (payload.name !== undefined && typeof payload.name !== 'string')) throw new Error('Invalid identity');
  return {orgId, personId: payload.sub, name: payload.name || ''};
}

import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash, generateKeyPairSync} from 'node:crypto';
import {exportJWK, importPKCS8, SignJWT} from 'jose';
import {beginSignIn, finishSignIn} from './pco-signin.mjs';

const clientId = 'fictional-client', redirectUri = 'http://127.0.0.1:3000/callback';
const issuer = 'https://api.planningcenteronline.com';
const {privateKey, publicKey} = generateKeyPairSync('rsa', {modulusLength: 2048});
const jwk = {...await exportJWK(publicKey), kid: 'fictional-key', alg: 'RS256', use: 'sig'};
const signingKey = await importPKCS8(privateKey.export({type: 'pkcs8', format: 'pem'}), 'RS256');
const pending = () => beginSignIn({clientId, redirectUri});
const sign = async (p, changes = {}, header = {}) => new SignJWT({organization_id: 2453, name: 'Fictional User', nonce: p.nonce, ...changes})
  .setProtectedHeader({alg: 'RS256', kid: 'fictional-key', ...header}).setIssuer(issuer).setAudience(clientId).setSubject('123456')
  .setIssuedAt().setExpirationTime('1h').sign(signingKey);
const response = json => new Response(JSON.stringify(json), {status: 200, headers: {'content-type': 'application/json'}});
const withFetch = async (token, fn) => {
  const original = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => { requests.push({url, options}); return response(url.endsWith('/oauth/token') ? {id_token: token, access_token: 'discard-me'} : {keys: [jwk]}); };
  try { return await fn(requests); } finally { globalThis.fetch = original; }
};
const finish = p => finishSignIn({clientId, redirectUri, code: 'fictional-code', state: p.state, pending: p});

test('starts with fresh independent state, nonce, S256 PKCE, and least privilege scope', () => {
  const p = pending(), q = pending(), url = new URL(p.url);
  assert.equal(url.origin, issuer);
  assert.equal(url.pathname, '/oauth/authorize');
  assert.equal(url.searchParams.get('scope'), 'openid');
  assert.equal(url.searchParams.get('prompt'), 'select_account');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('code_challenge'), createHash('sha256').update(p.verifier).digest('base64url'));
  assert.notEqual(p.state, q.state);
  assert.notEqual(p.state, p.nonce);
});

test('returns only identity after signed token, pins endpoints and refuses redirects', async () => {
  const p = pending();
  await withFetch(await sign(p), async requests => {
    assert.deepEqual(await finish(p), {orgId: '2453', personId: '123456', name: 'Fictional User'});
    assert.deepEqual(requests.map(r => r.url), [issuer + '/oauth/token', issuer + '/oauth/discovery/keys']);
    assert.ok(requests.every(r => r.options.redirect === 'error'));
    assert.equal(requests[0].options.body.get('code_verifier'), p.verifier);
    assert.equal(requests[0].options.body.has('client_secret'), false);
  });
});

test('fails closed for mismatched state before making requests', async () => {
  const p = pending();
  await withFetch('', async requests => {
    await assert.rejects(finishSignIn({clientId, redirectUri, code: 'code', state: 'wrong', pending: p}));
    assert.equal(requests.length, 0);
  });
});

test('rejects wrong nonce, wrong organization, invalid subject, expired and forged tokens', async () => {
  const p = pending();
  const cases = [await sign(p, {nonce: 'wrong'}), await sign(p, {organization_id: 1}), await new SignJWT({organization_id: 2453, nonce: p.nonce}).setProtectedHeader({alg:'RS256',kid:'fictional-key'}).setIssuer(issuer).setAudience(clientId).setSubject('').setIssuedAt().setExpirationTime('1h').sign(signingKey),
    await new SignJWT({organization_id: 2453, nonce: p.nonce}).setProtectedHeader({alg:'RS256',kid:'fictional-key'}).setIssuer(issuer).setAudience(clientId).setSubject('123').setIssuedAt().setExpirationTime('1 second ago').sign(signingKey)];
  const other = generateKeyPairSync('rsa', {modulusLength: 2048});
  const otherKey = await importPKCS8(other.privateKey.export({type: 'pkcs8', format: 'pem'}), 'RS256');
  cases.push(await new SignJWT({organization_id: 2453, nonce: p.nonce}).setProtectedHeader({alg:'RS256',kid:'fictional-key'}).setIssuer(issuer).setAudience(clientId).setSubject('123').setIssuedAt().setExpirationTime('1h').sign(otherKey));
  for (const token of cases) await withFetch(token, async () => assert.rejects(finish(p)));
});

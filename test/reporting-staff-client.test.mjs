import assert from 'node:assert/strict';
import test from 'node:test';

test('staff actions require a confirmed API response even when Hosting returns HTTP 200', async (t) => {
  const oldLocation = globalThis.location;
  const oldDocument = globalThis.document;
  globalThis.location = new URL('https://central.crosspointe.tv/reporting');
  globalThis.document = {documentElement: {hasAttribute: () => false}};
  t.after(() => {
    if (oldLocation === undefined) delete globalThis.location;
    else globalThis.location = oldLocation;
    if (oldDocument === undefined) delete globalThis.document;
    else globalThis.document = oldDocument;
  });
  const {staffClient} = await import('../src/reporting/client.mjs');
  let response = () => new Response('<html>Central</html>');
  t.mock.method(globalThis, 'fetch', () => Promise.resolve(response()));
  const client = staffClient({getIdToken: async () => 'fixture'});
  const placement = {action: 'features', metricId: 'children', church: false, ministry: true};
  await assert.rejects(client.load('2026'), /unavailable/);
  await assert.rejects(client.write(placement), /could not confirm/);
  response = () => Response.json({});
  await assert.rejects(client.write({action: 'save', entries: []}), /could not confirm/);
  response = () => Response.json({error: 'Access required.', code: 'denied'}, {status: 403});
  await assert.rejects(client.write(placement), e => e.status === 403 && e.code === 'denied');
  response = () => Response.json({metric: {id: 'children', revision: 2}});
  assert.equal((await client.write(placement)).metric.revision, 2);
  const board = {label: 'Students', explicit: true, revision: 1, items: []};
  response = () => Response.json({board});
  assert.deepEqual((await client.write({action: 'boardCreate', label: 'Students'})).board, board);
  await assert.rejects(client.write({action: 'boardLayout', label: 'Creative'}), /could not confirm/);
  response = () => Response.json({added: 0, changed: 1, skipped: 0});
  assert.equal((await client.write({action: 'save'})).changed, 1);
});

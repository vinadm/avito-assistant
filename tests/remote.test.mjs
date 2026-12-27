import { bridge } from '../prepare.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';

test('one shot bridge only exchanges ticket and draft status', async t => {
  const statuses = [];
  const server = bridge(status => statuses.push(status));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = 'chrome-extension://' + 'a'.repeat(32);
  const post = (path, from = origin) => fetch('http://127.0.0.1:' + server.address().port + '/' + path,
    { method: 'POST', headers: { origin: from } });
  assert.equal((await post('prepare', 'https://example.org')).status, 403);
  const data = await (await post('prepare')).json();
  assert.deepEqual(Object.keys(data), ['ticket']);
  assert.equal((await post('prepare')).status, 404);
  assert.equal((await post(data.ticket + '/send')).status, 404);
  assert.equal((await post(data.ticket + '/ready')).status, 204);
  assert.equal((await post(data.ticket + '/ready')).status, 404);
  assert.deepEqual(statuses, ['ready']);
});

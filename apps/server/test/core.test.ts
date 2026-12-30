import assert from 'node:assert/strict';
import test from 'node:test';
import { createTokenStore, randomUuidV4, type AsyncKeyValueStore } from '@sirdas/client-core';

test('randomUuidV4 RFC 4122 v4 biçiminde tekil kimlik üretir', () => {
  const ids = new Set<string>();
  for (let index = 0; index < 1000; index += 1) {
    const id = randomUuidV4();
    assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    ids.add(id);
  }
  assert.equal(ids.size, 1000);
});

test('createTokenStore token doğrular, kaydeder ve temizler', async () => {
  const data = new Map<string, string>();
  const store: AsyncKeyValueStore = {
    async getItem(key) {
      return data.get(key) ?? null;
    },
    async setItem(key, value) {
      data.set(key, value);
    },
    async removeItem(key) {
      data.delete(key);
    },
  };
  const tokens = createTokenStore(store, 'test.tokens');
  assert.equal(await tokens.load(), null);

  const sample = { accessToken: 'a', refreshToken: 'r', expiresInSec: 900 };
  await tokens.save(sample);
  assert.deepEqual(await tokens.load(), sample);

  await store.setItem('test.tokens', '{"accessToken":1}');
  assert.equal(await tokens.load(), null);

  await tokens.save(sample);
  await tokens.clear();
  assert.equal(await tokens.load(), null);
});

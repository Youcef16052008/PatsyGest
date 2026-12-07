import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRateLimiter } from '../src/lib/rate-limit.ts';
import { consumePersistentRateLimit } from '../src/lib/rate-limit-server.ts';

test('rate limiting : en production une configuration Supabase incomplète bloque, sans repli local', async () => {
  const before = { env: process.env.NODE_ENV, url: process.env.NEXT_PUBLIC_SUPABASE_URL, key: process.env.SUPABASE_SERVICE_ROLE_KEY };
  try {
    process.env.NODE_ENV = 'production';
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    const limiter = createRateLimiter({ maxAttempts: 3, windowMs: 60000 });
    assert.equal((await consumePersistentRateLimit('login:test', 3, 60, limiter)).allowed, false);
    assert.equal(limiter.check('login:test').remaining, 3);
    process.env.NODE_ENV = 'test';
    assert.equal((await consumePersistentRateLimit('login:test', 3, 60, limiter)).allowed, true);
  } finally {
    for (const [key, value] of [['NODE_ENV', before.env], ['NEXT_PUBLIC_SUPABASE_URL', before.url], ['SUPABASE_SERVICE_ROLE_KEY', before.key]]) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

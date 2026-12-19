import test from 'node:test';
import assert from 'node:assert/strict';
import { makeOriginMatcher, isSameHost } from './origin.js';

test('origin matcher: exact, wildcard, and look-alike attacks', () => {
  const m = makeOriginMatcher(['http://localhost:5173', 'https://www.crazygames.com', 'https://*.crazygames.com']);
  assert.ok(m('http://localhost:5173'));
  assert.ok(m('https://www.crazygames.com'));
  assert.ok(m('https://a.crazygames.com'));
  assert.ok(m('https://a.b.crazygames.com'));
  assert.ok(m(undefined));
  assert.ok(!m('https://crazygames.com.evil.com'));
  assert.ok(!m('https://evilcrazygames.com'));
  assert.ok(!m('http://a.crazygames.com'));            // scheme must match
  assert.ok(!m('https://a.crazygames.com.evil.io'));
  assert.ok(!m('http://localhost:5174'));
});

test('same-host check allows the server\'s own page but not other sites', () => {
  assert.ok(isSameHost('http://localhost:3000', 'localhost:3000'));
  assert.ok(isSameHost('http://192.168.1.20:3000', '192.168.1.20:3000'));
  assert.ok(!isSameHost('https://evil.com', 'localhost:3000'));
  assert.ok(!isSameHost('http://localhost:3001', 'localhost:3000'));
  assert.ok(!isSameHost(undefined, 'localhost:3000'));
  assert.ok(!isSameHost('not a url', 'localhost:3000'));
});

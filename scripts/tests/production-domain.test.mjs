import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyProduction } from '../smoke-production.mjs';

function application({ redirect, redirectStatus = 308, missingStatus = 404, preview = true, image = true } = {}) {
  const calls = [];
  const request = async (url, options) => {
    calls.push({ url, options });
    if (url.hostname === 'www.appachas.es') return new Response(null, { status: redirectStatus, headers: { location: redirect || 'https://appachas.es' + url.pathname + url.search } });
    if (url.pathname === '/appachas.png' && image) return new Response('png', {headers:{'content-type':'image/png'}});
    if (url.pathname.startsWith('/grupo/') && preview) return new Response('<meta property="og:image" content="https://appachas.es/appachas.png">', { headers: { 'content-type': 'text/html' } });
    if (url.pathname === '/api/health') return Response.json({ status: 'ok' });
    if (url.pathname === '/api/not-a-route') return new Response(null, { status: missingStatus });
    if (url.pathname === '/assets/app.js') return new Response('app();', { headers: { 'content-type': 'application/javascript' } });
    return new Response('<title>Appachas</title><div id="root"></div><script src="/assets/app.js"></script>', { headers: { 'content-type': 'text/html' } });
  };
  return { request, calls };
}

test('the default smoke checks the custom domain and the www redirect', async () => {
  const { request, calls } = application();
  assert.equal(await verifyProduction(undefined, request), 'https://appachas.es');
  assert.equal(calls.length, 11);
  assert.ok(calls.slice(0, 8).every(({ url, options }) => url.origin === 'https://appachas.es' && options.redirect === 'error'));
  assert.ok(calls.slice(8).every(({ url, options }) => url.origin === 'https://www.appachas.es' && options.redirect === 'manual'));
});

test('the previous domain is checked independently without following redirects', async () => {
  const { request, calls } = application();
  assert.equal(await verifyProduction('https://appachas.vercel.app', request), 'https://appachas.vercel.app');
  assert.equal(calls.length, 8);
  assert.ok(calls.every(({ url, options }) => url.origin === 'https://appachas.vercel.app' && options.redirect === 'error'));
});

test('local built previews remain supported without a custom-domain dependency', async () => {
  const { request, calls } = application();
  assert.equal(await verifyProduction('http://localhost:4173', request), 'http://localhost:4173');
  assert.equal(calls.length, 8);
});

test('invitation paths require the generic preview and a real image response', async () => {
  for (const options of [{preview: false}, {image: false}]) {
    await assert.rejects(verifyProduction(undefined, application(options).request), /invitation preview/);
  }
});

test('www cannot serve a duplicate app or redirect to another host or lose the group path', async () => {
  for (const options of [
    { redirectStatus: 200 },
    { redirect: 'https://appachas.vercel.app/g/options?group=domain-smoke' },
    { redirect: 'https://appachas.es/' },
    { redirect: 'https://appachas.es/g/options' },
  ]) {
    await assert.rejects(verifyProduction(undefined, application(options).request), /www must redirect/);
  }
});

test('the temporary method-preserving redirect used by Vercel is accepted too', async () => {
  await verifyProduction(undefined, application({ redirectStatus: 307 }).request);
});

test('unknown API routes cannot be hidden by the SPA fallback', async () => {
  await assert.rejects(verifyProduction(undefined, application({ missingStatus: 200 }).request), /must remain 404/);
});

test('a stale bundle 404 refreshes the entry page and verifies the new asset', async () => {
  const { request, calls } = application();
  const pauses = [];
  let first = true;
  const rolling = async (url, options) => {
    if (url.pathname === '/' && first) {
      first = false;
      return new Response('<title>Appachas</title><div id="root"></div><script src="/assets/old.js"></script>',
        { headers: { 'content-type': 'text/html' } });
    }
    if (url.pathname === '/assets/old.js') return new Response(null, { status: 404 });
    return request(url, options);
  };
  await verifyProduction(undefined, rolling, (ms) => pauses.push(ms));
  assert.deepEqual(pauses, [2000]);
  assert.deepEqual(calls.slice(0, 3).map((call) => call.url.pathname), ['/', '/assets/app.js', '/api/health']);
  assert.equal(calls.length, 11);
});

test('a persistent 404 has a 30-second retry budget, other failures and HTML fail immediately', async () => {
  for (const status of [404, 403, 500, 200]) {
    const { request } = application();
    const pauses = [];
    const broken = (url, options) => url.pathname === '/assets/app.js'
      ? new Response('<html></html>', { status, headers: { 'content-type': 'text/html' } })
      : request(url, options);
    await assert.rejects(verifyProduction(undefined, broken, (ms) => pauses.push(ms)), /JavaScript asset/);
    assert.deepEqual(pauses, status === 404 ? [2000, 4000, 8000, 16000] : []);
  }
});

test('the release probe never follows a script URL off the deployment', async () => {
  const paths = [];
  const request = async (url) => {
    paths.push(url.href);
    return new Response('<title>Appachas</title><div id="root"></div><script src="//example.org/assets/app.js"></script>',
      { headers: { 'content-type': 'text/html' } });
  };
  await assert.rejects(verifyProduction(undefined, request), /JavaScript asset/);
  assert.deepEqual(paths, ['https://appachas.es/']);
});

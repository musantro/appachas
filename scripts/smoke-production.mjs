import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

async function verifyFrontend(get, wait) {
  // During alias propagation the previous HTML may point to a retired bundle.
  // Re-read both together, and only retry an actual asset 404.
  for (const delay of [0, 2000, 4000, 8000, 16000]) {
    if (delay) await wait(delay);
    const index = await get('/');
    if (!index.ok || !index.headers.get('content-type')?.includes('text/html')) throw new Error('Production frontend is unavailable');
    const html = await index.text();
    if (!html.includes('Appachas') || !html.includes('id="root"')) throw new Error('Unexpected production frontend');
    const asset = html.match(/<script\b[^>]*\bsrc="(\/assets\/[\w.-]+\.js)"/);
    if (!asset) break;
    const bundle = await get(asset[1]);
    if (bundle.ok && /^(application|text)\/javascript\b/i.test(bundle.headers.get('content-type'))) return;
    if (bundle.status !== 404) break;
  }
  throw new Error('Production JavaScript asset is unavailable');
}

export async function verifyProduction(url = 'https://appachas.es', request = fetch, wait = sleep) {
  const origin = new URL(url);
  const get = (path) => request(new URL(path, origin), { redirect: 'error', cache: 'no-store' });
  await verifyFrontend(get, wait);
  const health = await get('/api/health');
  if (!health.ok || !health.headers.get('content-type')?.includes('application/json')) throw new Error('Production API is unavailable');
  const route = await get('/g/options');
  if (!route.ok || !route.headers.get('content-type')?.includes('text/html')) throw new Error('Production client routing is unavailable');
  const missing = await get('/api/not-a-route');
  if (missing.status !== 404) throw new Error('Unknown API routes must remain 404');
  for (const path of ['/grupo/entrar', '/grupo/privado']) {
    const entry = await get(path);
    if (!entry.ok || !entry.headers.get('content-type')?.includes('text/html') ||
        !(await entry.text()).includes('content="https://appachas.es/appachas.png"')) {
      throw new Error('The static invitation preview is unavailable');
    }
  }
  const image = await get('/appachas.png');
  if (!image.ok || !image.headers.get('content-type')?.includes('image/png')) {
    throw new Error('The invitation preview image is unavailable');
  }

  if (origin.origin === 'https://appachas.es') {
    // No real group identifiers or credentials are needed to verify routing.
    for (const path of ['/g/options?group=domain-smoke', '/grupo/entrar', '/grupo/privado']) {
      const redirected = await request(new URL(path, 'https://www.appachas.es'), { redirect: 'manual' });
      if (![307, 308].includes(redirected.status) || redirected.headers.get('location') !== new URL(path, origin).href) {
        throw new Error('www must redirect to appachas.es, preserving the path and query');
      }
    }
  }
  return origin.origin;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const origin = await verifyProduction(process.argv[2]);
  console.log(`Production frontend, static assets, client routing and FastAPI verified at ${origin}`);
}

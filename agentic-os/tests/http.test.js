import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server/index.js';
import { API_ENDPOINTS, fillPath } from '../server/api-manifest.js';

test('http server: auth+CSRF baseline, security headers, API contract, traversal protection', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agenticos-http-'));
  const wsDir = path.join(tmp, 'workspace');
  fs.mkdirSync(path.join(wsDir, 'private'), { recursive: true });
  fs.writeFileSync(path.join(wsDir, 'private', 'secret.md'), '# 私密文档\n\nprivate-http-marker-xyz\n', 'utf8');
  const { server, kernel } = createAppServer({
    workspaceDir: wsDir,
    dataDir: path.join(tmp, 'data'),
    llmOptions: { baseUrl: '', apiKey: '', model: '' },
    demo: true,
  });
  await new Promise((resolve) => server.listen(0, resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const html = await fetch(`${base}/`);
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-security-policy') || '', /default-src 'self'/);
    assert.equal(html.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(html.headers.get('x-frame-options'), 'DENY');
    const page = await html.text();
    assert.match(page, /AutOS/);
    assert.match(await (await fetch(`${base}/index.html`)).text(), /AutOS/);

    const setCookies = html.headers.getSetCookie();
    assert.ok(setCookies.some((c) => c.startsWith('matrix_session=')));
    const jar = {};
    for (const c of setCookies) {
      const kv = c.split(';')[0];
      const i = kv.indexOf('=');
      jar[kv.slice(0, i)] = kv.slice(i + 1);
    }
    const cookie = `matrix_session=${jar.matrix_session}; matrix_csrf=${jar.matrix_csrf}`;

    // anonymous API access is rejected
    const anon = await fetch(`${base}/api/state`);
    assert.equal(anon.status, 401);
    const anonPost = await fetch(`${base}/api/intent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: '打开计算器' }),
    });
    assert.equal(anonPost.status, 401);

    // authenticated but missing CSRF header is rejected for state-changing calls
    const noCsrf = await fetch(`${base}/api/intent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ text: '打开计算器' }),
    });
    assert.equal(noCsrf.status, 403);

    const stateRes = await fetch(`${base}/api/state`, { headers: { cookie } });
    assert.equal(stateRes.status, 200);
    const state = await stateRes.json();
    assert.ok(state.stats.files >= 30);
    assert.equal(state.templates.length, 22);
    assert.ok(state.capabilities.length >= 5);
    assert.equal(state.demo, true);

    const intentRes = await fetch(`${base}/api/intent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, 'x-matrix-csrf': jar.matrix_csrf },
      body: JSON.stringify({ text: '打开计算器' }),
    });
    assert.equal(intentRes.status, 200);
    const intent = await intentRes.json();
    assert.equal(intent.route.level, 'L1');
    assert.equal(intent.category, 'legacy');
    assert.equal(intent.surface.degraded, true, 'OS adapter disabled must be honestly marked degraded');
    assert.match(intent.message, /未执行真实启动|未启用|不会伪造成功/);

    // stale cookie (e.g. after server restart) is rejected but response re-issues a fresh cookie for self-healing
    const staleRes = await fetch(`${base}/api/state`, {
      headers: { cookie: 'matrix_session=stale-old-token; matrix_csrf=stale-old-csrf' },
    });
    assert.equal(staleRes.status, 401);
    const refreshed = staleRes.headers.getSetCookie();
    assert.ok(refreshed.some((c) => c.startsWith('matrix_session=') && !c.includes('stale-old-token')));
    assert.ok(refreshed.some((c) => c.startsWith('matrix_csrf=')));
    const jar2 = {};
    for (const c of refreshed) {
      const kv = c.split(';')[0];
      const i = kv.indexOf('=');
      jar2[kv.slice(0, i)] = kv.slice(i + 1);
    }
    const healed = await fetch(`${base}/api/state`, {
      headers: { cookie: `matrix_session=${jar2.matrix_session}; matrix_csrf=${jar2.matrix_csrf}` },
    });
    assert.equal(healed.status, 200);

    const trav = await fetch(`${base}/api/raw?path=${encodeURIComponent('../package.json')}`, { headers: { cookie } });
    assert.equal(trav.status, 400);
    const rawDenied = await fetch(`${base}/api/raw?path=${encodeURIComponent('docs/Harness.md')}`, { headers: { cookie } });
    assert.equal(rawDenied.status, 403);
    const notFound = await fetch(`${base}/api/unknown`, { headers: { cookie } });
    assert.equal(notFound.status, 404);

    // contract smoke driven by the API inventory: every documented endpoint must be non-5xx
    const created = await fetch(`${base}/api/intent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, 'x-matrix-csrf': jar.matrix_csrf },
      body: JSON.stringify({ text: '把本地旅行文件融合成杭州西湖与十里琅珰旅行计划' }),
    });
    assert.equal(created.status, 200);
    const createdBody = await created.json();
    assert.ok(createdBody.surface?.id);
    const ctx = {
      surfaceId: createdBody.surface.id,
      sectionId: createdBody.surface.sections[0]?.id,
      sections: createdBody.surface.sections.map((s) => ({ id: s.id, span: s.span })),
    };
    const smokeFailures = [];
    for (const ep of API_ENDPOINTS) {
      if (ep.path === '/api/logout') continue; // invalidates cookie; covered separately below
      const url = fillPath(ep.path, ctx) + (ep.query ? ep.query(ctx) : '');
      const headers = { cookie };
      if (ep.method !== 'GET') {
        headers['content-type'] = 'application/json';
        headers['x-matrix-csrf'] = jar.matrix_csrf;
      }
      if (ep.sse) {
        const ac = new AbortController();
        try {
          const res = await fetch(base + url, { headers, signal: ac.signal });
          if (res.status >= 500) smokeFailures.push(`${ep.method} ${url} -> ${res.status}`);
          ac.abort();
        } catch (err) {
          if (!/abort/i.test(String(err))) smokeFailures.push(`${ep.method} ${url} -> error ${err.message}`);
        }
        continue;
      }
      const res = await fetch(base + url, {
        method: ep.method,
        headers,
        body: ep.method !== 'GET' ? JSON.stringify(ep.body ? ep.body(ctx) : {}) : undefined,
      });
      if (res.status >= 500) smokeFailures.push(`${ep.method} ${url} -> ${res.status}`);
      if (ep.path === '/api/cache') {
        const cacheBody = await res.json();
        assert.ok(cacheBody.responseCache && typeof cacheBody.responseCache.entries === 'number');
        assert.equal(cacheBody.kv, undefined, 'stale kv field must be removed');
      }
    }
    assert.deepEqual(smokeFailures, [], `API inventory smoke failures: ${smokeFailures.join('; ')}`);
    // API manifest and SECURITY.md inventory must not drift (bidirectional check)
    const securityDoc = fs.readFileSync(path.resolve('SECURITY.md'), 'utf8');
    for (const ep of API_ENDPOINTS) {
      assert.ok(securityDoc.includes(ep.path), `SECURITY.md API inventory missing ${ep.path}`);
    }
    const inventorySection = securityDoc.split('## API inventory')[1] || '';
    const docPaths = new Set((inventorySection.match(/\/api\/[A-Za-z0-9_/:.-]+/g) || []));
    const manifestPaths = new Set(API_ENDPOINTS.map((e) => e.path));
    for (const p of docPaths) assert.ok(manifestPaths.has(p), `SECURITY.md inventory lists undocumented-in-manifest path ${p}`);
    for (const p of manifestPaths) assert.ok(docPaths.has(p), `manifest path missing from SECURITY.md inventory ${p}`);

    // === Private Surface ACL across ALL API side-doors ===
    const privCreate = await fetch(`${base}/api/intent`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, 'x-matrix-csrf': jar.matrix_csrf },
      body: JSON.stringify({ text: '/open private/secret.md', allowSensitive: true }),
    });
    assert.equal(privCreate.status, 200);
    const priv = await privCreate.json();
    assert.equal(priv.kind, 'surface');
    assert.equal(priv.surface.sensitivity, 'private');
    const privId = priv.surface.id;
    const privSec = priv.surface.sections[0].id;
    const postHeaders = { 'content-type': 'application/json', cookie, 'x-matrix-csrf': jar.matrix_csrf };
    const deniedRequests = [
      ['GET', `/api/surfaces/${privId}`, null, 403],
      ['GET', `/api/surfaces/${privId}/versions`, null, 403],
      ['POST', `/api/surfaces/${privId}/revert`, { versionId: 1 }, 403],
      ['POST', '/api/template', { surfaceId: privId, templateNo: 1 }, 403],
      ['POST', '/api/section', { surfaceId: privId, command: `/${privSec} 简化` }, 403],
      ['POST', `/api/surfaces/${privId}/layout`, { sections: [] }, 403],
      ['POST', `/api/surfaces/${privId}/sections/${privSec}`, { content: 'hack' }, 403],
      ['POST', '/api/surface-action', { surfaceId: privId, sectionId: privSec, action: '查看天气预报' }, 403],
    ];
    for (const [method, url, body, expectStatus] of deniedRequests) {
      const r = await fetch(base + url, { method, headers: postHeaders, body: body ? JSON.stringify(body) : undefined });
      assert.equal(r.status, expectStatus, `${method} ${url} must deny private surface`);
      const text = await r.text();
      assert.ok(!text.includes('private-http-marker-xyz'), `private content leaked via ${method} ${url}`);
    }
    const stateNoPriv = await (await fetch(`${base}/api/state`, { headers: { cookie } })).json();
    assert.notEqual(stateNoPriv.lastSurfaceId, privId, 'state must not expose private lastSurfaceId');
    assert.ok(!stateNoPriv.surfaces.some((s) => s.id === privId));
    assert.ok(!stateNoPriv.tasks.some((t) => t.surfaceId === privId));
    const stateWithPriv = await (await fetch(`${base}/api/state?allowSensitive=1`, { headers: { cookie } })).json();
    assert.equal(stateWithPriv.lastSurfaceId, privId);
    const allowedGet = await fetch(`${base}/api/surfaces/${privId}?allowSensitive=1`, { headers: { cookie } });
    assert.equal(allowedGet.status, 200);
    const allowedVersions = await fetch(`${base}/api/surfaces/${privId}/versions?allowSensitive=1`, { headers: { cookie } });
    assert.equal(allowedVersions.status, 200);
    const allowedTemplate = await fetch(`${base}/api/template`, {
      method: 'POST',
      headers: postHeaders,
      body: JSON.stringify({ surfaceId: privId, templateNo: 1, allowSensitive: true }),
    });
    assert.equal(allowedTemplate.status, 200);

    // Private leakage must be blocked on events/audit/SSE/state as well as Surface APIs.
    const secretNeedles = ['private-http-marker-xyz', privId, 'private/secret.md'];
    const defaultRecent = await (await fetch(`${base}/api/events/recent?limit=200`, { headers: { cookie } })).text();
    const defaultAudit = await (await fetch(`${base}/api/audit`, { headers: { cookie } })).text();
    const defaultStateText = await (await fetch(`${base}/api/state`, { headers: { cookie } })).text();
    for (const needle of secretNeedles) {
      assert.ok(!defaultRecent.includes(needle), `events/recent leaked private token: ${needle}`);
      assert.ok(!defaultAudit.includes(needle), `audit leaked private token: ${needle}`);
      assert.ok(!defaultStateText.includes(needle), `state leaked private token: ${needle}`);
    }
    const readSse = async (qs) => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 500);
      let text = '';
      try {
        const res = await fetch(`${base}/api/events${qs}`, { headers: { cookie }, signal: ac.signal });
        const reader = res.body.getReader();
        const dec = new TextDecoder();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          text += dec.decode(value, { stream: true });
          if (text.includes('private-http')) break;
        }
      } catch { /* aborted */ }
      clearTimeout(timer);
      return text;
    };
    const sseDefault = await readSse('');
    for (const needle of secretNeedles) assert.ok(!sseDefault.includes(needle), `SSE leaked private token: ${needle}`);
    const sseAllowed = await readSse('?allowSensitive=1');
    assert.ok(sseAllowed.includes(privId) || sseAllowed.includes('private/secret.md'), 'allowSensitive SSE should include private events when explicitly authorized');
    // Executing a form action on a private surface must not leak privId/action through default audit/events/state
    const privActionResult = await fetch(`${base}/api/surface-action`, {
      method: 'POST',
      headers: postHeaders,
      body: JSON.stringify({ surfaceId: privId, sectionId: privSec, action: '预订高铁票', values: { name: '张三' }, allowSensitive: true }),
    });
    assert.equal(privActionResult.status, 200);
    const defaultRecent2 = await (await fetch(`${base}/api/events/recent?limit=200`, { headers: { cookie } })).text();
    const defaultAudit2 = await (await fetch(`${base}/api/audit`, { headers: { cookie } })).text();
    const defaultStateText2 = await (await fetch(`${base}/api/state`, { headers: { cookie } })).text();
    for (const needle of secretNeedles) {
      assert.ok(!defaultRecent2.includes(needle), `events/recent leaked private form action token: ${needle}`);
      assert.ok(!defaultAudit2.includes(needle), `audit leaked private form action token: ${needle}`);
      assert.ok(!defaultStateText2.includes(needle), `state leaked private form action token: ${needle}`);
    }
    const recentAllowed = await (await fetch(`${base}/api/events/recent?limit=200&allowSensitive=1`, { headers: { cookie } })).text();
    assert.ok(recentAllowed.includes(privId) || recentAllowed.includes('private/secret.md'));
    const auditAllowed = await (await fetch(`${base}/api/audit?allowSensitive=1`, { headers: { cookie } })).text();
    assert.ok(auditAllowed.includes('private/secret.md'));

    // logout rotates server-side tokens: old cookie becomes invalid and page reload yields a different token
    const logoutRes = await fetch(`${base}/api/logout`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie, 'x-matrix-csrf': jar.matrix_csrf },
      body: '{}',
    });
    assert.equal(logoutRes.status, 200);
    const afterLogout = await fetch(`${base}/api/state`, { headers: { cookie } });
    assert.equal(afterLogout.status, 401, 'old session token must be invalidated server-side after logout');
  } finally {
    await new Promise((resolve) => server.close(resolve));
    kernel.stop();
  }
});

// Use an explicitly selected Chromium and a private test profile with two signed-in loopback pages.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BrowserLane } from '../mcp/browser.mjs';
import { collectApprovalRequirements, installHostPolicy } from '../mcp/policy.mjs';
import { createUserTabsHandler, USER_TABS_ROUTE } from '../mcp/user-tabs.mjs';

async function listen(handler) {
  const server = createServer(handler);
  const ready = once(server, 'listening');
  server.listen(0, '127.0.0.1');
  await ready;
  return { origin: 'http://127.0.0.1:' + server.address().port, server };
}

async function closeServer(server) {
  const closed = once(server, 'close');
  server.close();
  server.closeAllConnections();
  await closed;
}

test('consent applies to one existing signed-in tab and revocation retains the browser session', {
  skip: process.env.WCU_RUN_REAL_BROWSER !== '1', timeout: 60000,
}, async t => {
  const executable = process.env.WCU_BROWSER_EXE;
  assert.ok(executable, 'Set WCU_BROWSER_EXE to a Chromium executable for this test.');
  const root = await mkdtemp(join(tmpdir(), 'wcu-real-consent-'));
  const profile = join(root, 'Google', 'Chrome', 'User Data');
  const env = { LOCALAPPDATA: root, WCU_BROWSER_APP: 'chrome', WCU_BROWSER_ATTACH_USER: '1',
    WCU_USER_TABS_FILE: join(root, 'inventory.json'), WCU_USER_TAB_REVOKES_FILE: join(root, 'revoked.json') };
  const cookie = 'review=' + randomUUID();
  const lane = new BrowserLane({ env });
  let child, exit, site, settings;
  try {
    await mkdir(profile, { recursive: true });
    await writeFile(env.WCU_USER_TAB_REVOKES_FILE, JSON.stringify({ revoked: {} }));
    site = await listen((req, res) => {
      if (req.url === '/session') {
        res.writeHead(303, { 'set-cookie': cookie + '; HttpOnly; SameSite=Strict; Path=/', location: '/review?private=fixture' });
        return res.end();
      }
      if (req.headers.cookie !== cookie) { res.writeHead(401); return res.end('Sign in'); }
      res.setHeader('content-type', 'text/html; charset=utf-8');
      if (req.url?.startsWith('/review?')) {
        return res.end('<title>Signed-in review</title><button>Review changes</button><script>window.open("/second", "second")</script>');
      }
      res.end('<title>Second signed-in tab</title><button>Second review</button>');
    });
    settings = await listen(createUserTabsHandler({ env }));
    const endpoint = settings.origin + USER_TABS_ROUTE;
    const headers = { 'x-wcu-request': '1' };
    const inventory = async () => (await fetch(endpoint, { headers })).json();
    child = spawn(executable, ['--headless=new', '--no-first-run', '--no-default-browser-check', '--disable-popup-blocking',
      '--disable-background-networking', '--disable-sync', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0',
      '--user-data-dir=' + profile, site.origin + '/session'], { stdio: 'ignore', windowsHide: true });
    exit = once(child, 'exit');
    // A startup error is delivered even when discovery has not found a debugging port yet.
    await Promise.race([t.waitFor(async () => assert.ok(await lane.userCandidate()), { timeout: 18000 }),
      exit.then(([code]) => { throw Error('Chromium exited before discovery: ' + code); })]);
    const candidate = await lane.userCandidate();
    await lane.run('set_value', { elementId: candidate.key + ':connect', value: 'connect' }, {});
    const tabs = async () => (await lane.annotateWindows({ windows: [] })).browserLane.browsers.find(row => row.id === candidate.key).tabs;
    await t.waitFor(async () => {
      const pages = await tabs();
      assert.ok(pages.some(page => page.title === 'Signed-in review') && pages.some(page => page.title === 'Second signed-in tab'));
    }, { timeout: 12000 });
    const pages = await tabs();
    const tab = pages.find(page => page.title === 'Signed-in review').id;
    const second = pages.find(page => page.title === 'Second signed-in tab').id;
    const args = { browserTab: tab };
    const handlers = new Map();
    const reviewer = { session: { id: 'reviewer' } }, reader = { session: { id: 'reader' } };
    installHostPolicy({
      on: (name, listener) => { handlers.set(name, listener); },
      get: name => name === 'approval' ? { effectivePolicy: () => 'never' } : { resolve: () => ({ mode: 'danger-full-access' }) },
    }, { userTabsFile: env.WCU_USER_TABS_FILE, userTabRevokesFile: env.WCU_USER_TAB_REVOKES_FILE,
      sessionToolsFor: agent => ({ computerUse: false, browser: agent === reviewer }) });
    const authorize = (agent, action, args) => handlers.get('tools/pre-execute')({
      name: 'windows_computer_use_' + action, arguments: args, agent,
    }, async () => ({ kind: 'allow' }));
    assert.equal((await authorize(reviewer, 'set_value', { elementId: candidate.key + ':connect', value: 'connect' })).kind, 'ask');
    assert.equal((await authorize(reviewer, 'accessibility_tree', args)).kind, 'ask');
    await assert.rejects(lane.run('tree', args, {}), /WCU_APPROVAL_REQUIRED/);
    const approval = { approvalGrants: collectApprovalRequirements('tree', args, env) };
    const result = await lane.run('tree', args, approval);
    assert.match(result.text, /Review changes/);
    assert.equal((await authorize(reviewer, 'accessibility_tree', args)).kind, 'allow');
    assert.equal((await authorize(reader, 'accessibility_tree', args)).kind, 'deny');
    const multiple = { steps: [{ action: 'accessibility_tree', arguments: { browserTab: second } }], browserTab: tab };
    assert.equal((await authorize(reviewer, 'batch', multiple)).kind, 'ask');
    assert.equal((await authorize(reader, 'batch', multiple)).kind, 'deny');
    const button = result.text.split('\n').find(line => line.includes('button') && line.includes('Review changes'));
    const oldElement = button?.match(/\[(t[a-z0-9]+:\d+)\]/)?.[1];
    assert.ok(oldElement, 'The live page must supply an element reference.');
    await assert.rejects(lane.run('tree', { browserTab: second }, approval), /WCU_APPROVAL_REQUIRED/);
    const listing = await inventory();
    assert.deepEqual(listing.tabs.find(row => row.id === tab), { id: tab, status: 'approved', origin: site.origin });
    assert.equal(listing.tabs.find(row => row.id === second).status, 'approval-required');
    assert.equal(JSON.stringify(listing).includes('private=fixture'), false);
    const revoked = await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify({ id: tab }) });
    assert.equal(revoked.status, 200);
    await assert.rejects(lane.run('element_info', { elementId: oldElement }, approval), /WCU_BROWSER_TAB_REVOKED/);
    const replacement = (await tabs()).find(page => page.title === 'Signed-in review').id;
    assert.notEqual(replacement, tab);
    await assert.rejects(lane.run('tree', { browserTab: replacement }, approval), /WCU_APPROVAL_REQUIRED/);
    assert.equal((await inventory()).tabs.find(row => row.id === replacement).status, 'approval-required');
  } finally {
    try {
      const browser = [...lane.browsers.values()].find(item => item.status === 'connected');
      if (browser) await browser.cdp.send('Browser.close').catch(() => { /* Chromium may close the connection first. */ });
      else if (child?.pid && child.exitCode === null) child.kill();
      if (exit) await exit;
    } finally {
      lane.close();
      if (settings) await closeServer(settings.server);
      if (site) await closeServer(site.server);
      await rm(root, { recursive: true, force: true, maxRetries: 12, retryDelay: 120 });
    }
  }
});

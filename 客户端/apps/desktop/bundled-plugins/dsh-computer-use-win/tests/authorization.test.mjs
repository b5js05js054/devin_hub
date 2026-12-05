/** User-tab consent regressions run without a browser or user sign-ins. */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Readable } from 'node:stream';
import { createUserTabsHandler } from '../mcp/user-tabs.mjs';
import { BrowserLane } from '../mcp/browser.mjs';
import { normalizeSettings } from '../mcp/settings.mjs';
import { CLIENT_DEFAULT_SETTINGS } from '../mcp/settings-schema.mjs';
import { assertOperation, classifyOperation, installHostPolicy } from '../mcp/policy.mjs';

test('an existing settings entry requires an explicit opt-in for the personal browser connector', () => {
  assert.equal(normalizeSettings({ mode: 'full' }).browserExtension, false);
  assert.equal(CLIENT_DEFAULT_SETTINGS.browserExtension, false);
  assert.equal(normalizeSettings({ browserExtension: true }).browserExtension, true);
});

function fixture(t, source = 'user') {
  const root = mkdtempSync(join(tmpdir(), 'dsh-tab-consent-'));
  const env = { WCU_USER_TABS_FILE: join(root, 'tabs.json'), WCU_USER_TAB_REVOKES_FILE: join(root, 'revokes.json') };
  writeFileSync(env.WCU_USER_TAB_REVOKES_FILE, JSON.stringify({ revoked: {} }));
  const lane = new BrowserLane({ env });
  t.after(() => { lane.close(); rmSync(root, { recursive: true, force: true }); });
  const browser = { key: 'b1234', name: 'Test browser', source, status: 'connected', cdp: { closed: false, close() {} } };
  lane.browsers.set('test', browser);
  const info = { targetId: 'page-1', title: 'Account', url: 'https://example.com/account' };
  const tab = lane.tabFor(browser, info);
  return { root, env, lane, browser, info, tab };
}

test('full access still requires consent for a personal connection and first access to each tab', async t => {
  const { env, lane, tab } = fixture(t);
  lane.syncUserTabs();
  const hooks = new Map();
  installHostPolicy({
    on(name, handler) { hooks.set(name, handler); },
    get(name) { return name === 'approval' ? { effectivePolicy: () => 'never' } : { resolve: () => ({ mode: 'danger-full-access' }) }; },
  }, { userTabsFile: env.WCU_USER_TABS_FILE, userTabRevokesFile: env.WCU_USER_TAB_REVOKES_FILE });
  const decide = (action, args, downstream = 'allow') => hooks.get('tools/pre-execute')({
    name: 'windows_computer_use_' + action, arguments: args, agent: { session: {} },
  }, async () => ({ kind: downstream }));
  const connect = { elementId: 'b1234:connect', value: 'connect' };
  assert.equal((await decide('set_value', connect)).kind, 'ask');
  assert.equal((await decide('batch', { steps: [{ action: 'set_value', arguments: connect }] })).kind, 'ask');
  assert.equal((await decide('snapshot', { browserTab: tab.key })).kind, 'ask');
  assert.equal((await decide('snapshot', { browserTab: tab.key }, 'deny')).kind, 'deny');
  tab.userTabApproved = true;
  lane.syncUserTabs();
  assert.equal((await decide('snapshot', { browserTab: tab.key })).kind, 'allow');
  assert.equal((await decide('set_value', { elementId: 'new-tab', value: 'https://example.com' })).kind, 'allow');
});

for (const source of ['user', 'extension']) test(`revocation retires ${source} tab consent and its old references before another lookup`, async t => {
  const { env, lane, browser, info, tab } = fixture(t, source);
  lane.syncUserTabs();
  assert.equal(classifyOperation('snapshot', { browserTab: tab.key }, env).kind, 'ask');
  tab.userTabApproved = true; tab.document = 'doc'; tab.idDocument = 'doc'; tab.ids.set(1, 123);
  lane.syncUserTabs();
  const oldKey = tab.key;
  writeFileSync(env.WCU_USER_TAB_REVOKES_FILE, JSON.stringify({ revoked: { [oldKey]: 1 } }));
  await assert.rejects(lane.findTab(oldKey), /WCU_BROWSER_TAB_REVOKED/);
  const current = lane.tabFor(browser, info);
  assert.notEqual(current.key, oldKey);
  assert.equal(lane.nodeFor(current, 1), undefined);
  assert.equal(current.userTabApproved, undefined);
  await assert.rejects(lane.runPage('snapshot', { browserTab: current.key }, {}), /WCU_APPROVAL_REQUIRED/);
  await assert.rejects(lane.runPage('snapshot', { elementId: oldKey + ':1' }, { policyApproved: true }), /WCU_BROWSER_TAB_REVOKED/);
  await assert.rejects(lane.runPage('snapshot', { browserTab: oldKey }, { approvalGrants: { userTabs: new Set([oldKey]) } }), /WCU_BROWSER_TAB_REVOKED/);
  lane.syncUserTabs();
  const state = JSON.parse(readFileSync(env.WCU_USER_TABS_FILE, 'utf8'));
  assert.equal(state.tabs[oldKey], undefined);
  assert.equal(state.tabs[current.key].approved, false);
});

test('policy denies a retired reference even when the persisted tab was approved', t => {
  const { env, lane, tab } = fixture(t);
  tab.userTabApproved = true; lane.syncUserTabs();
  writeFileSync(env.WCU_USER_TAB_REVOKES_FILE, JSON.stringify({ revoked: { [tab.key]: 1 } }));
  assert.equal(classifyOperation('snapshot', { browserTab: tab.key }, env).kind, 'deny');
  assert.throws(() => assertOperation('snapshot', { browserTab: tab.key }, { env, approved: true, grants: { userTabs: new Set([tab.key]) } }), /WCU_BROWSER_TAB_REVOKED/);
  assert.equal(classifyOperation('batch', { browserTab: tab.key, steps: [] }, env).kind, 'deny');
});

async function settings(env, method, body, headers = { 'x-wcu-request': '1', host: 'localhost' }) {
  const request = Object.assign(Readable.from(body === undefined ? [] : [JSON.stringify(body)]), { method, headers });
  const response = { writeHead(code) { this.code = code; }, end(json) { this.body = JSON.parse(json); } };
  await createUserTabsHandler({ env })(request, response);
  return response;
}

test('settings lists tab-scoped consent, hides private URLs, and only revokes through its trusted route', async t => {
  const { env, lane, tab, browser, info } = fixture(t);
  tab.url += '?private=secret'; tab.userTabApproved = true;
  lane.syncUserTabs();
  assert.equal((await settings(env, 'GET', undefined, { host: 'localhost' })).code, 403);
  const listing = await settings(env, 'GET');
  assert.equal(listing.code, 200);
  assert.deepEqual(listing.body.tabs, [{ id: tab.key, origin: 'https://example.com', status: 'approved' }]);
  assert.equal((await settings(env, 'POST', { id: tab.key, approved: true })).code, 400);
  assert.equal((await settings(env, 'POST', { id: tab.key }, { host: 'localhost', 'x-wcu-request': '1', 'sec-fetch-site': 'cross-site' })).code, 403);
  const oldKey = tab.key;
  assert.equal((await settings(env, 'POST', { id: oldKey })).code, 200);
  assert.deepEqual((await settings(env, 'GET')).body.tabs, []);
  const replacement = lane.tabFor(browser, info);
  lane.syncUserTabs();
  assert.notEqual(replacement.key, oldKey);
  assert.deepEqual((await settings(env, 'GET')).body.tabs, [{ id: replacement.key, origin: 'https://example.com', status: 'approval-required' }]);
  await assert.rejects(lane.runPage('snapshot', { browserTab: replacement.key }, { approvalGrants: { userTabs: new Set([oldKey]) } }), /WCU_APPROVAL_REQUIRED/);
});

test('the consent inventory only manages existing personal tabs', async t => {
  const { env, lane, browser, tab, info } = fixture(t);
  const opened = lane.tabFor(browser, { ...info, targetId: 'opened-by-agent' });
  opened.opened = true;
  const isolated = lane.tabFor({ ...browser, key: 'b5678', source: 'agent' }, { ...info, targetId: 'isolated' });
  lane.syncUserTabs();
  assert.deepEqual((await settings(env, 'GET')).body.tabs.map(entry => entry.id), [tab.key]);
  for (const id of [opened.key, isolated.key]) assert.equal((await settings(env, 'POST', { id })).code, 404);
  writeFileSync(env.WCU_USER_TAB_REVOKES_FILE, '{');
  assert.equal(await lane.findTab(isolated.key), isolated);
  assert.equal(classifyOperation('snapshot', { browserTab: isolated.key }, env).kind, 'allow');
});

test('queued personal-tab actions recheck consent on acquiring the action lock', async t => {
  const { env, lane, tab } = fixture(t);
  tab.userTabApproved = true; lane.syncUserTabs();
  await settings(env, 'POST', { id: tab.key });
  await assert.rejects(lane.act(tab, 'set_value', { value: 'about:blank' }, {}, null, true, tab.document), /WCU_BROWSER_TAB_REVOKED/);
});

test('unreadable or missing revocation state denies access to a previously approved tab', async t => {
  const { env, lane, tab } = fixture(t);
  tab.userTabApproved = true; lane.syncUserTabs();
  writeFileSync(env.WCU_USER_TAB_REVOKES_FILE, '{');
  assert.throws(() => assertOperation('snapshot', { browserTab: tab.key }, { env, approved: true }), /WCU_POLICY_UNAVAILABLE/);
  assert.equal((await settings(env, 'GET')).code, 503);
  rmSync(env.WCU_USER_TAB_REVOKES_FILE);
  await assert.rejects(lane.findTab(tab.key), /WCU_POLICY_UNAVAILABLE/);
  assert.equal((await settings(env, 'POST', { id: tab.key })).code, 503);
});

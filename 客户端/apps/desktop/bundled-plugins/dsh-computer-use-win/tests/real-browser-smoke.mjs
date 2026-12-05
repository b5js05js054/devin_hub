// Explicit local-only smoke: real Chromium, throwaway profile, no user login or desktop input.
import assert from 'node:assert/strict';
import http from 'node:http';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { McpTestClient } from './mcp-client.mjs';

test('real browser remains usable with a failed desktop', { skip: process.env.WCU_RUN_REAL_BROWSER !== '1', timeout: 120000 }, async t => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wcu-real-browser-'));
  const source = fileURLToPath(new URL('../', import.meta.url));
  await cp(path.join(source, 'mcp'), path.join(root, 'mcp'), { recursive: true });
  await cp(path.join(source, 'extension/page-operations.js'), path.join(root, 'extension/page-operations.js'));
  await cp(path.join(source, 'package.json'), path.join(root, 'package.json'));
  await mkdir(path.join(root, 'scripts'));
  await writeFile(path.join(root, 'scripts/windows-uia.ps1'), "[Console]::Error.WriteLine('WCU_BACKEND_STARTUP_FAILED stage=fixture: synthetic startup failure'); exit 3");
  const html = "<!doctype html><title>Local browser acceptance</title><label>Name<input id=\"name\"></label><label>Masked<input id=\"masked\" type=\"password\"></label><button onclick=\"document.querySelector('#result').textContent='verified:'+document.querySelector('#name').value+':'+document.querySelector('#masked').value.length\">Verify</button><output id=\"result\">waiting</output><label>Locked<input readonly value=\"fixed\"></label><button disabled>Disabled</button><iframe src=\"/frame\"></iframe>";
  const server = http.createServer((request, response) => { response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(request.url === '/frame' ? '<label>Frame input<input></label>' : html); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const client = new McpTestClient(process.execPath, [path.join(root, 'mcp/server.mjs')], { env: { ...process.env,
    DSH_HOME: root, NODE_ENV: 'test', WCU_TEST_NO_TAKEOVER: '1', WCU_BROWSER_HEADLESS: '1', WCU_BROWSER_PROFILE: path.join(root, 'profile'),
    WCU_BROWSER_KEEP_SIGN_INS: '0', WCU_BROWSER_ATTACH_USER: '0', WCU_BROWSER_ENABLED: '1', WCU_COMPUTER_USE_ENABLED: '1', WCU_SETTINGS_JSON: '{}', WCU_IMAGE_DELIVERY: 'inline',
  } });
  const exited = new Promise(resolve => client.child.once('exit', resolve));
  t.after(async () => {
    client.child.stdin.end(); const timer = setTimeout(() => client.child.kill(), 5000);
    await exited; clearTimeout(timer);
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const timings = [];
  const call = async (name, args = {}, error) => {
    const started = performance.now();
    const response = await client.call('windows_computer_use_'+name, args);
    timings.push({ action: name, ms: Math.round(performance.now()-started), error: !!response.isError });
    const parts = response.content.filter(part => part.type === 'text').map(part => part.text);
    if (error) { assert.equal(response.isError, true); assert.match(parts.join('\n'), error); return; }
    assert.notEqual(response.isError, true, parts.join('\n'));
    return { meta: JSON.parse(parts[0]), page: parts.slice(1).join('\n'), images: response.content.filter(part => part.type === 'image') };
  };
  const id = (page, pattern) => { const line = page.split('\n').find(line => pattern.test(line)); assert.ok(line, String(pattern)+' missing in '+page); return /\[(t[a-z0-9]+:\d+)\]/.exec(line)[1]; };
  await client.init();
  const initial = await call('health'); assert.equal(initial.meta.ok, false); assert.equal(initial.meta.desktopError.code, 'WCU_BACKEND_EXITED');
  const opened = await call('set_value', { elementId: 'new-tab', value: 'http://127.0.0.1:'+address.port+'/' });
  const tab = opened.meta.opened.id;
  const listed = await call('list_windows'); assert.equal(listed.meta.ok, false);
  assert.ok(listed.meta.browserLane.browsers.some(browser => browser.tabs.some(item => item.id === tab)));
  const page = await call('accessibility_tree', { browserTab: tab });
  assert.match(page.page, /Frame input/);
  await call('set_value', { elementId: id(page.page, /textbox "Name"/), value: 'Synthetic Name' });
  const masked = await call('set_value', { elementId: id(page.page, /textbox "Masked"/), value: 'synthetic-value' });
  assert.equal(masked.meta.verifyValue, '[redacted; length=15]'); assert.ok(!JSON.stringify(masked).includes('synthetic-value'));
  const clicked = await call('click', { elementId: id(page.page, /button "Verify"/) }); assert.match(clicked.page, /verified:Synthetic Name:15/);
  await call('set_value', { elementId: id(page.page, /textbox "Locked"/), value: 'unchanged' }, /READ.?ONLY/i);
  await call('click', { elementId: id(page.page, /button "Disabled"/) }, /DISABLED/i);
  const screenshot = await call('screenshot', { browserTab: tab }); assert.ok(screenshot.images.length === 1 || screenshot.meta.path || screenshot.meta.screenshot);
  await call('set_value', { elementId: tab+':address', value: 'http://127.0.0.1:'+address.port+'/frame' });
  await call('click', { elementId: id(page.page, /button "Verify"/) }, /STALE|NOT_FOUND/i);
  await call('close_window', { browserTab: tab });
  console.log(JSON.stringify({ assertions: 'discovery, input, masked-redaction, click, iframe, readonly, disabled, screenshot, stale-id', timings }));
});
